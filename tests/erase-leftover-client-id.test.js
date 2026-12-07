/* tests/erase-leftover-client-id.test.js
 *
 * A record left behind for a client id the erasure tool can no longer resolve.
 *
 * THE CASE. scripts/erase-participant.js accepts `--client-id <cid>` only while
 * `pool/<cid>` or `clientMapping/<cid>` exists in the session, and a completed
 * erasure removes both. If something writes back to a node keyed by that id
 * after the erasure — the consent migration (scripts/ops/move-pool-consent.js,
 * PR #512) putting a consent record back at `consents/<code>/<cid>`, or a
 * browser left open on the erased participant writing to `poll/<cid>` — a
 * second run found nothing ("No matching participant found") and left it, and
 * the operator had to delete the node by hand in the console.
 *
 * Now, with `--client-id` AND `--session`, the run finds what is left under that
 * id in that session and removes it — but only when an erasure record already
 * names that id under that session (the proof it was erased, and what makes a
 * restore strip it). It writes no new record and adds the id to nobody's.
 * These tests run the tool against an in-memory database (tests/fixtures).
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert");

const { planLeftoverClientId } = require("../scripts/lib/erasure");
const { applySuppression } = require("../scripts/lib/suppression");
const { flattenErasures } = require("../scripts/lib/data-rights");
const { runOpsScript, at } = require("./fixtures/run-ops-script");

const DAY = 86400000;
const NOW = Date.UTC(2026, 11, 7, 10, 0);
const ago = (d) => NOW - d * DAY;
const LIVE = { ERASE_CONFIRM: "1" };
const records = (tree) => flattenErasures(tree.erasures);

/* A consent record carries nothing a log may show; this marker makes sure the
   tool never prints one. */
const SECRET = "consent-body-must-not-be-printed";
const consent = () => ({ workshop: true, research: true, version: SECRET, at: ago(3) });

/* A session after uidA (client id cGone) was erased: their pool row and mapping
   are gone; uidB (c3) is still in it. */
const session = () => ({
  created: { at: ago(5) },
  clientMapping: { c3: "uidB" },
  pool: { c3: { name: "Bystander" } },
  members: { uidB: true },
  poll: { c3: { q1: "b" } },
  rooms: { r1: { presence: { c3: true }, survey: { c3: { q1: 4 } } } },
});

/* The erasure that already ran, for both locations. */
const firstErasure = () => ({ e0: { at: new Date(ago(1)).toISOString(), records: [
  { locationKey: "LIVE-1", uid: "uidA", clientIds: ["cGone"], at: new Date(ago(1)).toISOString(),
    reason: "erasure request", requestAt: 0 },
  { locationKey: "orgs/uni-x/ORG-1", uid: "uidA", clientIds: ["cGone"], at: new Date(ago(1)).toISOString(),
    reason: "erasure request", requestAt: 0 },
] } });

/* The database with the leftover: the consent record written back after the
   erasure, in both trees. uidB's record is beside it. */
const leftoverTree = () => ({
  sessions: { "LIVE-1": session() },
  orgs: { "uni-x": { sessions: { "ORG-1": session() } } },
  consents: {
    "LIVE-1": { cGone: consent(), c3: consent() },
    orgs: { "uni-x": { "ORG-1": { cGone: consent(), c3: consent() } } },
  },
  users: { uidB: { profile: { name: "Bystander", updatedAt: 1 } } },
  erasures: firstErasure(),
});

function erase(tree, args, env) {
  return runOpsScript("erase-participant.js", { tree, now: NOW, args, env: env || {} });
}

// ------------------------------------------------------------ the planner

test("planLeftoverClientId: a consent record with no pool row and no mapping is planned, and nothing else", () => {
  const plan = planLeftoverClientId(session(), "cGone", { consentRecord: true });
  assert.deepStrictEqual(plan, { clientId: "cGone", sessionDeletes: [], consentRecord: true, kept: [] });
});

test("planLeftoverClientId: nodes keyed by that id inside the session are planned; another participant's are not", () => {
  const s = session();
  s.poll.cGone = { q1: "a" };
  s.rooms.r1.presence.cGone = true;
  s.rooms.r1.survey.cGone = { q1: 2 };
  s.rooms.r1.tests = { cGone: { pre: { startedAt: 1 } }, c3: { pre: { startedAt: 1 } } };
  const plan = planLeftoverClientId(s, "cGone", { consentRecord: false });
  assert.deepStrictEqual(plan.sessionDeletes, [
    "poll/cGone", "rooms/r1/presence/cGone", "rooms/r1/survey/cGone", "rooms/r1/tests/cGone",
  ]);
  assert.strictEqual(plan.consentRecord, false);
  assert.ok(!plan.sessionDeletes.some((p) => p.includes("c3")), "another participant's node was planned");
});

test("planLeftoverClientId: never by display name — an entry by the same name with no id is left alone", () => {
  const s = session();
  s.rooms.r1.answers = { moduleA: { e1: { by: "Asker", text: "no id" }, e2: { cid: "cGone", text: "by id" } } };
  const plan = planLeftoverClientId(s, "cGone", { consentRecord: false });
  assert.deepStrictEqual(plan.sessionDeletes, ["rooms/r1/answers/moduleA/e2"]);
});

test("planLeftoverClientId: an id that still resolves is the ordinary plan's, not a leftover", () => {
  const viaPool = session();
  viaPool.pool.cGone = { name: "Asker" };
  assert.strictEqual(planLeftoverClientId(viaPool, "cGone", { consentRecord: true }), null);
  const viaMapping = session();
  viaMapping.clientMapping.cGone = "uidA";
  assert.strictEqual(planLeftoverClientId(viaMapping, "cGone", { consentRecord: true }), null);
});

test("planLeftoverClientId: nothing left -> null", () => {
  assert.strictEqual(planLeftoverClientId(session(), "cGone", { consentRecord: false }), null);
  assert.strictEqual(planLeftoverClientId(null, "cGone", { consentRecord: false }), null);
});

test("planLeftoverClientId: an id that is not a database key is refused", () => {
  for (const bad of ["c/x", "c.x", "c#x", "c$x", "c[x]", "", null, 7]) {
    assert.throws(() => planLeftoverClientId(session(), bad, { consentRecord: true }), /key/,
      JSON.stringify(bad));
  }
});

// ------------------------------------------------------------- the tool

const untouchedLedger = (r, before) =>
  assert.deepStrictEqual(r.tree.erasures, before.erasures, "the ledger changed: " + r.out);
const newRecords = (r, before) => records(r.tree).filter((x) => !records(before).some((y) => y.at === x.at));

test("a dry run shows the leftover plainly, names the record that covers it, prints no consent content, writes nothing", () => {
  const before = leftoverTree();
  const r = erase(before, ["--client-id", "cGone", "--session", "LIVE-1"]);
  assert.strictEqual(r.code, 0, r.out);
  assert.deepStrictEqual(r.tree, before);
  assert.deepStrictEqual(r.writes, []);
  assert.match(r.out, /LEFTOVER/);
  assert.match(r.out, /no pool row and no mapping/);
  assert.match(r.out, /LIVE-1: 1 path\(s\)/);
  assert.match(r.out, /consents\/LIVE-1\/cGone/);
  assert.match(r.out, /erasures\/e0 names this client id under this session/);
  assert.match(r.out, /No new\s+suppression record/);
  assert.match(r.out, /DRY RUN — nothing was written/);
  assert.doesNotMatch(r.out, /No matching participant/);
  assert.ok(!r.out.includes(SECRET), "the consent record's content was printed");
});

for (const [label, sessionKey, consentPath, otherPath, sessionPath] of [
  ["default tree", "LIVE-1", "consents/LIVE-1/cGone", "consents/LIVE-1/c3", "sessions"],
  ["organisation tree", "orgs/uni-x/ORG-1", "consents/orgs/uni-x/ORG-1/cGone",
    "consents/orgs/uni-x/ORG-1/c3", "orgs"],
]) {
  test("the leftover consent record is removed in the " + label + "; nothing else is touched, no record is written", () => {
    const before = leftoverTree();
    const r = erase(before, ["--client-id", "cGone", "--session", sessionKey, "--reason", "art17"], LIVE);
    assert.strictEqual(r.code, 0, r.out);
    assert.strictEqual(at(r.tree, consentPath), null, "the leftover is still there");
    assert.deepStrictEqual(at(r.tree, otherPath), consent(), "another participant's record was touched");
    assert.deepStrictEqual(r.tree[sessionPath], before[sessionPath], "something in the session was touched");
    assert.deepStrictEqual(r.tree.users, before.users);
    // The other location's leftover is not this run's: a client id is not global.
    const other = sessionKey === "LIVE-1" ? "consents/orgs/uni-x/ORG-1/cGone" : "consents/LIVE-1/cGone";
    assert.deepStrictEqual(at(r.tree, other), consent(), "the run reached another session");
    // One update, deletions only: the earlier record covers the id.
    assert.deepStrictEqual(r.writes.map((w) => w.paths), [[consentPath]]);
    untouchedLedger(r, before);
    assert.match(r.out, /ERASED\. 1 path\(s\) deleted/);
    assert.doesNotMatch(r.out, /Suppression record: erasures/);
    assert.match(r.out, /covered by the earlier record\(s\) erasures\/e0/);
  });
}

test("the leftover is deleted only under an id an erasure record names, for THAT location", () => {
  /* The org location's record names cGone; the default location's does not.
     A record for the same id under another session is no proof for this one. */
  const before = leftoverTree();
  before.erasures.e0.records = before.erasures.e0.records.filter((x) => x.locationKey !== "LIVE-1");
  const refused = erase(before, ["--client-id", "cGone", "--session", "LIVE-1"], LIVE);
  assert.strictEqual(refused.code, 3, refused.out);
  assert.deepStrictEqual(refused.tree, before);
  assert.deepStrictEqual(refused.writes, []);
  const done = erase(before, ["--client-id", "cGone", "--session", "orgs/uni-x/ORG-1"], LIVE);
  assert.strictEqual(done.code, 0, done.out);
  assert.strictEqual(at(done.tree, "consents/orgs/uni-x/ORG-1/cGone"), null);
  assert.deepStrictEqual(at(done.tree, "consents/LIVE-1/cGone"), consent());
});

test("no erasure record names the id: nothing is deleted, the run says why, exit 3 — dry run and live alike", () => {
  /* "No pool row and no mapping" is also what a mistyped id matching an
     orphan node looks like (a stranger's write under an unmapped key, a
     participant who left before mappings existed). */
  const before = leftoverTree();
  delete before.erasures;
  before.sessions["LIVE-1"].poll.cGone = { q1: "a" };
  for (const env of [undefined, LIVE]) {
    const r = erase(before, ["--client-id", "cGone", "--session", "LIVE-1"], env);
    assert.strictEqual(r.code, 3, r.out);
    assert.deepStrictEqual(r.tree, before);
    assert.deepStrictEqual(r.writes, []);
    assert.match(r.out, /No erasure record that counts names this client id under this session/);
    assert.match(r.out, /does not delete under an id it cannot show was erased/);
    assert.doesNotMatch(r.out, /after it was erased/);
    assert.doesNotMatch(r.out, /ERASED/);
    assert.ok(!r.out.includes(SECRET));
  }
});

test("an unreadable ledger stops the run: it is never read as 'no record'", () => {
  const before = leftoverTree();
  const r = runOpsScript("erase-participant.js", {
    tree: before, now: NOW, env: LIVE, throwOn: "erasures",
    args: ["--client-id", "cGone", "--session", "LIVE-1"],
  });
  assert.strictEqual(r.code, 1, r.out);
  assert.match(r.out, /FATAL/);
  assert.deepStrictEqual(r.writes, []);
});

test("nodes keyed by that id inside the session go with the consent record, and nobody else's", () => {
  const before = leftoverTree();
  before.sessions["LIVE-1"].poll.cGone = { q1: "a" };
  before.sessions["LIVE-1"].rooms.r1.presence.cGone = true;
  const r = erase(before, ["--client-id", "cGone", "--session", "LIVE-1"], LIVE);
  assert.strictEqual(r.code, 0, r.out);
  assert.match(r.out, /LIVE-1: 3 path\(s\)/);
  assert.strictEqual(at(r.tree, "sessions/LIVE-1/poll/cGone"), null);
  assert.strictEqual(at(r.tree, "sessions/LIVE-1/rooms/r1/presence/cGone"), null);
  assert.strictEqual(at(r.tree, "consents/LIVE-1/cGone"), null);
  assert.deepStrictEqual(r.tree.sessions["LIVE-1"], session(), "uidB's rows were touched");
  untouchedLedger(r, before);
});

test("authored entries carrying the id and its vote ballots go too; a namesake's entry without an id stays", () => {
  const before = leftoverTree();
  const room = before.sessions["LIVE-1"].rooms.r1;
  room.answers = { moduleA: {
    eX: { cid: "cGone", text: "theirs" }, eB: { cid: "c3", text: "B's" }, eN: { by: "Asker", text: "no id" },
  } };
  room.votes = { v1: { ballots: { cGone: "yes", c3: "no" } } };
  const r = erase(before, ["--client-id", "cGone", "--session", "LIVE-1"], LIVE);
  assert.strictEqual(r.code, 0, r.out);
  const after = at(r.tree, "sessions/LIVE-1/rooms/r1");
  assert.deepStrictEqual(Object.keys(after.answers.moduleA).sort(), ["eB", "eN"]);
  assert.deepStrictEqual(after.votes.v1.ballots, { c3: "no" });
  assert.strictEqual(at(r.tree, "consents/LIVE-1/cGone"), null);
  untouchedLedger(r, before);
});

test("only session nodes left (no consent record): they are removed all the same", () => {
  const before = leftoverTree();
  delete before.consents["LIVE-1"].cGone;
  before.sessions["LIVE-1"].rooms.r1.survey.cGone = { q1: 1 };
  const r = erase(before, ["--client-id", "cGone", "--session", "LIVE-1"], LIVE);
  assert.strictEqual(r.code, 0, r.out);
  assert.strictEqual(at(r.tree, "sessions/LIVE-1/rooms/r1/survey/cGone"), null);
  assert.deepStrictEqual(r.tree.consents, before.consents);
});

test("nothing left under that id: the existing 'nothing to erase' outcome, exit 0, nothing written", () => {
  const before = leftoverTree();
  const r = erase(before, ["--client-id", "cNone", "--session", "LIVE-1"], LIVE);
  assert.strictEqual(r.code, 0, r.out);
  assert.match(r.out, /Nothing to erase/);
  assert.doesNotMatch(r.out, /LEFTOVER/);
  assert.deepStrictEqual(r.tree, before);
  assert.deepStrictEqual(r.writes, []);
});

test("an id that resolves is erased as before — the consent record goes with the participant", () => {
  const before = leftoverTree();
  before.sessions["LIVE-1"].pool.cGone = { name: "Asker" };
  const r = erase(before, ["--client-id", "cGone", "--session", "LIVE-1"], LIVE);
  assert.strictEqual(r.code, 0, r.out);
  assert.doesNotMatch(r.out, /LEFTOVER/);
  assert.strictEqual(at(r.tree, "sessions/LIVE-1/pool/cGone"), null);
  assert.strictEqual(at(r.tree, "consents/LIVE-1/cGone"), null);
  assert.deepStrictEqual(at(r.tree, "consents/LIVE-1/c3"), consent());
});

test("with --uid as well: a uid that has nothing there reaches nothing of its own, and no record is written", () => {
  const before = leftoverTree();
  before.users.uidA = { profile: { name: "Asker", updatedAt: 1 } };
  const r = erase(before, ["--uid", "uidA", "--client-id", "cGone", "--session", "LIVE-1"], LIVE);
  assert.strictEqual(r.code, 0, r.out);
  assert.strictEqual(at(r.tree, "consents/LIVE-1/cGone"), null);
  assert.deepStrictEqual(r.tree.users, before.users, "the account was deleted on the strength of a leftover");
  untouchedLedger(r, before);
});

test("with --uid as well, when the uid still has work there: the uid's record lists only its own client ids (review 3)", () => {
  const before = leftoverTree();
  before.sessions["LIVE-1"].clientMapping.c1 = "uidA";
  before.sessions["LIVE-1"].pool.c1 = { name: "Asker" };
  const r = erase(before, ["--uid", "uidA", "--client-id", "cGone", "--session", "LIVE-1"], LIVE);
  assert.strictEqual(r.code, 0, r.out);
  assert.strictEqual(at(r.tree, "sessions/LIVE-1/pool/c1"), null);
  assert.strictEqual(at(r.tree, "consents/LIVE-1/cGone"), null);
  assert.deepStrictEqual(at(r.tree, "consents/LIVE-1/c3"), consent());
  assert.deepStrictEqual(newRecords(r, before).map((x) => [x.locationKey, x.uid, x.clientIds]),
    [["LIVE-1", "uidA", ["c1"]]], "a leftover id was put into the uid's record");
  assert.strictEqual(r.writes.length, 1, "the erasure and the leftover must land in one update");
});

test("with --stable-id as well: the resolved participant is erased, the leftover goes, the record is theirs alone", () => {
  const before = leftoverTree();
  before.sessions["LIVE-1"].stableIdMapping = { sB: "uidB" };
  const r = erase(before, ["--stable-id", "sB", "--client-id", "cGone", "--session", "LIVE-1"], LIVE);
  assert.strictEqual(r.code, 0, r.out);
  assert.strictEqual(at(r.tree, "sessions/LIVE-1/pool/c3"), null);
  assert.strictEqual(at(r.tree, "consents/LIVE-1/cGone"), null);
  assert.strictEqual(at(r.tree, "consents/LIVE-1/c3"), null, "uidB's own consent record goes with uidB");
  assert.deepStrictEqual(newRecords(r, before).map((x) => [x.uid, x.clientIds, x.stableIds]),
    [["uidB", ["c3"], ["sB"]]]);
});

test("a uid with an open request under the session but no work there: the leftover goes, the request stays open (exit 3)", () => {
  const before = leftoverTree();
  before.withdrawals = { "LIVE-1": { uidA: { research: false, erasure: true, at: ago(2) } } };
  const r = erase(before, ["--uid", "uidA", "--client-id", "cGone", "--session", "LIVE-1"], LIVE);
  assert.strictEqual(r.code, 3, r.out);
  assert.strictEqual(at(r.tree, "consents/LIVE-1/cGone"), null);
  assert.match(r.out, /NOT ACTED ON — 1 open request/);
  assert.deepStrictEqual(r.tree.withdrawals, before.withdrawals);
  untouchedLedger(r, before);
});

// ------------------------------------- a purged code in the database again (review 1)

const purgedAgainTree = (priorRecordNamesCx) => ({
  ops: { purgedMarkersBackfilledAt: ago(30) },
  purgedSessions: { "GONE-1": ago(40) },
  sessions: { "GONE-1": { members: { uidStranger: { at: ago(0.01) } }, poll: { cX: { q1: "a" } } } },
  withdrawals: { "GONE-1": { uidA: { research: false, erasure: true, at: ago(45) } } },
  users: { uidA: { history: { "GONE-1": { code: "GONE-1", joinedAt: ago(80) }, "OTHER-9": { code: "OTHER-9" } } } },
  erasures: priorRecordNamesCx ? { e0: { at: new Date(ago(60)).toISOString(), records: [
    { locationKey: "GONE-1", uid: "uidOld", clientIds: ["cX"], at: new Date(ago(60)).toISOString(),
      reason: "erasure request", requestAt: 0 },
  ] } } : undefined,
});

for (const prior of [false, true]) {
  test("a purged session's request is answered exactly as before, beside a leftover " +
       (prior ? "that a record covers" : "that no record covers"), () => {
    const before = purgedAgainTree(prior);
    if (!prior) delete before.erasures;
    const r = erase(before,
      ["--uid", "uidA", "--client-id", "cX", "--session", "GONE-1", "--research-copy-checked"], LIVE);
    const added = newRecords(r, before);
    assert.deepStrictEqual(added.map((x) => [x.locationKey, x.uid, x.sessionPurged, x.requestAt, x.clientIds]),
      [["GONE-1", "uidA", true, ago(45), ["cX"]]], "the purged request got no record of its own:\n" + r.out);
    assert.strictEqual(at(r.tree, "users/uidA/history/GONE-1"), null, "the history row stayed");
    assert.deepStrictEqual(at(r.tree, "users/uidA/history/OTHER-9"), { code: "OTHER-9" });
    assert.deepStrictEqual(at(r.tree, "sessions/GONE-1/members"), before.sessions["GONE-1"].members);
    if (prior) {
      assert.strictEqual(r.code, 0, r.out);
      assert.strictEqual(at(r.tree, "sessions/GONE-1/poll"), null, "the covered leftover stayed");
    } else {
      assert.strictEqual(r.code, 3, r.out);
      assert.deepStrictEqual(at(r.tree, "sessions/GONE-1/poll"), { cX: { q1: "a" } },
        "an uncovered leftover was deleted");
      assert.match(r.out, /cannot show was erased/);
      /* The same command again. The first run wrote a purged-session record
         carrying cX — copied from the command line, never resolved in a
         session — so it must not count as proof that cX was erased. */
      const again = erase(r.tree,
        ["--uid", "uidA", "--client-id", "cX", "--session", "GONE-1", "--research-copy-checked"], LIVE);
      assert.strictEqual(again.code, 3, again.out);
      assert.deepStrictEqual(at(again.tree, "sessions/GONE-1/poll"), { cX: { q1: "a" } },
        "the second run deleted under an id only the first run's own record named");
      assert.match(again.out, /written for a purged session does not count/);
    }
  });
}

test("a purged-session record naming the id is not proof that it was erased", () => {
  /* Its clientIds are what the operator typed alongside --uid; nothing
     resolved them in a session. */
  const before = leftoverTree();
  before.erasures = { e9: { at: new Date(ago(1)).toISOString(), records: [
    { locationKey: "LIVE-1", uid: "uidA", clientIds: ["cGone"], at: new Date(ago(1)).toISOString(),
      reason: "erasure request", requestAt: 0, sessionPurged: true, researchCopyChecked: true },
  ] } };
  const r = erase(before, ["--client-id", "cGone", "--session", "LIVE-1"], LIVE);
  assert.strictEqual(r.code, 3, r.out);
  assert.deepStrictEqual(r.tree, before);
  assert.deepStrictEqual(r.writes, []);
  assert.match(r.out, /written for a purged session does not count/);
});

test("the ledger as Firebase stores it (records and clientIds as keyed objects) is matched", () => {
  const before = leftoverTree();
  before.erasures = { e0: { at: new Date(ago(1)).toISOString(), records: {
    0: { locationKey: "LIVE-1", uid: "uidA", clientIds: { 0: "cOther", 1: "cGone" },
         at: new Date(ago(1)).toISOString(), reason: "erasure request", requestAt: 0 },
  } } };
  const r = erase(before, ["--client-id", "cGone", "--session", "LIVE-1"], LIVE);
  assert.strictEqual(r.code, 0, r.out);
  assert.strictEqual(at(r.tree, "consents/LIVE-1/cGone"), null);
  assert.match(r.out, /erasures\/e0 names this client id/);
});

test("a record under a different-case or prefix-sharing location key does not match", () => {
  for (const key of ["orgs/Uni-X/ORG-1", "orgs/uni-x/ORG-10", "orgs/uni-x/ORG-", "orgs/uni-x-2/ORG-1",
                     "orgs/uni/ORG-1", "ORG-1", "orgs/uni-x/org-1"]) {
    const before = leftoverTree();
    before.erasures = { e0: { at: new Date(ago(1)).toISOString(), records: [
      { locationKey: key, uid: "uidA", clientIds: ["cGone"], at: new Date(ago(1)).toISOString(),
        reason: "erasure request", requestAt: 0 },
    ] } };
    const r = erase(before, ["--client-id", "cGone", "--session", "orgs/uni-x/ORG-1"], LIVE);
    assert.strictEqual(r.code, 3, key + ":\n" + r.out);
    assert.deepStrictEqual(r.tree, before, key + ": something was deleted");
  }
});

test("a dry run with ordinary uid work and a refused leftover: the plan, the refusal, the DRY RUN line, exit 3", () => {
  const before = leftoverTree();
  before.sessions["LIVE-1"].clientMapping.c1 = "uidA";
  before.sessions["LIVE-1"].pool.c1 = { name: "Asker" };
  before.sessions["LIVE-1"].poll.cStray = { q1: "z" };
  const r = erase(before, ["--uid", "uidA", "--client-id", "cStray", "--session", "LIVE-1"]);
  assert.strictEqual(r.code, 3, r.out);
  assert.match(r.out, /PLAN/);
  assert.match(r.out, /LIVE-1: \d+ path\(s\) — uid=uidA/);
  assert.match(r.out, /NOT ACTED ON — LIVE-1: 1 path\(s\) under client id cStray/);
  assert.match(r.out, /DRY RUN — nothing was written/);
  assert.deepStrictEqual(r.tree, before);
  assert.deepStrictEqual(r.writes, []);
});

// --------------------------------------------- --client-id without --session (review 4)

test("--client-id alone, resolving nowhere: not looked for, said — and the exit code it always had (0)", () => {
  /* Before this change the invocation answered "Nothing to erase", exit 0.
     The exit code of an invocation WITHOUT --session is not changed; the note is
     what keeps it from being silent. */
  const before = leftoverTree();
  const r = erase(before, ["--client-id", "cGone"], LIVE);
  assert.strictEqual(r.code, 0, r.out);
  assert.match(r.out, /Nothing to erase/);
  assert.match(r.out, /NOT CHECKED/);
  assert.match(r.out, /not global/);
  assert.doesNotMatch(r.out, /ERASED/);
  assert.deepStrictEqual(r.tree, before);
});

test("--uid with nothing anywhere and a --client-id resolving nowhere, no --session: exit 0, as before this change", () => {
  const before = leftoverTree();
  const r = erase(before, ["--uid", "uidNobody", "--client-id", "cNowhere"], LIVE);
  assert.strictEqual(r.code, 0, r.out);
  assert.match(r.out, /Nothing to erase/);
  assert.match(r.out, /NOT CHECKED/);
  assert.deepStrictEqual(r.tree, before);
});

test("--uid with a --client-id that resolves nowhere, no --session: the uid's erasure keeps its old exit code", () => {
  const before = leftoverTree();
  before.sessions["LIVE-1"].clientMapping.c1 = "uidA";
  before.sessions["LIVE-1"].pool.c1 = { name: "Asker" };
  const r = erase(before, ["--uid", "uidA", "--client-id", "cNowhere"], LIVE);
  assert.strictEqual(r.code, 0, r.out);
  assert.match(r.out, /ERASED/);
  assert.match(r.out, /NOT CHECKED/, "the unresolved id must still be said");
  assert.strictEqual(at(r.tree, "sessions/LIVE-1/pool/c1"), null);
});

test("an unrelated purged request does not hide the NOT CHECKED note", () => {
  const before = purgedAgainTree(false);
  delete before.erasures;
  delete before.sessions;
  const r = erase(before, ["--uid", "uidA", "--client-id", "cNowhere", "--research-copy-checked"], LIVE);
  assert.strictEqual(r.code, 0, r.out);
  assert.match(r.out, /NOT CHECKED/);
  assert.deepStrictEqual(newRecords(r, before).map((x) => [x.locationKey, x.uid]), [["GONE-1", "uidA"]]);
});

test("a client id that is not a database key is refused before anything is read", () => {
  const before = leftoverTree();
  for (const bad of ["cGone/x", "cGone.x", "c#", "c$", "c[0]"]) {
    const r = erase(before, ["--client-id", bad, "--session", "LIVE-1"], LIVE);
    assert.strictEqual(r.code, 2, bad + " was accepted:\n" + r.out);
    assert.deepStrictEqual(r.tree, before, bad + " wrote something");
    assert.doesNotMatch(r.out, /Database:/, bad + ": the run got as far as opening the database");
  }
});

// ------------------------------------------------- the archive and the restore

test("the restore check: a record naming the id strips an orphan node from a snapshot with no mapping for it", () => {
  /* What the cleanup relies on instead of writing a record: applySuppression
     seeds `merged.clientIds` with the record's own ids, so a snapshot that
     holds only an orphan `poll/<cid>` (no pool row, no mapping) loses it —
     with or without a uid in the record. */
  const snapshot = { backupTakenAt: "x", sessions: { "LIVE-1": Object.assign(session(), {
    poll: { c3: { q1: "b" }, cGone: { q1: "a" } },
  }) } };
  for (const uid of [undefined, "uidA"]) {
    const rec = Object.assign({ locationKey: "LIVE-1", clientIds: ["cGone"] }, uid ? { uid } : {});
    const out = applySuppression(snapshot, [rec]).payload.sessions["LIVE-1"];
    assert.deepStrictEqual(Object.keys(out.poll), ["c3"], "uid=" + uid);
    assert.deepStrictEqual(out.pool, session().pool, "uid=" + uid + ": another participant was stripped");
  }
  assert.ok("cGone" in applySuppression(snapshot, []).payload.sessions["LIVE-1"].poll, "control");
});

test("a restore cannot bring the leftover back: the consent record is never archived, the session node is stripped", () => {
  /* The nightly backup folds a consent record into its pool row and does NOT
     archive one that has no pool row (scripts/backup-sessions.js,
     lib/consent-record.js "orphaned"), and the restore writes the session
     subtree only — never `consents/`. A session node keyed by the id IS
     archived; the earlier erasure's record removes it on restore. */
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const tree = leftoverTree();
  tree.sessions["LIVE-1"].poll.cGone = { q1: "a" };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "canamed-leftover-"));
  try {
    const out = path.join(dir, "backup.json");
    const backup = runOpsScript("backup-sessions.js", {
      tree, now: NOW, args: [],
      env: { BACKUP_OUT_PATH: out, BACKUP_S3_BUCKET: "", BACKUP_GCS_BUCKET: "", BACKUP_REQUIRE_GCS: "" },
    });
    assert.strictEqual(backup.code, 0, backup.out);
    const snapshot = JSON.parse(fs.readFileSync(out, "utf8"));
    assert.ok(!("cGone" in snapshot.sessions["LIVE-1"].pool), "the archive invented a pool row");
    assert.match(backup.out, /2 with no pool row \(not archived\)/);
    assert.deepStrictEqual(snapshot.sessions["LIVE-1"].poll.cGone, { q1: "a" },
      "control: the session node keyed by the id IS archived");

    const cleaned = erase(tree, ["--client-id", "cGone", "--session", "LIVE-1"], LIVE);
    assert.strictEqual(cleaned.code, 0, cleaned.out);
    assert.deepStrictEqual(cleaned.tree.erasures, tree.erasures, "the cleanup wrote to the ledger");
    const restore = runOpsScript("restore-sessions.js", {
      tree: cleaned.tree, now: NOW, args: ["--file", out], env: { RESTORE_CONFIRM: "1" },
    });
    assert.strictEqual(restore.code, 0, restore.out);
    assert.strictEqual(at(restore.tree, "consents/LIVE-1/cGone"), null, "the restore brought the leftover back");
    assert.strictEqual(at(restore.tree, "sessions/LIVE-1/poll/cGone"), null,
      "the restore brought back a node the cleanup removed");
    assert.deepStrictEqual(at(restore.tree, "sessions/LIVE-1/poll/c3"), { q1: "b" });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ------------------------------------- deleted-answer records under the id

/* answersDeleted holds a text under the DELETER's id. Under a leftover id no
   account is bound, so nothing shows whose text it is: never deleted, and
   never passed over in silence either. */
const withArchive = () => {
  const tree = leftoverTree();
  tree.sessions["LIVE-1"].rooms.r1.answersDeleted = {
    z1: { cid: "cGone", by: "Gone", module: "moduleA", text: "ARCHIVED-TEXT", at: 1 },
    z2: { cid: "c3", by: "Bystander", module: "moduleA", text: "bystander", at: 2 },
  };
  return tree;
};

test("planLeftoverClientId: a deleted-answer record under the id is kept and returned, also when it is all there is", () => {
  const s = withArchive().sessions["LIVE-1"];
  const plan = planLeftoverClientId(s, "cGone", { consentRecord: false });
  assert.deepStrictEqual(plan, { clientId: "cGone", sessionDeletes: [], consentRecord: false,
    kept: ["rooms/r1/answersDeleted/z1"] });
});

test("REAL: the leftover is deleted, the deleted-answer record under the id is kept and named, its text never printed", () => {
  const r = erase(withArchive(), ["--client-id", "cGone", "--session", "LIVE-1"], LIVE);
  assert.strictEqual(r.code, 0, r.out);
  assert.strictEqual(at(r.tree, "consents/LIVE-1/cGone"), null);
  assert.strictEqual(at(r.tree, "sessions/LIVE-1/rooms/r1/answersDeleted/z1").text, "ARCHIVED-TEXT");
  assert.match(r.out, /KEPT — 1 deleted-answer record\(s\)/);
  assert.match(r.out, /sessions\/LIVE-1\/rooms\/r1\/answersDeleted\/z1/);
  assert.doesNotMatch(r.out, /answersDeleted\/z2|ARCHIVED-TEXT/);
});

test("REAL: with only a deleted-answer record under the id, nothing is written and the run says it did not act", () => {
  const tree = withArchive();
  delete tree.consents["LIVE-1"].cGone;
  const r = erase(tree, ["--client-id", "cGone", "--session", "LIVE-1"], LIVE);
  assert.strictEqual(r.writes.length, 0, r.out);
  assert.strictEqual(r.code, 3, r.out);
  assert.match(r.out, /NOT ACTED ON[\s\S]*KEPT — 1 deleted-answer record\(s\)/);
  assert.match(r.out, /delete by hand what is the erased person's/);
  assert.doesNotMatch(r.out, /No erasure record that counts names this client id/,
    "an erasure record does name it: the reason given must be the true one");
});

test("REAL: under an id no erasure record names, the kept records are named without calling them an erased person's", () => {
  const tree = withArchive();
  delete tree.erasures;
  const r = erase(tree, ["--client-id", "cGone", "--session", "LIVE-1"], LIVE);
  assert.strictEqual(r.writes.length, 0, r.out);
  assert.strictEqual(r.code, 3, r.out);
  assert.match(r.out, /KEPT — 1 deleted-answer record\(s\)[\s\S]*may be nobody's who was erased/);
  assert.doesNotMatch(r.out, /delete by hand what is the erased person's/);
});
