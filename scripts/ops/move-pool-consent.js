#!/usr/bin/env node
/* Move the consent records still held in pool rows to their private node.
 * Phase 2 of moving the consent record out of the pool row. Run by hand;
 * never run automatically (its one workflow, move-pool-consent.yml, has no
 * schedule: it starts only when the operator presses "Run workflow").
 *
 * WHY. A participant's consent record (workshop / research / transcript /
 * verification answers, notice version, date) used to sit in their pool row,
 * `pool/<cid>/consent`, and every participant of a session reads the whole
 * pool. Since shell v208 the client writes it to
 *
 *   consents/<code>/<cid>                default tree
 *   consents/orgs/<slug>/<code>/<cid>    organisation tree
 *
 * readable by its owner and the session's facilitators only, and since phase
 * 2 (shell v214) the rules refuse a new record in a pool row. Sessions from
 * before v208 still hold theirs there. This script moves them.
 *
 * WHAT IT DOES. For every session in both trees, open AND closed, and every
 * pool row with a `consent` child:
 *   - no record at consents/.../<cid>: the pool copy is written there as it is;
 *   - a record there: the merge effectiveConsent() (lib.js) reads from the two
 *     is written there (a flag is true only if neither copy says otherwise;
 *     version and date are the node's), unless the node already holds it;
 *   - then `pool/<cid>/consent` is removed.
 * The private record is written FIRST (a transaction, so the merge is made
 * against what is there at write time), read back, and checked to say
 * everything the pool copy said (effectiveConsent(poolCopy, record) is the
 * record itself, so removing the pool copy changes no reader's answer). Only
 * then is the pool copy removed, by a transaction that removes it only if it
 * is still the copy that was read. The node is then read once more: if it
 * changed between the read-back and the removal and no longer holds what the
 * pool copy said, the removed copy's flags are merged back into it, so a
 * false is not lost; a record erased after the node write stays erased
 * (settleAfterRemove(); if that cannot be shown after 3 merges, the pool copy
 * is put back, only into the participant's row if it is still there, and
 * counted as failed. NO COPY IS KEPT when the node was rewritten through all
 * 3 merges AND the row is by then not a participant's row with no consent or
 * with this same copy: gone (the copy was its only child, or the participant
 * left), with no name that is a string or no date, or holding another
 * consent. Nothing is put back then, never a stub row; the node holds what
 * the participant's own client last wrote, and the record is counted as
 * failed). Every transaction's update answers the SDK's first
 * call, made with the cached value (null), with a value rather than an
 * abort, so it reaches the server (see writeNode and the functions after it).
 *
 * IT NEVER DELETES OR EMPTIES A consents/... NODE, on any path: the node
 * write and the merge back only ever write a record (the merge back keeps an
 * empty node empty, and never answers a record with null).
 *
 * A ROW THAT WENT MEANWHILE. The removal finding the pool copy already gone
 * decides nothing alone: it is also what this run's OWN removal looks like
 * when the SDK re-runs the update after a commit whose acknowledgement was
 * lost (a dropped connection), with the server's value, now null. So the
 * script reads whether the row exists (a shallow read, keys only):
 *   - the row is still there: the removal was this run's own (or the owner
 *     rewrote the row without a copy, from a current shell that also wrote
 *     its record to the node). The normal path follows (settleAfterRemove),
 *     counted moved;
 *   - the row is gone (scripts/erase-participant.js, or the participant's
 *     Leave; the script cannot tell the two apart): counted "gone
 *     meanwhile" (not moved, not failed). The script never removes the
 *     record: after a Leave it is still at its node; after an erasure it may
 *     still be there (the node write put it back) or may already be gone
 *     (the erasure removed it after the write). With --list, each case is
 *     printed as `  gone meanwhile: <session key> <client id>`; the node is
 *     consents/<session key>/<client id> (an organisation session's key is
 *     orgs/<slug>/<code>, so the node is consents/orgs/<slug>/<code>/<client id>).
 *     If that participant was being erased, check that node and, if the
 *     record is still there, remove it by hand: scripts/erase-participant.js
 *     removes it only while it can still find the participant (it resolves
 *     a client id through pool/<cid> or clientMapping/<cid>; once an erasure
 *     has removed both, a second run does not see that record).
 * The exit code stays 0 for "gone meanwhile": the pool copy is gone and the
 * script did not remove any record; what is left is a decision for the
 * operator, not a failed move.
 *
 * A ROW WHOSE ONLY CHILD IS THE COPY (a legacy row: `pool/<cid>` = {consent}).
 * Removing the copy removes the row itself (RTDB keeps no empty node). The
 * script reads the row's keys before the removal; such a row is moved as
 * usual and counted "row had only a consent copy and is now gone" (within
 * moved), never "gone meanwhile", even when the removal is re-run. Such a
 * row was not a participant's waiting-list entry (no name, no `at`).
 *
 * THE COUNTS DESCRIBE THE ROW AS IT WAS READ. The row's keys are read before
 * the removal, so a row that changes in between is counted from that read:
 * a {consent}-only row erased in between counts "row had only a consent
 * copy" (not "gone meanwhile", and --list does not name it), and a row whose
 * other children go before or after the read counts one way or the other.
 * No record is removed in any of these cases; only the counts can be off.
 * The check is a second dry run afterwards: it lists every pool copy still
 * left.
 *
 * A row that is gone when the copy is still being read back (the record
 * this run wrote erased too) fails the read-back: counted failed, and
 * nothing is written again.
 *
 * A check that fails, or a pool copy
 * that changed meanwhile, is counted, left in place, and makes the run exit 1. A
 * run that stops halfway has lost nothing: a record is never removed from
 * the pool row before it is at its node, and the two copies then agree. Run
 * again: a record already at its node is found there, and only the pool copy
 * is removed. A pool copy that is not a record (not an object) is left alone
 * and counted.
 *
 * WHAT IT READS. The session list (shallow), the keys of each session's pool
 * (shallow), and, per row, only `pool/<cid>/consent`, the record at the node
 * and, on --apply, the row's keys (shallow: whether it exists, and whether
 * the copy is its only child); never a name, an answer or anything else in
 * the row, with one exception: a pool copy put back (above) is written by a
 * transaction on the row, which loads that one row into this process (to
 * check it is still a participant's row). Nothing of it is printed or kept.
 * What it prints is counts; `--list` adds the session keys, and the client
 * id of each "gone meanwhile" case. No name or record is printed.
 *
 * WHEN. AFTER the rules of this change are deployed (they refuse a new
 * record in a pool row, so no new pool copy appears behind the script), and
 * after #508's. Readers keep effectiveConsent()'s pool-row fallback until a
 * later change removes it; run this before that change, and again if in
 * doubt: it is safe to repeat. A dry run first.
 *
 * RUN IT WHILE NO SESSION IS IN PROGRESS AND NO ERASURE IS RUNNING
 * (scripts/erase-participant.js). That is the procedure. What happens if one
 * overlaps it anyway:
 *   - A participant who leaves (their row goes) after the script read their
 *     copy: "gone meanwhile"; their record stays at its node, where their
 *     own client also keeps it. Nothing is lost.
 *   - An erasure (it removes the row and the node in one update) that lands
 *     after the script read the copy:
 *       - before the node write: the write puts the record back at its node
 *         (it cannot see the row); counted "gone meanwhile", named by --list,
 *         and the record IS at its node: remove it by hand (above);
 *       - between the node write and the read-back: the read-back finds no
 *         record; counted failed (exit 1); the node and the row are gone;
 *       - between the read-back and the removal: counted "gone meanwhile",
 *         named by --list; the node is already gone;
 *       - after the removal: counted moved; the erasure removed the node.
 *     So for a "gone meanwhile" case, check the node: the record may still be
 *     there, or may already be gone.
 *   - A participant who rejoins while their copy is put back (above) on a
 *     current shell: the old copy goes back next to the newer record at the
 *     node, and effectiveConsent() reads a flag as true only if both say
 *     true, so the old copy's false wins over a newer grant. Readers then see
 *     false: conservative (a refusal, never an invented grant), but it hides
 *     that grant until the copy is moved again.
 *
 * DRY RUN BY DEFAULT — pass --apply to write.
 *
 * USAGE
 *   node scripts/ops/move-pool-consent.js            # counts only
 *   node scripts/ops/move-pool-consent.js --list     # also the session keys
 *   node scripts/ops/move-pool-consent.js --apply    # move the records
 *
 * `--list` prints session codes, and with --apply the client ids of the
 * "gone meanwhile" cases: do not use it anywhere a log is kept.
 * Credentials: GOOGLE_APPLICATION_CREDENTIALS_JSON (a service account) or the
 * application default credentials; FIREBASE_DATABASE_URL overrides the
 * database. FIREBASE_DATABASE_EMULATOR_HOST (+ FIREBASE_DATABASE_EMULATOR_NS)
 * points it at a local emulator instead, and refuses to combine with any of
 * those (scripts/lib/db-target.js); the emulator suite runs it that way.
 *
 * EXIT CODES
 *   0  done (records "gone meanwhile" included: see above), or a dry run,
 *      or nothing to move
 *   1  a read or a write failed, or a record could not be verified at its node
 *      or its pool copy changed meanwhile (that pool copy is kept; what was
 *      moved before stays moved; run again)
 *   2  refused before anything was read: an unknown argument, or the
 *      database target (scripts/lib/db-target.js: an emulator variable set
 *      without the other, a non-loopback emulator host, the emulator
 *      combined with a production credential or URL, or a
 *      FIREBASE_DATABASE_URL that is not a valid https URL; never echoed)
 */

"use strict";

const { isDeepStrictEqual } = require("node:util");
const { effectiveConsent } = require("../../docs/Third_session/PBL_platform/lib.js");
const {
  readSessionLocationsShallow, shallowKeysOf, encodeRestPath, safeLabel,
  makeRestShallowReader, makeRestValueReader,
} = require("../lib/session-trees");
const { dbTarget, describeTarget, adminAppFor } = require("../lib/db-target");

/* The production database; FIREBASE_DATABASE_URL overrides it (db-target.js). */
const DB_URL = "https://canamed-69785-default-rtdb.europe-west1.firebasedatabase.app";

const isMap = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

function parseArgs(argv) {
  const out = { apply: false, list: false, bad: null };
  for (const a of argv) {
    if (a === "--apply") out.apply = true;
    else if (a === "--list") out.list = true;
    else out.bad = a;
  }
  return out;
}

/**
 * What to write at the node for one pool copy. Pure.
 * @returns {{action: "copy"|"merge"|"present"|"skip", record: object|null}}
 *   copy     the node has no record: the pool copy
 *   merge    the node has one: effectiveConsent(poolCopy, record)
 *   present  the node already holds that merge: nothing to write
 *   skip     the pool copy is not a record: left alone
 */
function planMove(poolCopy, record) {
  if (!isMap(poolCopy)) return { action: "skip", record: null };
  if (record === null || record === undefined) return { action: "copy", record: poolCopy };
  const merged = effectiveConsent(poolCopy, record);
  return { action: isDeepStrictEqual(merged, record) ? "present" : "merge", record: merged };
}

/** True when `record` (at the node) already says everything `poolCopy` said. */
function isMovable(poolCopy, record) {
  return isMap(poolCopy) && isMap(record) && isDeepStrictEqual(effectiveConsent(poolCopy, record), record);
}

/* A key RTDB could not hold; never written to. */
const badKey = (k) => /[.#$\[\]\/]/.test(k);

/**
 * Move one record: node first, verified, then the pool copy. Nothing here
 * deletes or empties a consents node (see the header).
 * @returns {Promise<"moved"|"onlyConsent"|"failed"|"gone">}
 *   onlyConsent  moved, from a row whose only child was the copy: removing
 *                the copy removed the row
 */
async function moveOne(deps, poolPath, nodePath, poolCopy) {
  await deps.transaction(nodePath, writeNode(poolCopy));
  const now = await deps.io.value(encodeRestPath(nodePath));
  if (!isMovable(poolCopy, now)) return "failed";
  const rowPath = poolPath.slice(0, -"/consent".length);
  const onlyConsent = isOnlyConsent(await deps.io.shallow(encodeRestPath(rowPath)));
  let seen;
  const remove = removeCopy(poolCopy);
  const res = await deps.transaction(poolPath, (cur) => { seen = cur; return remove(cur); });
  if (!(res && res.committed)) return "failed";
  /* seen === null is also what this run's OWN removal looks like when the SDK
     re-runs it after a lost acknowledgement, so it decides nothing alone.
     "Gone meanwhile" needs the row absent too, and the row not one whose only
     child was the copy (this run's removal took such a row with it). The
     record stays at its node either way. */
  if (!onlyConsent && seen === null && !(await rowExists(deps, rowPath))) return "gone";
  const settled = await settleAfterRemove(deps, poolPath, nodePath, poolCopy);
  if (!settled) return "failed";
  return onlyConsent && !(await rowExists(deps, rowPath)) ? "onlyConsent" : "moved";
}

/* Whether the pool row exists: a shallow read, its keys only (never a value). */
async function rowExists(deps, rowPath) {
  const keys = await deps.io.shallow(encodeRestPath(rowPath));
  return keys !== null && keys !== undefined;
}

/* A shallow read of a row whose only key is `consent`. */
const isOnlyConsent = (keys) => isMap(keys) && Object.keys(keys).length === 1 && "consent" in keys;

/* Merges after the removal, at most. */
const SETTLE_TRIES = 3;

/**
 * The node can change between the read-back above and the removal of the
 * pool copy (the participant's client rewriting its record), and RTDB has no
 * transaction over two paths to close that window. So the node is read again
 * AFTER the removal: if it no longer says everything the removed pool copy
 * said, that copy's flags are merged back into it (a transaction, against
 * what is there then), so a false the pool copy held is not lost. A record
 * that is gone is left gone: it was erased, and no record grants nothing.
 * If the node still cannot be shown to hold it after SETTLE_TRIES merges, the
 * pool copy is put back, by a transaction on the ROW that writes only into a
 * participant's row that is still there (putBack), where readers'
 * effectiveConsent() fallback reads it, and the record counts as failed.
 * Any other row, and a row that is gone, gets nothing back (see the header).
 * A write after the last read here is the participant's own later choice.
 * @returns {Promise<boolean>} true when the node holds what the pool copy said
 */
async function settleAfterRemove(deps, poolPath, nodePath, poolCopy) {
  for (let i = 0; i <= SETTLE_TRIES; i++) {
    const now = await deps.io.value(encodeRestPath(nodePath));
    if (now === null || isMovable(poolCopy, now)) return true;
    if (i === SETTLE_TRIES) break;
    await deps.transaction(nodePath, mergeBack(poolCopy));
  }
  await deps.transaction(poolPath.slice(0, -"/consent".length), putBack(poolCopy));
  return false;
}

/* The update functions of the transactions. The SDK calls each FIRST with
   its cached value, null here (nothing listens on these paths; the reads go
   over REST), and an update that returns undefined then aborts without
   reaching the server. So each answers null with a value: the server refuses
   it when it holds something else and calls again with what it holds, and
   that value is also the right one to write when the server's is null.
   tests/move-pool-consent.test.js runs them that way (fakeDb.transaction). */

/* The node write: null -> the pool copy (a copy); a record -> the merge. */
const writeNode = (poolCopy) => (cur) => planMove(poolCopy, cur).record;

/* The pool copy's removal: null -> null (nothing left to remove); the copy
   that was read -> null; anything else (changed meanwhile) -> abort. */
const removeCopy = (poolCopy) => (cur) => (cur === null || isDeepStrictEqual(cur, poolCopy) ? null : undefined);

/* The merge back: null -> null (an erased record stays erased: null over
   null, never over a record); a record -> the merge; anything else -> abort.
   Like writeNode, it never answers a record with null. */
const mergeBack = (poolCopy) => (cur) => (cur === null ? null : isMap(cur) ? planMove(poolCopy, cur).record : undefined);

/* The put-back, on the ROW, so the check that the row exists and the write
   are one atomic step: null -> null (a row that is gone stays gone, never a
   stub {consent} for an erased or departed participant); a participant's row
   (name and at) with no consent -> that row with the pool copy back in it;
   the row already holding that copy -> kept (a re-run after this commit);
   anything else -> abort. It loads the row into this process; nothing of it
   is printed. */
const putBack = (poolCopy) => (row) => {
  if (row === null) return null;
  const isRow = isMap(row) && typeof row.name === "string" && row.at !== undefined && row.at !== null;
  if (!isRow) return undefined;
  if (row.consent === undefined || row.consent === null) return Object.assign({}, row, { consent: poolCopy });
  return isDeepStrictEqual(row.consent, poolCopy) ? row : undefined;
};

/**
 * The whole run, with every side effect injected (tests use fakes).
 * @param {{apply: boolean, list: boolean}} opts
 * @param {object} deps { locations: () => Promise<loc[]>, io: {shallow, value},
 *   transaction(path, update) -> Promise<{committed, value}>, log }
 */
async function run(opts, deps) {
  const log = deps.log || console.log;
  const locs = await deps.locations();
  const n = { sessions: locs.length, withConsent: 0, copy: 0, merge: 0, present: 0, skipped: 0, moved: 0, failed: 0, gone: 0,
    onlyConsent: 0 };
  for (const loc of locs) {
    const cids = shallowKeysOf(await deps.io.shallow(encodeRestPath(loc.path + "/pool")), "pool");
    let here = 0;
    for (const cid of cids) {
      if (badKey(cid)) { n.skipped++; continue; }
      const poolPath = loc.path + "/pool/" + cid + "/consent";
      const nodePath = loc.consentsPath + "/" + cid;
      const poolCopy = await deps.io.value(encodeRestPath(poolPath));
      if (poolCopy === null || poolCopy === undefined) continue;
      n.withConsent++;
      if (!isMap(poolCopy)) { n.skipped++; continue; }
      here++;
      const plan = planMove(poolCopy, await deps.io.value(encodeRestPath(nodePath)));
      n[plan.action]++;
      if (!opts.apply) continue;
      const result = await moveOne(deps, poolPath, nodePath, poolCopy);
      if (result === "onlyConsent") { n.moved++; n.onlyConsent++; } else n[result]++;
      /* With --list only: the session key and client id, so the operator can
         find the record left at its node. */
      if (result === "gone" && opts.list) log("  gone meanwhile: " + safeLabel(loc, false) + " " + cid);
    }
    if (opts.list && here) log("  " + safeLabel(loc, false) + ": " + here + " record(s) in pool rows");
  }
  log("sessions: " + n.sessions + " (open and closed, both trees)");
  log("pool rows holding a consent record: " + n.withConsent + " (to copy: " + n.copy + ", to merge: " +
    n.merge + ", already at their node: " + n.present + ", left alone: " + n.skipped + ")");
  if (opts.apply) {
    log("moved: " + n.moved + (n.failed ? "; not verified or changed meanwhile, kept in the pool row: " + n.failed : "") +
      (n.onlyConsent ? "; row had only a consent copy and is now gone: " + n.onlyConsent : "") +
      (n.gone ? "; gone meanwhile: " + n.gone + " (their waiting-list row went while this ran; this run removed no " +
        "consent record: check the node, the record may still be there or may already be gone. --list prints each " +
        "session key and client id; the header, A ROW THAT WENT MEANWHILE, says what to do)" : ""));
  } else {
    log("dry run: nothing written. Pass --apply to move them.");
  }
  return n;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.bad) {
    console.error("unknown argument: " + opts.bad + " (expected --apply, --list)");
    process.exit(2);
  }
  let target;
  try { target = dbTarget(process.env, DB_URL); } catch (e) {
    console.error(e.message);
    process.exit(2);
  }
  /* First line: which database this run is against (db-target.js). */
  console.log(describeTarget(target));
  const { getDatabase } = require("firebase-admin/database");
  const app = adminAppFor(target, process.env);
  const db = getDatabase(app);
  /* Over REST, so the pool's keys are listed without reading the rows. */
  const where = { databaseURL: target.databaseURL, emulator: target.emulator, app };
  const io = { shallow: makeRestShallowReader(where), value: makeRestValueReader(where) };
  let out;
  try {
    out = await run(opts, {
      locations: () => readSessionLocationsShallow(where),
      io,
      transaction: (p, update) => db.ref(p).transaction(update)
        .then((r) => ({ committed: r.committed, value: r.snapshot.val() })),
    });
  } catch (e) {
    console.error("failed: " + ((e && e.code) || (e && e.name) || "error"));
    process.exit(1);
  }
  process.exit(out.failed ? 1 : 0);
}

if (require.main === module) main();

module.exports = {
  planMove, isMovable, moveOne, run, parseArgs,
  /* The update functions, for the rerun-after-commit test. */
  updates: { writeNode, removeCopy, mergeBack, putBack },
};
