/* tests/erasure-array-nodes.test.js
 *
 * The erasure planner (scripts/lib/erasure.js) and everything that feeds it
 * or applies it, on a session whose nodes the database hands back as ARRAYS.
 *
 * THE CASE. `.val()` (and so a JSON export, and so every nightly snapshot)
 * returns a node as a JavaScript array when all its keys are small integers
 * and the largest is below twice their number (@firebase/database,
 * ChildrenNode.val: `allIntegerKeys && maxKey < 2 * numKeys`), with holes, or
 * null in a JSON file, where a key is missing. Client ids are minted as
 * "c" + 16 hex characters, but the rules do not constrain their format
 * (`pool/$clientId`, `clientMapping/$clientId`): a client that joins as "0",
 * "1", "3"… makes `pool` and `clientMapping` arrays. The planner read only
 * plain objects as nodes, so for such a participant it found nothing: the live
 * erasure left their rows, the restore's suppression removed nothing, and the
 * restore then wrote their row and consent record back.
 *
 * Every read now goes through lib/keyed.js (asKeyed). The property test at the
 * end holds the planner to one rule: the plan for a session does not depend
 * on whether its integer-keyed nodes arrive as objects or as arrays.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { resolveIdentity, planSessionErasure, planLeftoverClientId, applyPlan } = require("../scripts/lib/erasure");
const { applySuppression } = require("../scripts/lib/suppression");
const { planRectification } = require("../scripts/lib/data-rights");
const { applyConsentRecords } = require("../scripts/lib/consent-record");
const { asKeyed } = require("../scripts/lib/keyed");
const { asRtdbWould, asArraysEverywhere, holdsArray, INTEGER_KEY } = require("./fixtures/rtdb-shape");
const { runOpsScript, at } = require("./fixtures/run-ops-script");

const NOW = Date.UTC(2026, 11, 7, 12);
const DAY = 86400000;
const YES = { workshop: true, research: true, transcript: true, verification: true,
  version: "PIS-v13-2026-12", at: NOW - 9 * DAY };
const YES0 = Object.assign({}, YES, { transcript: false });

/* What `.val()` returns for a tree, by the SDK's own rule (see the header):
   an array when every key is an integer and the largest is below twice their
   number, holes where a key is missing (tests/fixtures/rtdb-shape.js). */
const asFirebaseVal = asRtdbWould;
test("asRtdbWould uses val()'s array condition (max < 2n; keys pinned below): {1} and {0, 3} are arrays, {0, 4} and {2} are not", () => {
  assert.ok(Array.isArray(asRtdbWould({ 1: "x" })));
  assert.ok(Array.isArray(asRtdbWould({ 0: "a", 3: "b" })));
  assert.ok(!Array.isArray(asRtdbWould({ 0: "a", 4: "b" })));
  assert.ok(!Array.isArray(asRtdbWould({ 2: "x" })));
});

/* "Exactly" is checked against the SDK the Admin scripts load, not asserted.
   ChildrenNode.val() treats a key as an integer only if it matches
   /^(0|[1-9]\d*)$/: no leading zero, no sign, and NO int32 bound (that bound
   is tryParseInt's, which orders keys and plays no part in val()). So every
   key of an array .val() returns is the canonical decimal of its index:
   String(i) IS the database key, and asKeyed() can never rename "01" to "1". */
test("asRtdbWould follows the installed @firebase/database's val() rule; leading zeros and signs never make an array", () => {
  /* The copy the Admin scripts load: firebase-admin's own dependency chain,
     not whichever @firebase/database happens to be hoisted. */
  const from = (name, base) => require.resolve(name, { paths: [path.dirname(base)] });
  const sdkFile = from("@firebase/database", from("@firebase/database-compat", require.resolve("firebase-admin")));
  const src = fs.readFileSync(sdkFile, "utf8");
  /* This test READS THE SDK's SOURCE, so a release that only reformats val()
     turns it red. That is the point of it, and each message says what to do:
     read val() again and, if the rule is the same, update the markers here. */
  const start = src.search(/\n\s*val\(exportFormat\) \{/);
  const end = src.indexOf("convert to array", start);
  assert.ok(start >= 0, `ChildrenNode.val(exportFormat) not found in ${sdkFile}: the SDK was rewritten, re-read it`);
  assert.ok(end > start, `the "convert to array" branch of val() not found in ${sdkFile}: re-read val()`);
  const val = src.slice(start, end);
  assert.match(val, /ChildrenNode\.INTEGER_REGEXP_\.test\(key\)/, "val() no longer tests keys this way: re-read it");
  assert.match(val, /!exportFormat && allIntegerKeys && maxKey < 2 \* numKeys/, "val()'s array condition changed");
  const m = src.match(/ChildrenNode\.INTEGER_REGEXP_ = (\/[^;]*\/);/);
  assert.ok(m, "ChildrenNode.INTEGER_REGEXP_ not found");
  assert.strictEqual(m[1], String(INTEGER_KEY), "the fixture's integer-key test differs from the SDK's");
  for (const tree of [{ "01": "a", 0: "b" }, { "-1": "a", 0: "b" }, { "00": "a" }, { "0": "a", "1.0": "b" }]) {
    assert.ok(!Array.isArray(asRtdbWould(tree)), JSON.stringify(tree));
  }
  /* Beyond int32 is still an integer to val(); only the 2n test keeps it a map. */
  assert.ok(!Array.isArray(asRtdbWould({ 0: "a", 2147483648: "b" })));
  for (const tree of [{ 0: "a", 1: "b", 3: "c" }, { 1: "x" }]) {
    const arr = asRtdbWould(tree);
    assert.deepStrictEqual(Object.keys(asKeyed(arr)).sort(), Object.keys(tree).sort(), "a key was renamed");
  }
});

/* Arrays read as the keyed maps they are, nulls dropped: two trees that the
   database would store identically compare equal. */
function canonical(v) {
  const m = asKeyed(v);
  if (m === null) return v;
  const out = {};
  for (const k of Object.keys(m).sort()) if (m[k] !== null && m[k] !== undefined) out[k] = canonical(m[k]);
  return out;
}

/* Three participants with integer client ids "0", "1", "2" (uids u0, u1, u2,
   stable ids "s0"… and, in the second mapping, integer stable ids), in two
   rooms whose ids are integers too. Written as objects; the tests convert. */
function intSession() {
  return {
    created: { at: 1 },
    clientMapping: { 0: "u0", 1: "u1", 2: "u2" },
    stableIdMapping: { 0: "u0", 1: "u1", 2: "u2" },
    members: { u0: true, u1: true, u2: true },
    roomOf: { u0: { room: "0", cid: "0" }, u1: { room: "0", cid: "1" }, u2: { room: "1", cid: "2" } },
    pool: { 0: { name: "Ann", room: "0" }, 1: { name: "Ben", room: "0" }, 2: { name: "Chie", room: "1" } },
    poll: { 0: { q: "a" }, 1: { q: "b" }, 2: { q: "c" } },
    rooms: {
      0: {
        stage: 1,
        presence: { 0: 1, 1: 1 },
        typing: { 0: true, 1: true },
        observers: { 1: true },
        roleChoices: { 0: "doctor", 1: "nurse" },
        tests: { 0: { score: 3 }, 1: { score: 4 } },
        survey: { 0: { q1: 5 }, 1: { q1: 2 } },
        uidMembers: { u0: true, u1: true },
        votes: { 0: { ballots: { 0: "opt1", 1: "opt2" } }, 1: { ballots: { 1: "opt1" } } },
        moduleA: { hypotheses: {
          0: { text: "sepsis", by: "Ann", cid: "0", at: 1 },
          1: { text: "pneumonia", by: "Ben", cid: "1", at: 2 },
          2: { text: "no id", by: "Ben", at: 3 },
        } },
        answers: {
          moduleA: { 0: { cid: "0", text: "x" }, 1: { cid: "1", text: "y" } },
          moduleB: { 0: { cid: "1", text: "z" } },
          moduleBranched: { 0: { cid: "0", text: "w" }, 1: { cid: "1", text: "v" } },
          sections: { 1: { 0: { cid: "1", text: "u" }, 1: { cid: "0", text: "t" } } },
        },
        /* answerReplies/$entryId/$replyId: the reply carries the cid. */
        answerReplies: { 0: { 0: { cid: "1", text: "r" } }, 1: { 0: { cid: "0", text: "s" } } },
        sections: { 1: {
          hypotheses: { 0: { cid: "1", by: "Ben", text: "h" }, 1: { cid: "0", by: "Ann", text: "g" } },
          roleAssign: { assignments: { 0: "doctor", 1: "nurse" }, by: "1", at: 1 },
        } },
        events: { 0: { type: "joined", by: "Ben" }, 1: { type: "voted", cid: "1" } },
      },
      1: {
        presence: { 2: 1 },
        survey: { 2: { q1: 1 } },
        uidMembers: { u2: true },
      },
    },
  };
}

const plan = (s, seed) => planSessionErasure(s, resolveIdentity(s, seed));

// ================================================================ the planner

test("resolveIdentity: array clientMapping and pool — the uid, the client id and the pool-only client id all resolve", () => {
  const s = asFirebaseVal(intSession());
  assert.ok(Array.isArray(s.clientMapping) && Array.isArray(s.pool), "the fixture must hold arrays");
  assert.deepStrictEqual(resolveIdentity(s, { uid: "u1" }), { uid: "u1", clientIds: ["1"], stableIds: ["1"] });
  assert.deepStrictEqual(resolveIdentity(s, { clientId: "1" }), { uid: "u1", clientIds: ["1"], stableIds: ["1"] });
  assert.deepStrictEqual(resolveIdentity(s, { stableId: "2" }), { uid: "u2", clientIds: ["2"], stableIds: ["2"] });
  /* Dropped out mid-join: a pool row and no mapping row. */
  const midJoin = { pool: [null, null, null, { name: "x" }] };
  assert.deepStrictEqual(resolveIdentity(midJoin, { clientId: "3" }), { uid: null, clientIds: ["3"], stableIds: [] });
});

test("resolveIdentity: \"length\" and \"toString\" never resolve, against an array or an object", () => {
  const s = asFirebaseVal(intSession());
  for (const id of ["length", "toString", "constructor", "__proto__", "hasOwnProperty"]) {
    for (const seed of [{ clientId: id }, { stableId: id }]) {
      assert.deepStrictEqual(resolveIdentity(s, seed), { uid: null, clientIds: [], stableIds: [] },
        `${JSON.stringify(seed)} resolved`);
      assert.deepStrictEqual(resolveIdentity(intSession(), seed), { uid: null, clientIds: [], stableIds: [] });
    }
    assert.deepStrictEqual(planSessionErasure(s, { uid: null, clientIds: [id], stableIds: [id] }),
      { deletes: [], ambiguous: [] }, `${id} planned a delete`);
    assert.strictEqual(planLeftoverClientId(s, id, { consentRecord: false }), null);
  }
});

test("planSessionErasure: an array pool and mapping — the reviewer's session", () => {
  const s = { pool: [null, null, null, { name: "x", consent: YES }], clientMapping: [null, null, null, "u1"] };
  assert.deepStrictEqual(plan(s, { uid: "u1" }).deletes, ["clientMapping/3", "pool/3"]);
});

test("planSessionErasure: integer-keyed session as arrays — every node of the participant, nobody else's", () => {
  const s = asFirebaseVal(intSession());
  assert.ok(Array.isArray(s.rooms) && Array.isArray(s.rooms[0].presence) && Array.isArray(s.rooms[0].votes),
    "the fixture must put arrays on the room paths");
  const expected = [
    "clientMapping/1", "members/u1", "poll/1", "pool/1", "roomOf/u1",
    "rooms/0/answerReplies/0/0", "rooms/0/answers/moduleA/1", "rooms/0/answers/moduleB/0",
    "rooms/0/answers/moduleBranched/1", "rooms/0/answers/sections/1/0", "rooms/0/events/1",
    "rooms/0/moduleA/hypotheses/1",
    "rooms/0/observers/1", "rooms/0/presence/1", "rooms/0/roleChoices/1",
    "rooms/0/sections/1/hypotheses/0", "rooms/0/sections/1/roleAssign/assignments/1",
    "rooms/0/sections/1/roleAssign/by", "rooms/0/survey/1",
    "rooms/0/tests/1", "rooms/0/typing/1", "rooms/0/uidMembers/u1",
    "rooms/0/votes/0/ballots/1", "rooms/0/votes/1/ballots/1",
    "stableIdMapping/1",
  ];
  const p = plan(s, { uid: "u1" });
  assert.deepStrictEqual(p.deletes, expected);
  /* The name-only entries by "Ben" are reported, never deleted. */
  assert.deepStrictEqual(p.ambiguous.map((a) => a.path).sort(), ["rooms/0/events/0", "rooms/0/moduleA/hypotheses/2"]);
  /* The same plan from the object shape. */
  assert.deepStrictEqual(plan(intSession(), { uid: "u1" }), p);
});

test("planSessionErasure: a sparse array with null holes (a JSON snapshot) and a mixed session (object pool, array mapping)", () => {
  /* As a JSON file holds it: null where a key is missing. */
  const sparse = JSON.parse(JSON.stringify({
    pool: [{ name: "P0" }, null, { name: "P2" }, { name: "P3" }],
    clientMapping: ["u0", null, "u2", "u3"],
    rooms: [{ presence: [1, null, 1, 1] }],
  }));
  assert.deepStrictEqual(plan(sparse, { uid: "u3" }).deletes,
    ["clientMapping/3", "pool/3", "rooms/0/presence/3"]);
  assert.deepStrictEqual(plan(sparse, { clientId: "1" }).deletes, [], "a hole is nobody");

  const mixed = {
    pool: { 1: { name: "B" }, 3: { name: "A" }, cX: { name: "C" } },
    clientMapping: [null, "u2", null, "u1"],
    stableIdMapping: { sA: "u1", sC: "u3" },
  };
  assert.deepStrictEqual(plan(mixed, { uid: "u1" }).deletes, ["clientMapping/3", "pool/3", "stableIdMapping/sA"]);
  assert.deepStrictEqual(plan(mixed, { clientId: "cX" }).deletes, ["pool/cX"]);
});

test("planLeftoverClientId: an integer client id with no pool row and no mapping — what is keyed by it, nothing else", () => {
  const s = asFirebaseVal({
    pool: { 0: { name: "a" }, 1: { name: "b" }, 2: { name: "c" } },
    clientMapping: { 0: "u0", 1: "u1", 2: "u2" },
    poll: { 0: {}, 1: { q: 1 }, 2: { q: 2 }, 3: { q: "leftover" } },
    rooms: { r1: { presence: { 0: 1, 1: 1, 2: 1, 3: 1 } } },
  });
  assert.ok(Array.isArray(s.poll) && Array.isArray(s.rooms.r1.presence));
  assert.deepStrictEqual(planLeftoverClientId(s, "3", { consentRecord: true }),
    { clientId: "3", sessionDeletes: ["poll/3", "rooms/r1/presence/3"], consentRecord: true, kept: [] });
  assert.strictEqual(planLeftoverClientId(s, "1", { consentRecord: true }), null, "a resolving id is not a leftover");
});

// ================================================================ applyPlan

test("applyPlan: deleting from an array leaves no entry for that index and moves nobody else", () => {
  const s = JSON.parse(JSON.stringify({
    pool: [{ name: "P0" }, null, { name: "P2" }, { name: "x" }],
    clientMapping: ["u0", null, "u2", "u1"],
    rooms: [{ presence: [1, 1], stage: 2 }, { presence: [null, 1] }],
  }));
  const before = JSON.stringify(s);
  const out = applyPlan(s, { deletes: ["pool/3", "clientMapping/3", "rooms/0/presence/1", "pool/0"] });
  assert.strictEqual(JSON.stringify(s), before, "the input was mutated");
  /* The containers deleted from become keyed maps (what the database stores for
     an array anyway): no index shifts, no placeholder, nulls gone. */
  assert.deepStrictEqual(out.pool, { 2: { name: "P2" } });
  assert.deepStrictEqual(out.clientMapping, { 0: "u0", 2: "u2" });
  assert.deepStrictEqual(out.rooms, { 0: { presence: { 0: 1 }, stage: 2 }, 1: { presence: [null, 1] } });
  /* A path that is not there, and "length", change nothing. */
  assert.deepStrictEqual(applyPlan(s, { deletes: ["pool/7", "pool/length", "nothing/0"] }), JSON.parse(before));
});

test("applySuppression: the reviewer's snapshot — the participant's row and mapping are withheld, the neighbour's kept at its id", () => {
  const payload = { sessions: { K: {
    pool: [{ name: "Other", consent: YES0 }, null, null, { name: "x", consent: YES }],
    clientMapping: ["u0", null, null, "u1"],
  } } };
  const { payload: out, applied } = applySuppression(payload, [{ locationKey: "K", uid: "u1" }]);
  assert.deepStrictEqual(applied[0].paths, ["clientMapping/3", "pool/3"]);
  assert.deepStrictEqual(canonical(out.sessions.K), canonical({
    pool: { 0: { name: "Other", consent: YES0 } }, clientMapping: { 0: "u0" },
  }));
});

test("applySuppression: records whose clientIds / stableIds are keyed objects (as .val() may hand them back) are read", () => {
  const payload = { sessions: { K: asFirebaseVal(intSession()) } };
  const viaCid = applySuppression(payload, [{ locationKey: "K", clientIds: { 0: "1" } }]);
  const viaSid = applySuppression(payload, [{ locationKey: "K", stableIds: { a: "1" } }]);
  const viaArr = applySuppression(payload, [{ locationKey: "K", uid: null, clientIds: ["1"], stableIds: [] }]);
  assert.ok(viaArr.applied[0].paths.includes("pool/1"));
  assert.deepStrictEqual(viaCid.applied[0].paths, viaArr.applied[0].paths);
  assert.deepStrictEqual(viaSid.applied[0].paths, viaArr.applied[0].paths);
});

// ===================================================== the other consumers

test("planRectification: an array pool — the participant's row is corrected, nobody else's", () => {
  const s = asFirebaseVal(intSession());
  const { updates } = planRectification(s, resolveIdentity(s, { uid: "u1" }), { name: "Benjamin" });
  assert.deepStrictEqual(updates, { "session:pool/1/name": "Benjamin" });
});

test("applyConsentRecords (the backup's fold): an array pool and an array consents node fold by index", () => {
  const out = applyConsentRecords({ pool: [{ name: "a" }, null, { name: "c" }] }, [YES0, null, YES]);
  assert.deepStrictEqual(out.pool[0].consent, YES0);
  assert.deepStrictEqual(out.pool[2].consent, YES);
});

// ================================================ through the real scripts

function withDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "canamed-erasure-arrays-"));
  try { return fn(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
function snapshotFile(dir, sessions) {
  const file = path.join(dir, "snapshot.json");
  fs.writeFileSync(file, JSON.stringify({ backupTakenAt: new Date(NOW - 5 * DAY).toISOString(),
    databaseUrl: "https://fake-rtdb.example.test", sessions }));
  return file;
}
const restore = (file, tree) => runOpsScript("restore-sessions.js",
  { tree, now: NOW, args: ["--file", file], env: { RESTORE_CONFIRM: "1" } });

test("REAL restore: the reviewer's reproduction — no row and no consent record for the erased participant at index 3", () => {
  withDir((dir) => {
    const file = snapshotFile(dir, { K: {
      pool: [null, null, null, { name: "x", consent: YES }], clientMapping: [null, null, null, "u1"],
    } });
    const r = restore(file, { erasures: { e1: { records: [{ locationKey: "K", uid: "u1" }] } } });
    assert.strictEqual(r.code, 0, r.out);
    assert.strictEqual(at(r.tree, "consents/K/3"), null, "the erased participant's consent record was written back");
    assert.strictEqual(at(r.tree, "sessions/K/pool/3"), null, "the erased participant's row was restored");
    assert.strictEqual(at(r.tree, "sessions/K/clientMapping/3"), null);
    for (const w of r.writes) assert.ok(!w.paths.includes("consents/K/3"), "a write named consents/K/3");
    assert.match(r.out, /K: 2 path\(s\)/);
  });
});

test("REAL restore: beside the erased participant, the others come back intact at their own ids, with their records", () => {
  withDir((dir) => {
    const file = snapshotFile(dir, { K: {
      created: { at: NOW - 10 * DAY },
      pool: [{ name: "Other", consent: YES0 }, null, { name: "Third", consent: YES }, { name: "x", consent: YES }],
      clientMapping: ["u0", null, "u2", "u1"],
      rooms: [{ presence: [1, null, 1, 1] }],
    } });
    const r = restore(file, { erasures: { e1: { records: [{ locationKey: "K", uid: "u1" }] } } });
    assert.strictEqual(r.code, 0, r.out);
    assert.deepStrictEqual(canonical(at(r.tree, "consents/K")), canonical({ 0: YES0, 2: YES }));
    assert.deepStrictEqual(canonical(at(r.tree, "sessions/K")), canonical({
      created: { at: NOW - 10 * DAY },
      pool: { 0: { name: "Other" }, 2: { name: "Third" } },
      clientMapping: { 0: "u0", 2: "u2" },
      rooms: { 0: { presence: { 0: 1, 2: 1 } } },
    }));
  });
});

test("REAL restore: `records` as a keyed object and `clientIds` as a keyed object are both applied", () => {
  withDir((dir) => {
    const file = snapshotFile(dir, { K: {
      pool: [{ name: "Other", consent: YES0 }, null, null, { name: "x", consent: YES }],
      clientMapping: ["u0", null, null, "u1"],
    } });
    const r = restore(file, { erasures: { e1: { at: "2026-12-06T00:00:00.000Z",
      records: { r0: { locationKey: "K", uid: null, clientIds: { a: "3" }, stableIds: {} } } } } });
    assert.strictEqual(r.code, 0, r.out);
    assert.match(r.out, /Suppression list: 1 record\(s\)/);
    assert.strictEqual(at(r.tree, "consents/K/3"), null);
    assert.strictEqual(at(r.tree, "sessions/K/pool/3"), null);
    assert.deepStrictEqual(at(r.tree, "consents/K/0"), YES0);
  });
});

/* A live session with integer client ids, as the database hands it back. */
function liveIntTree() {
  return {
    sessions: { "LIVE-1": asFirebaseVal(intSession()) },
    consents: { "LIVE-1": [YES0, YES, YES] },
    certIds: { "LIVE-1": ["cert-0", "cert-1"] },
    credentials: { "cert-0": { n: 0 }, "cert-1": { n: 1 } },
    users: { u0: { profile: { name: "Ann" } }, u1: { profile: { name: "Ben" } } },
    /* Room "0": both chat trees come back as arrays at the room level. */
    roomChat: { "LIVE-1": [{ t1: { role: "user", content: "hi", at: 1 }, t2: { role: "user", content: "yo", at: 2 } }] },
    roomChatAuthors: { "LIVE-1": [{ t1: "u1", t2: "u0" }] },
  };
}

test("REAL erase-participant: a live session with integer client ids — that participant's nodes go, nobody else's", () => {
  const before = liveIntTree();
  const r = runOpsScript("erase-participant.js", { tree: before, now: NOW,
    args: ["--uid", "u1", "--session", "LIVE-1"], env: { ERASE_CONFIRM: "1" } });
  assert.strictEqual(r.code, 0, r.out);
  assert.strictEqual(r.writes.length, 1, "one multi-path update");
  const paths = r.writes[0].paths.filter((p) => !p.startsWith("erasures/"));
  const session = plan(intSession(), { uid: "u1" }).deletes.map((rel) => "sessions/LIVE-1/" + rel);
  assert.deepStrictEqual(paths, [
    "certIds/LIVE-1/1", "consents/LIVE-1/1", "credentials/cert-1", "rosters/sessions/LIVE-1/u1",
    "roomChat/LIVE-1/0/t1", "roomChatAuthors/LIVE-1/0/t1",
    ...session, "users/u1",
  ].sort());
  assert.ok(!paths.includes("roomChat/LIVE-1/0/t2"), "a roommate's chat turn was deleted");
  for (const p of ["sessions/LIVE-1/pool/0", "sessions/LIVE-1/pool/2", "sessions/LIVE-1/clientMapping/0",
    "sessions/LIVE-1/clientMapping/2", "sessions/LIVE-1/rooms/0/presence/0", "sessions/LIVE-1/rooms/1/presence/2",
    "consents/LIVE-1/0", "consents/LIVE-1/2", "certIds/LIVE-1/0", "credentials/cert-0", "users/u0"]) {
    assert.ok(!paths.includes(p), "a neighbour's path was deleted: " + p);
  }
  assert.deepStrictEqual(at(r.tree, "sessions/LIVE-1/pool/0"), { name: "Ann", room: "0" });
  assert.deepStrictEqual(at(r.tree, "sessions/LIVE-1/pool/2"), { name: "Chie", room: "1" });
  assert.deepStrictEqual(at(r.tree, "consents/LIVE-1/0"), YES0);
  assert.strictEqual(at(r.tree, "sessions/LIVE-1/pool/1"), null);
  assert.strictEqual(at(r.tree, "consents/LIVE-1/1"), null);
  const rec = Object.values(r.tree.erasures)[0].records[0];
  assert.deepStrictEqual([rec.locationKey, rec.uid, rec.clientIds, rec.stableIds], ["LIVE-1", "u1", ["1"], ["1"]]);
});

test("REAL erase-participant: --client-id 1 resolves in an array pool the same way", () => {
  const r = runOpsScript("erase-participant.js", { tree: liveIntTree(), now: NOW,
    args: ["--client-id", "1", "--session", "LIVE-1"], env: { ERASE_CONFIRM: "1" } });
  assert.strictEqual(r.code, 0, r.out);
  assert.ok(r.writes[0].paths.includes("sessions/LIVE-1/pool/1"), r.out);
  assert.ok(r.writes[0].paths.includes("consents/LIVE-1/1"), r.out);
  for (const p of ["sessions/LIVE-1/pool/0", "sessions/LIVE-1/pool/2", "sessions/LIVE-1/clientMapping/0",
    "sessions/LIVE-1/clientMapping/2", "consents/LIVE-1/0", "consents/LIVE-1/2"]) {
    assert.ok(!r.writes[0].paths.includes(p), "a neighbour's path was deleted: " + p);
  }
});

test("REAL erase-participant: the leftover path with an integer client id removes what is keyed by it", () => {
  const s = asFirebaseVal({
    created: { at: NOW - 5 * DAY },
    pool: { 0: { name: "a" }, 1: { name: "b" }, 2: { name: "c" } },
    clientMapping: { 0: "u0", 1: "u1", 2: "u2" },
    poll: { 0: { q: 0 }, 1: { q: 1 }, 2: { q: 2 }, 3: { q: "leftover" } },
    rooms: { r1: { presence: { 0: 1, 1: 1, 2: 1, 3: 1 } } },
  });
  const tree = {
    sessions: { "LIVE-1": s },
    consents: { "LIVE-1": [YES, YES, YES, YES] },
    erasures: { e0: { at: new Date(NOW - DAY).toISOString(), records: [
      { locationKey: "LIVE-1", uid: "u3", clientIds: ["3"], stableIds: [], at: new Date(NOW - DAY).toISOString(),
        reason: "erasure request", requestAt: 0 }] } },
  };
  const r = runOpsScript("erase-participant.js", { tree, now: NOW,
    args: ["--client-id", "3", "--session", "LIVE-1"], env: { ERASE_CONFIRM: "1" } });
  assert.strictEqual(r.code, 0, r.out);
  assert.deepStrictEqual(r.writes, [{ op: "update", paths: [
    "consents/LIVE-1/3", "sessions/LIVE-1/poll/3", "sessions/LIVE-1/rooms/r1/presence/3",
  ] }]);
  assert.deepStrictEqual(at(r.tree, "sessions/LIVE-1/poll/2"), { q: 2 });
});

// ======================================================= the structural guard

/* For each fixture and each way into the identity, the plan computed on the
   object-shaped session equals the plan computed on the same session as
   `.val()` returns it, and as the stricter all-arrays converter would; and
   applying it gives what the database would store the same. A read that skips
   the helper shows up here as a plan that loses paths on the array side. */
test("PROPERTY: the plan does not depend on whether integer-keyed nodes arrive as objects or arrays", () => {
  const sparse = intSession();
  delete sparse.pool[1]; delete sparse.clientMapping[1];       // a hole in the middle
  sparse.pool[5] = { name: "Late" }; sparse.clientMapping[5] = "u5"; sparse.stableIdMapping[5] = "u5";
  const mixed = intSession();
  mixed.pool.cX = { name: "Xan" }; mixed.clientMapping.cX = "uX";  // pool and mapping objects, rooms arrays
  const lone = { pool: { 1: { name: "one" } }, clientMapping: { 1: "u1" }, rooms: { 1: { presence: { 1: 1 } } } };
  const fixtures = { intSession: intSession(), sparse, mixed, lone };

  let compared = 0;
  for (const [name, s] of Object.entries(fixtures)) {
    const shapes = { val: asFirebaseVal(s), arraysEverywhere: asArraysEverywhere(s) };
    for (const [shapeName, arr] of Object.entries(shapes)) {
      assert.ok(holdsArray(arr), `${name}/${shapeName} holds no array: the comparison would prove nothing`);
      const ids = asKeyed(s.clientMapping) || {};
      const seeds = [
        ...Object.values(ids).map((uid) => ({ uid })),
        ...Object.keys(asKeyed(s.pool) || {}).map((clientId) => ({ clientId })),
        ...Object.keys(asKeyed(s.stableIdMapping) || {}).map((stableId) => ({ stableId })),
        { clientId: "length" }, { stableId: "length" }, { clientId: "toString" },
      ];
      for (const seed of seeds) {
        const label = `${name}/${shapeName} ${JSON.stringify(seed)}`;
        const idObj = resolveIdentity(s, seed);
        assert.deepStrictEqual(resolveIdentity(arr, seed), idObj, label);
        const pObj = planSessionErasure(s, idObj);
        assert.deepStrictEqual(planSessionErasure(arr, idObj), pObj, label);
        /* GUARD: the database refuses an update with a path below another. */
        for (const d of pObj.deletes) {
          assert.ok(!pObj.deletes.some((e) => e.startsWith(d + "/")), `${label}: ${d} is an ancestor of another delete`);
        }
        assert.deepStrictEqual(canonical(applyPlan(arr, pObj)), canonical(applyPlan(s, pObj)), label);
        compared++;
      }
    }
  }
  assert.ok(compared > 40, "too few comparisons: " + compared);
});

// ============================================== review round 1 additions

const SDK = { FAKE_RTDB_SDK_SHAPE: "1" };

test("a null-valued key is absent, the same in object and array form (RTDB stores no nulls)", () => {
  const obj = { pool: { 0: { name: "a" }, 3: null }, clientMapping: { 0: "u0", 3: null }, poll: { 3: null } };
  const arr = { pool: [{ name: "a" }, null, null, null], clientMapping: ["u0", null, null, null], poll: [null, null, null, null] };
  for (const s of [obj, arr]) {
    assert.deepStrictEqual(resolveIdentity(s, { clientId: "3" }), { uid: null, clientIds: [], stableIds: [] });
    assert.deepStrictEqual(planSessionErasure(s, { uid: null, clientIds: ["3"], stableIds: [] }),
      { deletes: [], ambiguous: [] });
    assert.strictEqual(planLeftoverClientId(s, "3", { consentRecord: false }), null);
  }
  assert.deepStrictEqual(asKeyed({ a: 1, b: null, c: undefined }), { a: 1 });
  const same = { a: 1 };
  assert.strictEqual(asKeyed(same), same, "an object with no null entry is read as itself");
});

test("REAL erase-participant --dismiss: a chat turn under an array-shaped roomChatAuthors room is a trace (hasTraceIn)", () => {
  const tree = {
    sessions: { "LIVE-1": { created: { at: NOW - 5 * DAY }, pool: { cB: { name: "B" } }, clientMapping: { cB: "uB" } } },
    withdrawals: { "LIVE-1": { u9: { erasure: true, research: false, at: NOW - DAY } } },
    roomChat: { "LIVE-1": { r1: [{ role: "user", content: "hi", at: 1 }] } },
    roomChatAuthors: { "LIVE-1": { r1: ["u9"] } },
    ops: { purgedMarkersBackfilledAt: NOW - 30 * DAY },
  };
  const r = runOpsScript("erase-participant.js", { tree, now: NOW,
    args: ["--uid", "u9", "--session", "LIVE-1", "--dismiss", "--reason", "x"], env: { ERASE_CONFIRM: "1" } });
  assert.strictEqual(r.code, 2, "the request was dismissed although the person spoke in the room:\n" + r.out);
  assert.match(r.out, /REFUSED/);
  assert.deepStrictEqual(r.writes, []);
  assert.deepStrictEqual(at(r.tree, "withdrawals/LIVE-1/u9"), tree.withdrawals["LIVE-1"].u9);
});

test("REAL erase-participant, SDK-shaped reads: an object-written integer-keyed session is read back as arrays and erased", () => {
  /* The tree is written as keyed objects; the fake hands back what .val() would. */
  const tree = liveIntTree();
  tree.sessions["LIVE-1"] = intSession();
  tree.consents["LIVE-1"] = { 0: YES0, 1: YES, 2: YES };
  const r = runOpsScript("erase-participant.js", { tree, now: NOW,
    args: ["--uid", "u1", "--session", "LIVE-1"], env: Object.assign({ ERASE_CONFIRM: "1" }, SDK) });
  assert.strictEqual(r.code, 0, r.out);
  const paths = r.writes[0].paths;
  for (const rel of plan(intSession(), { uid: "u1" }).deletes) assert.ok(paths.includes("sessions/LIVE-1/" + rel), rel);
  assert.ok(paths.includes("consents/LIVE-1/1") && !paths.includes("consents/LIVE-1/0"));
  assert.deepStrictEqual(at(r.tree, "sessions/LIVE-1/pool/0"), { name: "Ann", room: "0" });
});

test("REAL restore then erase, SDK-shaped reads: a shape that appears only after the restore's write is erased by the next run", () => {
  withDir((dir) => {
    /* A snapshot keyed by "c…" ids plus integer ids: the pool is an object in
       the archive, but after the erasure strips cX the restored pool is all
       integers, and the next read returns it as an array. */
    const file = snapshotFile(dir, { "LIVE-1": {
      created: { at: NOW - 10 * DAY },
      pool: { 0: { name: "Ann" }, 1: { name: "Ben" }, cX: { name: "Xan" } },
      clientMapping: { 0: "u0", 1: "u1", cX: "uX" },
      rooms: { r1: { presence: { 0: 1, 1: 1, cX: 1 } } },
    } });
    const erasures = { e0: { records: [{ locationKey: "LIVE-1", uid: "uX" }] } };
    const restored = runOpsScript("restore-sessions.js", { tree: { erasures }, now: NOW,
      args: ["--file", file], env: Object.assign({ RESTORE_CONFIRM: "1" }, SDK) });
    assert.strictEqual(restored.code, 0, restored.out);
    assert.strictEqual(at(restored.tree, "sessions/LIVE-1/pool/cX"), null);
    const r = runOpsScript("erase-participant.js", { tree: restored.tree, now: NOW,
      args: ["--uid", "u1", "--session", "LIVE-1"], env: Object.assign({ ERASE_CONFIRM: "1" }, SDK) });
    assert.strictEqual(r.code, 0, r.out);
    for (const p of ["sessions/LIVE-1/pool/1", "sessions/LIVE-1/clientMapping/1", "sessions/LIVE-1/rooms/r1/presence/1"]) {
      assert.ok(r.writes[0].paths.includes(p), p + "\n" + r.out);
      assert.strictEqual(at(r.tree, p), null);
    }
    assert.deepStrictEqual(at(r.tree, "sessions/LIVE-1/pool/0"), { name: "Ann" });
  });
});
