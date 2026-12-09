/* tests/move-pool-consent.test.js
 *
 * scripts/ops/move-pool-consent.js — phase 2 of moving the consent record out
 * of the pool row. The rules now refuse a new record in a pool row
 * (tests/consent-record.test.js, section 7); this script moves the records
 * sessions from before shell v208 still hold there to consents/<code>/<cid>.
 *
 * What is pinned here, with an in-memory database:
 *   - the plan for one record: copied when the node has none, merged as
 *     effectiveConsent() would read the two when it has one, left alone when
 *     the pool copy is not a record;
 *   - the order of a move: the private record is written first, read back and
 *     checked to hold everything the pool copy said, and only then is the pool
 *     copy removed; a check that fails, or a write that throws, leaves the
 *     pool copy where it is;
 *   - the node read once more after the removal (review fix 2): a node that
 *     changed meanwhile gets the removed copy's flags merged back, so a false
 *     is not lost; an erased node stays erased; a node that keeps changing
 *     gets a bounded number of merges, then the pool copy back and a failed
 *     count; the put-back is one transaction on the row, so a row that went
 *     (or is no longer a participant's row) is never recreated as a stub;
 *   - transactions run as the Firebase SDK runs them (fakeDb.transaction):
 *     first with the cached value, null, where undefined aborts locally; none
 *     of the script's transactions aborts there;
 *   - a run that stops halfway loses nothing, and a second run finishes it;
 *     a third finds nothing to do;
 *   - every session in both trees, open AND closed; a dry run writes nothing;
 *     no participant data is printed, and session keys only with --list.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const { planMove, isMovable, run, parseArgs, updates: moveUpdates } = require("../scripts/ops/move-pool-consent");
const { effectiveConsent } = require("../docs/Third_session/PBL_platform/lib.js");

const YES = { workshop: true, research: true, transcript: true, verification: true, version: "PIS-v13-2026-12", at: 100 };
const NO = { workshop: true, research: false, transcript: false, verification: true, version: "PIS-v13-2026-12", at: 200 };
const OLD_YES = { workshop: true, research: true, version: "PIS-v12-2026-10", at: 50 };
const clone = (v) => JSON.parse(JSON.stringify(v));

// ======================================================== 1. the plan

test("planMove: no record at the node — the pool copy is copied as it is", () => {
  assert.deepStrictEqual(planMove(YES, null), { action: "copy", record: YES });
  assert.deepStrictEqual(planMove(OLD_YES, undefined), { action: "copy", record: OLD_YES });
});

test("planMove: a record at the node — the merge effectiveConsent() gives (true only if true in both)", () => {
  const p = planMove(NO, YES);
  assert.strictEqual(p.action, "merge");
  assert.deepStrictEqual(p.record, effectiveConsent(NO, YES));
  assert.strictEqual(p.record.research, false, "the pool copy's refusal stands");
  assert.strictEqual(p.record.transcript, false);
  assert.strictEqual(p.record.at, YES.at, "the date is the node's");
  /* A flag only one copy has is that copy's. */
  const q = planMove(OLD_YES, { workshop: true, research: true, verification: true, version: "PIS-v13-2026-12", at: 300 });
  assert.strictEqual(q.record.verification, true);
  assert.strictEqual(q.record.version, "PIS-v13-2026-12", "version and date are the node's");
  /* Either direction: a refusal at the node stands too (nothing to write). */
  assert.strictEqual(planMove(YES, NO).record.research, false);
});

test("planMove: the node already holds the merge — nothing to write, only the pool copy to remove", () => {
  const merged = effectiveConsent(YES, NO);
  assert.deepStrictEqual(planMove(YES, merged), { action: "present", record: merged });
  assert.deepStrictEqual(planMove(NO, NO), { action: "present", record: NO });
});

test("planMove: a pool copy that is not a record is left alone", () => {
  for (const bad of ["yes", 1, true, [YES], null]) {
    assert.strictEqual(planMove(bad, null).action, "skip", JSON.stringify(bad));
  }
});

test("planMove: the inputs are not changed", () => {
  const a = clone(YES), b = clone(NO);
  planMove(a, b);
  assert.deepStrictEqual([a, b], [YES, NO]);
});

test("planMove is idempotent: planning again against what it wrote changes nothing", () => {
  for (const [pool, rec] of [[YES, null], [YES, NO], [OLD_YES, NO], [NO, YES]]) {
    const first = planMove(pool, rec).record;
    assert.deepStrictEqual(planMove(pool, first), { action: "present", record: first });
  }
});

test("isMovable: the record at the node says everything the pool copy said", () => {
  assert.strictEqual(isMovable(YES, effectiveConsent(YES, NO)), true);
  assert.strictEqual(isMovable(YES, YES), true);
  assert.strictEqual(isMovable(NO, YES), false, "the node would read research: true once the pool's false is gone");
  assert.strictEqual(isMovable(OLD_YES, { workshop: true, research: true, at: 50 }), false, "the version would be lost");
  assert.strictEqual(isMovable(YES, null), false);
  assert.strictEqual(isMovable(YES, "x"), false);
});

// ======================================================== 2. the run

/* An in-memory database with the operations the script uses. `failOn` makes
   one operation throw (a dropped connection); `tamper` changes the node after
   the write and before the read-back (the participant rewriting it). */
function fakeDb(tree, opts) {
  const o = opts || {};
  const db = { tree: clone(tree), ops: [] };
  const parts = (p) => decodeURIComponent(p).split("/").filter(Boolean);
  const get = (p) => parts(p).reduce((n, k) => (n && typeof n === "object" ? n[k] : undefined), db.tree);
  const put = (p, v) => {
    const ks = parts(p);
    let n = db.tree;
    if (v === null) {
      /* As RTDB: removing a missing node creates nothing, and a parent left
         empty is gone too. */
      const chain = [];
      for (const k of ks.slice(0, -1)) { if (!n || typeof n[k] !== "object" || n[k] === null) return; chain.push([n, k]); n = n[k]; }
      delete n[ks[ks.length - 1]];
      for (let i = chain.length - 1; i >= 0; i--) {
        const [parent, k] = chain[i];
        if (Object.keys(parent[k]).length) break;
        delete parent[k];
      }
      return;
    }
    for (const k of ks.slice(0, -1)) n = (n[k] = n[k] && typeof n[k] === "object" ? n[k] : {});
    if (v === null) delete n[ks[ks.length - 1]]; else n[ks[ks.length - 1]] = clone(v);
  };
  const maybeFail = (op, p) => {
    if (o.failOn && o.failOn(op, p)) throw Object.assign(new Error("network"), { code: "NETWORK_ERROR" });
  };
  db.io = {
    shallow: async (p) => {
      maybeFail("shallow", p);
      const v = get(p);
      return v && typeof v === "object" ? Object.fromEntries(Object.keys(v).map((k) => [k, true])) : (v === undefined ? null : v);
    },
    value: async (p) => {
      maybeFail("value", p);
      db.ops.push(["read", p]);
      const v = get(p);
      return v === undefined ? null : clone(v);
    },
  };
  /* As the Firebase SDK runs a transaction (review round 2): update() is
     called FIRST with the locally cached value, which is null here (nothing
     listens on these paths; reads go over REST). If that returns undefined
     the transaction aborts locally and never reaches the server. Otherwise
     the server compares; when its value is not null, update() runs again
     with that value, and its answer is what is written (undefined aborts). */
  db.transaction = async (p, update) => {
    maybeFail("transaction", p);
    const cur = get(p);
    const real = cur === undefined ? null : clone(cur);
    let next = update(null);
    if (next === undefined) { db.ops.push(["abort-local", p]); return { committed: false, value: null }; }
    if (real !== null) next = update(real);
    if (next === undefined) { db.ops.push(["abort", p]); return { committed: false, value: real }; }
    put(p, next);
    db.ops.push([next === null ? "remove" : "write", p]);
    if (o.tamper && next !== null) o.tamper(p, put);
    /* Review round 5: the commit reached the server but its acknowledgement
       was lost on a dropped connection; the SDK sends it again on reconnect,
       the server answers that its value has moved on, and update() runs once
       more with the server's value, which is now what was committed. */
    if (o.rerunAfterCommit && o.rerunAfterCommit(p)) {
      const after = get(p) === undefined ? null : clone(get(p));
      const again = update(after);
      db.ops.push(["rerun", p]);
      if (again === undefined) return { committed: false, value: after };
      put(p, again);
      return { committed: true, value: again };
    }
    return { committed: true, value: next };
  };
  return db;
}

const LOCS = [
  { key: "OPEN01", path: "sessions/OPEN01", consentsPath: "consents/OPEN01", orgSlug: null },
  { key: "SHUT01", path: "sessions/SHUT01", consentsPath: "consents/SHUT01", orgSlug: null },
  { key: "orgs/partner/ORG001", path: "orgs/partner/sessions/ORG001", consentsPath: "consents/orgs/partner/ORG001", orgSlug: "partner" },
];
const row = (name, consent) => Object.assign({ name, university: "Caen", at: 1 }, consent === undefined ? {} : { consent });
function tree() {
  return {
    sessions: {
      OPEN01: { pool: { cA: row("Ann", YES), cB: row("Ben", NO), cC: row("Cy"), cD: row("Di", "garbage") } },
      SHUT01: { closed: { at: 9 }, pool: { cE: row("Eve", NO) } },
    },
    orgs: { partner: { sessions: { ORG001: { pool: { cF: row("Fay", OLD_YES) } } } } },
    consents: { OPEN01: { cB: YES, cC: YES } },
  };
}
const deps = (db, lines) => ({
  locations: async () => LOCS, io: db.io, transaction: db.transaction, log: (l) => lines.push(l),
});

test("dry run: counts every pool copy in both trees, open and closed sessions; writes nothing", async () => {
  const db = fakeDb(tree());
  const lines = [];
  const out = await run({ apply: false }, deps(db, lines));
  assert.deepStrictEqual(out, { sessions: 3, withConsent: 5, copy: 3, merge: 1, present: 0, skipped: 1,
    moved: 0, failed: 0, gone: 0, onlyConsent: 0 });
  assert.deepStrictEqual(db.ops.filter((x) => x[0] !== "read"), [], "a dry run wrote");
  assert.deepStrictEqual(db.tree, tree());
  assert.ok(lines.some((l) => /dry run: nothing written/.test(l)));
});

test("dry run: reads the consent child of each row, never the row (no names, no answers)", async () => {
  const db = fakeDb(tree());
  await run({ apply: false }, deps(db, []));
  for (const [, p] of db.ops) {
    assert.ok(/\/pool\/[^/]+\/consent$/.test(p) || /^consents\//.test(p), "read outside the consent records: " + p);
  }
});

test("nothing printed names a participant or a record; session keys only with --list", async () => {
  for (const list of [false, true]) {
    const lines = [];
    await run({ apply: true, list }, deps(fakeDb(tree()), lines));
    const text = lines.join("\n");
    for (const secret of ["Ann", "Ben", "Eve", "Fay", "cA", "cB", "cE", "cF", "PIS-v1", "garbage"]) {
      assert.ok(!text.includes(secret), (list ? "--list" : "default") + " printed " + secret + ":\n" + text);
    }
    assert.strictEqual(/OPEN01|SHUT01|ORG001/.test(text), list, "session keys " + (list ? "missing with" : "printed without") + " --list");
  }
});

test("--apply: each record lands at its node (copied or merged), then leaves its pool row", async () => {
  const db = fakeDb(tree());
  const out = await run({ apply: true }, deps(db, []));
  assert.strictEqual(out.moved, 4);
  assert.strictEqual(out.failed, 0);
  const t = db.tree;
  assert.deepStrictEqual(t.consents.OPEN01.cA, YES, "copied");
  assert.deepStrictEqual(t.consents.OPEN01.cB, effectiveConsent(NO, YES), "merged");
  assert.strictEqual(t.consents.OPEN01.cB.research, false);
  assert.deepStrictEqual(t.consents.OPEN01.cC, YES, "a record with no pool copy is not touched");
  assert.deepStrictEqual(t.consents.SHUT01.cE, NO, "a CLOSED session is moved too");
  assert.deepStrictEqual(t.consents.orgs.partner.ORG001.cF, OLD_YES, "the organisation tree");
  for (const [s, cid] of [["OPEN01", "cA"], ["OPEN01", "cB"], ["SHUT01", "cE"]]) {
    assert.ok(!("consent" in t.sessions[s].pool[cid]), s + "/" + cid + " kept its pool copy");
    assert.ok(t.sessions[s].pool[cid].name, "the rest of the row stays");
  }
  assert.ok(!("consent" in t.orgs.partner.sessions.ORG001.pool.cF));
  assert.strictEqual(t.sessions.OPEN01.pool.cD.consent, "garbage", "a pool copy that is not a record stays");
  /* Every reader's answer is unchanged by the move. */
  const before = tree();
  for (const [s, cid] of [["OPEN01", "cA"], ["OPEN01", "cB"], ["SHUT01", "cE"]]) {
    const was = effectiveConsent(before.sessions[s].pool[cid].consent, (before.consents[s] || {})[cid]);
    assert.deepStrictEqual(effectiveConsent(t.sessions[s].pool[cid].consent, t.consents[s][cid]), was, s + "/" + cid);
  }
});

test("--apply: the private record is written and read back BEFORE the pool copy is removed", async () => {
  const db = fakeDb(tree());
  await run({ apply: true }, deps(db, []));
  const seq = db.ops.filter((x) => /cB/.test(x[1])).map((x) => x[0] + " " + x[1]);
  assert.deepStrictEqual(seq, [
    "read sessions/OPEN01/pool/cB/consent",
    "read consents/OPEN01/cB",
    "write consents/OPEN01/cB",
    "read consents/OPEN01/cB",
    "remove sessions/OPEN01/pool/cB/consent",
    "read consents/OPEN01/cB",
  ], "and read once more after the removal");
});

test("a check that fails after the write leaves the pool copy in place, and the run fails", async () => {
  /* The participant rewrites their record with research: true between the
     write and the read-back; the pool copy says false. */
  const db = fakeDb(tree(), {
    tamper: (p, put) => { if (p === "consents/SHUT01/cE") put(p, Object.assign({}, NO, { research: true })); },
  });
  const lines = [];
  const out = await run({ apply: true }, deps(db, lines));
  assert.strictEqual(out.failed, 1);
  assert.strictEqual(out.moved, 3);
  assert.deepStrictEqual(db.tree.sessions.SHUT01.pool.cE.consent, NO, "the pool copy was removed after a failed check");
  assert.ok(lines.some((l) => /not verified/.test(l)));
});

test("a run that stops halfway loses nothing; the next run finishes; the one after finds nothing", async () => {
  /* The connection drops on the first pool-copy removal: cA's record has been
     written at its node, its pool copy is still there. */
  let dropped = false;
  const db = fakeDb(tree(), {
    failOn: (op, p) => op === "transaction" && /pool\/cA\/consent$/.test(p) && !dropped && (dropped = true),
  });
  await assert.rejects(run({ apply: true }, deps(db, [])), /network/);
  assert.deepStrictEqual(db.tree.consents.OPEN01.cA, YES, "the record was written first");
  assert.deepStrictEqual(db.tree.sessions.OPEN01.pool.cA.consent, YES, "and its pool copy is still there");
  /* Both copies agree, so every reader's answer is the same as before. */
  assert.deepStrictEqual(effectiveConsent(db.tree.sessions.OPEN01.pool.cA.consent, db.tree.consents.OPEN01.cA), YES);

  const second = await run({ apply: true }, deps(db, []));
  assert.strictEqual(second.present, 1, "cA's record is found already at its node");
  assert.strictEqual(second.moved, 4);
  assert.ok(!("consent" in db.tree.sessions.OPEN01.pool.cA));
  const settled = clone(db.tree);

  const third = await run({ apply: true }, deps(db, []));
  assert.deepStrictEqual([third.withConsent - third.skipped, third.moved, third.failed], [0, 0, 0]);
  assert.deepStrictEqual(db.tree, settled, "a third run changed something");
});

test("a pool copy that changed between the read and the removal is kept (the run says so)", async () => {
  const db = fakeDb(tree());
  const realTx = db.transaction;
  db.transaction = async (p, update) => {
    if (p === "sessions/OPEN01/pool/cA/consent") {
      /* A legacy shell lowers research on the pool copy meanwhile. */
      db.tree.sessions.OPEN01.pool.cA.consent.research = false;
    }
    return realTx(p, update);
  };
  const out = await run({ apply: true }, deps(db, []));
  assert.strictEqual(out.failed, 1);
  assert.strictEqual(db.tree.sessions.OPEN01.pool.cA.consent.research, false, "the newer pool copy was removed");
});

test("the node transaction merges against what is there at write time, not at read time", async () => {
  const db = fakeDb(tree());
  const realTx = db.transaction;
  db.transaction = async (p, update) => {
    if (p === "consents/OPEN01/cA") db.tree.consents.OPEN01.cA = NO;   // the participant wrote it meanwhile
    return realTx(p, update);
  };
  const out = await run({ apply: true }, deps(db, []));
  assert.strictEqual(out.failed, 0);
  assert.deepStrictEqual(db.tree.consents.OPEN01.cA, effectiveConsent(YES, NO));
});

/* Review fix 2 (#512): between the read-back and the removal of the pool copy
   the node can change, and RTDB has no transaction over two paths. The node
   is read again after the removal; if it no longer holds what the removed
   copy said, the copy's flags are merged back in. */
function changeNodeAtRemoval(db, nodePath, poolPath, change) {
  const realTx = db.transaction;
  let removed = false;
  db.transaction = async (p, update) => {
    if (p === poolPath && !removed) { removed = true; change(); }   // after the read-back, before the removal
    return realTx(p, update);
  };
}

test("review fix 2 — the node rewritten with research: true after the read-back: the removed copy's false is merged back", async () => {
  /* cB: pool NO, node YES -> merged (research false), verified; then the
     participant's client writes YES again before the pool copy goes. */
  const db = fakeDb(tree());
  changeNodeAtRemoval(db, "consents/OPEN01/cB", "sessions/OPEN01/pool/cB/consent",
    () => { db.tree.consents.OPEN01.cB = clone(YES); });
  const out = await run({ apply: true }, deps(db, []));
  assert.strictEqual(out.failed, 0);
  assert.strictEqual(out.moved, 4);
  assert.ok(!("consent" in db.tree.sessions.OPEN01.pool.cB), "the pool copy is gone");
  assert.strictEqual(db.tree.consents.OPEN01.cB.research, false, "the pool copy's false was lost");
  assert.deepStrictEqual(db.tree.consents.OPEN01.cB, effectiveConsent(NO, YES));
  const seq = db.ops.filter((x) => /cB/.test(x[1])).map((x) => x[0] + " " + x[1]);
  assert.deepStrictEqual(seq.slice(-4), [
    "remove sessions/OPEN01/pool/cB/consent",
    "read consents/OPEN01/cB",
    "write consents/OPEN01/cB",
    "read consents/OPEN01/cB",
  ], "read again after the removal, merged, checked");
});

test("review fix 2 — the node erased after the read-back: left erased, nothing re-created", async () => {
  const db = fakeDb(tree());
  changeNodeAtRemoval(db, "consents/OPEN01/cB", "sessions/OPEN01/pool/cB/consent",
    () => { delete db.tree.consents.OPEN01.cB; });
  const out = await run({ apply: true }, deps(db, []));
  assert.strictEqual(out.failed, 0);
  assert.ok(!("cB" in db.tree.consents.OPEN01), "an erased record was written back");
  assert.ok(!("consent" in db.tree.sessions.OPEN01.pool.cB));
});

test("review fix 2 — a node that keeps changing: bounded merges, then the pool copy is put back and the run fails", async () => {
  const db = fakeDb(tree(), {
    /* After every write of cB's node (ours included), it is set to YES again. */
    tamper: (p, put) => { if (p === "consents/OPEN01/cB" && removedB) put(p, YES); },
  });
  let removedB = false;
  const realTx = db.transaction;
  db.transaction = async (p, update) => {
    const res = await realTx(p, update);
    if (p === "sessions/OPEN01/pool/cB/consent" && !removedB) { removedB = true; db.tree.consents.OPEN01.cB = clone(YES); }
    return res;
  };
  const lines = [];
  const out = await run({ apply: true }, deps(db, lines));
  assert.strictEqual(out.failed, 1);
  assert.strictEqual(out.moved, 3);
  const merges = db.ops.filter((x) => x[0] === "write" && x[1] === "consents/OPEN01/cB").length;
  assert.strictEqual(merges, 1 + 3, "the first write and three merges after the removal, no more");
  assert.deepStrictEqual(db.tree.sessions.OPEN01.pool.cB.consent, NO, "the pool copy was not put back");
  assert.strictEqual(effectiveConsent(db.tree.sessions.OPEN01.pool.cB.consent, db.tree.consents.OPEN01.cB).research, false,
    "a reader would see research: true");
  assert.ok(lines.some((l) => /not verified/.test(l)));
});

test("review fix 2 — a pool copy is put back only into a row that still exists", async () => {
  const db = fakeDb(tree(), {
    tamper: (p, put) => { if (p === "consents/OPEN01/cB" && removedB) put(p, YES); },
  });
  let removedB = false;
  const realTx = db.transaction;
  db.transaction = async (p, update) => {
    const res = await realTx(p, update);
    if (p === "sessions/OPEN01/pool/cB/consent" && !removedB) {
      removedB = true;
      db.tree.consents.OPEN01.cB = clone(YES);
      delete db.tree.sessions.OPEN01.pool.cB;   // the participant left meanwhile
    }
    return res;
  };
  const out = await run({ apply: true }, deps(db, []));
  assert.strictEqual(out.failed, 1);
  assert.ok(!("cB" in db.tree.sessions.OPEN01.pool), "a stub row holding only the consent copy was created");
});

test("review round 2 — a row that goes between the check and the put-back is not recreated as a stub", async () => {
  /* The node keeps changing, so the pool copy is to go back; the row is there
     when it is looked at and gone (erase-participant.js, or the participant
     leaving) by the time the put-back is written. */
  const db = fakeDb(tree(), {
    tamper: (p, put) => { if (p === "consents/OPEN01/cB" && removedB) put(p, YES); },
  });
  let removedB = false, rowGone = false;
  const ROW = "sessions/OPEN01/pool/cB";
  const goRow = () => { if (!rowGone && removedB) { rowGone = true; delete db.tree.sessions.OPEN01.pool.cB; } };
  const realShallow = db.io.shallow;
  db.io.shallow = async (p) => {
    const out = await realShallow(p);
    if (decodeURIComponent(p).replace(/^\/|\.json.*$/g, "") === ROW) goRow();   // seen, then gone
    return out;
  };
  const realTx = db.transaction;
  let merges = 0;
  db.transaction = async (p, update) => {
    if (p === "consents/OPEN01/cB" && removedB && ++merges > 3) goRow();
    if ((p === ROW || p === ROW + "/consent") && removedB && merges >= 3) goRow();   // gone before the put-back
    const res = await realTx(p, update);
    if (p === ROW + "/consent" && !removedB) { removedB = true; db.tree.consents.OPEN01.cB = clone(YES); }
    return res;
  };
  const out = await run({ apply: true }, deps(db, []));
  assert.strictEqual(out.failed, 1);
  assert.ok(rowGone, "fixture: the row went");
  assert.ok(!("cB" in db.tree.sessions.OPEN01.pool), "a stub row {consent} was recreated for a participant who is gone");
});

test("review round 2 — the put-back goes into a row only when it is a participant's row (name and at)", async () => {
  const db = fakeDb(tree(), {
    tamper: (p, put) => { if (p === "consents/OPEN01/cB" && removedB) put(p, YES); },
  });
  let removedB = false;
  const realTx = db.transaction;
  db.transaction = async (p, update) => {
    const res = await realTx(p, update);
    if (p === "sessions/OPEN01/pool/cB/consent" && !removedB) {
      removedB = true;
      db.tree.consents.OPEN01.cB = clone(YES);
      db.tree.sessions.OPEN01.pool.cB = { room: "Room 1" };   // what is left is not a row
    }
    return res;
  };
  await run({ apply: true }, deps(db, []));
  assert.deepStrictEqual(db.tree.sessions.OPEN01.pool.cB, { room: "Room 1" }, "a consent copy written into a non-row");
});

test("the SDK model: every transaction reaches the server on the null first call (none aborts locally)", async () => {
  /* Review round 2: an update that returns undefined for the cached null
     never reaches the server. Each transaction of a whole run, the merges and
     the put-back included, must get past that first call. */
  const db = fakeDb(tree(), {
    tamper: (p, put) => { if (p === "consents/OPEN01/cB" && removedB) put(p, YES); },
  });
  let removedB = false;
  const realTx = db.transaction;
  db.transaction = async (p, update) => {
    const res = await realTx(p, update);
    if (p === "sessions/OPEN01/pool/cB/consent" && !removedB) { removedB = true; db.tree.consents.OPEN01.cB = clone(YES); }
    return res;
  };
  await run({ apply: true }, deps(db, []));
  assert.deepStrictEqual(db.ops.filter((x) => x[0] === "abort-local"), [], "a transaction aborted on its null first call");
});

/* Review rounds 4 to 6: an erasure (scripts/erase-participant.js removes the
   pool row and consents/.../<cid>) or a Leave (the row only) that lands
   after the script read the pool copy. Round 6 removed the take-back: the
   script never deletes or empties a consents node, on any path. A copy found
   gone with its row absent counts "gone meanwhile" (not moved, not failed),
   and the record this run wrote or merged stays at its node. */
function onFirst(db, path, fn) {
  const realTx = db.transaction;
  let done = false;
  db.transaction = async (p, update) => {
    if (p === path && !done) { done = true; fn(); }
    return realTx(p, update);
  };
}
const erase = (db, s, cid, recs) => () => {
  delete db.tree.sessions[s].pool[cid];
  if (recs && db.tree.consents[s]) delete db.tree.consents[s][cid];
};
const at = (db, p) => p.split("/").reduce((n, k) => (n && typeof n === "object" ? n[k] : undefined), db.tree);
const nodeOf = (db, cid) => (db.tree.consents.OPEN01 || {})[cid];

/* The sweep's tree: the usual one, plus a legacy row whose only child is the
   copy (round 7). */
function sweepTree() {
  const t = tree();
  t.sessions.OPEN01.pool.cG = { consent: clone(NO) };
  return t;
}
/* The node of a client id in either tree. */
const nodeIn = (db, s, cid) => (s === "ORG001"
  ? ((((db.tree.consents.orgs || {}).partner) || {}).ORG001 || {})[cid]
  : (db.tree.consents[s] || {})[cid]);

test("round 6 — the script never deletes or empties a consents node: every step, a row erased or left at each, reruns or not", async () => {
  /* A plain run's calls, counted; then one run per (step, rerun, kind): at
     that step the row of the client id in the path goes (Leave: the row; an
     erasure: the row and its node). Around every transaction on a consents
     path: a record before is never null after. Round 7: the counts and the
     nodes are checked too, against a run with nothing erased. */
  const callsOf = async (db, hook) => {
    let k = 0;
    const wrap = (fn) => async (p, ...rest) => { hook(k++, p); return fn(p, ...rest); };
    const realTx = db.transaction;
    const violations = [];
    const tx = async (p, update) => {
      const before = at(db, p);
      const res = await realTx(p, update);
      if (p.startsWith("consents/") && before !== undefined && before !== null && (at(db, p) === undefined || at(db, p) === null)) {
        violations.push(p);
      }
      return res;
    };
    const d = {
      locations: async () => LOCS, log: () => {},
      io: { shallow: wrap(db.io.shallow), value: wrap(db.io.value) }, transaction: wrap(tx),
    };
    const out = await run({ apply: true }, d);
    return { calls: k, violations, out };
  };
  const plainDb = fakeDb(sweepTree());
  const plain = await callsOf(plainDb, () => {});
  const steps = plain.calls;
  assert.ok(steps > 20, "the sweep has no steps: " + steps);
  const CIDS = [["OPEN01", "cA"], ["OPEN01", "cB"], ["OPEN01", "cC"], ["OPEN01", "cG"], ["SHUT01", "cE"], ["ORG001", "cF"]];
  let runs = 0, erasedGone = 0, erasedFailed = 0;
  for (let step = 0; step < steps; step++) {
    for (const rerun of [false, true]) {
      for (const kind of ["leave", "erase"]) {
        const db = fakeDb(sweepTree(), rerun ? { rerunAfterCommit: () => true } : {});
        let hit = null;
        const hook = (k, p) => {
          if (k !== step) return;
          const m = /^(?:orgs\/[^/]+\/)?sessions\/([^/]+)\/pool\/([^/]+)/.exec(decodeURIComponent(p)) ||
            /^consents\/(?:orgs\/[^/]+\/)?([^/]+)\/([^/]+)$/.exec(decodeURIComponent(p));
          if (!m) return;
          const [, s, cid] = m;
          hit = [s, cid];
          const sess = s === "ORG001" ? db.tree.orgs.partner.sessions.ORG001 : db.tree.sessions[s];
          if (sess && sess.pool) delete sess.pool[cid];
          if (kind === "erase") {
            const node = s === "ORG001" ? (db.tree.consents.orgs || {}).partner : db.tree.consents;
            const holder = s === "ORG001" ? (node || {}).ORG001 : (node || {})[s];
            if (holder) delete holder[cid];
          }
        };
        const r = await callsOf(db, hook);
        runs++;
        const where = "step " + step + ", rerun " + rerun + ", " + kind + (hit ? ", " + hit.join("/") : "");
        assert.deepStrictEqual(r.violations, [], where);
        const o = r.out;
        /* Every copy planned is moved, failed or gone, and one row at most is affected. */
        assert.strictEqual(o.copy + o.merge + o.present, o.moved + o.failed + o.gone, where);
        assert.ok(o.failed <= 1 && o.gone <= 1, where + ": " + JSON.stringify(o));
        /* Every other client id ends as in a run with nothing erased. */
        for (const [s, cid] of CIDS) {
          if (hit && hit[0] === s && hit[1] === cid) continue;
          assert.deepStrictEqual(nodeIn(db, s, cid), nodeIn(plainDb, s, cid), where + ": the node of " + cid + " differs");
        }
        if (!hit) {
          assert.deepStrictEqual(o, plain.out, where);
          continue;
        }
        const node = nodeIn(db, hit[0], hit[1]);
        if (kind === "leave") {
          /* A Leave never touches a node: the records there before the run are still there. */
          assert.ok(nodeOf(db, "cB") && nodeOf(db, "cC"), where + ": a record went");
          assert.strictEqual(o.failed, 0, where);
        } else {
          /* After an erasure the erased participant's node is there only if
             the run wrote it back (the erasure landed before the node write),
             and then the case counts gone. */
          if (node !== undefined) assert.deepStrictEqual([o.gone, o.failed], [1, 0], where);
          erasedGone += o.gone;
          erasedFailed += o.failed;
        }
      }
    }
  }
  assert.ok(runs >= 4 * steps);
  /* The erasure windows were all reached: gone (before the write, and
     between the read-back and the removal) and failed (between the write
     and the read-back). */
  assert.ok(erasedGone > 0 && erasedFailed > 0, "gone " + erasedGone + ", failed " + erasedFailed);
});

test("round 7 — an erasure between the read-back and the removal: counted gone, and the node is already absent", async () => {
  const db = fakeDb(tree());
  onFirst(db, "sessions/OPEN01/pool/cA/consent", erase(db, "OPEN01", "cA", true));
  const out = await run({ apply: true }, deps(db, []));
  assert.strictEqual(out.gone, 1);
  assert.strictEqual(out.failed, 0);
  assert.strictEqual(nodeOf(db, "cA"), undefined);
});

test("round 7 — a {consent}-only row erased between its keys read and the removal: the documented miscount", async () => {
  /* The row's keys were read before the removal (copy its only child), so
     the case counts "row had only a consent copy", not gone, and --list
     does not name it. The header says the counts describe the row as read;
     no record is removed by the script either way (the erasure removed it). */
  const t = tree();
  t.sessions.OPEN01.pool.cG = { consent: clone(NO) };
  const db = fakeDb(t);
  onFirst(db, "sessions/OPEN01/pool/cG/consent", erase(db, "OPEN01", "cG", true));
  const lines = [];
  const out = await run({ apply: true, list: true }, deps(db, lines));
  assert.deepStrictEqual([out.onlyConsent, out.gone, out.failed], [1, 0, 0]);
  assert.strictEqual(nodeOf(db, "cG"), undefined);
  assert.ok(!lines.some((l) => /gone meanwhile: OPEN01 cG/.test(l)), lines.join("\n"));
});

test("round 6 — (a) the owner's tab writes the record before the node write, then leaves: the record stays", async () => {
  /* run() read the node as empty; the owner's own tab then wrote the same
     record; the row goes (Leave) before the removal. */
  const db = fakeDb(tree());
  onFirst(db, "consents/OPEN01/cA", () => { db.tree.consents.OPEN01.cA = clone(YES); });
  onFirst(db, "sessions/OPEN01/pool/cA/consent", erase(db, "OPEN01", "cA", false));
  const out = await run({ apply: true }, deps(db, []));
  assert.deepStrictEqual(nodeOf(db, "cA"), YES, "the owner's own record was deleted");
  assert.deepStrictEqual([out.moved, out.failed, out.gone], [3, 0, 1]);
});

test("round 6 — (c) a legacy row whose only child is the consent copy: moved, and counted as a row now gone", async () => {
  for (const rerun of [false, true]) {
    const t = tree();
    t.sessions.OPEN01.pool.cG = { consent: clone(NO) };
    const db = fakeDb(t, rerun ? { rerunAfterCommit: (p) => p === "sessions/OPEN01/pool/cG/consent" } : {});
    const lines = [];
    const out = await run({ apply: true }, deps(db, lines));
    assert.deepStrictEqual(nodeOf(db, "cG"), NO, "rerun " + rerun + ": the record was not left at its node");
    assert.ok(!("cG" in db.tree.sessions.OPEN01.pool), "fixture: removing the last child removes the row");
    assert.deepStrictEqual([out.moved, out.failed, out.gone, out.onlyConsent], [5, 0, 0, 1], "rerun " + rerun);
    assert.ok(lines.some((l) => /row had only a consent copy and is now gone: 1/.test(l)), lines.join("\n"));
  }
});

test("round 6 — a row that goes mid-run (Leave): the record stays, counted gone; --list names it", async () => {
  const db = fakeDb(tree());
  onFirst(db, "sessions/OPEN01/pool/cA/consent", erase(db, "OPEN01", "cA", false));
  const lines = [];
  const out = await run({ apply: true, list: true }, deps(db, lines));
  assert.deepStrictEqual(nodeOf(db, "cA"), YES, "the record of a row that went was deleted");
  assert.deepStrictEqual([out.moved, out.failed, out.gone], [3, 0, 1]);
  const summary = lines.find((l) => /gone meanwhile: 1/.test(l)) || "";
  assert.match(summary, /their waiting-list row went while this ran; this run removed no consent record: check the node, the record may still be there or may already be gone/, summary);
  assert.ok(lines.includes("  gone meanwhile: OPEN01 cA"), lines.join("\n"));
  /* Without --list no client id is printed. */
  const quiet = fakeDb(tree());
  onFirst(quiet, "sessions/OPEN01/pool/cA/consent", erase(quiet, "OPEN01", "cA", false));
  const quietLines = [];
  await run({ apply: true }, deps(quiet, quietLines));
  assert.ok(!quietLines.some((l) => /\bcA\b|OPEN01/.test(l)), quietLines.join("\n"));
});

test("round 6 — an erasure before the node write: the run writes the record, and leaves it (the header says what to do)", async () => {
  /* The known limit of running beside an erasure: the node write cannot see
     the row. The record stays; counted gone, so the operator sees it. */
  const db = fakeDb(tree());
  onFirst(db, "consents/OPEN01/cA", erase(db, "OPEN01", "cA", true));
  const lines = [];
  const out = await run({ apply: true }, deps(db, lines));
  assert.ok(!("cA" in db.tree.sessions.OPEN01.pool), "fixture: the row is gone");
  assert.deepStrictEqual(nodeOf(db, "cA"), YES);
  assert.deepStrictEqual([out.moved, out.failed, out.gone], [3, 0, 1]);
  assert.ok(lines.some((l) => /gone meanwhile: 1/.test(l)), lines.join("\n"));
});

test("round 4 — a node that held a record before the run is never removed (the row went: Leave, or an erasure that left the node)", async () => {
  /* cB: node YES; the row goes before the pool copy is removed. The merge
     already lowered research at the node (the pool copy said NO). */
  const db = fakeDb(tree());
  onFirst(db, "sessions/OPEN01/pool/cB/consent", erase(db, "OPEN01", "cB", false));
  const out = await run({ apply: true }, deps(db, []));
  assert.deepStrictEqual(nodeOf(db, "cB"), effectiveConsent(NO, YES), "a pre-existing record was removed");
  assert.strictEqual(out.gone, 1);
  assert.strictEqual(out.failed, 0);
});

test("round 4 — a second run after a first that stopped between the node write and the removal still finishes", async () => {
  let dropped = false;
  const db = fakeDb(tree(), {
    failOn: (op, p) => op === "transaction" && /pool\/cA\/consent$/.test(p) && !dropped && (dropped = true),
  });
  await assert.rejects(run({ apply: true }, deps(db, [])), /network/);
  assert.deepStrictEqual(nodeOf(db, "cA"), YES);
  const second = await run({ apply: true }, deps(db, []));
  assert.deepStrictEqual([second.moved, second.failed, second.gone], [4, 0, 0]);
  assert.deepStrictEqual(nodeOf(db, "cA"), YES, "the first run's record went");
  assert.ok(!("consent" in db.tree.sessions.OPEN01.pool.cA));
});

/* Review round 5: a transaction whose commit reached the server but whose
   acknowledgement was lost is run once more with the committed value
   (fakeDb's rerunAfterCommit). Its own removal then looks like "already
   gone"; "gone meanwhile" also needs the row to be absent. */
test("round 5 — the removal re-run after its lost acknowledgement: the record stays at its node, counted moved", async () => {
  const db = fakeDb(tree(), { rerunAfterCommit: (p) => p === "sessions/OPEN01/pool/cA/consent" });
  const lines = [];
  const out = await run({ apply: true }, deps(db, lines));
  assert.deepStrictEqual(nodeOf(db, "cA"), YES, "the record of a participant who neither left nor was erased was deleted");
  assert.strictEqual(out.gone, 0);
  assert.deepStrictEqual([out.moved, out.failed], [4, 0]);
  assert.ok(!("consent" in db.tree.sessions.OPEN01.pool.cA));
  assert.ok(!db.ops.some((x) => x[0] === "read" && x[1] === "sessions/OPEN01/pool/cA"), "the row was read (only its keys may be)");
});

test("round 5 — every transaction of a whole run re-run after its commit: the same result as without", async () => {
  const plain = fakeDb(tree());
  const outPlain = await run({ apply: true }, deps(plain, []));
  const db = fakeDb(tree(), { rerunAfterCommit: () => true });
  const out = await run({ apply: true }, deps(db, []));
  assert.deepStrictEqual(out, outPlain);
  assert.deepStrictEqual(db.tree, plain.tree);
  assert.ok(db.ops.filter((x) => x[0] === "rerun").length >= 8, "the reruns did not happen");
});

test("round 5 — a node that held a record before the run, its write re-run, then the row gone: never removed", async () => {
  const db = fakeDb(tree(), { rerunAfterCommit: (p) => p === "consents/OPEN01/cB" });
  onFirst(db, "sessions/OPEN01/pool/cB/consent", erase(db, "OPEN01", "cB", false));
  const out = await run({ apply: true }, deps(db, []));
  assert.deepStrictEqual(nodeOf(db, "cB"), effectiveConsent(NO, YES), "a pre-existing record was removed");
  assert.strictEqual(out.gone, 1);
});

test("round 5 — every update function is idempotent against its own committed result (rerun after commit)", () => {
  const { writeNode, removeCopy, mergeBack, putBack } = moveUpdates;
  assert.deepStrictEqual(Object.keys(moveUpdates).sort(), ["mergeBack", "putBack", "removeCopy", "writeNode"],
    "an update function was added or removed: add it here");
  const once = (f, cur) => { const v = f(cur); return v === undefined ? cur : v; };
  const cases = [
    ["writeNode, empty node", writeNode(NO), null],
    ["writeNode, a record there", writeNode(NO), YES],
    ["removeCopy", removeCopy(NO), NO],
    ["mergeBack, a record there", mergeBack(NO), YES],
    ["mergeBack, erased", mergeBack(NO), null],
    ["putBack", putBack(NO), row("Ann")],
  ];
  for (const [name, f, start] of cases) {
    const committed = once(f, start);
    assert.deepStrictEqual(f(committed), committed, name + ": the rerun changes or aborts what it committed");
  }
  /* No update on a consents path answers a record with null. */
  for (const f of [writeNode(NO), mergeBack(NO)]) {
    for (const cur of [YES, NO, OLD_YES]) assert.notStrictEqual(f(cur), null);
  }
});

test("a client id the database cannot hold as a key is skipped, not written", async () => {
  const t = tree();
  t.sessions.OPEN01.pool["a.b"] = row("Dot", YES);
  const db = fakeDb(t);
  const out = await run({ apply: true }, deps(db, []));
  assert.strictEqual(out.skipped, 2);
  assert.ok(!db.ops.some((x) => x[1].includes("a.b") && x[0] !== "read"));
});

test("arguments: --apply and --list only", () => {
  assert.deepStrictEqual(parseArgs([]), { apply: false, list: false, bad: null });
  assert.deepStrictEqual(parseArgs(["--apply", "--list"]), { apply: true, list: true, bad: null });
  assert.strictEqual(parseArgs(["--force"]).bad, "--force");
});

test("the header says when to run it, that it is never run automatically, and the exit codes", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "scripts", "ops", "move-pool-consent.js"), "utf8");
  const header = src.slice(0, src.indexOf("\"use strict\""));
  assert.match(header, /AFTER the rules of this change are deployed/);
  assert.match(header, /never run automatically/i);
  assert.match(header, /DRY RUN BY DEFAULT/);
  for (const code of ["0", "1", "2"]) assert.match(header, new RegExp("\\n \\*   " + code + "  "));
  /* Nothing schedules it: the one workflow that runs it starts by hand only
     (tests/move-pool-consent-workflow.test.js holds the rest). */
  const wf = path.join(__dirname, "..", ".github", "workflows");
  const runners = fs.readdirSync(wf).filter((f) => {
    const live = fs.readFileSync(path.join(wf, f), "utf8").split(/\r?\n/).map((l) => l.replace(/(^|\s)#.*$/, "")).join("\n");
    /* With or without the suffix (node resolves both), and whatever the file
       is called. */
    return /scripts\/ops\/move-pool-consent(\.js)?(?![\w-])/.test(live);
  });
  assert.deepStrictEqual(runners, ["move-pool-consent.yml"]);
  const live = fs.readFileSync(path.join(wf, runners[0]), "utf8").split(/\r?\n/).map((l) => l.replace(/(^|\s)#.*$/, "")).join("\n");
  assert.doesNotMatch(live, /\bcron:|\bschedule:|\bpush:|\bpull_request/, "the script's workflow has a trigger other than the operator");
  assert.match(live, /\n {2}workflow_dispatch:/);
});

test("the script finds sessions through session-trees (both trees) and reads with REST shallow reads", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "scripts", "ops", "move-pool-consent.js"), "utf8");
  assert.match(src, /readSessionLocationsShallow\(/);
  assert.match(src, /require\("\.\.\/lib\/session-trees"\)/);
  assert.match(src, /effectiveConsent/);
  assert.doesNotMatch(src, /console\.log\([^)]*(consent|name)\b/i);
});
