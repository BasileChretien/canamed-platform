/* tests/erasure-ballots-authored.test.js
 *
 * Per-participant nodes the erasure planner (scripts/lib/erasure.js) did not
 * reach, found while auditing it against database.rules.json and the client.
 *
 *   votes/<v>/ballots/<stableId>  castVote() keys a ballot by ballotKey(),
 *       the STABLE id on every current shell (falling back to the client id),
 *       and the rules accept that key through stableIdMapping. The planner
 *       deleted ballots/<clientId> only, so an erased participant's votes
 *       stayed live, and came back from every snapshot, under their
 *       cross-session research identifier.
 *   answerReplies/<entry>/<reply>  the reply carries `cid`; the planner
 *       looked for it one level up, where there is none.
 *   answers/sections/<slot>/<entry>, sections/<slot>/hypotheses/<entry>,
 *   answersDeleted/<push>  entries carrying `cid`, in no list.
 *   moduleB/roleAssign/assignments/<cid>,
 *   sections/<slot>/roleAssign/assignments/<cid>  keyed by client id, below
 *       the depth the coverage test looked at; and `roleAssign/by`, which is
 *       the presser's CLIENT ID, not a name (lib.js).
 *
 * Name-only records (revealed, triage, callForHelp, an old answersDeleted
 * without cid) are reported as AMBIGUOUS and never deleted.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { resolveIdentity, seedConflict, planSessionErasure, applyPlan } = require("../scripts/lib/erasure");
const { runOpsScript, at } = require("./fixtures/run-ops-script");

const NOW = Date.UTC(2026, 11, 7, 12);
const DAY = 86400000;

/* Two participants: A (cA, uA, stable id sA) is erased; B (cB, uB, sB) stays.
   A's pool row declares a second stable id, sA2, which no mapping row binds
   (the best-effort claim failed): a ballot under it is reported, not deleted. */
function session() {
  return {
    created: { at: NOW - 5 * DAY },
    clientMapping: { cA: "uA", cB: "uB" },
    stableIdMapping: { sA: "uA", sB: "uB" },
    members: { uA: true, uB: true },
    pool: { cA: { name: "Ann", stableId: "sA2" }, cB: { name: "Ben", stableId: "sB" } },
    rooms: { r1: {
      votes: {
        v1: { ballots: { sA: { choice: 1, at: 1 }, sB: { choice: 2, at: 2 }, cA: { choice: 0, at: 0 } } },
        v2: { ballots: { sA2: { choice: 1, at: 3 }, sB: { choice: 1, at: 4 } } },
      },
      answers: {
        moduleA: { a1: { cid: "cA", by: "Ann", text: "x", at: 1 } },
        sections: { 2: {
          e1: { cid: "cA", by: "Ann", text: "s-a", at: 1 },
          e2: { cid: "cB", by: "Ben", text: "s-b", at: 2 },
        } },
      },
      answerReplies: {
        a1: { r1: { cid: "cB", by: "Ben", text: "reply-b", at: 3 }, r2: { cid: "cA", by: "Ann", text: "reply-a", at: 4 } },
        b9: { r3: { cid: "cA", by: "Ann", text: "reply-a2", at: 5 } },
      },
      sections: { 2: {
        hypotheses: { h1: { cid: "cA", by: "Ann", text: "h-a", at: 1 }, h2: { cid: "cB", by: "Ben", text: "h-b", at: 2 } },
        roleAssign: { assignments: { cA: "doctor", cB: "nurse" }, by: "cA", at: 5 },
        revealed: { i1: { by: "Ann", at: 1 }, i2: { by: "Ben", at: 2 } },
        triage: { t1: { disposition: "x", by: "Ann", at: 1 } },
      } },
      moduleB: { roleAssign: { assignments: { cA: "patient", cB: "doctor" }, by: "cB", at: 6 } },
      moduleA: { revealed: { i9: { by: "Ann", at: 1 } } },
      answersDeleted: {
        d1: { cid: "cA", by: "Ann", module: "moduleA", text: "gone", at: 1 },
        d2: { cid: "cB", by: "Ben", module: "moduleA", text: "gone-b", at: 2 },
        d3: { by: "Ann", module: "moduleA", text: "old, no cid", at: 0 },
      },
      callForHelp: { by: "Ann", at: 1, msg: "help" },
    } },
  };
}

const planFor = (s, seed) => planSessionErasure(s, resolveIdentity(s, seed));
const EXPECTED_A = [
  "clientMapping/cA", "members/uA", "pool/cA",
  "rooms/r1/answerReplies/a1/r2", "rooms/r1/answerReplies/b9/r3",
  "rooms/r1/answers/moduleA/a1", "rooms/r1/answers/sections/2/e1",
  "rooms/r1/answersDeleted/d1",
  "rooms/r1/moduleB/roleAssign/assignments/cA",
  "rooms/r1/sections/2/hypotheses/h1",
  "rooms/r1/sections/2/roleAssign/assignments/cA",
  "rooms/r1/sections/2/roleAssign/by",
  "rooms/r1/votes/v1/ballots/cA", "rooms/r1/votes/v1/ballots/sA",
  "stableIdMapping/sA",
];

test("planSessionErasure: ballots under the stable id and the client id, every authored and keyed node — nobody else's", () => {
  const p = planFor(session(), { uid: "uA" });
  /* Exact: so B's reply r1, answer e2, hypothesis h2, deleted answer d2,
     ballots under sB and assignments under cB are not in it. */
  assert.deepStrictEqual(p.deletes, EXPECTED_A);
  assert.ok(!p.deletes.includes("rooms/r1/moduleB/roleAssign/by"), "B pressed moduleB's assign; not A's to erase");
});

test("planSessionErasure: the same plan from --client-id and --stable-id seeds (the mapping joins them)", () => {
  assert.deepStrictEqual(planFor(session(), { clientId: "cA" }).deletes, EXPECTED_A);
  assert.deepStrictEqual(planFor(session(), { stableId: "sA" }).deletes, EXPECTED_A);
});

test("a ballot under a stable id no mapping binds is REPORTED, never deleted (nobody resolvable owns it)", () => {
  const p = planFor(session(), { uid: "uA" });
  const unresolved = p.ambiguous.filter((a) => a.path === "rooms/r1/votes/v2/ballots/sA2");
  assert.strictEqual(unresolved.length, 1, JSON.stringify(p.ambiguous));
  assert.match(unresolved[0].reason, /stableIdMapping/);
  assert.ok(!p.deletes.some((d) => d.includes("sA2")));
  /* Seeded by --client-id with NO mapping row at all: the stable ids are not
     reachable; the ballot under the client id still is. */
  const s = session();
  delete s.clientMapping.cA;
  delete s.stableIdMapping.sA;
  const q = planFor(s, { clientId: "cA" });
  assert.ok(q.deletes.includes("rooms/r1/votes/v1/ballots/cA"));
  assert.ok(!q.deletes.includes("rooms/r1/votes/v1/ballots/sA"), "deleted under a stable id nothing joins to cA");
  assert.ok(q.ambiguous.some((a) => a.path === "rooms/r1/votes/v2/ballots/sA2"));
});

test("a stable id the pool row declares but that maps to SOMEONE ELSE is neither deleted nor reported as theirs", () => {
  const s = session();
  s.pool.cA.stableId = "sB";                       // a row claiming B's stable id
  const p = planFor(s, { uid: "uA" });
  assert.ok(!p.deletes.some((d) => d.endsWith("/sB")), "B's ballot was deleted");
  assert.ok(!p.ambiguous.some((a) => a.path.endsWith("/sB")), "B's ballot was reported as A's");
});

test("name-only records by the participant's display name are AMBIGUOUS, never deleted", () => {
  const p = planFor(session(), { uid: "uA" });
  const amb = p.ambiguous.map((a) => a.path).sort();
  for (const want of ["rooms/r1/answersDeleted/d3", "rooms/r1/callForHelp", "rooms/r1/moduleA/revealed/i9",
    "rooms/r1/sections/2/revealed/i1", "rooms/r1/sections/2/triage/t1"]) {
    assert.ok(amb.includes(want), want + " not reported: " + JSON.stringify(amb));
    assert.ok(!p.deletes.includes(want), want + " was deleted on a name");
  }
  assert.ok(!amb.includes("rooms/r1/sections/2/revealed/i2"), "Ben's reveal reported as Ann's");
});

test("applyPlan: roleAssign keeps its record and the other assignment; A's slot and the by that named A go", () => {
  const s = session();
  const out = applyPlan(s, planFor(s, { uid: "uA" }));
  assert.deepStrictEqual(out.rooms.r1.sections[2].roleAssign, { assignments: { cB: "nurse" }, at: 5 });
  assert.deepStrictEqual(out.rooms.r1.moduleB.roleAssign, { assignments: { cB: "doctor" }, by: "cB", at: 6 });
  assert.deepStrictEqual(out.rooms.r1.votes.v1.ballots, { sB: { choice: 2, at: 2 } });
  assert.deepStrictEqual(out.rooms.r1.votes.v2.ballots, { sA2: { choice: 1, at: 3 }, sB: { choice: 1, at: 4 } });
  assert.deepStrictEqual(Object.keys(out.rooms.r1.answerReplies.a1), ["r1"]);
});

// ------------------------------------------------------------ the real scripts

test("REAL erase-participant: the live path deletes the ballots and the authored nodes, prints the unresolved ballot", () => {
  const r = runOpsScript("erase-participant.js", { tree: { sessions: { "LIVE-1": session() } }, now: NOW,
    args: ["--uid", "uA", "--session", "LIVE-1"], env: { ERASE_CONFIRM: "1" } });
  assert.strictEqual(r.code, 0, r.out);
  const paths = r.writes[0].paths;
  for (const rel of EXPECTED_A) assert.ok(paths.includes("sessions/LIVE-1/" + rel), rel + "\n" + r.out);
  assert.strictEqual(at(r.tree, "sessions/LIVE-1/rooms/r1/votes/v1/ballots/sA"), null);
  assert.deepStrictEqual(at(r.tree, "sessions/LIVE-1/rooms/r1/votes/v1/ballots/sB"), { choice: 2, at: 2 });
  assert.match(r.out, /AMBIGUOUS[^]*votes\/v2\/ballots\/sA2[^]*stableIdMapping/);
  assert.ok(at(r.tree, "sessions/LIVE-1/rooms/r1/votes/v2/ballots/sA2"), "the unresolved ballot was deleted");
});

test("REAL restore: the suppression strips the stable-id ballot and a section answer from the snapshot", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "canamed-ballots-"));
  try {
    const file = path.join(dir, "snapshot.json");
    fs.writeFileSync(file, JSON.stringify({ backupTakenAt: new Date(NOW - DAY).toISOString(),
      databaseUrl: "https://fake-rtdb.example.test", sessions: { "LIVE-1": session() } }));
    const r = runOpsScript("restore-sessions.js", { tree: { erasures: { e1: { records: [
      { locationKey: "LIVE-1", uid: "uA", clientIds: ["cA"], stableIds: ["sA"] }] } } },
    now: NOW, args: ["--file", file], env: { RESTORE_CONFIRM: "1" } });
    assert.strictEqual(r.code, 0, r.out);
    assert.strictEqual(at(r.tree, "sessions/LIVE-1/rooms/r1/votes/v1/ballots/sA"), null, "A's ballot came back");
    assert.strictEqual(at(r.tree, "sessions/LIVE-1/rooms/r1/answers/sections/2/e1"), null);
    assert.strictEqual(at(r.tree, "sessions/LIVE-1/rooms/r1/answerReplies/a1/r2"), null);
    assert.deepStrictEqual(at(r.tree, "sessions/LIVE-1/rooms/r1/votes/v1/ballots/sB"), { choice: 2, at: 2 });
    assert.deepStrictEqual(at(r.tree, "sessions/LIVE-1/rooms/r1/answers/sections/2/e2").text, "s-b");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("LEGACY per-prompt reply lists (rules removed 2026-07-24, keyed $promptIdx/$cid) are erased too, as arrays", () => {
  const s = session();
  s.rooms.r1.moduleA.promptReplies = [{ cA: { text: "legacy-a" }, cB: { text: "legacy-b" } }];
  s.rooms.r1.moduleB.exchangeReplies = { 2: { cA: { text: "legacy-a2" } } };
  const p = planFor(s, { uid: "uA" });
  assert.ok(p.deletes.includes("rooms/r1/moduleA/promptReplies/0/cA"), JSON.stringify(p.deletes));
  assert.ok(p.deletes.includes("rooms/r1/moduleB/exchangeReplies/2/cA"));
  assert.ok(!p.deletes.some((d) => d.endsWith("/cB") && d.includes("Replies")), "B's legacy reply was planned");
});

test("an edit by the participant's NAME on someone else's entry is AMBIGUOUS; on their own entry it goes with the entry", () => {
  /* The edit log records the superseded text with the editor's display name
     only. The rules let only the entry's author, or a facilitator in the room,
     write an entry (and so its log): "Ann" on Ben's entry is therefore a
     namesake, a facilitator, or Ben under a changed name. Never deleted. */
  const s = session();
  s.rooms.r1.answers.sections[2].e2.edits = { x1: { text: "older", by: "Ann", at: 3 }, x2: { text: "o", by: "Ben", at: 4 } };
  s.rooms.r1.answers.sections[2].e1.edits = { x3: { text: "mine", by: "Ann", at: 5 } };
  const p = planFor(s, { uid: "uA" });
  const amb = p.ambiguous.map((a) => a.path);
  assert.ok(amb.includes("rooms/r1/answers/sections/2/e2/edits/x1"), JSON.stringify(amb));
  assert.ok(!amb.includes("rooms/r1/answers/sections/2/e2/edits/x2"), "Ben's edit reported as Ann's");
  assert.ok(!amb.some((a) => a.startsWith("rooms/r1/answers/sections/2/e1/")), "reported inside an entry being deleted");
  assert.ok(!p.deletes.some((d) => d.includes("/edits/")), "an edit deleted on a name");
});

// ============================================== review round 2 additions

/* deleteAnswer() (script.js) pushes {text, by: myName, cid: clientId, module,
   at, bulletKey, university}: the DELETER's name and client id, the original
   text, and nothing that names the original author. */
test("answersDeleted: an entry under a facilitator's id, or with no id, is AMBIGUOUS in the rooms the participant was in, never deleted", () => {
  const s = session();
  s.creatorUid = "uF";
  s.clientMapping.cF = "uF";                      // the facilitator's id, bound to the creator
  s.rooms.r1.answersDeleted.d4 = { cid: "cF", by: "Facilitator", module: "moduleA", text: "Ann's words", at: 6 };
  s.rooms.r1.answersDeleted.d5 = { cid: "cG", by: "Guest facilitator", module: "moduleA", text: "unbound id", at: 7 };
  s.rooms.r2 = { answersDeleted: {
    z1: { cid: "cZ", by: "Zed", module: "moduleA", text: "elsewhere", at: 1 },
    z2: { by: "Ann", module: "moduleA", text: "old, no cid, her name", at: 0 },
  } };
  const p = planFor(s, { uid: "uA" });
  const reasons = Object.fromEntries(p.ambiguous.map((a) => [a.path, a.reason]));
  for (const k of ["d4", "d5"]) {
    assert.match(reasons[`rooms/r1/answersDeleted/${k}`] || "", /deleted answer; its author is not recorded/, k);
    assert.ok(!p.deletes.includes(`rooms/r1/answersDeleted/${k}`), k + " was deleted");
  }
  assert.ok("rooms/r1/answersDeleted/d3" in reasons, "the old entry without cid is still reported");
  assert.ok(!("rooms/r2/answersDeleted/z1" in reasons), "reported in a room the participant left no trace in");
  assert.match(reasons["rooms/r2/answersDeleted/z2"] || "", /display name only/,
    "an entry with no id and the participant's name is reported in every room");
  /* The participant's own deletion record (their cid): deleted. */
  assert.ok(p.deletes.includes("rooms/r1/answersDeleted/d1"));
  assert.ok(!("rooms/r1/answersDeleted/d1" in reasons));
});

/* Review round 3. The site offers delete on one's own answer only and archives
   it under the same client id, so an entry under another PARTICIPANT's id is
   that participant's own text. Listing those buried the real ambiguities: one
   line per answer anyone in the room ever withdrew. */
test("answersDeleted: another participant's own withdrawn answers are not reported", () => {
  const s = session();
  for (let i = 0; i < 10; i++) {
    s.rooms.r1.answersDeleted["w" + i] = { cid: "cB", by: "Ben", module: "moduleA", text: "ben " + i, at: 10 + i };
  }
  const p = planFor(s, { uid: "uA" });
  const listed = p.ambiguous.filter((a) => /answersDeleted/.test(a.path)).map((a) => a.path);
  assert.deepStrictEqual(listed, ["rooms/r1/answersDeleted/d3"], "only the entry with no id is Ann's to check");
  assert.ok(!p.deletes.some((d) => /answersDeleted\/(d2|w\d)$/.test(d)), "Ben's withdrawn answers were deleted");
});

/* A facilitator in the room may remove anyone's answer (the admin branch of
   the answers rule accepts any removal) and the archive then holds the
   student's text under the FACILITATOR's id. Erasing the facilitator must not
   delete the only copy of a student's words. The creator is in the session;
   a co-facilitator is known only through the proofs the caller reads. */
test("answersDeleted: an entry under the erased FACILITATOR's own id is AMBIGUOUS, never deleted", () => {
  const withEntry = (creatorUid) => {
    const s = session();
    s.creatorUid = creatorUid;
    s.clientMapping.cF = "uF";
    s.pool.cF = { name: "Facilitator" };          // joined as a participant first: the row proves nothing
    s.rooms.r1.answersDeleted.d9 = { cid: "cF", by: "Facilitator", module: "moduleA", text: "student words", at: 9 };
    return s;
  };
  const cases = [
    ["creator", withEntry("uF"), undefined],
    ["co-facilitator", withEntry("uOther"), { facilitatorUids: ["uF"] }],
  ];
  for (const [label, s, opts] of cases) {
    const p = planSessionErasure(s, resolveIdentity(s, { uid: "uF" }), opts);
    assert.ok(!p.deletes.includes("rooms/r1/answersDeleted/d9"), label + ": the student's text was deleted");
    const a = p.ambiguous.find((x) => x.path === "rooms/r1/answersDeleted/d9");
    assert.ok(a, label + ": not reported");
    assert.match(a.reason, /facilitator's.*may be another participant's/, label);
    /* And erasing a student in that room reports it: it may hold their words. */
    const forAnn = planSessionErasure(s, resolveIdentity(s, { uid: "uA" }), opts);
    assert.ok(forAnn.ambiguous.some((x) => x.path === "rooms/r1/answersDeleted/d9"), label + ": hidden from Ann's erasure");
    assert.ok(!forAnn.deletes.includes("rooms/r1/answersDeleted/d9"), label);
    /* --uid of a student typed beside the facilitator's --client-id: the id's
       own binding decides, so the archive is still kept. */
    const mixed = planSessionErasure(s, resolveIdentity(s, { uid: "uA", clientId: "cF" }), opts);
    assert.ok(!mixed.deletes.includes("rooms/r1/answersDeleted/d9"), label + ": deleted under a mismatched pair of flags");
    assert.ok(mixed.ambiguous.some((x) => x.path === "rooms/r1/answersDeleted/d9"), label);
  }
});

test("answersDeleted: an entry under another participant's id typed beside --uid is AMBIGUOUS, never deleted", () => {
  const s = session();
  const p = planSessionErasure(s, resolveIdentity(s, { uid: "uA", clientId: "cB" }));
  assert.ok(!p.deletes.includes("rooms/r1/answersDeleted/d2"), "Ben's withdrawn answer deleted in Ann's erasure");
  assert.match((p.ambiguous.find((a) => a.path === "rooms/r1/answersDeleted/d2") || {}).reason || "",
    /not bound to the account being erased/);
  assert.ok(p.deletes.includes("rooms/r1/answersDeleted/d1"), "Ann's own is still deleted");
});

/* Review round 4. Leave removes the participant's waiting-list row
   (leaveAndReload: refMyPool.remove()), so "no row" says nothing about who
   they are. Their withdrawn answers are their own words and go with them. */
test("answersDeleted: a participant who pressed Leave (no waiting-list row) still has their own withdrawn answers deleted", () => {
  const s = session();
  delete s.pool.cA;
  const p = planFor(s, { uid: "uA" });
  assert.ok(p.deletes.includes("rooms/r1/answersDeleted/d1"), JSON.stringify(p.ambiguous));
  assert.ok(!p.ambiguous.some((a) => a.path === "rooms/r1/answersDeleted/d1"));
  /* And Ben, who left too, is still a participant: his are not Ann's to check. */
  delete s.pool.cB;
  const again = planFor(s, { uid: "uA" });
  assert.ok(!again.ambiguous.some((a) => a.path === "rooms/r1/answersDeleted/d2"), "Ben's was listed");
});

test("answersDeleted: under an id seeded with no binding, the entry is AMBIGUOUS, never deleted", () => {
  const s = session();
  delete s.clientMapping.cA;                      // --client-id cA: the row is there, no account resolves
  const p = planFor(s, { clientId: "cA" });
  assert.ok(!p.deletes.includes("rooms/r1/answersDeleted/d1"));
  assert.match((p.ambiguous.find((a) => a.path === "rooms/r1/answersDeleted/d1") || {}).reason || "",
    /not bound to the account being erased/);
});

/* The REAL script reads the proofs (adminSecrets/<session>/proof/<uid>). */
test("REAL erase-participant: a co-facilitator's archive of a student's answer is kept and printed", () => {
  const s = session();
  s.creatorUid = "uOther";
  s.clientMapping.cF = "uF";
  s.pool.cF = { name: "Co" };
  s.rooms.r1.answersDeleted.d9 = { cid: "cF", by: "Co", module: "moduleA", text: "student words", at: 9 };
  const tree = { sessions: { "LIVE-1": s }, adminSecrets: { "LIVE-1": { hash: "h", proof: { uF: "h" } } } };
  const r = runOpsScript("erase-participant.js", { tree, now: NOW,
    args: ["--uid", "uF", "--session", "LIVE-1"], env: { ERASE_CONFIRM: "1" } });
  assert.strictEqual(r.code, 0, r.out);
  assert.ok(!r.writes[0].paths.includes("sessions/LIVE-1/rooms/r1/answersDeleted/d9"), r.out);
  assert.match(r.out, /answersDeleted\/d9\s+\(deleted answer archived under this id, which is a facilitator's/);
  assert.strictEqual(at(r.tree, "sessions/LIVE-1/rooms/r1/answersDeleted/d9").text, "student words");
  /* Without the proof the same account is a participant: the entry is theirs. */
  const plain = runOpsScript("erase-participant.js", { tree: { sessions: { "LIVE-1": s } }, now: NOW,
    args: ["--uid", "uF", "--session", "LIVE-1"], env: { ERASE_CONFIRM: "1" } });
  assert.ok(plain.writes[0].paths.includes("sessions/LIVE-1/rooms/r1/answersDeleted/d9"), plain.out);
});

test("a pool-declared stable id bound to an account the run did not resolve is AMBIGUOUS, never deleted, and names no uid", () => {
  const s = session();
  delete s.clientMapping.cA;                      // seeded by --client-id; no mapping row
  s.pool.cA.stableId = "sA";                      // bound to uA by stableIdMapping
  const p = planFor(s, { clientId: "cA" });
  assert.strictEqual(resolveIdentity(s, { clientId: "cA" }).uid, null, "fixture: the uid must not resolve");
  for (const path of ["stableIdMapping/sA", "rooms/r1/votes/v1/ballots/sA"]) {
    const a = p.ambiguous.find((x) => x.path === path);
    assert.ok(a, path + " not reported: " + JSON.stringify(p.ambiguous));
    assert.match(a.reason, /bound to an account this run did not resolve.*--uid/);
    assert.match(a.reason, /a claim, not proof/, "the pool row's stable id is its writer's word only");
    assert.ok(!JSON.stringify(a).includes("uA"), "the uid was printed");
    assert.ok(!p.deletes.includes(path), path + " deleted");
  }
});

/* The database refuses a multi-path update in which one path is an ancestor of
   another, and applies none of it. */
function assertNoNested(paths, label) {
  const sorted = [...paths].sort();
  for (const a of sorted) {
    for (const b of sorted) assert.ok(a === b || !b.startsWith(a + "/"), `${label}: ${a} is an ancestor of ${b}`);
  }
}

test("GUARD: no planned delete is an ancestor of another, on every fixture and seed here", () => {
  const variants = [session()];
  const withLegacy = session();
  withLegacy.rooms.r1.moduleA.promptReplies = [{ cA: { text: "x" } }];
  withLegacy.rooms.r1.answers.sections[2].e1.edits = { x3: { text: "mine", by: "Ann", at: 5 } };
  variants.push(withLegacy);
  const unmapped = session();
  delete unmapped.clientMapping.cA; delete unmapped.stableIdMapping.sA;
  variants.push(unmapped);
  for (const [i, s] of variants.entries()) {
    for (const seed of [{ uid: "uA" }, { uid: "uB" }, { clientId: "cA" }, { clientId: "cB" }, { stableId: "sA" }, { stableId: "sB" }]) {
      assertNoNested(planFor(s, seed).deletes, `variant ${i} ${JSON.stringify(seed)}`);
    }
  }
});

test("GUARD: the multi-path update the REAL erase-participant sends holds no path that is an ancestor of another", () => {
  const r = runOpsScript("erase-participant.js", { tree: { sessions: { "LIVE-1": session() } }, now: NOW,
    args: ["--uid", "uA", "--session", "LIVE-1"], env: { ERASE_CONFIRM: "1" } });
  assert.strictEqual(r.code, 0, r.out);
  assert.ok(r.writes.length >= 1);
  for (const w of r.writes) assertNoNested(w.paths, "erase-participant update");
});

/* reports/scenarios/<shareId>/<uid>: any signed-in account may write its own,
   with a free-text reason (rules), and the "Report" button sits in the create
   form behind the entry page's ungated "I'm a facilitator" link, which a
   participant's anonymous account can open. So it is a participant's node. */
/* Owner's decision, 2026-12-07: a moderation report is evidence about content
   that may still be published, so an erasure KEEPS the reports the account
   filed, as the retention job does, and names each one for a hand check. */
test("REAL erase-participant: the account's moderation reports are kept and named; their text is never printed", () => {
  const tree = { sessions: { "LIVE-1": session() }, reports: { scenarios: {
    sh1: { uA: { at: 1, reason: "free text by A" }, uB: { at: 2 } },
    sh2: { uA: { at: 3 } },
  } } };
  for (const env of [{}, { ERASE_CONFIRM: "1" }]) {
    const r = runOpsScript("erase-participant.js", { tree, now: NOW, args: ["--uid", "uA", "--session", "LIVE-1"], env });
    assert.strictEqual(r.code, 0, r.out);
    assert.ok(!r.writes.some((w) => w.paths.some((p) => p.startsWith("reports/"))), "a report was deleted");
    assert.match(r.out, /KEPT — 2 moderation report\(s\) this account filed/);
    assert.match(r.out, /^\s+reports\/scenarios\/sh1\/uA$/m);
    assert.match(r.out, /^\s+reports\/scenarios\/sh2\/uA$/m);
    assert.doesNotMatch(r.out, /sh1\/uB|free text by A/);
    assert.deepStrictEqual(at(r.tree, "reports/scenarios/sh1"), tree.reports.scenarios.sh1);
  }
  const none = runOpsScript("erase-participant.js", { tree: { sessions: { "LIVE-1": session() } }, now: NOW,
    args: ["--uid", "uA", "--session", "LIVE-1"] });
  assert.doesNotMatch(none.out, /moderation report/);
});

test("REAL erase-participant: a run that only answers a purged-session request names the kept reports too", () => {
  const tree = {
    sessions: { "LIVE-1": session() },
    purgedSessions: { "OLD-1": NOW - 40 * DAY },
    withdrawals: { "OLD-1": { uZ: { research: false, erasure: true, at: NOW - 45 * DAY } } },
    reports: { scenarios: { sh1: { uZ: { at: 1, reason: "free text by Z" }, uB: { at: 2 } } } },
  };
  const r = runOpsScript("erase-participant.js", { tree, now: NOW, args: ["--uid", "uZ", "--session", "OLD-1"] });
  assert.match(r.out, /KEPT — 1 moderation report\(s\) this account filed/, r.out);
  assert.match(r.out, /^\s+reports\/scenarios\/sh1\/uZ$/m);
  assert.doesNotMatch(r.out, /sh1\/uB|free text by Z/);
  assert.strictEqual(r.writes.length, 0);
});

/* Review round 5. resolveIdentity() takes every seed as one person's, so
   --uid uA --client-id cB planned Ben's rows, answers and mapping in Ann's
   erasure. The run is refused before anything is planned. */
test("seedConflict: identifiers a session binds to different accounts conflict; unbound ones and agreeing ones do not", () => {
  const s = session();
  assert.deepStrictEqual(seedConflict(s, { uid: "uA", clientId: "cB" }), ["uid", "clientId"]);
  assert.deepStrictEqual(seedConflict(s, { uid: "uA", stableId: "sB" }), ["uid", "stableId"]);
  assert.deepStrictEqual(seedConflict(s, { clientId: "cA", stableId: "sB" }), ["clientId", "stableId"]);
  assert.deepStrictEqual(seedConflict(s, { uid: "uA", clientId: "cA", stableId: "sA" }), []);
  assert.deepStrictEqual(seedConflict(s, { uid: "uA", clientId: "cNobody", stableId: "toString" }), []);
  assert.deepStrictEqual(seedConflict(s, { clientId: "cA" }), []);
});

test("REAL erase-participant: --uid beside another person's --client-id is refused, nothing written, no account id printed", () => {
  const tree = { sessions: { "LIVE-1": session(), "LIVE-2": session() } };
  const r = runOpsScript("erase-participant.js", { tree, now: NOW,
    args: ["--uid", "uA", "--client-id", "cB", "--session", "LIVE-1"], env: { ERASE_CONFIRM: "1" } });
  assert.strictEqual(r.code, 2, r.out);
  assert.strictEqual(r.writes.length, 0, r.out);
  assert.match(r.out, /REFUSED — the identifiers given are bound to different accounts/);
  assert.match(r.out, /account 1: --uid\n\s+account 2: --client-id in LIVE-1/);
  assert.match(r.out, /two people, or one person's two accounts/);
  assert.doesNotMatch(r.out, /LIVE-2|uB|uA/);
  assert.deepStrictEqual(at(r.tree, "sessions/LIVE-1/pool/cB"), { name: "Ben", stableId: "sB" });
  /* The same person's identifiers together still run. */
  const ok = runOpsScript("erase-participant.js", { tree, now: NOW,
    args: ["--uid", "uA", "--client-id", "cA", "--session", "LIVE-1"], env: { ERASE_CONFIRM: "1" } });
  assert.strictEqual(ok.code, 0, ok.out);
});

test("answersDeleted: a facilitator's --uid beside a participant's id gives the true reason, in the planner", () => {
  const s = session();
  s.creatorUid = "uF";
  const p = planSessionErasure(s, resolveIdentity(s, { uid: "uF", clientId: "cB" }));
  const a = p.ambiguous.find((x) => x.path === "rooms/r1/answersDeleted/d2");
  assert.ok(a && !p.deletes.includes("rooms/r1/answersDeleted/d2"));
  assert.match(a.reason, /not bound to the account being erased/);
});

/* Review round 6. */
test("seedConflict: a client id with no binding is read through the stable id its pool row declares", () => {
  const s = session();
  delete s.clientMapping.cB;                      // pool/cB declares sB, bound to uB
  assert.deepStrictEqual(seedConflict(s, { uid: "uA", clientId: "cB" }), ["uid", "clientId"]);
  assert.deepStrictEqual(seedConflict(s, { uid: "uB", clientId: "cB" }), []);
});

test("REAL erase-participant: identifiers bound to different accounts in DIFFERENT sessions are refused", () => {
  const one = session(); delete one.clientMapping.cB; delete one.pool.cB;
  const two = session(); delete two.stableIdMapping.sA;
  const tree = { sessions: { "LIVE-1": one, "LIVE-2": two } };
  const r = runOpsScript("erase-participant.js", { tree, now: NOW,
    args: ["--client-id", "cB", "--stable-id", "sA"], env: { ERASE_CONFIRM: "1" } });
  assert.strictEqual(r.code, 2, r.out);
  assert.strictEqual(r.writes.length, 0, r.out);
  assert.match(r.out, /--stable-id in LIVE-1/);
  assert.match(r.out, /--client-id in LIVE-2/);
  assert.doesNotMatch(r.out, /\buA\b|\buB\b/);
  /* Narrowed to one session, one account: it runs. */
  const ok = runOpsScript("erase-participant.js", { tree, now: NOW,
    args: ["--client-id", "cB", "--stable-id", "sA", "--session", "LIVE-2"], env: { ERASE_CONFIRM: "1" } });
  assert.strictEqual(ok.code, 0, ok.out);
});
