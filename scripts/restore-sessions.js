#!/usr/bin/env node
/* Restore /sessions from a nightly archive, applying every erasure that has
 * happened since the snapshot was taken.
 *
 * TWO REASONS THIS EXISTS, and the second is the one that made it urgent.
 *
 * 1. A backup nobody has ever restored from is a hypothesis, not a backup.
 *    `scripts/backup-sessions.js` has been writing nightly objects since
 *    2026-05-30 and nothing has ever read one back.
 *
 * 2. Erasure. `scripts/erase-participant.js` deletes a participant from the
 *    live tree, but up to 90 snapshots still hold them
 *    (`scripts/ops/pii-bucket-lifecycle.json`). The notice tells participants
 *    those copies are never selectively restored and expire on their own cycle
 *    (PIS v10). Before this script that was a promise with NOTHING TO ATTACH A
 *    MECHANISM TO — there was no restore path, so there was also no place to
 *    enforce the promise. Now there is exactly one, and it applies the
 *    suppression list before it writes a byte.
 *
 * IT REFUSES TO RUN rather than restore without suppression. A restore that
 * silently skips the list would resurrect erased people, which is worse than no
 * restore at all: the erasure has already been reported as done to the person
 * who asked for it.
 *
 * CONSENT RECORDS GO BACK TO THEIR PRIVATE NODE, never to the pool row. The
 * archive holds each one inside its pool row (`pool/<cid>/consent`: folded
 * there by the backup, or there anyway in a snapshot from before shell v208),
 * and every member of a session reads its pool. So, after the suppression,
 * each copy is taken out of its row and written to `consents/<code>/<cid>`
 * (organisation sessions: `consents/orgs/<slug>/<code>/<cid>`), readable by
 * its owner and the facilitators only (lib/restore-consent.js):
 *   - IN THE SAME multi-path update as the sessions, which the database
 *     applies all or nothing: there is no moment where a session is back and
 *     its records are not, or the other way round;
 *   - a record ALREADY in the database is combined with the archived one by
 *     effectiveConsent(), so a restore can narrow a consent, never widen it;
 *     a live record the archive does not hold is left as it is;
 *   - an erased participant gets no record, and a live record of theirs is
 *     removed in the same update;
 *   - the update is checked for a pool consent path right before it is sent,
 *     and refused if it holds one.
 * The live records are read before anything is written, in the dry run too;
 * a node that cannot be read stops the run (exit 4): unreadable looks exactly
 * like empty, and "empty" would let an archived yes stand over a withdrawal.
 * A participant who changes their consent between that read and the write is
 * not seen: restore while the session is not in use.
 *
 * DRY RUN BY DEFAULT — set RESTORE_CONFIRM=1 to write.
 *
 * USAGE
 *   node scripts/restore-sessions.js --file backup-2026-09-01.json
 *   node scripts/restore-sessions.js --file b.json --session <locationKey>
 *   RESTORE_CONFIRM=1 node scripts/restore-sessions.js --file b.json
 *
 * EXIT CODES
 *   0  restored, or a dry run, or nothing selected
 *   1  the write (or anything else unexpected) failed; nothing was written
 *   2  no --file, or the file is not a backup payload
 *   3  the suppression list could not be read
 *   4  a session's consent records could not be read
 */

"use strict";

const fs = require("fs");
const { initializeApp, cert, getApps } = require("firebase-admin/app");
const { getDatabase } = require("firebase-admin/database");

const { applySuppression } = require("./lib/suppression");
const { locationForKey } = require("./lib/session-trees");
const { withoutLegacyResetFlag } = require("./lib/reset-flag");
const { unfoldConsent, planConsentWrites, assertNoPoolConsent } = require("./lib/restore-consent");

const DB_URL = process.env.FIREBASE_DATABASE_URL
  || "https://canamed-69785-default-rtdb.europe-west1.firebasedatabase.app";
const CONFIRM = process.env.RESTORE_CONFIRM === "1";

function parseArgs(argv) {
  const out = { file: null, session: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--file") out.file = argv[++i];
    else if (argv[i] === "--session") out.session = argv[++i];
  }
  return out;
}

function initAdmin() {
  if (getApps().length) return;
  const raw = process.env.GOOGLE_APPLICATION_CREDENTIALS_JSON;
  if (raw) initializeApp({ credential: cert(JSON.parse(raw)), databaseURL: DB_URL });
  else initializeApp({ databaseURL: DB_URL });
}

/** Flatten `erasures/<pushId>.records[]` into one list. */
function collectRecords(node) {
  const out = [];
  for (const id of Object.keys(node || {})) {
    const entry = node[id];
    if (!entry || typeof entry !== "object") continue;
    for (const rec of entry.records || []) out.push(rec);
  }
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.file) {
    console.error("FATAL: --file <archive.json> is required.");
    process.exit(2);
  }

  const payload = JSON.parse(fs.readFileSync(args.file, "utf8"));
  if (!payload || typeof payload.sessions !== "object" || payload.sessions === null) {
    console.error("FATAL: that file has no `sessions` object. This script reads " +
                  "the payload scripts/backup-sessions.js writes, not a raw " +
                  "database export.");
    process.exit(2);
  }

  initAdmin();
  const db = getDatabase();

  console.log(`Archive:  ${args.file} (taken ${payload.backupTakenAt || "unknown"})`);
  console.log(`Database: ${DB_URL}`);
  console.log(`Mode:     ${CONFIRM ? "LIVE — will write" : "DRY RUN (set RESTORE_CONFIRM=1 to write)"}`);
  console.log("");

  /* Read the suppression list BEFORE anything else, and abort if it cannot be
     read. An unreadable list is indistinguishable from an empty one, and
     guessing "empty" here restores people who asked to be erased. */
  let records;
  try {
    const snap = await db.ref("erasures").get();
    records = collectRecords(snap.exists() ? snap.val() : {});
  } catch (e) {
    console.error("FATAL: could not read the suppression list at `erasures` — " +
                  (e && e.message));
    console.error("Refusing to restore. An unreadable list looks exactly like an " +
                  "empty one, and restoring on that assumption would resurrect " +
                  "participants whose erasure has already been reported as done.");
    process.exit(3);
  }

  console.log(`Suppression list: ${records.length} record(s).`);
  const { payload: clean, applied, skipped } = applySuppression(payload, records);

  const removed = applied.reduce((n, a) => n + a.removed, 0);
  console.log(`Applied to this archive: ${applied.length} record(s), ${removed} path(s) removed.`);
  for (const a of applied) {
    console.log(`  ${a.locationKey}: ${a.removed} path(s) — uid=${a.identity.uid || "-"}`);
  }
  if (skipped.length) {
    console.log(`Not applicable to this archive: ${skipped.length} record(s) ` +
                "(their session is not in this snapshot).");
  }
  if (records.length && !applied.length) {
    console.log("NOTE: the list is non-empty but nothing in it matched this " +
                "snapshot. That is expected for a snapshot older than every " +
                "erasure — but check it, because it is also what a wrong " +
                "location key looks like.");
  }
  console.log("");

  const keys = Object.keys(clean.sessions)
    .filter((k) => !args.session || k === args.session);
  if (!keys.length) {
    console.log("No sessions selected. Nothing to restore.");
    process.exit(0);
  }

  /* A leftover reset flag is withheld, like an erased participant. A snapshot
     taken before the backup learned to strip it (lib/reset-flag.js) may hold
     the session's RECOVERY CODE in clear, at a node every member of the
     restored session could read. Nothing can use a flag there any more — the
     rules read the new one — so withholding it loses nothing. */
  const bodies = {};
  let flagsWithheld = 0;
  for (const k of keys) {
    const flagless = withoutLegacyResetFlag(clean.sessions[k]);
    if (flagless.stripped) flagsWithheld++;
    bodies[k] = flagless.session;
  }

  /* Consent records: out of the pool rows, into their private node (see the
     header). AFTER the suppression, so an erased participant's row, and the
     copy in it, are already gone; the client ids the list names are passed
     as well, so none of them gets a record whatever the archive holds. */
  const erasedByKey = {};
  for (const a of applied) {
    const set = erasedByKey[a.locationKey] || (erasedByKey[a.locationKey] = new Set());
    for (const cid of a.identity.clientIds || []) set.add(cid);
  }
  const consentUpdates = {};
  const consentTally = { written: 0, combined: 0, withheld: 0, leftoversRemoved: 0, notRecords: 0 };
  for (const k of keys) {
    const loc = locationForKey(k);
    const unfolded = unfoldConsent(bodies[k]);
    bodies[k] = unfolded.session;
    consentTally.notRecords += unfolded.notRecords;
    let live;
    try {
      const snap = await db.ref(loc.consentsPath).get();
      live = snap.exists() ? snap.val() : null;
    } catch (e) {
      console.error(`FATAL: could not read the consent records of ${k} (${(e && e.code) || "read failed"}).`);
      console.error("Refusing to restore. An unreadable node looks exactly like an empty one, and " +
                    "restoring on that assumption could put back a consent the participant has " +
                    "since withdrawn.");
      process.exit(4);
    }
    const plan = planConsentWrites({ consentsPath: loc.consentsPath, records: unfolded.records,
      live, erasedClientIds: erasedByKey[k] });
    Object.assign(consentUpdates, plan.updates);
    for (const t of ["written", "combined", "withheld", "leftoversRemoved"]) consentTally[t] += plan[t];
  }

  console.log(`Would restore ${keys.length} session(s):`);
  for (const k of keys) console.log(`  ${k}`);
  if (flagsWithheld) {
    console.log(`A leftover password-reset flag is withheld from ${flagsWithheld} of them.`);
  }
  /* Counts only: never a name, a client id or what a record says. */
  console.log(`Consent records: ${consentTally.written} to their private node ` +
              `(${consentTally.combined} combined with a record already there), none to a pool row; ` +
              `${consentTally.withheld} withheld (erased); ` +
              `${consentTally.leftoversRemoved} leftover record${consentTally.leftoversRemoved === 1 ? "" : "s"} ` +
              `of an erased participant removed; ` +
              `${consentTally.notRecords} pool ${consentTally.notRecords === 1 ? "copy that was" : "copies that were"} ` +
              "not a record dropped.");
  console.log("");

  if (!CONFIRM) {
    console.log("DRY RUN — nothing was written. Re-run with RESTORE_CONFIRM=1.");
    process.exit(0);
  }

  /* The path comes from session-trees' own builder, so a restore cannot invent
     a shape the rest of the system does not use. Until 2026-10-07 it was
     rebuilt here by splitting the key — and an organisation key is
     "orgs/<slug>/<code>", whose FIRST segment is the literal "orgs": every
     organisation session was restored to orgs/orgs/sessions/<slug>/<code>,
     which nothing reads. Nothing had ever restored one. */
  /* ONE update for the sessions and their consent records: the database
     applies a multi-path update all or nothing, so a failure leaves neither
     behind. The two sets of paths never overlap (sessions/…, orgs/<slug>/
     sessions/… against consents/…). */
  const updates = Object.assign({}, consentUpdates);
  for (const k of keys) {
    updates[locationForKey(k).path] = bodies[k];
  }
  assertNoPoolConsent(updates);
  await db.ref().update(updates);
  console.log(`RESTORED ${keys.length} session(s), with ${removed} erased path(s) withheld, ` +
              `and ${consentTally.written} consent record(s) at their private node.`);
}

main()
  .then(() => process.exit(0))
  .catch((e) => { console.error("FATAL: " + (e && e.message)); process.exit(1); });
