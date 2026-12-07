#!/usr/bin/env node
/* Move the consent records still held in pool rows to their private node.
 * Phase 2 of moving the consent record out of the pool row. Run by hand;
 * never run automatically (no workflow calls it).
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
 * false is never lost; a record erased after the node write stays erased
 * (settleAfterRemove(); if that cannot be shown after 3 merges, the pool copy
 * is put back, only into the participant's row if it is still there, and
 * counted as failed). Every transaction's update answers the SDK's first
 * call, made with the cached value (null), with a value rather than an
 * abort, so it reaches the server (see writeNode and the functions after it).
 *
 * A ROW THAT WENT MEANWHILE. If the removal finds the pool copy already gone
 * (its row was removed after the copy was read: scripts/erase-participant.js,
 * or the participant's Leave; the script cannot tell the two apart), the
 * record is counted "gone meanwhile" (not moved, not failed), and:
 *   - the node was EMPTY when this run wrote it: the record this run wrote
 *     is taken back, by a compare-and-delete that removes it only while it
 *     is still exactly what was written (takeBack). An erasure that landed
 *     before the node write is therefore not undone, and a participant who
 *     left keeps no record they never had at the node: the copy vanishing
 *     means its owner or an operator removed it, so not recreating a record
 *     is preferred over keeping one;
 *   - the node held a record BEFORE this run wrote it (a merge or nothing to
 *     write): it is never removed. The merge may have lowered a flag in it;
 *     it never raised one;
 *   - the node changed after this run wrote it (not this run's any more):
 *     left as it is.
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
 * (shallow), and, per row, only `pool/<cid>/consent` and the record at the
 * node; never a name, an answer or anything else in the row, with one
 * exception: a pool copy put back (above) is written by a transaction on the
 * row, which loads that one row into this process (to check it is still a
 * participant's row). Nothing of it is printed or kept. What it prints
 * is counts; `--list` adds the session keys. No client id, name or record is
 * printed.
 *
 * WHEN. AFTER the rules of this change are deployed (they refuse a new
 * record in a pool row, so no new pool copy appears behind the script), and
 * after #508's. Readers keep effectiveConsent()'s pool-row fallback until a
 * later change removes it; run this before that change, and again if in
 * doubt: it is safe to repeat. A dry run first.
 *
 * RUN IT WHILE NO SESSION IS IN PROGRESS AND NO ERASURE IS RUNNING
 * (scripts/erase-participant.js). That is the procedure; what the script
 * does when one overlaps it anyway:
 *   - An erasure (or a Leave) between this script's read of the pool copy
 *     and the removal of that copy: handled as "a row that went meanwhile"
 *     above. For the few milliseconds between the node write and the
 *     compare-and-delete that takes it back, the erased participant's record
 *     is at its node again; the run ends with it gone. The compare-and-delete
 *     leaves it if the participant's own client rewrote it in that time.
 *   - The put-back (above) into a row whose owner has since rejoined on a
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
 * `--list` prints session codes: do not use it anywhere a log is kept.
 * Credentials: GOOGLE_APPLICATION_CREDENTIALS_JSON (a service account) or the
 * application default credentials; FIREBASE_DATABASE_URL overrides the
 * database. FIREBASE_DATABASE_EMULATOR_HOST (+ FIREBASE_DATABASE_EMULATOR_NS)
 * points it at a local emulator instead, and refuses to combine with any of
 * those (scripts/lib/db-target.js); the emulator suite runs it that way.
 *
 * EXIT CODES
 *   0  done (records "gone meanwhile" included), or a dry run, or nothing
 *      to move
 *   1  a read or a write failed, or a record could not be verified at its node
 *      or its pool copy changed meanwhile (that pool copy is kept; what was
 *      moved before stays moved; run again)
 *   2  refused before anything was read: an unknown argument, or the
 *      database target (scripts/lib/db-target.js: an emulator variable set
 *      without the other, a non-loopback emulator host, or the emulator
 *      combined with a production credential or URL)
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
 * Move one record: node first, verified, then the pool copy.
 * @returns {Promise<boolean>} true when the pool copy is gone
 */
async function moveOne(deps, poolPath, nodePath, poolCopy) {
  /* What each transaction saw when it committed: the SDK calls the update
     once per attempt, and the last call is the one that committed. */
  let before;
  const write = writeNode(poolCopy);
  const wrote = await deps.transaction(nodePath, (cur) => { before = cur; return write(cur); });
  const now = await deps.io.value(encodeRestPath(nodePath));
  if (!isMovable(poolCopy, now)) return "failed";
  let seen;
  const remove = removeCopy(poolCopy);
  const res = await deps.transaction(poolPath, (cur) => { seen = cur; return remove(cur); });
  if (!(res && res.committed)) return "failed";
  if (seen === null) {
    /* The pool copy was gone before this run removed it: its row was removed
       (an erasure, or the participant's Leave) after the copy was read. */
    if (before === null && wrote && wrote.committed) await deps.transaction(nodePath, takeBack(wrote.value));
    return "gone";
  }
  return (await settleAfterRemove(deps, poolPath, nodePath, poolCopy)) ? "moved" : "failed";
}

/* Merges after the removal, at most. */
const SETTLE_TRIES = 3;

/**
 * The node can change between the read-back above and the removal of the
 * pool copy (the participant's client rewriting its record), and RTDB has no
 * transaction over two paths to close that window. So the node is read again
 * AFTER the removal: if it no longer says everything the removed pool copy
 * said, that copy's flags are merged back into it (a transaction, against
 * what is there then), so a false the pool copy held is never lost. A record
 * that is gone is left gone: it was erased, and no record grants nothing.
 * If the node still cannot be shown to hold it after SETTLE_TRIES merges, the
 * pool copy is put back, by a transaction on the ROW that writes only into a
 * participant's row that is still there (putBack), where readers'
 * effectiveConsent() fallback reads it, and the record counts as failed.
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

/* The merge back: null -> null (an erased record stays erased); a record ->
   the merge; anything else -> abort. */
const mergeBack = (poolCopy) => (cur) => (cur === null ? null : isMap(cur) ? planMove(poolCopy, cur).record : undefined);

/* Taking back a record this run wrote into an empty node, once its pool copy
   turned out to be gone: null -> null (already gone); exactly what was
   written -> null; anything else (changed since: not this run's any more)
   -> abort. */
const takeBack = (written) => (cur) => (cur === null || isDeepStrictEqual(cur, written) ? null : undefined);

/* The put-back, on the ROW, so the check that the row exists and the write
   are one atomic step: null -> null (a row that is gone stays gone, never a
   stub {consent} for an erased or departed participant); a participant's row
   (name and at) with no consent -> that row with the pool copy back in it;
   anything else -> abort. It loads the row into this process; nothing of it
   is printed. */
const putBack = (poolCopy) => (row) => {
  if (row === null) return null;
  const isRow = isMap(row) && typeof row.name === "string" && row.at !== undefined && row.at !== null;
  return isRow && (row.consent === undefined || row.consent === null)
    ? Object.assign({}, row, { consent: poolCopy }) : undefined;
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
  const n = { sessions: locs.length, withConsent: 0, copy: 0, merge: 0, present: 0, skipped: 0, moved: 0, failed: 0, gone: 0 };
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
      n[await moveOne(deps, poolPath, nodePath, poolCopy)]++;
    }
    if (opts.list && here) log("  " + safeLabel(loc, false) + ": " + here + " record(s) in pool rows");
  }
  log("sessions: " + n.sessions + " (open and closed, both trees)");
  log("pool rows holding a consent record: " + n.withConsent + " (to copy: " + n.copy + ", to merge: " +
    n.merge + ", already at their node: " + n.present + ", left alone: " + n.skipped + ")");
  if (opts.apply) {
    log("moved: " + n.moved + (n.failed ? "; not verified or changed meanwhile, kept in the pool row: " + n.failed : "") +
      (n.gone ? "; gone meanwhile: " + n.gone + " (the row was removed after its copy was read; no record left at its node by this run)" : ""));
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

module.exports = { planMove, isMovable, moveOne, run, parseArgs };
