/* Two things a restore could not know, and now is told.
 *
 * 1. A CO-FACILITATOR. A snapshot holds the session's creator and nothing about
 *    the accounts holding a facilitator proof (adminSecrets/<session>/proof).
 *    A facilitator may remove anyone's answer, and the archive of it then sits
 *    under the facilitator's id with a student's words in it. The erasure of a
 *    co-facilitator kept those records in the live session; a restore read the
 *    same account as a participant and withheld them. The erasure record now
 *    says `facilitator: true`, and the restore reads it.
 *
 * 2. A TYPED ID BOUND TO NOBODY. A record written after its session was purged
 *    carries the ids the operator typed beside --uid. One the snapshot binds to
 *    nobody is either the erased person's row from a join that never got its
 *    binding, or a mistyped id sitting on someone else's such row. The restore
 *    used it without a word, and stripped the other person in the second case.
 *    It now lists the id with its paths and refuses to write until told.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { applySuppression, buildRecord } = require("../scripts/lib/suppression");
const { flattenErasures } = require("../scripts/lib/data-rights");
const { runOpsScript, at } = require("./fixtures/run-ops-script");

const DAY = 86400000;
const NOW = Date.UTC(2026, 11, 8, 10, 0);
const ago = (d) => NOW - d * DAY;
const records = (tree) => flattenErasures(tree.erasures);
const D9 = "rooms/r1/answersDeleted/d9";

/* uF co-facilitates (uOther created the session) and removed a student's
   answer: the archive of it is under uF's id. */
const facilitated = () => ({
  created: { at: ago(80) }, creatorUid: "uOther",
  clientMapping: { cF: "uF", cS: "uS" },
  pool: { cF: { name: "Co" }, cS: { name: "Student" } },
  members: { uF: true, uS: true },
  rooms: { r1: {
    answers: { moduleA: { e1: { cid: "cF", text: "the co-facilitator's own answer" } } },
    answersDeleted: { d9: { cid: "cF", by: "Co", module: "moduleA", text: "student words", at: 9 } },
  } },
});
const archive = (key, session) => ({ backupTakenAt: new Date(ago(41)).toISOString(),
  databaseUrl: "https://fake-rtdb.example.test", sessions: { [key]: session } });

function withArchive(payload, run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "canamed-restore-limits-"));
  try {
    const file = path.join(dir, "snapshot.json");
    fs.writeFileSync(file, JSON.stringify(payload));
    return run(file);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
const restore = (tree, file, extra, env) => runOpsScript("restore-sessions.js",
  { tree, now: NOW, args: ["--file", file, ...(extra || [])], env: env || { RESTORE_CONFIRM: "1" } });

// ------------------------------------------------------------ 1. the co-facilitator

test("buildRecord: `facilitator` is written only as true, and only on a record that names an account", () => {
  const base = { locationKey: "L", at: "t" };
  assert.strictEqual(buildRecord({ ...base, identity: { uid: "u" }, facilitator: true }).facilitator, true);
  for (const off of [false, undefined, null, "true", 1]) {
    assert.ok(!("facilitator" in buildRecord({ ...base, identity: { uid: "u" }, facilitator: off })), String(off));
  }
  assert.ok(!("facilitator" in buildRecord({ ...base, identity: { clientIds: ["c"] }, facilitator: true })));
});

test("REAL erase then REAL restore: a co-facilitator's archive of a student's answer survives both", () => {
  const tree = { sessions: { "LIVE-1": facilitated() },
                 adminSecrets: { "LIVE-1": { hash: "h", proof: { uF: "h" } } } };
  const erased = runOpsScript("erase-participant.js", { tree, now: NOW,
    args: ["--uid", "uF", "--session", "LIVE-1"], env: { ERASE_CONFIRM: "1" } });
  assert.strictEqual(erased.code, 0, erased.out);
  const rec = records(erased.tree)[0];
  assert.strictEqual(rec.facilitator, true, "the record does not say the account was a facilitator");

  withArchive(archive("LIVE-1", facilitated()), (file) => {
    const r = restore({ erasures: erased.tree.erasures }, file);
    assert.strictEqual(r.code, 0, r.out);
    assert.strictEqual(at(r.tree, "sessions/LIVE-1/" + D9).text, "student words", "the student's words were withheld");
    assert.strictEqual(at(r.tree, "sessions/LIVE-1/rooms/r1/answers/moduleA/e1"), null, "the erased account's answer came back");
    assert.strictEqual(at(r.tree, "sessions/LIVE-1/pool/cF"), null);
  });
});

test("a participant's record carries no mark, and their own deleted-answer records are still withheld", () => {
  const tree = { sessions: { "LIVE-1": facilitated() } };          // no proof: uF is a participant
  const erased = runOpsScript("erase-participant.js", { tree, now: NOW,
    args: ["--uid", "uF", "--session", "LIVE-1"], env: { ERASE_CONFIRM: "1" } });
  assert.strictEqual(erased.code, 0, erased.out);
  const rec = records(erased.tree)[0];
  assert.ok(!("facilitator" in rec), "a participant was marked as a facilitator");
  const { payload } = applySuppression(archive("LIVE-1", facilitated()), [rec]);
  assert.deepStrictEqual(payload.sessions["LIVE-1"].rooms.r1.answersDeleted, {});
});

test("the mark is read as written: only `true`, and only for the account the record names", () => {
  const rec = (facilitator) => ({ locationKey: "LIVE-1", uid: "uF", clientIds: ["cF"], stableIds: [],
    at: "t", reason: "erasure request", requestAt: 0, facilitator });
  const kept = (r) => "d9" in applySuppression(archive("LIVE-1", facilitated()), [r]).payload
    .sessions["LIVE-1"].rooms.r1.answersDeleted;
  assert.strictEqual(kept(rec(true)), true);
  for (const off of [false, undefined, "true", 1]) assert.strictEqual(kept(rec(off)), false, String(off));
  /* A marked record for the student does not make the co-facilitator's
     archive the student's to lose, nor the student a facilitator of others. */
  const student = { ...rec(true), uid: "uS", clientIds: ["cS"] };
  const out = applySuppression(archive("LIVE-1", facilitated()), [student]);
  assert.strictEqual(out.payload.sessions["LIVE-1"].rooms.r1.answersDeleted.d9.text, "student words");
});

const purged = () => ({
  ops: { purgedMarkersBackfilledAt: ago(30) },
  purgedSessions: { "GONE-1": ago(40) },
  withdrawals: { "GONE-1": { uF: { research: false, erasure: true, at: ago(45) } } },
  users: { uF: { history: { "GONE-1": { code: "GONE-1", joinedAt: ago(80) } } } },
});
const erasePurged = (extra) => runOpsScript("erase-participant.js", { tree: purged(), now: NOW,
  args: ["--uid", "uF", "--session", "GONE-1", "--research-copy-checked", ...extra], env: { ERASE_CONFIRM: "1" } });

test("PURGED session: --was-facilitator is the operator's word, recorded and honoured by the restore", () => {
  const said = erasePurged(["--was-facilitator"]);
  assert.strictEqual(said.code, 0, said.out);
  assert.strictEqual(records(said.tree)[0].facilitator, true);
  assert.match(said.out, /--was-facilitator[^]*Given: the record\(s\) will say so/);
  const kept = applySuppression(archive("GONE-1", facilitated()), records(said.tree));
  assert.strictEqual(kept.payload.sessions["GONE-1"].rooms.r1.answersDeleted.d9.text, "student words");
  assert.strictEqual(kept.payload.sessions["GONE-1"].pool.cF, undefined);

  const unsaid = erasePurged([]);
  assert.strictEqual(unsaid.code, 0, unsaid.out);
  assert.ok(!("facilitator" in records(unsaid.tree)[0]));
  assert.match(unsaid.out, /If this person CO-FACILITATED[^]*--was-facilitator[^]*Not given\./);
});

test("LIVE session: --was-facilitator does not make a participant a facilitator; the database is read", () => {
  const tree = { sessions: { "LIVE-1": facilitated() } };
  const r = runOpsScript("erase-participant.js", { tree, now: NOW,
    args: ["--uid", "uF", "--session", "LIVE-1", "--was-facilitator"], env: { ERASE_CONFIRM: "1" } });
  assert.strictEqual(r.code, 0, r.out);
  assert.ok(!("facilitator" in records(r.tree)[0]));
  assert.ok(r.writes[0].paths.includes("sessions/LIVE-1/" + D9), "a participant's own withdrawn answer was kept");
});

// ------------------------------------------------------------ 2. a typed id bound to nobody

/* uidA is erased after the purge; the operator typed a client id beside it.
   cOrphan has a waiting-list row and an answer, and no binding. */
const withOrphan = () => ({
  created: { at: ago(80) },
  clientMapping: { c1: "uidA", c3: "uidB" },
  stableIdMapping: { s1: "uidA" },
  pool: { c1: { name: "Asker" }, c3: { name: "Bystander" }, cOrphan: { name: "Whose?" } },
  members: { uidA: true, uidB: true },
  rooms: { r1: {
    answers: { moduleA: { e1: { cid: "c1", text: "A" }, e2: { cid: "c3", text: "B" }, e3: { cid: "cOrphan", text: "?" } } },
    votes: { v1: { ballots: { s1: { choice: 1, at: 1 }, sLoose: { choice: 2, at: 2 } } } },
  } },
});
const typedRec = (ids) => ({ locationKey: "GONE-1", uid: "uidA", clientIds: ids.clientIds || [],
  stableIds: ids.stableIds || [], at: new Date(NOW).toISOString(), reason: "erasure request", requestAt: 0,
  sessionPurged: true, researchCopyChecked: true });
const ORPHAN_PATHS = ["pool/cOrphan", "rooms/r1/answers/moduleA/e3"];

test("RESTORE: a typed id bound to nobody that holds data is left out and listed until someone says", () => {
  const { payload, applied } = applySuppression(archive("GONE-1", withOrphan()), [typedRec({ clientIds: ["cOrphan"] })]);
  const s = payload.sessions["GONE-1"];
  assert.deepStrictEqual(Object.keys(s.pool).sort(), ["c3", "cOrphan"], "the erased person is out, the unchecked row is not touched");
  assert.strictEqual(s.rooms.r1.answers.moduleA.e3.text, "?");
  assert.strictEqual(applied[0].undecided.length, 1);
  assert.strictEqual(applied[0].undecided[0].kind, "clientId");
  assert.strictEqual(applied[0].undecided[0].id, "cOrphan");
  assert.deepStrictEqual([...applied[0].undecided[0].paths].sort(), ORPHAN_PATHS);
  assert.deepStrictEqual(applied[0].notUsed, []);
  assert.ok(!applied[0].identity.clientIds.includes("cOrphan"));
});

test("RESTORE: said theirs, the id is used; said not theirs, it is restored and reported", () => {
  const rec = typedRec({ clientIds: ["cOrphan"], stableIds: ["sLoose"] });
  const theirs = applySuppression(archive("GONE-1", withOrphan()), [rec],
    { typedIds: { theirs: ["cOrphan", "sLoose"] } });
  const s = theirs.payload.sessions["GONE-1"];
  assert.deepStrictEqual(Object.keys(s.pool), ["c3"]);
  assert.deepStrictEqual(Object.keys(s.rooms.r1.answers.moduleA), ["e2"]);
  assert.deepStrictEqual(s.rooms.r1.votes.v1.ballots, {}, "a ballot of the erased person came back");
  assert.deepStrictEqual(theirs.applied[0].undecided, []);
  assert.deepStrictEqual(theirs.applied[0].notUsed, []);

  const not = applySuppression(archive("GONE-1", withOrphan()), [rec],
    { typedIds: { notTheirs: ["cOrphan", "sLoose"] } });
  const k = not.payload.sessions["GONE-1"];
  assert.deepStrictEqual(Object.keys(k.pool).sort(), ["c3", "cOrphan"]);
  assert.deepStrictEqual(k.rooms.r1.votes.v1.ballots, { sLoose: { choice: 2, at: 2 } });
  assert.deepStrictEqual(not.applied[0].undecided, []);
  assert.deepStrictEqual(not.applied[0].notUsed, [
    { kind: "clientId", id: "cOrphan", claimed: false, decided: true },
    { kind: "stableId", id: "sLoose", claimed: false, decided: true },
  ]);
});

test("RESTORE: a typed id that holds nothing in the snapshot, or is the erased account's own, needs no word", () => {
  const { applied } = applySuppression(archive("GONE-1", withOrphan()),
    [typedRec({ clientIds: ["cNowhere", "c1"], stableIds: ["sNowhere", "s1"] })]);
  assert.deepStrictEqual(applied[0].undecided, []);
  assert.deepStrictEqual(applied[0].notUsed, []);
});

test("RESTORE: a word about an id does not reach a record that was resolved in its session, nor a bound id", () => {
  /* Not a purged-session record: applied as written, whatever is said. */
  const resolved = { ...typedRec({ clientIds: ["cOrphan"] }) };
  delete resolved.sessionPurged;
  const a = applySuppression(archive("GONE-1", withOrphan()), [resolved], { typedIds: { notTheirs: ["cOrphan"] } });
  assert.deepStrictEqual(Object.keys(a.payload.sessions["GONE-1"].pool), ["c3"]);
  /* An id the snapshot binds to ANOTHER account stays out even if called theirs. */
  const b = applySuppression(archive("GONE-1", withOrphan()), [typedRec({ clientIds: ["c3"] })],
    { typedIds: { theirs: ["c3"] } });
  assert.deepStrictEqual(Object.keys(b.payload.sessions["GONE-1"].pool).sort(), ["c3", "cOrphan"]);
  assert.deepStrictEqual(b.applied[0].notUsed, [{ kind: "clientId", id: "c3", claimed: false }]);
});

const ledger = (rec) => ({ erasures: { e1: { at: rec.at, records: [rec] } } });

test("REAL restore: the dry run lists the id and its paths; the live run refuses with exit 5 and writes nothing", () => {
  withArchive(archive("GONE-1", withOrphan()), (file) => {
    const tree = ledger(typedRec({ clientIds: ["cOrphan"] }));
    const dry = restore(tree, file, [], {});
    assert.strictEqual(dry.code, 0, dry.out);
    assert.match(dry.out, /NEEDS YOUR WORD — client id cOrphan: [^]*binds it to nobody[^]*It holds 2 path\(s\)/);
    for (const p of ORPHAN_PATHS) assert.ok(dry.out.includes("      " + p), p + "\n" + dry.out);
    assert.match(dry.out, /--typed-id-theirs cOrphan[^]*--typed-id-not-theirs cOrphan/);
    assert.match(dry.out, /1 typed id\(s\) NEED YOUR WORD[^]*live run refuses/);
    assert.doesNotMatch(dry.out, /Whose\?|uidB/, "a name or another account's id was printed");

    const live = restore(tree, file);
    assert.strictEqual(live.code, 5, live.out);
    assert.match(live.out, /REFUSED: a typed id[^]*Nothing was written/);
    assert.strictEqual(live.writes.length, 0, "the refused run wrote");
    assert.strictEqual(at(live.tree, "sessions/GONE-1"), null);
  });
});

test("REAL restore: each answer lets the live run through, and does what it says", () => {
  withArchive(archive("GONE-1", withOrphan()), (file) => {
    const tree = () => ledger(typedRec({ clientIds: ["cOrphan"] }));
    const theirs = restore(tree(), file, ["--typed-id-theirs", "cOrphan"]);
    assert.strictEqual(theirs.code, 0, theirs.out);
    assert.deepStrictEqual(Object.keys(at(theirs.tree, "sessions/GONE-1/pool")), ["c3"]);
    assert.doesNotMatch(theirs.out, /NEEDS YOUR WORD/);

    const not = restore(tree(), file, ["--typed-id-not-theirs", "cOrphan"]);
    assert.strictEqual(not.code, 0, not.out);
    assert.deepStrictEqual(Object.keys(at(not.tree, "sessions/GONE-1/pool")).sort(), ["c3", "cOrphan"]);
    assert.strictEqual(at(not.tree, "sessions/GONE-1/pool/c1"), null, "the erased person came back");
    assert.match(not.out, /NOT USED — client id cOrphan: you said it is not the erased person's/);
  });
});

test("REAL restore: an unanswered id in a session this run does not restore does not block it", () => {
  const payload = archive("GONE-1", withOrphan());
  payload.sessions["OTHER-1"] = { created: { at: ago(9) }, pool: { cz: { name: "Z" } } };
  withArchive(payload, (file) => {
    const r = restore(ledger(typedRec({ clientIds: ["cOrphan"] })), file, ["--session", "OTHER-1"]);
    assert.strictEqual(r.code, 0, r.out);
    assert.ok(at(r.tree, "sessions/OTHER-1/pool/cz"));
    assert.strictEqual(at(r.tree, "sessions/GONE-1"), null);
  });
});

test("REAL restore: a --typed-id flag with no id, or one id under both flags, stops the run (exit 2)", () => {
  withArchive(archive("GONE-1", withOrphan()), (file) => {
    const tree = ledger(typedRec({ clientIds: ["cOrphan"] }));
    for (const extra of [["--typed-id-theirs"], ["--typed-id-not-theirs", "--session", "GONE-1"],
                         ["--typed-id-theirs", "cOrphan", "--typed-id-not-theirs", "cOrphan"]]) {
      const r = restore(tree, file, extra);
      assert.strictEqual(r.code, 2, extra.join(" ") + "\n" + r.out);
      assert.strictEqual(r.writes.length, 0);
    }
  });
});

// ------------------------------------------------------------ review of #520

/* --was-facilitator is one switch and was written on EVERY purged-session
   record of the run. A false mark makes a restore keep the person's own
   withdrawn answers. */
test("PURGED sessions: --was-facilitator is refused when the run would answer more than one, and nothing is written", () => {
  const two = () => {
    const t = purged();
    t.purgedSessions["GONE-2"] = ago(39);
    t.withdrawals["GONE-2"] = { uF: { research: false, erasure: true, at: ago(44) } };
    t.users.uF.history["GONE-2"] = { code: "GONE-2", joinedAt: ago(79) };
    return t;
  };
  const run = (extra, env) => runOpsScript("erase-participant.js", { tree: two(), now: NOW,
    args: ["--uid", "uF", "--research-copy-checked", ...extra], env });
  for (const env of [{ ERASE_CONFIRM: "1" }, {}]) {
    const r = run(["--was-facilitator"], env);
    assert.strictEqual(r.code, 2, r.out);
    assert.match(r.out, /REFUSED: --was-facilitator[^]*2 purged sessions[^]*--session/);
    assert.deepStrictEqual(r.tree, two());
  }
  /* Named, it marks that session's record and no other. */
  const one = run(["--was-facilitator", "--session", "GONE-1"], { ERASE_CONFIRM: "1" });
  assert.strictEqual(one.code, 0, one.out);
  assert.deepStrictEqual(records(one.tree).map((r) => [r.locationKey, r.facilitator]), [["GONE-1", true]]);
  /* Without the flag both are answered, neither marked. */
  const both = run([], { ERASE_CONFIRM: "1" });
  assert.strictEqual(both.code, 0, both.out);
  assert.deepStrictEqual(records(both.tree).map((r) => "facilitator" in r), [false, false]);
});

/* An answer names an id, not a session, and the paths were read in one. */
test("REAL restore: one answer that settles the same id in two sessions is refused; one session at a time goes through", () => {
  const payload = archive("GONE-1", withOrphan());
  payload.sessions["GONE-2"] = withOrphan();
  const rec2 = { ...typedRec({ clientIds: ["cOrphan"] }), locationKey: "GONE-2" };
  const tree = () => ({ erasures: { e1: { at: rec2.at, records: [typedRec({ clientIds: ["cOrphan"] }), rec2] } } });
  withArchive(payload, (file) => {
    for (const flag of ["--typed-id-theirs", "--typed-id-not-theirs"]) {
      const dry = restore(tree(), file, [flag, "cOrphan"], {});
      assert.strictEqual(dry.code, 0, dry.out);
      assert.match(dry.out, /typed id cOrphan was applied in 2 sessions \(GONE-1, GONE-2\)[^]*live run refuses/);
      const live = restore(tree(), file, [flag, "cOrphan"]);
      assert.strictEqual(live.code, 5, flag + "\n" + live.out);
      assert.strictEqual(live.writes.length, 0);
    }
    const one = restore(tree(), file, ["--typed-id-theirs", "cOrphan", "--session", "GONE-1"]);
    assert.strictEqual(one.code, 0, one.out);
    assert.deepStrictEqual(Object.keys(at(one.tree, "sessions/GONE-1/pool")), ["c3"]);
    assert.strictEqual(at(one.tree, "sessions/GONE-2"), null);
  });
});

test("RESTORE: `answered` names the ids used on the operator's word, and only those that held data", () => {
  const { applied } = applySuppression(archive("GONE-1", withOrphan()),
    [typedRec({ clientIds: ["cOrphan", "cNowhere"] })], { typedIds: { theirs: ["cOrphan", "cNowhere"] } });
  assert.deepStrictEqual(applied[0].answered, [{ kind: "clientId", id: "cOrphan" }]);
});

/* Second review round. A purged code that is a session again, with the person
   in it, gets its record from the live half (mark read from the proofs): it
   does not count against the flag. And the hint does not send the operator
   into the refusal. */
test("PURGED sessions: a code that is live again does not count against --was-facilitator; the hint names --session when there are several", () => {
  const t = purged();
  t.purgedSessions["GONE-2"] = ago(39);
  t.withdrawals["GONE-2"] = { uF: { research: false, erasure: true, at: ago(44) } };
  t.users.uF.history["GONE-2"] = { code: "GONE-2", joinedAt: ago(79) };
  const hint = runOpsScript("erase-participant.js", { tree: t, now: NOW, args: ["--uid", "uF"], env: {} });
  assert.match(hint.out, /CO-FACILITATED a session above, run again for that session alone \(--session <its key>\) with --was-facilitator/);

  t.sessions = { "GONE-1": facilitated() };                 // the code is a session again, uF in it, no proof
  const r = runOpsScript("erase-participant.js", { tree: t, now: NOW,
    args: ["--uid", "uF", "--research-copy-checked", "--was-facilitator"], env: { ERASE_CONFIRM: "1" } });
  assert.strictEqual(r.code, 0, r.out);
  const marks = Object.fromEntries(records(r.tree).map((x) => [x.locationKey, x.facilitator === true]));
  assert.deepStrictEqual(marks, { "GONE-1": false, "GONE-2": true });
});
