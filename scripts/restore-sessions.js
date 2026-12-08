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
 *   - ONLY for a client id with a pool row in the restored body. Nothing is
 *     written or created for anyone else: a
 *     participant who is not in the snapshot is no longer in the session
 *     after a restore; a private record they already had is left exactly as
 *     it is, and a consent copy in their live pool row goes with the body;
 *   - what readers see live is the EFFECTIVE consent,
 *     effectiveConsent(livePoolCopy, livePrivateRecord); the restore removes
 *     the live pool copy with the session body;
 *   - an archived participant with no live copy gets the archived record;
 *     with one, a flag is written true only if it is true in the archived
 *     copy AND in the effective live consent (a flag either lacks counts as
 *     not given: an older archived copy lacking a later flag turns it false),
 *     under the live version and date (narrowed() in lib/restore-consent.js).
 *     A participant in the restored body with no archived copy who has a
 *     live private record AND a live pool copy gets that record narrowed to
 *     what readers saw (never a true flag it did not hold); otherwise nothing,
 *     and never a record from a pool copy alone. The run counts apart those
 *     whose record had a flag narrowed and those whose record was only put in
 *     the consents rule's shape. For participants in the restored session:
 *     never wider than the archived copy, and never wider than what readers
 *     saw live for one who had a live consent, EXCEPT a refused participant
 *     whose remaining private record holds a yes readers did not see as yes
 *     (the record stays while the pool copy goes): those, and only those, are
 *     counted for a hand check, and the run says to check them by hand;
 *   - every record written keeps only what the consents rule accepts
 *     (sanitise() in lib/restore-consent.js); one the rule would still refuse
 *     (no valid version or date) is not written, and a live private record
 *     that is not an object blocks the write: both counted as refused;
 *   - an erased participant gets no record, and a live record of theirs is
 *     removed in the same update;
 *   - the update is checked for a pool consent path right before it is sent,
 *     and refused if it holds one.
 * The live records and the live pool are read before anything is written, in
 * the dry run too; one that cannot be read stops the run (exit 4): unreadable
 * looks exactly like empty, and "empty" would let an archived yes stand over a
 * withdrawal. A participant who changes their consent between that read and
 * the write is not seen: restore while the session is not in use.
 *
 * A KEY THAT NAMES NO SESSION LOCATION (the reserved default key `orgs`) is
 * listed by the dry run as one the live run will refuse; the live run fails on
 * it before writing anything (exit 1), as it always did.
 *
 * A TYPED ID NOTHING CAN CHECK NEEDS YOUR WORD. An erasure record written
 * after its session was purged carries the client or stable id the operator
 * typed beside --uid. Where the archive binds such an id to nobody and it
 * holds data, it is either the erased person's (a row left by a join that
 * never got its binding) or a mistyped id sitting on someone else's row, and
 * the archive cannot tell which. The dry run lists the id and every path under
 * it; the live run REFUSES (exit 5) until each one is answered:
 *   --typed-id-theirs <id>       it is the erased person's: withhold it
 *   --typed-id-not-theirs <id>   it is not: restore it
 * Both can be repeated. Read the listed paths in the archive file first.
 * An answer names an id, not a session: when it settles the same id in more
 * than one session of the run, the live run refuses (exit 5) and asks for one
 * session at a time (--session).
 *
 * DRY RUN BY DEFAULT — set RESTORE_CONFIRM=1 to write.
 *
 * USAGE
 *   node scripts/restore-sessions.js --file backup-2026-09-01.json
 *   node scripts/restore-sessions.js --file b.json --session <locationKey>
 *   RESTORE_CONFIRM=1 node scripts/restore-sessions.js --file b.json
 *   RESTORE_CONFIRM=1 node scripts/restore-sessions.js --file b.json \
 *       --typed-id-theirs <id> --typed-id-not-theirs <otherId>
 *
 * EXIT CODES
 *   0  restored, or a dry run, or nothing selected
 *   1  anything that failed without a code of its own: the file cannot be
 *      read or is not JSON, a key names no session location (live run), the
 *      update was refused or failed. Nothing is written in any of these.
 *   2  no --file, or a JSON file with no `sessions` object; also a
 *      --typed-id-… flag with no id, or one id given to both of them
 *   3  the suppression list could not be read, or it was read and a record in
 *      it is malformed. The WHOLE ledger is checked, not only the records for
 *      the sessions in this archive: one malformed record, for any session,
 *      blocks every restore, dry run included, until that record is repaired
 *      by hand. Fail closed: a record nobody can read names somebody nobody
 *      can tell, and they may be in this archive under another key.
 *   4  a session's live consent records or live pool could not be read
 *   5  live run only: a typed id of a purged-session record, bound to nobody
 *      in the archive and holding data in a session being restored, has no
 *      --typed-id-theirs / --typed-id-not-theirs; or one such answer was
 *      applied in more than one session of this run (restore them one at a
 *      time with --session). Nothing is written.
 */

"use strict";

const fs = require("fs");
const { initializeApp, cert, getApps } = require("firebase-admin/app");
const { getDatabase } = require("firebase-admin/database");

const { applySuppression, isList } = require("./lib/suppression");
const { locationForKey } = require("./lib/session-trees");
const { withoutLegacyResetFlag } = require("./lib/reset-flag");
const { unfoldConsent, planConsentWrites, assertNoPoolConsent } = require("./lib/restore-consent");
const { asKeyed } = require("./lib/keyed");

const DB_URL = process.env.FIREBASE_DATABASE_URL
  || "https://canamed-69785-default-rtdb.europe-west1.firebasedatabase.app";
const CONFIRM = process.env.RESTORE_CONFIRM === "1";

function parseArgs(argv) {
  const out = { file: null, session: null, theirs: [], notTheirs: [], problems: [] };
  const lists = { "--typed-id-theirs": out.theirs, "--typed-id-not-theirs": out.notTheirs };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--file") out.file = argv[++i];
    else if (argv[i] === "--session") out.session = argv[++i];
    else if (Object.prototype.hasOwnProperty.call(lists, argv[i])) {
      const flag = argv[i];
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--")) out.problems.push(flag + " needs an id");
      else { lists[flag].push(value); i++; }
    }
  }
  /* The id is not echoed: the same one under both flags is a slip, and which
     was meant cannot be guessed. */
  if (out.theirs.some((id) => out.notTheirs.includes(id))) {
    out.problems.push("an id is given to both --typed-id-theirs and --typed-id-not-theirs");
  }
  return out;
}

function initAdmin() {
  if (getApps().length) return;
  const raw = process.env.GOOGLE_APPLICATION_CREDENTIALS_JSON;
  if (raw) initializeApp({ credential: cert(JSON.parse(raw)), databaseURL: DB_URL });
  else initializeApp({ databaseURL: DB_URL });
}

/** Flatten `erasures/<pushId>.records[]` into one list.
 *
 *  `records`, and each record's `clientIds` / `stableIds`, are read as an
 *  array or as a keyed object (the two shapes .val() gives a list): iterating
 *  an object threw, and the restore stopped on a ledger it could have applied.
 *  A value that is present and is NEITHER throws, naming the erasures key and
 *  the field but never the value: such a record names somebody nobody can
 *  tell, and the restore stops before writing rather than restore them.
 *  An entry of the list that is not a record (a hole, a string) is kept, so
 *  applySuppression() counts it and lists it as not applicable, as it always
 *  did; it is never dropped without a word. */
class MalformedLedger extends Error {}

function collectRecords(node) {
  const out = [];
  const entries = asKeyed(node) || {};
  for (const id of Object.keys(entries)) {
    const entry = entries[id];
    if (!entry || typeof entry !== "object") continue;
    const recs = entry.records;
    if (recs === undefined || recs === null) continue;
    if (!isList(recs)) {
      throw new MalformedLedger(`erasures/${id}: \`records\` is neither a list nor a map`);
    }
    const keys = Array.isArray(recs) ? Array.from(recs.keys(), String) : Object.keys(recs);
    for (const k of keys) {
      const rec = recs[k];
      if (rec && typeof rec === "object") {
        for (const field of ["clientIds", "stableIds"]) {
          const v = rec[field];
          if (v !== undefined && v !== null && !isList(v)) {
            throw new MalformedLedger(`erasures/${id}: the record at records/${k} has a \`${field}\` ` +
                                      "that is neither a list nor a map");
          }
        }
      }
      out.push(rec);
    }
  }
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.file) {
    console.error("FATAL: --file <archive.json> is required.");
    process.exit(2);
  }
  if (args.problems.length) {
    console.error("FATAL: " + args.problems.join("; ") + ".");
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
  let ledger;
  try {
    const snap = await db.ref("erasures").get();
    ledger = snap.exists() ? snap.val() : {};
  } catch (e) {
    console.error("FATAL: could not read the suppression list at `erasures` — " +
                  (e && e.message));
    console.error("Refusing to restore. An unreadable list looks exactly like an " +
                  "empty one, and restoring on that assumption would resurrect " +
                  "participants whose erasure has already been reported as done.");
    process.exit(3);
  }
  let records;
  try {
    records = collectRecords(ledger);
  } catch (e) {
    if (!(e instanceof MalformedLedger)) throw e;
    console.error("FATAL: the suppression list was read, and a record in it is malformed: " + e.message + ".");
    console.error("Nothing was written. Every record of the ledger is checked, whichever " +
                  "session it is for, so this blocks every restore (dry run included) until " +
                  "that record is repaired by hand. A record nobody can read names somebody " +
                  "nobody can tell, and restoring past it could resurrect them.");
    process.exit(3);
  }

  console.log(`Suppression list: ${records.length} record(s).`);
  const { payload: clean, applied, skipped } = applySuppression(payload, records,
    { typedIds: { theirs: args.theirs, notTheirs: args.notTheirs } });
  /* Typed ids nothing can check, in the sessions this run restores. */
  const selected = (k) => !args.session || k === args.session;
  const undecided = applied.filter((a) => selected(a.locationKey))
    .reduce((n, a) => n + (a.undecided || []).length, 0);
  /* ONE ANSWER, ONE SESSION. An answer names an id, not a session, and the
     paths were read in one session. An id that the answer settled in more
     than one session being restored is refused: restore them one at a time
     (--session), each with its own answer. Counted, never printed twice. */
  const answeredIn = new Map();
  for (const a of applied.filter((x) => selected(x.locationKey))) {
    const ids = [...(a.answered || []), ...(a.notUsed || []).filter((n) => n.decided)].map((n) => n.id);
    for (const id of new Set(ids)) {
      if (!answeredIn.has(id)) answeredIn.set(id, new Set());
      answeredIn.get(id).add(a.locationKey);
    }
  }
  const answeredWide = [...answeredIn].filter(([, where]) => where.size > 1);

  const removed = applied.reduce((n, a) => n + a.removed, 0);
  console.log(`Applied to this archive: ${applied.length} record(s), ${removed} path(s) removed.`);
  for (const a of applied) {
    console.log(`  ${a.locationKey}: ${a.removed} path(s) — uid=${a.identity.uid || "-"}`);
    for (const u of a.undecided || []) {
      console.log(`    NEEDS YOUR WORD — ${u.kind === "clientId" ? "client id" : "stable id"} ${u.id}: the ` +
                  "erasure record was written after the session was purged, with this id typed beside the " +
                  "uid. This archive binds it to nobody, so nothing can check whose it is: the erased " +
                  "person's (a join that never got its binding), or a mistyped id on someone else's row. " +
                  `It holds ${u.paths.length} path(s) in this session:`);
      for (const p of u.paths) console.log(`      ${p}`);
      console.log(`      Read them in the archive file, then run again with --typed-id-theirs ${u.id} ` +
                  `(withhold them) or --typed-id-not-theirs ${u.id} (restore them).`);
    }
    for (const n of a.notUsed || []) {
      const what = `${n.kind === "clientId" ? "client id" : "stable id"} ${n.id}`;
      if (n.decided) {
        console.log(`    NOT USED — ${what}: you said it is not the erased person's ` +
                    "(--typed-id-not-theirs). What the archive holds under it is restored.");
        continue;
      }
      if (n.noUid) {
        console.log(`    NOT USED — ${what}: the erasure record is for a purged session and names no ` +
                    "account (this tool writes none like it). This archive binds the id to an account, " +
                    "which MAY BE THE ERASED PERSON'S: it is restored. Check the record, and erase that " +
                    "person once restored if it is theirs.");
        continue;
      }
      console.log(`    NOT USED — ${what}: the erasure ` +
                  "record was written after the session was purged, with this id typed beside the uid, and " +
                  (n.claimed
                    ? "in this archive its waiting-list row declares a stable id bound to a different " +
                      "account. That is the row's own claim, not proof: the row is restored, and it MAY " +
                      "BE THE ERASED PERSON'S. Read it, and erase it once restored if it is."
                    : "this archive binds it to a different account. That person is restored untouched. " +
                      "If the id was the erased person's after all, erase them again once restored."));
    }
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
  const consentTally = { written: 0, combined: 0, withheld: 0, leftoversRemoved: 0, refused: 0,
                         handCheck: 0, noRow: 0, liveNarrowed: 0, liveReshaped: 0, notRecords: 0 };
  /* A key that names no session location (the reserved default key `orgs`):
     the dry run still prints the plan, as it always did, and names it; the
     live run fails on it below, before anything is written. */
  const unplaceable = [];
  /* Read fail-closed: unreadable looks exactly like empty, and "empty" would
     let an archived yes stand over a live withdrawal. */
  const readLive = async (k, what, p) => {
    try {
      const snap = await db.ref(p).get();
      return snap.exists() ? snap.val() : null;
    } catch (e) {
      console.error(`FATAL: could not read the ${what} of ${k} (${(e && e.code) || "read failed"}).`);
      console.error("Refusing to restore. An unreadable node looks exactly like an empty one, and " +
                    "restoring on that assumption could put back a consent the participant has " +
                    "since withdrawn.");
      process.exit(4);
    }
  };
  for (const k of keys) {
    const unfolded = unfoldConsent(bodies[k]);
    bodies[k] = unfolded.session;
    consentTally.notRecords += unfolded.notRecords;
    let loc;
    try { loc = locationForKey(k); } catch (_) { unplaceable.push(k); continue; }
    const live = await readLive(k, "consent records", loc.consentsPath);
    /* The live pool: a consent copy still there goes with the session body,
       so the effective live consent it is part of is what an archived
       participant's record is held to. Loaded into this process only; nothing
       of it is printed. */
    const livePool = await readLive(k, "live pool", loc.path + "/pool");
    const restored = unfolded.session && typeof unfolded.session === "object" ? unfolded.session : {};
    const plan = planConsentWrites({ consentsPath: loc.consentsPath, records: unfolded.records,
      restoredPool: restored.pool, live, livePool, sessionPurpose: restored.purpose,
      erasedClientIds: erasedByKey[k] });
    Object.assign(consentUpdates, plan.updates);
    for (const t of ["written", "combined", "withheld", "leftoversRemoved", "refused", "handCheck", "noRow",
                     "liveNarrowed", "liveReshaped"]) {
      consentTally[t] += plan[t];
    }
  }

  console.log(`Would restore ${keys.length} session(s):`);
  for (const k of keys) console.log(`  ${k}`);
  if (flagsWithheld) {
    console.log(`A leftover password-reset flag is withheld from ${flagsWithheld} of them.`);
  }
  if (unplaceable.length) {
    console.log(`${unplaceable.length} key(s) name no session location and will be REFUSED by the live run ` +
                `(which then writes nothing): ${unplaceable.join(", ")}`);
  }
  /* Counts only: never a name, a client id or what a record says. */
  console.log(`Consent records: ${consentTally.written} to their private node ` +
              `(${consentTally.combined} narrowed against a consent already in the database), none to a pool row; ` +
              `${consentTally.withheld} withheld (erased); ` +
              `${consentTally.leftoversRemoved} leftover record${consentTally.leftoversRemoved === 1 ? "" : "s"} ` +
              `of an erased participant removed; ` +
              `${consentTally.refused} participant(s) whose consent could not be written: their live record is not an object, ` +
              `or the record would not be one the consents rule accepts (left as it is); ` +
              `${consentTally.handCheck} of them keep a private record that says yes where readers saw no, ` +
              `because their pool copy went with the session body: check those consent records by hand; ` +
              `${consentTally.liveNarrowed} participant(s) in the restored session with no archived copy: ` +
              `a flag narrowed to what readers saw, as their pool copy goes; ` +
              `${consentTally.liveReshaped} rewritten in the consents rule's shape only, no yes taken away; ` +
              `${consentTally.noRow} archived record(s) not written: no pool row in the restored session; ` +
              `${consentTally.notRecords} pool ${consentTally.notRecords === 1 ? "copy that was" : "copies that were"} ` +
              "not a record dropped.");
  console.log("");

  if (undecided) {
    console.log(`${undecided} typed id(s) NEED YOUR WORD (see above). The live run refuses until each has ` +
                "--typed-id-theirs or --typed-id-not-theirs.");
    console.log("");
  }
  for (const [id, where] of answeredWide) {
    console.log(`Your answer for the typed id ${id} was applied in ${where.size} sessions ` +
                `(${[...where].sort().join(", ")}). An answer is for one session: the live run refuses. ` +
                "Restore them one at a time with --session, each with its own answer.");
    console.log("");
  }
  if (!CONFIRM) {
    console.log("DRY RUN — nothing was written. Re-run with RESTORE_CONFIRM=1.");
    process.exit(0);
  }
  if (answeredWide.length) {
    console.error("REFUSED: an answer about a typed id was applied in more than one session of this " +
                  "restore, and it was given for one. Nothing was written.");
    process.exit(5);
  }
  if (undecided) {
    console.error("REFUSED: a typed id of an erasure record cannot be checked against this archive and " +
                  "has no answer. Restoring without one would either bring back an erased person's data " +
                  "or withhold someone else's. Nothing was written.");
    process.exit(5);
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
