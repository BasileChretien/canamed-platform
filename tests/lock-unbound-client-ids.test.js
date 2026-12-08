/* tests/lock-unbound-client-ids.test.js
 *
 * scripts/ops/lock-unbound-client-ids.js — review of #508, round 3, finding 8.
 * A client id with records (tests, survey, answers) but no clientMapping and
 * no pool row, in an open session, could be claimed by any member under the
 * #508 rules and its records read. The rules cannot tell it from a new id, so
 * this script locks such ids in the data, before the rules deploy. The rules
 * side (the locked value refuses the claim and every owner read) is in
 * tests-e2e/emulator/session-read-scope.spec.js.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert");

const { planLocks, answerCids, run, parseArgs } = require("../scripts/ops/lock-unbound-client-ids");
const { LOCKED_CLIENT_MAPPING, isLockedMapping } = require("../scripts/lib/locked-mapping");
const { resolveIdentity, seedAccounts, seedConflict, planSessionErasure } = require("../scripts/lib/erasure");
const inclusion = require("../scripts/lib/research-inclusion");

test("the reserved value is longer than any Firebase uid (128 characters at most)", () => {
  assert.ok(LOCKED_CLIENT_MAPPING.length > 128, String(LOCKED_CLIENT_MAPPING.length));
  assert.ok(isLockedMapping(LOCKED_CLIENT_MAPPING));
  assert.ok(!isLockedMapping("uid123"));
});

test("planLocks: every id with records or a pool row and no mapping", () => {
  const s = {
    clientMapping: { cMapped: "u1" },
    poolKeys: ["cPooled"],
    rooms: {
      "Room 1": {
        testKeys: ["cMapped", "cTestOnly", "cPooled"],
        surveyKeys: ["cSurveyOnly"],
        answers: {
          sections: { 1: { e1: { cid: "cAnswer", text: "t" }, e2: { cid: "cMapped" } } },
          moduleA: { e3: { cid: "cLegacyA" } },
          moduleBranched: { e4: { cid: "cBranched" } },
        },
      },
      "Room 2": { testKeys: [], surveyKeys: ["cTestOnly"], answers: null },
    },
  };
  assert.deepStrictEqual(planLocks(s), ["cAnswer", "cBranched", "cLegacyA", "cPooled", "cSurveyOnly", "cTestOnly"]);
});

/* Review of #508, final head: a pool row blocks a claim only while it is
   there. An unmapped cid WITH a row was skipped, so once the row went (Leave,
   or the facilitator's Remove) any member could claim it and read its test
   and survey. It is locked now, with or without records. */
test("planLocks: an unmapped id is locked even when it still has a pool row", () => {
  assert.deepStrictEqual(planLocks({ clientMapping: { a: "u" }, poolKeys: ["a", "b", "rowOnly"],
    rooms: { r: { testKeys: ["a", "b"], surveyKeys: [], answers: {} } } }), ["b", "rowOnly"]);
});

test("planLocks: the retired end-poll's keys count as records", () => {
  /* The poll is a child of the SESSION (`<session>/poll/<cid>`), not of a room. */
  assert.deepStrictEqual(planLocks({ clientMapping: {}, poolKeys: [], pollKeys: ["X"],
    rooms: { r: { testKeys: [], surveyKeys: [], answers: null } } }), ["X"]);
});

test("planLocks: nothing to lock when every id is bound", () => {
  assert.deepStrictEqual(planLocks({ clientMapping: { a: "u", b: "v" }, poolKeys: ["b"], pollKeys: ["a"],
    rooms: { r: { testKeys: ["a", "b"], surveyKeys: [], answers: {} } } }), []);
});

test("answerCids reads the slot buckets and the three legacy buckets", () => {
  assert.deepStrictEqual([...answerCids({ sections: { 2: { x: { cid: "a" } } }, moduleB: { y: { cid: "b" } } })].sort(), ["a", "b"]);
});

/* A fake database: open/closed sessions in both trees, REST-shaped reads. */
function fakeIo(tree) {
  const at = (p) => decodeURIComponent(p).split("/").reduce((n, k) => (n && typeof n === "object" ? n[k] : undefined), tree);
  return {
    shallow: async (p) => { const v = at(p); return v && typeof v === "object" ? Object.fromEntries(Object.keys(v).map((k) => [k, true])) : (v === undefined ? null : v); },
    value: async (p) => { const v = at(p); return v === undefined ? null : v; },
  };
}

const TREE = {
  sessions: {
    open1: { clientMapping: { cA: "uA" }, pool: { cA: {}, cRow: {} }, poll: { cP: {} },
      rooms: { "Room 1": { tests: { cA: {}, cX: {} }, survey: { cY: {} } } } },
    shut1: { closed: { at: 1 }, rooms: { "Room 1": { tests: { cZ: {} } } } },
  },
  orgs: { org1: { sessions: { open2: { poll: { cQ: {} }, rooms: { "Room 1": { answers: { sections: { 1: { e: { cid: "cW" } } } } } } } } } },
};
const LOCS = [
  { key: "open1", path: "sessions/open1", orgSlug: null },
  { key: "shut1", path: "sessions/shut1", orgSlug: null },
  { key: "orgs/org1/open2", path: "orgs/org1/sessions/open2", orgSlug: "org1" },
];

test("dry run: counts what it would lock, in both trees, skips closed sessions, writes nothing", async () => {
  const locks = [];
  const lines = [];
  const out = await run({ apply: false }, {
    locations: async () => LOCS, io: fakeIo(TREE),
    lock: async (loc, cid) => { locks.push(loc.key + ":" + cid); return true; }, log: (l) => lines.push(l),
  });
  assert.deepStrictEqual(out, { open: 2, closed: 1, toLock: 6, locked: 0, already: 0 });
  assert.deepStrictEqual(locks, []);
  assert.ok(lines.some((l) => /dry run: nothing written/.test(l)));
  assert.ok(!lines.some((l) => /open1|open2/.test(l)), "no session code is printed without --list");
});

test("--apply: one lock per unbound id; an id bound meanwhile is left alone", async () => {
  const locks = [];
  const out = await run({ apply: true }, {
    locations: async () => LOCS, io: fakeIo(TREE),
    lock: async (loc, cid) => { locks.push(loc.key + ":" + cid); return cid !== "cY"; }, log: () => {},
  });
  assert.deepStrictEqual(locks.sort(), ["open1:cP", "open1:cRow", "open1:cX", "open1:cY", "orgs/org1/open2:cQ", "orgs/org1/open2:cW"]);
  assert.strictEqual(out.locked, 5);
  assert.strictEqual(out.already, 1);
});

/* The script and its fixture once shared a wrong path (the poll, read under
   each room). This reads the RULES: every per-participant node of a session
   whose read is the owner's (`clientMapping/<cid> == auth.uid`) must be one the
   script lists keys from. A new such node fails here until readSession() and
   planLocks() cover it. */
test("the rules' owner-only nodes are exactly the ones the script reads, in both trees", () => {
  const rules = require("../docs/Third_session/PBL_platform/database.rules.json").rules;
  const ownerRead = /child\('clientMapping'\)\.child\(\$\w+\)\.val\(\) == auth\.uid/;
  const walk = (node, path, out) => {
    for (const k of Object.keys(node)) {
      const c = node[k];
      if (k[0] === "." || !c || typeof c !== "object") continue;
      if (k[0] === "$" && typeof c[".read"] === "string" && ownerRead.test(c[".read"])) out.push(path.concat(k).join("/"));
      walk(c, path.concat(k), out);
    }
    return out;
  };
  const READ_BY_SCRIPT = ["poll/$cid", "rooms/$roomId/survey/$cid", "rooms/$roomId/tests/$cid"];
  for (const [name, t] of [["sessions", rules.sessions.$sessionId], ["orgs", rules.orgs.$orgSlug.sessions.$sessionId]]) {
    assert.deepStrictEqual(walk(t, [], []).sort(), READ_BY_SCRIPT, name);
  }
  const src = require("node:fs").readFileSync(require.resolve("../scripts/ops/lock-unbound-client-ids"), "utf8");
  for (const read of ['p("/poll")', 'rp("/tests")', 'rp("/survey")']) assert.ok(src.includes(read), read);
});

test("review of #512, round 5 — the lock is idempotent when the SDK re-runs it after its commit", () => {
  /* A commit whose acknowledgement is lost is re-run with the committed
     value: the lock must keep it (and count it locked), not abort. */
  const { lockUpdate } = require("../scripts/ops/lock-unbound-client-ids");
  assert.strictEqual(lockUpdate(null), LOCKED_CLIENT_MAPPING);
  assert.strictEqual(lockUpdate(lockUpdate(null)), LOCKED_CLIENT_MAPPING, "the rerun aborts on its own lock");
  assert.strictEqual(lockUpdate("uReal"), undefined, "the lock must abort on a real binding, leaving it as it is");
  const src = require("node:fs").readFileSync(require.resolve("../scripts/ops/lock-unbound-client-ids"), "utf8");
  assert.match(src, /\.transaction\(lockUpdate\)/, "main() does not use lockUpdate");
});

test("review of #512, round 6 — the summary does not claim every lock as this run's own", async () => {
  /* lockUpdate keeps a lock it finds (its own commit re-run, or another run's
     lock meanwhile: the two look the same), so the count says both. */
  const lines = [];
  await run({ apply: true }, {
    locations: async () => LOCS, io: fakeIo(TREE), lock: async (loc, cid) => cid !== "cY", log: (l) => lines.push(l),
  });
  const summary = lines.find((l) => /^locked: /.test(l)) || "";
  assert.match(summary, /^locked: 5 \(by this run, or already locked by another run meanwhile\); bound meanwhile, left alone: 1$/, summary);
});

test("arguments: --apply and --list only", () => {
  assert.deepStrictEqual(parseArgs(["--apply"]), { apply: true, list: false, bad: null });
  assert.strictEqual(parseArgs(["--force"]).bad, "--force");
});

test("erasure: a locked id is nobody's, and two locked ids are not one person", () => {
  const session = { clientMapping: { c1: LOCKED_CLIENT_MAPPING, c2: LOCKED_CLIENT_MAPPING, c3: "uReal" } };
  const id = resolveIdentity(session, { clientId: "c1" });
  assert.strictEqual(id.uid, null);
  assert.deepStrictEqual(id.clientIds, ["c1"], "c2 is not swept in as the same person");
});

test("research inclusion: a locked id is not bound to an account", () => {
  const sess = { purpose: "research", pool: { c1: { consent: { research: true } } }, clientMapping: { c1: LOCKED_CLIENT_MAPPING } };
  const fn = inclusion.sessionHasConsent;
  assert.strictEqual(typeof fn, "function");
  assert.strictEqual(fn(sess), false);
});

/* The erasure code that came to main after the lock (#518, #519) reads a
   client id's binding in three more places. A locked id is nobody's there
   too: its reserved value is not "another account". */
test("erasure: a locked id is bound to nobody for the seed check, and never makes two seeds conflict", () => {
  const session = { clientMapping: { cL: LOCKED_CLIENT_MAPPING, cA: "uA" }, pool: { cL: { name: "Left mid-join" } } };
  assert.strictEqual(seedAccounts(session, { clientId: "cL" }).clientId, null);
  assert.deepStrictEqual(seedConflict(session, { uid: "uA", clientId: "cL" }), [],
    "--uid beside a locked --client-id was refused as two accounts");
  /* The claim of its waiting-list row is still read, as for any unbound id. */
  session.stableIdMapping = { sB: "uB" };
  session.pool.cL.stableId = "sB";
  const claimed = seedAccounts(session, { clientId: "cL" });
  assert.strictEqual(claimed.clientId, "uB");
  assert.strictEqual(claimed.claimed, true);
});

test("erasure: a deleted-answer record under a locked id is nobody's that can be shown — reported, never deleted, never passed over as a participant's", () => {
  const session = () => ({
    clientMapping: { cL: LOCKED_CLIENT_MAPPING, cA: "uA" },
    pool: { cL: { name: "Left mid-join" }, cA: { name: "Ann" } },
    roomOf: { uA: { room: "r1" } },
    rooms: { r1: {
      answers: { moduleA: { e1: { cid: "cA", text: "Ann's" } } },
      answersDeleted: { d1: { cid: "cL", by: "Left mid-join", module: "moduleA", text: "whose?", at: 1 } },
    } },
  });
  /* Erasing Ann, who was in the room: the record under the locked id may hold
     her words (only a facilitator can have written an unbound id there). */
  const forAnn = planSessionErasure(session(), resolveIdentity(session(), { uid: "uA" }));
  assert.ok(forAnn.ambiguous.some((a) => a.path === "rooms/r1/answersDeleted/d1"), JSON.stringify(forAnn.ambiguous));
  assert.ok(!forAnn.deletes.includes("rooms/r1/answersDeleted/d1"));
  /* Erasing by the locked id itself: not bound to any account, so kept and said. */
  const byId = planSessionErasure(session(), resolveIdentity(session(), { clientId: "cL" }));
  assert.ok(!byId.deletes.includes("rooms/r1/answersDeleted/d1"));
  assert.match((byId.ambiguous.find((a) => a.path === "rooms/r1/answersDeleted/d1") || {}).reason || "",
    /not bound to the account being erased/);
  assert.ok(byId.deletes.includes("pool/cL"));
});

/* #520: a typed id of a purged-session record that the snapshot binds to
   nobody waits for the operator's word. A LOCKED id is such an id: it must
   not be read as "bound to a different account" and restored without asking. */
test("restore: a typed id that is locked in the snapshot is asked about, not taken for another account's", () => {
  const { applySuppression } = require("../scripts/lib/suppression");
  const payload = { sessions: { "GONE-1": {
    clientMapping: { cL: LOCKED_CLIENT_MAPPING, cA: "uA" },
    pool: { cL: { name: "Left mid-join" }, cA: { name: "Ann" } },
  } } };
  const rec = { locationKey: "GONE-1", uid: "uA", clientIds: ["cL"], stableIds: [], at: "t",
                reason: "erasure request", requestAt: 0, sessionPurged: true };
  const asked = applySuppression(payload, [rec]).applied[0];
  assert.deepStrictEqual(asked.notUsed, []);
  assert.deepStrictEqual(asked.undecided.map((u) => u.id), ["cL"]);
  assert.ok(asked.undecided[0].paths.includes("pool/cL"));
  const used = applySuppression(payload, [rec], { typedIds: { theirs: ["cL"] } });
  assert.deepStrictEqual(Object.keys(used.payload.sessions["GONE-1"].pool), []);
});

/* Review of #508 at 98c27eb. The lock was cleared AFTER the stable-id
   fallback had been skipped (the locked value is truthy), so a stable id
   given beside a locked client id resolved nobody and the account's other
   ids stayed. */
test("erasure: a stable id given beside a locked client id still resolves the account", () => {
  const session = { clientMapping: { c1: LOCKED_CLIENT_MAPPING, c2: "u1" }, stableIdMapping: { s1: "u1" },
                    pool: { c1: { name: "A" }, c2: { name: "A" } } };
  const id = resolveIdentity(session, { clientId: "c1", stableId: "s1" });
  assert.strictEqual(id.uid, "u1");
  assert.deepStrictEqual(id.clientIds, ["c1", "c2"]);
  assert.deepStrictEqual(id.stableIds, ["s1"]);
});
