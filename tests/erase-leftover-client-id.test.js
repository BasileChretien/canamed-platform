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
 * id in that session and removes it, with a suppression record, in one update.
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
  assert.deepStrictEqual(plan, { clientId: "cGone", sessionDeletes: [], consentRecord: true });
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

test("a dry run shows the leftover plainly, counts the paths, prints no consent content, and writes nothing", () => {
  const before = leftoverTree();
  const r = erase(before, ["--client-id", "cGone", "--session", "LIVE-1"]);
  assert.strictEqual(r.code, 0, r.out);
  assert.deepStrictEqual(r.tree, before);
  assert.deepStrictEqual(r.writes, []);
  assert.match(r.out, /LEFTOVER/);
  assert.match(r.out, /no pool row and no mapping/);
  assert.match(r.out, /LIVE-1: 1 path\(s\)/);
  assert.match(r.out, /consents\/LIVE-1\/cGone/);
  assert.match(r.out, /DRY RUN — nothing was written/);
  assert.doesNotMatch(r.out, /No matching participant/);
  assert.ok(!r.out.includes(SECRET), "the consent record's content was printed");
});

for (const [label, sessionKey, consentPath, otherPath, sessionPath] of [
  ["default tree", "LIVE-1", "consents/LIVE-1/cGone", "consents/LIVE-1/c3", "sessions"],
  ["organisation tree", "orgs/uni-x/ORG-1", "consents/orgs/uni-x/ORG-1/cGone",
    "consents/orgs/uni-x/ORG-1/c3", "orgs"],
]) {
  test("the leftover consent record is removed in the " + label + "; nothing else is touched", () => {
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

    // One update: the deletion and its suppression record together.
    assert.strictEqual(r.writes.length, 1, JSON.stringify(r.writes));
    assert.ok(r.writes[0].paths.includes(consentPath));
    assert.ok(r.writes[0].paths.some((p) => /^erasures\//.test(p)));

    // The record: identifiers only, a listed reason, no uid it did not find.
    const added = records(r.tree).filter((x) => !records(before).some((y) => y.at === x.at));
    assert.strictEqual(added.length, 1, r.out);
    assert.strictEqual(added[0].locationKey, sessionKey);
    assert.deepStrictEqual(added[0].clientIds, ["cGone"]);
    assert.ok(!added[0].uid, "the record names a uid nothing resolved");
    assert.strictEqual(added[0].reason, "Art. 17 request");
    assert.strictEqual(added[0].requestAt, 0);
    assert.ok(!JSON.stringify(added[0]).includes(SECRET));
    assert.strictEqual(Object.keys(r.tree.erasures).length, 2, "the first erasure's record must stay");
  });
}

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

test("with --uid as well: a uid that has nothing there reaches nothing of its own, and the record names no uid", () => {
  const before = leftoverTree();
  before.users.uidA = { profile: { name: "Asker", updatedAt: 1 } };
  const r = erase(before, ["--uid", "uidA", "--client-id", "cGone", "--session", "LIVE-1"], LIVE);
  assert.strictEqual(r.code, 0, r.out);
  assert.strictEqual(at(r.tree, "consents/LIVE-1/cGone"), null);
  assert.deepStrictEqual(r.tree.users, before.users, "the account was deleted on the strength of a leftover");
  const added = records(r.tree).filter((x) => !records(before).some((y) => y.at === x.at));
  assert.deepStrictEqual(added.map((x) => [x.locationKey, x.uid || null, x.clientIds]),
    [["LIVE-1", null, ["cGone"]]]);
});

test("with --uid as well, when the uid still has work there: both go, in one record", () => {
  const before = leftoverTree();
  before.sessions["LIVE-1"].clientMapping.c1 = "uidA";
  before.sessions["LIVE-1"].pool.c1 = { name: "Asker" };
  const r = erase(before, ["--uid", "uidA", "--client-id", "cGone", "--session", "LIVE-1"], LIVE);
  assert.strictEqual(r.code, 0, r.out);
  assert.strictEqual(at(r.tree, "sessions/LIVE-1/pool/c1"), null);
  assert.strictEqual(at(r.tree, "consents/LIVE-1/cGone"), null);
  assert.deepStrictEqual(at(r.tree, "consents/LIVE-1/c3"), consent());
  const added = records(r.tree).filter((x) => !records(before).some((y) => y.at === x.at));
  assert.deepStrictEqual(added.map((x) => [x.locationKey, x.uid, x.clientIds]),
    [["LIVE-1", "uidA", ["c1", "cGone"]]]);
});

test("--client-id without --session does not look for a leftover, and does not exit as if all were done", () => {
  const before = leftoverTree();
  const r = erase(before, ["--client-id", "cGone"], LIVE);
  assert.strictEqual(r.code, 3, r.out);
  assert.match(r.out, /--session/);
  assert.match(r.out, /not global/);
  assert.doesNotMatch(r.out, /ERASED/);
  assert.deepStrictEqual(r.tree, before);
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

test("a restore cannot bring the leftover consent record back; the record covers what a snapshot does hold", () => {
  /* Why the cleanup's record is enough, and why the consent node itself needs
     no suppression: the nightly backup folds a consent record into its pool
     row and does NOT archive one that has no pool row
     (scripts/backup-sessions.js, lib/consent-record.js "orphaned"), and the
     restore writes the session subtree only — never `consents/`. What a
     snapshot taken while the leftover existed DOES hold is any node keyed by
     the id inside the session, and the suppression record removes those. */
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

    // The cleanup, then a restore of that snapshot.
    const cleaned = erase(tree, ["--client-id", "cGone", "--session", "LIVE-1"], LIVE);
    assert.strictEqual(cleaned.code, 0, cleaned.out);
    const restore = runOpsScript("restore-sessions.js", {
      tree: cleaned.tree, now: NOW, args: ["--file", out], env: { RESTORE_CONFIRM: "1" },
    });
    assert.strictEqual(restore.code, 0, restore.out);
    assert.strictEqual(at(restore.tree, "consents/LIVE-1/cGone"), null, "the restore brought the leftover back");
    assert.strictEqual(at(restore.tree, "sessions/LIVE-1/poll/cGone"), null,
      "the restore brought back a node the cleanup removed");
    assert.deepStrictEqual(at(restore.tree, "sessions/LIVE-1/poll/c3"), { q1: "b" });

    // The cleanup's own record reaches the archived node by itself (it does
    // not lean on the first erasure's record naming the id); with no record
    // at all, the node comes back.
    const onlyNew = records(cleaned.tree).filter((x) => !records(tree).some((y) => y.at === x.at));
    const stripped = applySuppression(snapshot, onlyNew).payload.sessions["LIVE-1"];
    assert.ok(!("cGone" in stripped.poll), "the cleanup's record does not reach the archived node");
    const none = applySuppression(snapshot, []).payload.sessions["LIVE-1"];
    assert.ok("cGone" in none.poll, "positive control: with no record the node comes back");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
