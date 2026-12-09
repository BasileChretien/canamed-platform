#!/usr/bin/env node
/* Lock the client ids that hold a participant's test, survey or answers but
 * were never bound to an account. Run by hand, once, BEFORE the session-read
 * rules (#508) are deployed; not scheduled.
 *
 * WHY. Under #508 a participant's `rooms/<r>/tests/<cid>`,
 * `rooms/<r>/survey/<cid>` and the session's `poll/<cid>` are readable by the
 * account that `clientMapping/<cid>` names. A mapping can be claimed by any
 * member while it is empty and the cid has no pool row. A join on an older
 * shell whose binding failed leaves records under a cid with no mapping; once
 * its pool row is gone, any member of the still-open session could claim the
 * cid, and then read them. The rules cannot see the difference between such a
 * cid and a new one; this script closes the gap in the data.
 *
 * WHAT IT DOES. For every OPEN session (no `closed`) in both trees, it lists
 * the client ids that appear as a key under `pool`, `rooms/<r>/tests`,
 * `rooms/<r>/survey` or the session's `poll`, or as the `cid` of an answer entry
 * (`rooms/<r>/answers/sections/<slot>/<entry>`, and the legacy
 * `answers/moduleA|moduleB|moduleBranched/<entry>`), and that have no
 * `clientMapping` row. A cid that still has a pool row is locked too: the row
 * blocks a claim only while it is there, and under #508 a facilitator can
 * remove a row only once its cid has a mapping (a lock counts), so the lock
 * is also what lets a facilitator remove such a leftover row.
 * With --apply it writes, for each, `clientMapping/<cid>` = the reserved value
 * in scripts/lib/locked-mapping.js, through a transaction that writes only
 * where the mapping is still empty. That value is longer than any Firebase uid,
 * so the owner read is refused for every account, and the mapping now exists,
 * so no one can claim the cid. Facilitators keep reading the records through
 * the session grant.
 *
 * WHAT IT READS. The session list (shallow), and per open session: `closed`,
 * the `clientMapping` table, the keys of `pool` and `poll`, the keys of each room's
 * `tests` and `survey` (shallow), and each room's `answers` (the entries'
 * `cid` is inside the entry, so these are read whole). No answer text is
 * logged or kept.
 *
 * WHEN. Run it while no session is in progress. A participant who is in a
 * session on an older shell and whose id is not bound yet would be locked out
 * of that id (they would have to reload and join again).
 * Run it as close to the rules deploy as possible, and again after it: it is
 * safe to repeat. An unbound row made after the last run cannot be removed by
 * the facilitator (the dashboard says the database refused it) until a run
 * has locked its id.
 *
 * DRY RUN BY DEFAULT — pass --apply to write.
 *
 * USAGE
 *   node scripts/ops/lock-unbound-client-ids.js            # counts only
 *   node scripts/ops/lock-unbound-client-ids.js --list     # also the session keys
 *   node scripts/ops/lock-unbound-client-ids.js --apply    # write the locks
 *
 * `--list` prints session codes: do not use it anywhere a log is kept.
 * FIREBASE_DATABASE_EMULATOR_HOST (+ FIREBASE_DATABASE_EMULATOR_NS) points it
 * at a local emulator instead of production, and refuses to combine with a
 * production credential or URL (scripts/lib/db-target.js); the emulator
 * suite runs it that way (tests-e2e/emulator/ops-scripts-real-sdk.spec.js).
 *
 * EXIT CODES
 *   0  done, or a dry run, or nothing to lock
 *   1  a read or a write failed (what was written before it stays written:
 *      each lock is its own transaction, and a lock is never wrong to keep)
 *   2  refused before anything was read: an unknown argument, or the
 *      database target (scripts/lib/db-target.js: an emulator variable set
 *      without the other, a non-loopback emulator host, the emulator
 *      combined with a production credential or URL, or a
 *      FIREBASE_DATABASE_URL that is not a valid https URL; never echoed)
 */

"use strict";

const { LOCKED_CLIENT_MAPPING } = require("../lib/locked-mapping");

/* The lock's update: an empty mapping -> the lock; the lock itself -> kept
   (the SDK re-runs an update after a commit whose acknowledgement was lost,
   with the committed value; a lock another run wrote meanwhile looks the
   same, so both are counted locked and the summary says so);
   anything else (bound meanwhile) -> abort. The SDK calls it first with its
   cached null, which reaches the server. */
const lockUpdate = (cur) => (cur === null || cur === LOCKED_CLIENT_MAPPING ? LOCKED_CLIENT_MAPPING : undefined);
const {
  readSessionLocationsShallow, shallowKeysOf, encodeRestPath, safeLabel,
  makeRestShallowReader, makeRestValueReader,
} = require("../lib/session-trees");
const { dbTarget, describeTarget, adminAppFor } = require("../lib/db-target");

/* The production database; FIREBASE_DATABASE_URL overrides it (db-target.js). */
const DB_URL = "https://canamed-69785-default-rtdb.europe-west1.firebasedatabase.app";

const isMap = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const ANSWER_BUCKETS = ["moduleA", "moduleB", "moduleBranched"];

function parseArgs(argv) {
  const out = { apply: false, list: false, bad: null };
  for (const a of argv) {
    if (a === "--apply") out.apply = true;
    else if (a === "--list") out.list = true;
    else out.bad = a;
  }
  return out;
}

/** The cids an answers subtree attributes entries to. */
function answerCids(answers) {
  const out = new Set();
  const take = (bucket) => {
    if (!isMap(bucket)) return;
    for (const e of Object.values(bucket)) if (isMap(e) && typeof e.cid === "string" && e.cid) out.add(e.cid);
  };
  if (!isMap(answers)) return out;
  if (isMap(answers.sections)) for (const slot of Object.values(answers.sections)) take(slot);
  for (const b of ANSWER_BUCKETS) take(answers[b]);
  return out;
}

/**
 * The client ids to lock in one session. Pure.
 * @param {{clientMapping: object|null, poolKeys: string[], pollKeys: string[],
 *          rooms: Object<string, {testKeys: string[], surveyKeys: string[], answers: object|null}>}} s
 * @returns {string[]} sorted
 */
function planLocks(s) {
  const mapped = isMap(s.clientMapping) ? s.clientMapping : {};
  /* A pool row protects its cid only while the row is there (Leave removes
     it), so a rowed cid is locked like any other. */
  const seen = new Set(s.poolKeys || []);
  for (const k of s.pollKeys || []) seen.add(k);   // <session>/poll/<cid>, not per room
  for (const r of Object.values(s.rooms || {})) {
    for (const k of r.testKeys || []) seen.add(k);
    for (const k of r.surveyKeys || []) seen.add(k);
    for (const c of answerCids(r.answers)) seen.add(c);
  }
  return [...seen]
    .filter((cid) => !Object.prototype.hasOwnProperty.call(mapped, cid))
    .filter((cid) => !/[.#$\[\]\/]/.test(cid))
    .sort();
}

/**
 * Read what planLocks() needs for one session, or null for a closed one.
 * `io.shallow(path)` -> REST shallow body; `io.value(path)` -> value.
 */
async function readSession(io, loc) {
  const p = (rest) => encodeRestPath(loc.path + rest);
  if ((await io.value(p("/closed"))) != null) return null;
  const clientMapping = await io.value(p("/clientMapping"));
  const poolKeys = shallowKeysOf(await io.shallow(p("/pool")), "pool");
  const pollKeys = shallowKeysOf(await io.shallow(p("/poll")), "poll");
  const rooms = {};
  for (const room of shallowKeysOf(await io.shallow(p("/rooms")), "rooms")) {
    const rp = (rest) => encodeRestPath(loc.path + "/rooms/" + room + rest);
    rooms[room] = {
      testKeys: shallowKeysOf(await io.shallow(rp("/tests")), "tests"),
      surveyKeys: shallowKeysOf(await io.shallow(rp("/survey")), "survey"),
      answers: await io.value(rp("/answers")),
    };
  }
  return { clientMapping, poolKeys, pollKeys, rooms };
}

/**
 * The whole run, with every side effect injected (tests use fakes).
 * @param {object} deps { locations: () => Promise<loc[]>, io, lock(loc, cid) -> Promise<boolean>, log }
 */
async function run(opts, deps) {
  const log = deps.log || console.log;
  const locs = await deps.locations();
  let open = 0, closed = 0, toLock = 0, locked = 0, already = 0;
  for (const loc of locs) {
    const s = await readSession(deps.io, loc);
    if (!s) { closed++; continue; }
    open++;
    const cids = planLocks(s);
    if (!cids.length) continue;
    toLock += cids.length;
    if (opts.list) log("  " + safeLabel(loc, false) + ": " + cids.length + " unbound client id(s)");
    if (!opts.apply) continue;
    for (const cid of cids) {
      if (await deps.lock(loc, cid)) locked++; else already++;
    }
  }
  log("sessions: " + locs.length + " (" + open + " open, " + closed + " closed, skipped)");
  log("unbound client ids (records or a waiting-list row) in open sessions: " + toLock);
  /* lockUpdate keeps a lock it finds: its own commit re-run after a lost
     acknowledgement, or another run's lock meanwhile, which look the same. */
  if (opts.apply) {
    log("locked: " + locked + " (by this run, or already locked by another run meanwhile)" +
      (already ? "; bound meanwhile, left alone: " + already : ""));
  } else log("dry run: nothing written. Pass --apply to lock them.");
  return { open, closed, toLock, locked, already };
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
  /* Over REST, so the keys of tests/ and survey/ are listed without reading
     their content (the Admin SDK has no shallow read). */
  const where = { databaseURL: target.databaseURL, emulator: target.emulator, app };
  const io = { shallow: makeRestShallowReader(where), value: makeRestValueReader(where) };
  try {
    await run(opts, {
      locations: () => readSessionLocationsShallow(where),
      io,
      lock: (loc, cid) => db.ref(loc.path + "/clientMapping/" + cid)
        .transaction(lockUpdate)
        .then((r) => r.committed),
    });
  } catch (e) {
    console.error("failed: " + ((e && e.code) || (e && e.name) || "error"));
    process.exit(1);
  }
  process.exit(0);
}

if (require.main === module) main();

module.exports = { planLocks, answerCids, readSession, run, parseArgs, lockUpdate };
