"use strict";
/* tests/restore-consent.test.js
 *
 * A RESTORE PUTS EACH CONSENT RECORD BACK IN ITS PRIVATE NODE.
 *
 * Since shell v208 a participant's consent record (workshop / research /
 * transcript / verification answers, notice version, date) lives at
 *
 *   consents/<code>/<cid>                default tree
 *   consents/orgs/<slug>/<code>/<cid>    organisation tree
 *
 * readable by its owner and the session's facilitators only. The nightly
 * backup archives each record folded into its pool row (backup-sessions.js,
 * lib/consent-record.js), and snapshots from before v208 hold it there anyway.
 * Before this change the restore wrote the session body back as archived, so
 * every record went back to `pool/<cid>/consent`, which every member of the
 * session reads: the very exposure v208 removed. And once the client stops
 * reading the pool copy (consent phase 2), a restored participant would look
 * as though they never consented.
 *
 * The restore now takes the copy out of every pool row and writes it to the
 * private node, in the same multi-path update as the session.
 */

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { runOpsScript, at, ROOT } = require("./fixtures/run-ops-script");
const { buildRecord } = require("../scripts/lib/suppression");
const { effectiveConsent } = require("../docs/Third_session/PBL_platform/lib.js");
const {
  unfoldConsent, planConsentWrites, poolConsentPaths, assertNoPoolConsent,
} = require("../scripts/lib/restore-consent");

const NOW = Date.UTC(2026, 11, 7, 12);
const DAY = 86400000;
const FAILING = path.join(__dirname, "fixtures", "failing-update-preload.js");

const YES = { workshop: true, research: true, transcript: true, verification: true,
  version: "PIS-v13-2026-12", at: NOW - 9 * DAY };
const NO = { workshop: true, research: false, transcript: false, verification: true,
  version: "PIS-v13-2026-12", at: NOW - 9 * DAY };
const OLD_YES = { workshop: true, research: true, version: "PIS-v12-2026-10", at: NOW - 30 * DAY };

const plain = (v) => JSON.parse(JSON.stringify(v));
const ORG_KEY = "orgs/uni-x/ORG-234";
const DEF_KEY = "DEF-234";

/* A closed session as the archive holds it: two participants, each pool row
   carrying (or not) a consent copy. */
function body(consentA, consentB) {
  const row = (name, c) => Object.assign({ name, university: "Caen", at: 10, room: "Room 1" },
    c === undefined ? {} : { consent: c });
  return {
    created: { by: "Fac", at: NOW - 10 * DAY }, closed: { by: "Fac", at: NOW - 9 * DAY },
    creatorUid: "uidF",
    members: { uidA: { at: 1 }, uidB: { at: 2 } },
    clientMapping: { cA: "uidA", cB: "uidB" },
    pool: { cA: row("Ann Dupont", consentA), cB: row("Ben Sato", consentB) },
    rooms: { "Room 1": { answers: { moduleA: {
      a1: { cid: "cA", by: "Ann Dupont", university: "Caen", text: "Ann's answer", at: 30 },
      b1: { cid: "cB", by: "Ben Sato", university: "Caen", text: "Ben's answer", at: 31 },
    } } } },
  };
}

function snapshotFile(dir, sessions) {
  const file = path.join(dir, "snapshot.json");
  fs.writeFileSync(file, JSON.stringify({
    backupTakenAt: new Date(NOW - 5 * DAY).toISOString(),
    databaseUrl: "https://fake-rtdb.example.test",
    sessions,
  }));
  return file;
}

function withDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "canamed-restore-consent-"));
  try { return fn(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

function restore(file, tree, extra) {
  return runOpsScript("restore-sessions.js", Object.assign({
    tree: tree || {}, now: NOW, args: ["--file", file], env: { RESTORE_CONFIRM: "1" },
  }, extra || {}));
}

/* Every path in a database tree, or in the write log, that is a pool row's
   consent copy. The structural check every run below is held to. */
function poolCopiesInTree(tree) {
  const found = [];
  const visit = (sessionsNode, prefix) => {
    for (const code of Object.keys(sessionsNode || {})) {
      const pool = sessionsNode[code] && sessionsNode[code].pool;
      for (const cid of Object.keys(pool || {})) {
        if (pool[cid] && typeof pool[cid] === "object" && "consent" in pool[cid]) {
          found.push(prefix + code + "/pool/" + cid + "/consent");
        }
      }
    }
  };
  visit(tree.sessions, "sessions/");
  for (const slug of Object.keys(tree.orgs || {})) {
    visit(tree.orgs[slug] && tree.orgs[slug].sessions, "orgs/" + slug + "/sessions/");
  }
  return found;
}
function assertNoPoolCopy(r) {
  assert.deepStrictEqual(poolCopiesInTree(r.tree), [],
    "the restored session holds a consent copy in a pool row, which every member reads");
  for (const w of r.writes) {
    for (const p of w.paths) {
      assert.doesNotMatch(p, /(^|\/)pool\/[^/]+\/consent(\/|$)/, "a restore wrote a pool consent path");
    }
  }
}
function assertNothingPrivateLogged(out) {
  for (const s of ["Ann Dupont", "Ben Sato", "PIS-v13", "PIS-v12", "answer"]) {
    assert.ok(!out.includes(s), "the restore log carries a name or a consent record: " + s);
  }
}

// ============================================================ the pure parts

test("unfoldConsent: every pool copy comes out, as a record per client id; the input is not changed", () => {
  const before = body(YES, OLD_YES);
  const copy = plain(before);
  const r = unfoldConsent(before);
  assert.deepStrictEqual(before, copy, "the session passed in was mutated");
  assert.deepStrictEqual(r.records, { cA: YES, cB: OLD_YES });
  assert.ok(!("consent" in r.session.pool.cA) && !("consent" in r.session.pool.cB));
  const expected = body(undefined, undefined);
  assert.deepStrictEqual(r.session, expected, "anything but the consent copy changed in the body");
  assert.strictEqual(r.notRecords, 0);
});

test("unfoldConsent: a copy that is not a record is dropped, not written anywhere; a row left empty goes", () => {
  const s = body("yes", undefined);
  s.pool.cGhost = { consent: YES };
  const r = unfoldConsent(s);
  assert.deepStrictEqual(r.records, { cGhost: YES }, "a non-record copy became a record, or a record was lost");
  assert.strictEqual(r.notRecords, 1);
  assert.ok(!("consent" in r.session.pool.cA));
  assert.ok(!("cGhost" in r.session.pool), "an empty row was left behind");
});

test("integer client ids (an ARRAY from .val()): a pool copy is still taken out, a live record still read", () => {
  const s = { created: { at: 1 }, pool: [{ name: "Ann", consent: YES }, null, { name: "Ben", consent: NO }] };
  const r = unfoldConsent(s);
  assert.deepStrictEqual(r.records, { 0: YES, 2: NO });
  assert.deepStrictEqual(r.session.pool, { 0: { name: "Ann" }, 2: { name: "Ben" } });
  assert.deepStrictEqual(poolConsentPaths({ "sessions/A": s }), ["sessions/A/pool/0/consent", "sessions/A/pool/2/consent"]);
  const p = planConsentWrites({ consentsPath: "consents/A", records: { 0: YES }, live: [NO] });
  assert.strictEqual(p.updates["consents/A/0"].research, false, "a live refusal in an array node was missed");
});

test("unfoldConsent: a body with no pool, or no body, is left as it is", () => {
  for (const s of [null, undefined, {}, { created: { at: 1 } }, { pool: null }, { pool: "x" }]) {
    const r = unfoldConsent(s);
    assert.deepStrictEqual(r.records, {});
    assert.deepStrictEqual(r.session, s === undefined ? null : s);
  }
});

test("planConsentWrites: a record goes to <consentsPath>/<cid>; a live record is combined, never widened", () => {
  const live = { cA: Object.assign({}, YES, { research: false, at: NOW - DAY }), cOther: YES };
  const p = planConsentWrites({ consentsPath: "consents/X", records: { cA: YES, cB: NO }, live });
  assert.deepStrictEqual(p.updates, {
    "consents/X/cA": effectiveConsent(YES, live.cA),
    "consents/X/cB": NO,
  });
  assert.strictEqual(p.updates["consents/X/cA"].research, false, "a live refusal was widened by the snapshot");
  assert.strictEqual(p.updates["consents/X/cA"].at, NOW - DAY, "the live record's own date is not the one kept");
  assert.ok(!("consents/X/cOther" in p.updates), "a live record the snapshot does not hold was touched");
  assert.strictEqual(p.written, 2);
  assert.strictEqual(p.combined, 1);

  const narrower = planConsentWrites({ consentsPath: "consents/X", records: { cA: NO },
    live: { cA: YES } });
  assert.strictEqual(narrower.updates["consents/X/cA"].research, false,
    "a snapshot refusal must win over a live yes: true only if true in both");
});

/* ── review of #516: a flag the live record does not hold is not given ── */

const LIVE_V12 = { workshop: true, research: true, version: "PIS-v12", at: NOW - 40 * DAY };

test("planConsentWrites: an archived flag the live record does not hold is NOT written true under the live notice", () => {
  /* The reviewer's example. effectiveConsent(archived, live) would give
     transcript:true and verification:true under "PIS-v12", a notice that
     never asked, where readers saw neither before the restore. */
  const archived = Object.assign({}, YES, { version: "PIS-v13" });
  const p = planConsentWrites({ consentsPath: "consents/X", records: { cA: archived }, live: { cA: LIVE_V12 } });
  const out = p.updates["consents/X/cA"];
  assert.notStrictEqual(out.transcript, true, "transcript widened under the live record's notice");
  assert.notStrictEqual(out.verification, true, "verification widened under the live record's notice");
  assert.deepStrictEqual(out, LIVE_V12, "the live record, flags true in both, its own version and date");
  assert.strictEqual(p.combined, 1);
});

test("planConsentWrites: a live record with no flags gives none; the two the rules require are written false", () => {
  const live = { version: "PIS-v12", at: NOW - 40 * DAY };
  const p = planConsentWrites({ consentsPath: "consents/X", records: { cA: YES }, live: { cA: live } });
  assert.deepStrictEqual(p.updates["consents/X/cA"],
    { version: "PIS-v12", at: NOW - 40 * DAY, workshop: false, research: false });
});

test("planConsentWrites: a live record that is not an object refuses that participant (fail closed), counted", () => {
  for (const bad of ["yes", true, 1, ["x"]]) {
    const p = planConsentWrites({ consentsPath: "consents/X", records: { cA: YES, cB: NO },
      live: { cA: bad } });
    assert.ok(!("consents/X/cA" in p.updates), JSON.stringify(bad) + ": the archived copy was written over it");
    assert.deepStrictEqual(p.updates["consents/X/cB"], NO, "another participant was refused with it");
    assert.strictEqual(p.refused, 1);
    assert.strictEqual(p.written, 1);
  }
});

test("planConsentWrites: a live POOL copy (removed with the session body) narrows too, with or without a private record", () => {
  const poolNo = { cA: { name: "Ann", consent: NO } };
  const both = planConsentWrites({ consentsPath: "consents/X", records: { cA: YES },
    live: { cA: YES }, livePool: poolNo });
  assert.strictEqual(both.updates["consents/X/cA"].research, false, "the live pool copy's refusal was lost");
  assert.strictEqual(both.updates["consents/X/cA"].transcript, false);

  const poolOnly = planConsentWrites({ consentsPath: "consents/X", records: { cA: YES },
    live: null, livePool: { cA: { name: "Ann", consent: LIVE_V12 } } });
  assert.deepStrictEqual(poolOnly.updates["consents/X/cA"], LIVE_V12,
    "with only a live pool copy, the archived copy may not add a flag it lacks");

  const malformedPool = planConsentWrites({ consentsPath: "consents/X", records: { cA: YES },
    live: null, livePool: { cA: { name: "Ann", consent: "x" } } });
  assert.deepStrictEqual(malformedPool.updates["consents/X/cA"], YES,
    "a pool copy that is not an object is read as absent, as every reader reads it");
});

test("planConsentWrites: a participant the archive does not hold keeps their record, narrowed by their live pool copy", () => {
  const p = planConsentWrites({ consentsPath: "consents/X", records: {},
    live: { cZ: YES, cY: YES, cW: NO },
    livePool: { cZ: { consent: NO }, cY: { consent: YES }, cV: { consent: YES } } });
  assert.deepStrictEqual(p.updates, { "consents/X/cZ": NO },
    "only cZ changes: cY's copies agree, cW has no pool copy, cV has no private record to keep");
  assert.strictEqual(p.liveNarrowed, 1);
  assert.strictEqual(p.written, 0);
});

test("planConsentWrites: an erased client id gets no record, and a live leftover of theirs is removed", () => {
  const p = planConsentWrites({ consentsPath: "consents/X", records: { cA: YES, cB: YES },
    live: { cA: YES }, erasedClientIds: new Set(["cA"]) });
  assert.deepStrictEqual(p.updates, { "consents/X/cA": null, "consents/X/cB": YES });
  assert.strictEqual(p.withheld, 1);
  assert.strictEqual(p.leftoversRemoved, 1);
});

test("poolConsentPaths / assertNoPoolConsent: a pool copy is found by key and inside a value, in both trees", () => {
  assert.deepStrictEqual(poolConsentPaths({ "sessions/A": body(undefined, undefined), "consents/A/cA": YES }), []);
  assert.deepStrictEqual(poolConsentPaths({ "sessions/A": body(YES, undefined) }), ["sessions/A/pool/cA/consent"]);
  assert.deepStrictEqual(poolConsentPaths({ "orgs/u/sessions/B": body(undefined, NO) }),
    ["orgs/u/sessions/B/pool/cB/consent"]);
  assert.deepStrictEqual(poolConsentPaths({ "sessions/A/pool/cA/consent": YES }), ["sessions/A/pool/cA/consent"]);
  assert.deepStrictEqual(poolConsentPaths({ "sessions/A/pool/cA": { name: "x", consent: YES } }),
    ["sessions/A/pool/cA/consent"]);
  assert.deepStrictEqual(poolConsentPaths({ "sessions/A/pool": { cA: { consent: YES } } }),
    ["sessions/A/pool/cA/consent"]);
  assert.throws(() => assertNoPoolConsent({ "sessions/A": body(YES, undefined) }), /pool/);
  assert.doesNotThrow(() => assertNoPoolConsent({ "sessions/A": body(undefined, undefined) }));
});

// ============================================================ the REAL restore

test("REAL restore: a snapshot with the consent folded into the pool rows restores it to the private node, both trees", () => {
  withDir((dir) => {
    const file = snapshotFile(dir, { [DEF_KEY]: body(YES, NO), [ORG_KEY]: body(NO, YES) });
    const r = restore(file);
    assert.strictEqual(r.code, 0, r.out);
    assert.deepStrictEqual(at(r.tree, "consents/DEF-234"), { cA: YES, cB: NO });
    assert.deepStrictEqual(at(r.tree, "consents/orgs/uni-x/ORG-234"), { cA: NO, cB: YES });
    assert.deepStrictEqual(at(r.tree, "sessions/DEF-234"), body(undefined, undefined),
      "the session must come back whole, less the pool copies");
    assert.deepStrictEqual(at(r.tree, "orgs/uni-x/sessions/ORG-234"), body(undefined, undefined));
    assertNoPoolCopy(r);
    /* One write, holding the sessions AND the records: the Admin SDK applies a
       multi-path update all or nothing, so no moment exists where one landed
       without the other. */
    assert.deepStrictEqual(r.writes, [{ op: "update", paths: [
      "consents/DEF-234/cA", "consents/DEF-234/cB",
      "consents/orgs/uni-x/ORG-234/cA", "consents/orgs/uni-x/ORG-234/cB",
      "orgs/uni-x/sessions/ORG-234", "sessions/DEF-234",
    ] }]);
    assert.match(r.out, /Consent records: 4 to their private node \(0 narrowed against a consent already in the database\)/);
    assertNothingPrivateLogged(r.out);
  });
});

test("REAL restore: a pre-v208 snapshot (the copy only ever in the pool row) restores the same way", () => {
  withDir((dir) => {
    const s = body(OLD_YES, undefined);
    s.pool.cB.consent = "not a record";
    const file = snapshotFile(dir, { [DEF_KEY]: s });
    const r = restore(file);
    assert.strictEqual(r.code, 0, r.out);
    assert.deepStrictEqual(at(r.tree, "consents/DEF-234"), { cA: OLD_YES },
      "a copy that is not a record must not be written as one");
    assertNoPoolCopy(r);
    assert.match(r.out, /1 pool cop(y|ies) that (was|were) not a record dropped/);
  });
});

test("REAL restore: the dry run writes nothing and says what the live run will do", () => {
  withDir((dir) => {
    const file = snapshotFile(dir, { [DEF_KEY]: body(YES, NO) });
    const r = restore(file, {}, { env: {} });
    assert.strictEqual(r.code, 0, r.out);
    assert.deepStrictEqual(r.tree, {});
    assert.deepStrictEqual(r.writes, []);
    assert.match(r.out, /Consent records: 2 to their private node/);
    assert.match(r.out, /DRY RUN/);
  });
});

test("REAL restore: an erased participant gets no consent record anywhere, in either tree", () => {
  withDir((dir) => {
    const file = snapshotFile(dir, { [DEF_KEY]: body(YES, YES), [ORG_KEY]: body(YES, YES) });
    const rec = (locationKey) => buildRecord({ locationKey, identity: { uid: "uidA", clientIds: ["cA"] },
      at: new Date(NOW - DAY).toISOString() });
    const tree = {
      erasures: { "-e1": { records: [rec(DEF_KEY)] }, "-e2": { records: [rec(ORG_KEY)] } },
      /* A record of theirs left behind in the live database (an erasure that
         could no longer resolve the client id): it goes too. */
      consents: { "DEF-234": { cA: YES } },
    };
    const r = restore(file, tree);
    assert.strictEqual(r.code, 0, r.out);
    for (const [sess, cons] of [["sessions/DEF-234", "consents/DEF-234"],
      ["orgs/uni-x/sessions/ORG-234", "consents/orgs/uni-x/ORG-234"]]) {
      assert.deepStrictEqual(Object.keys(at(r.tree, sess + "/pool")), ["cB"], sess + ": the erased participant came back");
      assert.deepStrictEqual(at(r.tree, cons), { cB: YES }, cons + ": an erased participant's record is there");
    }
    assertNoPoolCopy(r);
    assert.match(r.out, /1 leftover record of an erased participant removed/);
  });
});

test("REAL restore over a live record: the result is never wider than either copy", () => {
  withDir((dir) => {
    const file = snapshotFile(dir, { [DEF_KEY]: body(YES, NO) });
    const liveA = Object.assign({}, YES, { research: false, at: NOW - DAY });
    const liveB = Object.assign({}, YES, { at: NOW - DAY });
    const tree = { consents: { "DEF-234": { cA: liveA, cB: liveB, cC: YES } } };
    const r = restore(file, tree);
    assert.strictEqual(r.code, 0, r.out);
    const after = at(r.tree, "consents/DEF-234");
    assert.strictEqual(after.cA.research, false, "a live withdrawal was undone by the restore");
    assert.strictEqual(after.cB.research, false, "the snapshot's refusal was lost to a live yes");
    assert.strictEqual(after.cB.transcript, false);
    assert.deepStrictEqual(after.cA, effectiveConsent(YES, liveA));
    assert.deepStrictEqual(after.cB, effectiveConsent(NO, liveB));
    assert.deepStrictEqual(after.cC, YES, "a live record the snapshot does not hold was changed");
    assertNoPoolCopy(r);
    assert.match(r.out, /\(2 narrowed against a consent already in the database\)/);
  });
});

test("REAL restore: the reviewer's example — no archived flag appears under a live notice that never asked", () => {
  withDir((dir) => {
    const archived = Object.assign({}, YES, { version: "PIS-v13" });
    const file = snapshotFile(dir, { [DEF_KEY]: body(archived, undefined) });
    const r = restore(file, { consents: { "DEF-234": { cA: LIVE_V12 } } });
    assert.strictEqual(r.code, 0, r.out);
    const after = at(r.tree, "consents/DEF-234/cA");
    assert.notStrictEqual(after.transcript, true);
    assert.notStrictEqual(after.verification, true);
    assert.deepStrictEqual(after, LIVE_V12);
  });
});

test("REAL restore over a live session: the live pool copy's refusal survives the session body being replaced", () => {
  withDir((dir) => {
    const file = snapshotFile(dir, { [DEF_KEY]: body(YES, undefined) });
    const live = body(NO, undefined);
    live.pool.cZ = { name: "Zoe", at: 11, consent: NO };
    const tree = { sessions: { "DEF-234": live }, consents: { "DEF-234": { cA: YES, cZ: YES } } };
    const r = restore(file, tree);
    assert.strictEqual(r.code, 0, r.out);
    assert.strictEqual(at(r.tree, "consents/DEF-234/cA/research"), false,
      "an archived and private yes outvoted the live pool copy's no");
    assert.strictEqual(at(r.tree, "consents/DEF-234/cZ/research"), false,
      "a participant the archive does not hold lost their pool refusal with the session body");
    assertNoPoolCopy(r);
    assert.match(r.out, /1 live record\(s\) narrowed by the live pool copy the restore removes/);
    assertNothingPrivateLogged(r.out);
  });
});

test("REAL restore: a live record that is not an object refuses that participant and is left as it is", () => {
  withDir((dir) => {
    const file = snapshotFile(dir, { [DEF_KEY]: body(YES, NO) });
    const r = restore(file, { consents: { "DEF-234": { cA: "garbage" } } });
    assert.strictEqual(r.code, 0, r.out);
    assert.deepStrictEqual(at(r.tree, "consents/DEF-234"), { cA: "garbage", cB: NO });
    assertNoPoolCopy(r);
    assert.match(r.out, /1 participant\(s\) refused \(live record not an object, left as it is\)/);
  });
});

test("REAL restore: an unreadable live pool stops the run before anything is written", () => {
  withDir((dir) => {
    const file = snapshotFile(dir, { [DEF_KEY]: body(YES, NO) });
    const tree = { sessions: { "DEF-234": body(NO, NO) } };
    const r = restore(file, tree, { throwOn: "sessions/DEF-234/pool" });
    assert.strictEqual(r.code, 4, r.out);
    assert.deepStrictEqual(r.tree, tree);
  });
});

test("REAL restore: exit codes as the header states them — unreadable or non-JSON file 1, no sessions 2, no --file 2", () => {
  withDir((dir) => {
    const run = (args) => runOpsScript("restore-sessions.js", { tree: {}, now: NOW, args, env: {} });
    assert.strictEqual(run(["--file", path.join(dir, "missing.json")]).code, 1);
    const bad = path.join(dir, "bad.json");
    fs.writeFileSync(bad, "{not json");
    assert.strictEqual(run(["--file", bad]).code, 1);
    const empty = path.join(dir, "empty.json");
    fs.writeFileSync(empty, JSON.stringify({ backupTakenAt: "x" }));
    assert.strictEqual(run(["--file", empty]).code, 2);
    assert.strictEqual(run([]).code, 2);
  });
  const src = fs.readFileSync(path.join(ROOT, "scripts", "restore-sessions.js"), "utf8");
  assert.match(src, /1 {2}anything that failed without a code of its own: the file cannot be\s+\*\s+read or is not JSON/);
  assert.match(src, /2 {2}no --file, or a JSON file with no `sessions` object/);
});

test("REAL restore: a reserved key — the dry run still prints the plan and names it; the live run refuses and writes nothing", () => {
  withDir((dir) => {
    const file = snapshotFile(dir, { orgs: body(YES, NO), [DEF_KEY]: body(YES, NO) });
    const dry = restore(file, {}, { env: {} });
    assert.strictEqual(dry.code, 0, dry.out);
    assert.match(dry.out, /Would restore 2 session\(s\)/);
    assert.match(dry.out, /1 key\(s\) name no session location and will be REFUSED by the live run.*: orgs/);
    assert.match(dry.out, /DRY RUN/);
    const live = restore(file, {});
    assert.strictEqual(live.code, 1, live.out);
    assert.deepStrictEqual(live.tree, {}, "a restore holding a reserved key wrote something");
    assert.deepStrictEqual(live.writes, []);
  });
});

test("REAL restore: when the write fails nothing lands — no session, no record, no pool copy — and the run is red", () => {
  withDir((dir) => {
    const file = snapshotFile(dir, { [DEF_KEY]: body(YES, NO), [ORG_KEY]: body(NO, YES) });
    const r = restore(file, {}, { preloads: [FAILING] });
    assert.strictEqual(r.code, 1, r.out);
    assert.deepStrictEqual(r.tree, {}, "a failed restore left part of its write behind");
    assert.doesNotMatch(r.out, /RESTORED/);
  });
});

test("REAL restore: an unreadable consents node stops the run before anything is written", () => {
  /* Unreadable looks exactly like empty, and "empty" would let the snapshot's
     yes stand over a live withdrawal. */
  withDir((dir) => {
    const file = snapshotFile(dir, { [DEF_KEY]: body(YES, NO) });
    const tree = { consents: { "DEF-234": { cA: NO } } };
    const r = restore(file, tree, { throwOn: "consents/DEF-234" });
    assert.strictEqual(r.code, 4, r.out);
    assert.deepStrictEqual(r.tree, tree, "the restore wrote although a live record could not be read");
    assert.match(r.out, /Refusing to restore/);
  });
});

// ============================================================ round trip

/* A live database as v208+ leaves it: records at their private node, one
   legacy pool copy from an older shell, one participant with both. */
function liveDatabase() {
  const def = body(undefined, OLD_YES);
  const org = body(undefined, undefined);
  return {
    sessions: { "DEF-234": def },
    orgs: { "uni-x": { sessions: { "ORG-234": org } } },
    consents: {
      "DEF-234": { cA: YES, cB: NO },
      orgs: { "uni-x": { "ORG-234": { cA: NO, cB: YES } } },
    },
  };
}

function backup(tree, dir) {
  const out = path.join(dir, "backup.json");
  const r = runOpsScript("backup-sessions.js", { tree, now: NOW,
    env: { BACKUP_OUT_PATH: out, BACKUP_S3_BUCKET: "", BACKUP_GCS_BUCKET: "", BACKUP_REQUIRE_GCS: "" } });
  assert.strictEqual(r.code, 0, r.out);
  return out;
}

test("ROUND TRIP: the real backup, then the real restore onto an empty database — every record private, none in the pool", () => {
  withDir((dir) => {
    const live = liveDatabase();
    const file = backup(live, dir);
    const r = restore(file, {});
    assert.strictEqual(r.code, 0, r.out);
    assert.deepStrictEqual(at(r.tree, "consents/DEF-234"), {
      cA: YES, cB: effectiveConsent(OLD_YES, NO),
    });
    assert.deepStrictEqual(at(r.tree, "consents/orgs/uni-x/ORG-234"), { cA: NO, cB: YES });
    assert.deepStrictEqual(at(r.tree, "sessions/DEF-234"), body(undefined, undefined));
    assert.deepStrictEqual(at(r.tree, "orgs/uni-x/sessions/ORG-234"), body(undefined, undefined));
    assertNoPoolCopy(r);
  });
});

test("ROUND TRIP over the same live database: nothing is widened, the legacy pool copy is gone", () => {
  withDir((dir) => {
    const live = liveDatabase();
    const file = backup(live, dir);
    const r = restore(file, live);
    assert.strictEqual(r.code, 0, r.out);
    assert.deepStrictEqual(at(r.tree, "consents/DEF-234/cA"), YES);
    assert.strictEqual(at(r.tree, "consents/DEF-234/cB/research"), false);
    assertNoPoolCopy(r);
  });
});

test("ROUND TRIP: the research export reads the same participants after a restore as before it", () => {
  const exportOf = (tree) => {
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "canamed-restore-export-"));
    try {
      const run = runOpsScript("pseudonymise-export.js", { tree, now: NOW,
        env: { EXPORT_OUT_DIR: outDir, EXPORT_GCS_BUCKET: "", EXPORT_REQUIRE_GCS: "",
               BACKUP_S3_BUCKET: "", SCW_ACCESS_KEY: "", SCW_SECRET_KEY: "" } });
      assert.strictEqual(run.code, 0, run.out);
      const name = fs.readdirSync(outDir).find((f) => f.startsWith("canamed-pseudonymised-"));
      assert.ok(name, "the export wrote no file:\n" + run.out);
      return JSON.parse(fs.readFileSync(path.join(outDir, name), "utf8")).sessions;
    } finally {
      fs.rmSync(outDir, { recursive: true, force: true });
    }
  };
  withDir((dir) => {
    const live = liveDatabase();
    const before = exportOf(live);
    assert.ok(Object.keys(before).length >= 1, "fixture: nobody is exported, so this would pass on anything");
    const file = backup(live, dir);
    const r = restore(file, {});
    assert.strictEqual(r.code, 0, r.out);
    const after = exportOf(r.tree);
    assert.deepStrictEqual(after, before,
      "a restored participant is read differently by the research export");
    /* Default tree: Ann yes, Ben no. Organisation tree: the other way round. */
    const def = JSON.stringify(after["DEF-234"]);
    const org = JSON.stringify(after[ORG_KEY]);
    assert.ok(def.includes("Ann's answer") && org.includes("Ben's answer"),
      "a participant who consented was lost by the restore");
    assert.ok(!def.includes("Ben's answer") && !org.includes("Ann's answer"),
      "a participant who refused is in the export after a restore");
  });
});

// ============================================================ structure

test("STRUCTURE: the restore script checks its update for a pool consent path right before writing it", () => {
  const src = fs.readFileSync(path.join(ROOT, "scripts", "restore-sessions.js"), "utf8");
  const guard = src.indexOf("assertNoPoolConsent(updates)");
  const write = src.indexOf("db.ref().update(updates)");
  assert.ok(guard > 0, "restore-sessions.js no longer checks its update for pool consent copies");
  assert.ok(write > guard, "the check must come before the write");
  assert.strictEqual(src.split("db.ref().update(").length - 1, 1,
    "the restore writes in more than one update: the sessions and the records can then come apart");
});
