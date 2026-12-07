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
  unfoldConsent, planConsentWrites, poolConsentPaths, assertNoPoolConsent, CONSENT_FIELDS, VERSION_MAX,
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
  const p = planConsentWrites({ consentsPath: "consents/A", records: { 0: YES }, live: [NO],
    restoredPool: r.session.pool });
  assert.strictEqual(p.updates["consents/A/0"].research, false, "a live refusal in an array node was missed");
});

test("unfoldConsent: a body with no pool, or no body, is left as it is", () => {
  for (const s of [null, undefined, {}, { created: { at: 1 } }, { pool: null }, { pool: "x" }]) {
    const r = unfoldConsent(s);
    assert.deepStrictEqual(r.records, {});
    assert.deepStrictEqual(r.session, s === undefined ? null : s);
  }
});

/* The restored body's pool rows, for the client ids given. planConsentWrites
   writes only for a client id that has one. */
const rows = (...cids) => Object.fromEntries(cids.map((c) => [c, { name: "N " + c, at: 1 }]));
/* For the tests about the rule between copies: every archived client id has a
   row in the restored body unless the test says otherwise. */
const planFor = (args) => planConsentWrites(Object.assign(
  { restoredPool: rows(...Object.keys(args.records || {})) }, args));

/* ── the rule's own shape, read from database.rules.json ── */

const RULES = JSON.parse(fs.readFileSync(
  path.join(ROOT, "docs", "Third_session", "PBL_platform", "database.rules.json"), "utf8")).rules;
function ruleShape(node) {
  const v = node[".validate"];
  const fields = Object.keys(node).filter((k) => !k.startsWith(".") && !k.startsWith("$")).sort();
  const types = {};
  for (const f of fields) {
    const m = /newData\.(isBoolean|isString|isNumber)\(\)/.exec(node[f][".validate"] || "");
    types[f] = m ? m[1] : null;
  }
  const req = /hasChildren\(\[([^\]]*)\]\)/.exec(v);
  return {
    fields, types,
    required: req ? req[1].split(",").map((s) => s.trim().replace(/'/g, "")) : [],
    versionMax: Number((/child\('version'\)\.val\(\)\.length <= (\d+)/.exec(v) || [])[1]),
    purposeValue: (/child\('purpose'\)\.val\(\) == '([a-z]+)'/.exec(v) || [])[1],
    purposeNeedsNoResearch: /child\('research'\)\.val\(\) == false/.test(v),
    purposeNeedsNoTranscript: /child\('transcript'\)\.val\(\) != true/.test(v),
    otherRefused: node.$other && node.$other[".validate"] === false,
  };
}
const SHAPE = ruleShape(RULES.consents.$sessionId.$clientId);
const typeOk = { isBoolean: (x) => typeof x === "boolean", isString: (x) => typeof x === "string",
  isNumber: (x) => typeof x === "number" && Number.isFinite(x) };
/* Would the rule accept this record's SHAPE? (Its `at` window is about a
   client writing now, not a shape, and the Admin SDK is not held to it.) */
function passesRuleShape(rec, sessionPurpose) {
  if (!rec || typeof rec !== "object" || Array.isArray(rec)) return false;
  if (SHAPE.otherRefused && Object.keys(rec).some((k) => !SHAPE.fields.includes(k))) return false;
  if (SHAPE.required.some((k) => !(k in rec))) return false;
  for (const k of Object.keys(rec)) if (!typeOk[SHAPE.types[k]](rec[k])) return false;
  if (rec.version.length > SHAPE.versionMax) return false;
  if ("purpose" in rec) {
    if (rec.purpose !== SHAPE.purposeValue || sessionPurpose !== SHAPE.purposeValue) return false;
    if (SHAPE.purposeNeedsNoResearch && rec.research !== false) return false;
    if (SHAPE.purposeNeedsNoTranscript && rec.transcript === true) return false;
  }
  return true;
}

test("STRUCTURE: the consent rule's field list, read from database.rules.json, is the sanitiser's, in both trees", () => {
  assert.ok(SHAPE.fields.length >= 6 && SHAPE.required.length >= 4 && SHAPE.versionMax > 0 && SHAPE.purposeValue,
    "the rule could not be read: " + JSON.stringify(SHAPE));
  assert.ok(SHAPE.otherRefused, "the rule no longer refuses other fields; the checker below assumes it does");
  assert.deepStrictEqual(ruleShape(RULES.consents.orgs.$orgSlug.$sessionId.$clientId), SHAPE,
    "the two trees' consent rules differ");
  assert.deepStrictEqual([...CONSENT_FIELDS].sort(), SHAPE.fields,
    "the sanitiser keeps a different field list from the one the rule accepts");
  assert.ok(passesRuleShape(YES, "research") && passesRuleShape(OLD_YES, "research"), "the checker refuses a valid record");
  assert.ok(!passesRuleShape(Object.assign({ note: "x" }, YES), "research"), "the checker accepts another field");
});

/* ── which client ids get a record at all ── */

test("planConsentWrites: nothing for a client id with no pool row in the restored body (joined after the snapshot, another session's)", () => {
  const p = planConsentWrites({ consentsPath: "c", records: { cA: YES }, restoredPool: rows("cA"),
    live: { cN: YES, cA: YES }, livePool: { cN: { name: "New", consent: NO }, cM: { name: "Other", consent: YES } } });
  assert.deepStrictEqual(Object.keys(p.updates), ["c/cA"],
    "a record was written or rewritten for a client id the restored session does not hold");
  assert.strictEqual(p.refused, 0);
});

test("planConsentWrites: an archived copy whose row was only that copy (no row left) writes nothing, counted", () => {
  const r = unfoldConsent({ pool: { cG: { consent: YES }, cA: { name: "Ann", consent: NO } } });
  const p = planConsentWrites({ consentsPath: "c", records: r.records, restoredPool: r.session.pool, live: null });
  assert.deepStrictEqual(p.updates, { "c/cA": NO });
  assert.strictEqual(p.noRow, 1);
});

test("planConsentWrites: an erased participant's live leftover under a client id the snapshot never held gets nothing", () => {
  const p = planConsentWrites({ consentsPath: "c", records: { cB: YES }, restoredPool: rows("cB"),
    live: null, livePool: { cX: { name: "Erased", consent: YES } }, erasedClientIds: new Set(["cA"]) });
  assert.deepStrictEqual(p.updates, { "c/cB": YES });
});

test("planConsentWrites: an erased client id with only a live pool copy — no write, withheld unchanged", () => {
  const p = planConsentWrites({ consentsPath: "c", records: {}, restoredPool: rows("cE"), live: null,
    livePool: { cE: { consent: YES } }, erasedClientIds: new Set(["cE"]) });
  assert.deepStrictEqual(p.updates, {});
  assert.strictEqual(p.withheld, 0);
});

test("planConsentWrites: the cZ example — no archived copy: never revoked beyond what readers saw; nothing if not in the body", () => {
  const priv = { workshop: true, research: true, transcript: true, version: "v13", at: NOW - DAY };
  const poolNo = { workshop: true, research: false, version: "v12", at: NOW - 40 * DAY };
  const gone = planConsentWrites({ consentsPath: "c", records: {}, restoredPool: rows(),
    live: { cZ: priv }, livePool: { cZ: { consent: poolNo } } });
  assert.deepStrictEqual(gone.updates, {}, "the restore wrote for a participant not in the restored session");
  /* Still in the session (round 4): readers saw research false (the pool
     copy) and transcript true (only the private record holds it). */
  const kept = planConsentWrites({ consentsPath: "c", records: {}, restoredPool: rows("cZ"),
    live: { cZ: priv }, livePool: { cZ: { consent: poolNo } } });
  assert.deepStrictEqual(kept.updates["c/cZ"], Object.assign({}, priv, { research: false }));
});

/* ── the rule between copies, for an archived participant ── */

test("planConsentWrites: a record goes to <consentsPath>/<cid>; a live record is narrowed, never widened", () => {
  const live = { cA: Object.assign({}, YES, { research: false, at: NOW - DAY }), cOther: YES };
  const p = planFor({ consentsPath: "consents/X", records: { cA: YES, cB: NO }, live });
  assert.deepStrictEqual(p.updates, {
    "consents/X/cA": Object.assign({}, YES, { research: false, at: NOW - DAY }),
    "consents/X/cB": NO,
  });
  assert.ok(!("consents/X/cOther" in p.updates), "a live record the snapshot does not hold was touched");
  assert.strictEqual(p.written, 2);
  assert.strictEqual(p.combined, 1);
  const narrower = planFor({ consentsPath: "consents/X", records: { cA: NO }, live: { cA: YES } });
  assert.strictEqual(narrower.updates["consents/X/cA"].research, false);
});

const LIVE_V12 = { workshop: true, research: true, version: "PIS-v12", at: NOW - 40 * DAY };

test("planConsentWrites: an archived flag the live record does not hold is NOT written true under the live notice", () => {
  const archived = Object.assign({}, YES, { version: "PIS-v13" });
  const p = planFor({ consentsPath: "consents/X", records: { cA: archived }, live: { cA: LIVE_V12 } });
  const out = p.updates["consents/X/cA"];
  assert.notStrictEqual(out.transcript, true);
  assert.notStrictEqual(out.verification, true);
  assert.deepStrictEqual(out, LIVE_V12);
});

test("planConsentWrites: a live record with no flags gives none; the two the rules require are written false", () => {
  const live = { version: "PIS-v12", at: NOW - 40 * DAY };
  const p = planFor({ consentsPath: "consents/X", records: { cA: YES }, live: { cA: live } });
  assert.deepStrictEqual(p.updates["consents/X/cA"],
    { version: "PIS-v12", at: NOW - 40 * DAY, workshop: false, research: false });
});

test("planConsentWrites: a live record that is not an object refuses that participant (fail closed), counted", () => {
  for (const bad of ["yes", true, 1, ["x"]]) {
    const p = planFor({ consentsPath: "consents/X", records: { cA: YES, cB: NO }, live: { cA: bad } });
    assert.ok(!("consents/X/cA" in p.updates), JSON.stringify(bad));
    assert.deepStrictEqual(p.updates["consents/X/cB"], NO);
    assert.strictEqual(p.refused, 1);
  }
});

test("planConsentWrites: the EFFECTIVE live consent (pool copy and private record, merged as readers merge them) is the live side", () => {
  const priv = { workshop: true, research: true, transcript: true, version: "v13", at: NOW - DAY };
  const pool = { workshop: true, research: true, version: "v12", at: NOW - 40 * DAY };
  assert.deepStrictEqual(planFor({ consentsPath: "c", records: { cA: YES }, live: { cA: priv },
    livePool: { cA: { consent: pool } } }).updates["c/cA"], priv);
  const both = planFor({ consentsPath: "c", records: { cA: YES }, live: { cA: YES },
    livePool: { cA: { name: "Ann", consent: NO } } });
  assert.strictEqual(both.updates["c/cA"].research, false, "the live pool copy's refusal was lost");
  const poolOnly = planFor({ consentsPath: "c", records: { cA: YES }, live: null,
    livePool: { cA: { consent: LIVE_V12 } } });
  assert.deepStrictEqual(poolOnly.updates["c/cA"], LIVE_V12);
  const odd = planFor({ consentsPath: "c", records: { cA: YES }, live: null, livePool: { cA: { consent: "x" } } });
  assert.deepStrictEqual(odd.updates["c/cA"], YES, "a pool copy that is not an object is read as absent");
});

test("planConsentWrites: an older archived copy that lacks a later flag turns it false (true only if true in both)", () => {
  const out = planFor({ consentsPath: "c", records: { cA: OLD_YES }, live: { cA: YES } }).updates["c/cA"];
  assert.strictEqual(out.transcript, false);
  assert.strictEqual(out.verification, false);
  assert.strictEqual(out.research, true);
  assert.strictEqual(out.version, YES.version);
});

test("planConsentWrites: string or number flag values never become true", () => {
  const odd = { workshop: "true", research: 1, transcript: "yes", version: "v", at: 1 };
  const outs = [
    planFor({ consentsPath: "c", records: { cA: YES }, live: { cA: odd } }).updates["c/cA"],
    planFor({ consentsPath: "c", records: { cA: odd }, live: { cA: YES } }).updates["c/cA"],
    planFor({ consentsPath: "c", records: { cA: odd }, live: null }).updates["c/cA"],
    planFor({ consentsPath: "c", records: { cA: YES }, live: { cA: YES }, livePool: { cA: { consent: odd } } }).updates["c/cA"],
  ];
  for (const out of outs) {
    for (const k of ["workshop", "research", "transcript"]) assert.notStrictEqual(out[k], true, JSON.stringify(out));
    assert.ok(passesRuleShape(out, "research"), JSON.stringify(out));
  }
});

test("planConsentWrites: livePool as an ARRAY (integer client ids) is read as a map", () => {
  const p = planFor({ consentsPath: "c", records: { 0: YES }, live: [YES],
    livePool: [{ name: "Ann", consent: NO }] });
  assert.strictEqual(p.updates["c/0"].research, false, "the live pool copy in an array pool was missed");
});

/* ── finding A: only what the rule accepts reaches the private node ── */

test("planConsentWrites: fields the consents rule refuses never reach the private node (archived, live pool, live private)", () => {
  const junk = { note: "x", verification: "yes", name: "Ann Dupont" };
  const cases = [
    planFor({ consentsPath: "c", records: { cA: Object.assign({}, YES, junk) }, live: null }),
    planFor({ consentsPath: "c", records: { cA: YES }, live: { cA: YES },
      livePool: { cA: { consent: Object.assign({}, YES, junk) } } }),
    planFor({ consentsPath: "c", records: { cA: YES }, live: { cA: Object.assign({}, YES, junk) } }),
  ];
  for (const p of cases) {
    const out = p.updates["c/cA"];
    assert.ok(out, "nothing was written");
    assert.ok(!("note" in out) && !("name" in out), "a field the rule refuses was written: " + JSON.stringify(out));
    assert.notStrictEqual(out.verification, "yes");
    assert.ok(passesRuleShape(out, "research"), JSON.stringify(out));
  }
});

test("planConsentWrites: per field — version and at only with their types, purpose only where the rule allows it, else refused", () => {
  const base = { workshop: true, research: false, version: "v", at: 5 };
  const ok = (rec, purpose) => planFor({ consentsPath: "c", records: { cA: rec }, live: null, sessionPurpose: purpose });
  assert.deepStrictEqual(ok(Object.assign({ purpose: "teaching" }, base), "teaching").updates["c/cA"],
    Object.assign({ purpose: "teaching" }, base), "a valid teaching record lost its purpose");
  assert.deepStrictEqual(ok(Object.assign({ purpose: "teaching" }, base), "research").updates["c/cA"], base,
    "purpose kept in a session that is not a teaching one");
  assert.deepStrictEqual(ok(Object.assign({}, base, { purpose: "teaching", research: true }), "teaching").updates["c/cA"],
    Object.assign({}, base, { research: true }), "purpose kept beside research:true");
  assert.deepStrictEqual(ok(Object.assign({ purpose: 3 }, base), "teaching").updates["c/cA"], base);
  for (const bad of [{ version: 13 }, { version: "x".repeat(41) }, { at: "5" }, { at: null }, { version: undefined }]) {
    const p = ok(Object.assign({}, base, bad), "research");
    assert.deepStrictEqual(p.updates, {}, JSON.stringify(bad) + ": a record the rule would refuse was written");
    assert.strictEqual(p.refused, 1);
  }
});

/* ── finding E: sampled over every flag, every copy ── */

/* ── round 4: a participant in the restored body with no archived copy ── */

test("planConsentWrites: in the body, no archived copy — the private record is narrowed to what readers saw (the round-4 example)", () => {
  const p = planConsentWrites({ consentsPath: "c", records: {}, restoredPool: rows("cA"),
    live: { cA: YES }, livePool: { cA: { name: "Ann", consent: NO } } });
  const out = p.updates["c/cA"];
  assert.ok(out, "nothing written: the private record alone would now say research true");
  assert.strictEqual(out.research, false, "the live pool copy's refusal went with the body");
  assert.strictEqual(out.transcript, false);
  assert.strictEqual(out.version, YES.version, "the private record's own fields are kept");
  assert.ok(passesRuleShape(out, "research"));
});

test("planConsentWrites: in the body, no archived copy — nothing without a private record, without a pool copy, or when nothing changes", () => {
  const none = (args) => planConsentWrites(Object.assign({ consentsPath: "c", records: {}, restoredPool: rows("cA") }, args)).updates;
  assert.deepStrictEqual(none({ live: null, livePool: { cA: { consent: YES } } }), {}, "a record was created from a pool copy alone");
  assert.deepStrictEqual(none({ live: { cA: YES }, livePool: null }), {});
  assert.deepStrictEqual(none({ live: { cA: YES }, livePool: { cA: { consent: "x" } } }), {});
  assert.deepStrictEqual(none({ live: { cA: YES }, livePool: { cA: { consent: Object.assign({}, YES, { version: "old" }) } } }), {},
    "the two copies agree: nothing to write");
  /* A flag only the private record holds stays as it is: the pool copy lacks
     it, so readers saw the private record's value. */
  const priv = { workshop: true, research: true, transcript: true, version: "v13", at: NOW - DAY };
  assert.deepStrictEqual(none({ live: { cA: priv },
    livePool: { cA: { consent: { workshop: true, research: true, version: "v12", at: 1 } } } }), {});
  /* Never a true flag the private record did not hold, even if the pool copy holds it. */
  const narrow = { workshop: true, research: false, version: "v", at: 1 };
  const out = none({ live: { cA: narrow }, livePool: { cA: { consent: Object.assign({}, YES, { research: false, workshop: false }) } } });
  assert.strictEqual(out["c/cA"].workshop, false);
  assert.ok(!("transcript" in out["c/cA"]) || out["c/cA"].transcript !== true);
});

test("planConsentWrites: a refusal while a live pool copy existed is counted on its own (the operator checks it by hand)", () => {
  const p = planConsentWrites({ consentsPath: "c", records: { cA: YES, cB: YES }, restoredPool: rows("cA", "cB", "cC"),
    live: { cA: "bad", cB: { workshop: true, research: true, version: 9, at: 1 }, cC: { research: true, version: 9, at: 1 } },
    livePool: { cA: { consent: NO }, cC: { consent: NO } } });
  /* cA: malformed, pool copy -> refused; readers then see no consent at all,
     nothing to check. cB: invalid version, no pool copy -> refused; readers saw
     that record already. cC: no archived copy, record would be invalid, its
     research:true is a yes readers saw as no (the pool copy) -> hand check. */
  assert.strictEqual(p.refused, 3);
  assert.strictEqual(p.handCheck, 1);
  assert.deepStrictEqual(p.updates, {});
});

test("planConsentWrites: the hand check counts only a remaining private record saying yes where readers saw no", () => {
  const invalidYes = { workshop: true, research: true, version: 9, at: 1 };
  const plan = (priv, pool) => planConsentWrites({ consentsPath: "c", records: {}, restoredPool: rows("cA"),
    live: { cA: priv }, livePool: { cA: { consent: pool } } });
  assert.strictEqual(plan(invalidYes, NO).handCheck, 1, "research yes in the record, no in what readers saw");
  const agree = plan(invalidYes, { workshop: true, research: true, version: "v", at: 1 });
  assert.strictEqual(agree.refused, 1, "the record is still not one the rule accepts");
  assert.strictEqual(agree.handCheck, 0, "nothing narrows: readers saw the same yes");
  assert.strictEqual(plan("bad", NO).handCheck, 0);
});

test("planConsentWrites: rewritten in the rule's shape only is counted apart from narrowed (the reviewer's note:\"x\" example)", () => {
  const plan = (priv, pool) => planConsentWrites({ consentsPath: "c", records: {}, restoredPool: rows("cA"),
    live: { cA: priv }, livePool: { cA: { consent: pool } } });
  const reshaped = plan(Object.assign({ note: "x" }, YES), YES);
  assert.deepStrictEqual(reshaped.updates, { "c/cA": YES });
  assert.strictEqual(reshaped.liveReshaped, 1);
  assert.strictEqual(reshaped.liveNarrowed, 0);
  const narrowed = plan(Object.assign({ note: "x" }, YES), NO);
  assert.strictEqual(narrowed.updates["c/cA"].research, false);
  assert.strictEqual(narrowed.liveNarrowed, 1);
  assert.strictEqual(narrowed.liveReshaped, 0);
});

test("STRUCTURE: the sanitiser's version limit is the rule's", () => {
  assert.strictEqual(VERSION_MAX, SHAPE.versionMax, "database.rules.json and the sanitiser disagree on the version limit");
});

/* ── sampled over every flag, every copy, purpose and version ── */

test("planConsentWrites: sampled — archived and unarchived participants; never wider, written when it should be, always the rule's shape", () => {
  /* The full product is far too large to enumerate, so this draws 40 000
     cases from a fixed seed (mulberry32), the same on every run. The
     properties below are stated on their own, not as a copy of sanitise(). */
  let seed = 516;
  const rnd = () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const pick = (xs) => xs[Math.floor(rnd() * xs.length)];
  const FLAG = ["workshop", "research", "transcript", "verification"];
  const ABSENT = Symbol("absent");
  const LONG = "v".repeat(SHAPE.versionMax + 1);
  const copy = (version) => {
    const c = { version: pick([version, version, version, 7, LONG]), at: pick([1, 2, 3, "3"]) };
    for (const k of FLAG) { const v = pick([true, false, ABSENT, "yes"]); if (v !== ABSENT) c[k] = v; }
    const purpose = pick([ABSENT, ABSENT, "teaching", "other"]);
    if (purpose !== ABSENT) c.purpose = purpose;
    if (rnd() < 0.2) c.note = "x";
    return c;
  };
  const validVersion = (v) => typeof v === "string" && v.length <= SHAPE.versionMax;
  const validAt = (a) => typeof a === "number" && Number.isFinite(a);
  const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  let writes = 0, unarchivedWrites = 0, purposeKept = 0, needsNarrowing = 0;
  for (let i = 0; i < 40000; i++) {
    const hasArchive = rnd() < 0.7;
    const archived = hasArchive ? copy("a") : undefined;
    const privState = pick(["absent", "valid", "malformed"]);
    const poolState = pick(["absent", "valid", "nonObject"]);
    const priv = privState === "valid" ? copy("p") : privState === "malformed" ? "bad" : undefined;
    const pool = poolState === "valid" ? copy("o") : poolState === "nonObject" ? "x" : undefined;
    const inBody = rnd() < 0.85;
    const sessionPurpose = pick(["teaching", "research", undefined]);
    const label = JSON.stringify({ i, archived, priv, pool, inBody, sessionPurpose });
    const p = planConsentWrites({ consentsPath: "c", records: hasArchive ? { cA: archived } : {},
      restoredPool: inBody ? rows("cA") : rows("cB"), sessionPurpose,
      live: priv === undefined ? null : { cA: priv },
      livePool: pool === undefined ? null : { cA: { name: "Ann", consent: pool } } });
    const out = p.updates["c/cA"];
    if (!inBody) { assert.deepStrictEqual(p.updates, {}, label + ": written for a client id not in the body"); continue; }
    const seen = isObj(priv) || isObj(pool) ? effectiveConsent(isObj(pool) ? pool : undefined, priv) : null;
    if (out !== undefined) {
      writes++;
      assert.ok(passesRuleShape(out, sessionPurpose), label + ": " + JSON.stringify(out));
      assert.ok(Object.keys(out).every((k) => SHAPE.fields.includes(k)), label);
      for (const k of FLAG) {
        if (out[k] !== true) continue;
        if (seen) assert.strictEqual(seen[k], true, label + ": " + k + " wider than readers saw live");
        if (hasArchive) assert.strictEqual(archived[k], true, label + ": " + k + " wider than the archived copy");
        else assert.strictEqual(priv[k], true, label + ": " + k + " true where the private record did not hold it");
      }
      if (out.purpose !== undefined) purposeKept++;
    }
    if (hasArchive) {
      if (privState === "malformed") { assert.strictEqual(out, undefined, label); continue; }
      const source = seen || archived;
      const shouldWrite = validVersion(source.version) && validAt(source.at);
      assert.strictEqual(out !== undefined, shouldWrite, label + ": written or refused against the rule's own conditions");
      if (!seen && out) {
        /* Alone: the archived record, stated independently of sanitise(). */
        for (const k of FLAG) assert.strictEqual(out[k] === true, archived[k] === true, label + ": " + k);
        assert.strictEqual(out.version, archived.version, label);
        assert.strictEqual(out.at, archived.at, label);
        const purposeAllowed = archived.purpose === "teaching" && sessionPurpose === "teaching"
          && out.research === false && out.transcript !== true;
        assert.strictEqual(out.purpose === "teaching", purposeAllowed, label + ": purpose");
      }
    } else {
      if (!isObj(priv) || !isObj(pool)) { assert.strictEqual(out, undefined, label + ": created or rewritten without both live copies"); continue; }
      if (out !== undefined) unarchivedWrites++;
      /* A yes in the private record that readers saw as not yes: the restore
         must narrow it in what it writes, or refuse AND flag it for a hand
         check (the record then stays while the pool copy goes). */
      const needs = FLAG.filter((k) => priv[k] === true && seen[k] !== true);
      if (needs.length) {
        needsNarrowing++;
        if (out === undefined) {
          assert.strictEqual(p.refused, 1, label + ": a participant who needed narrowing got nothing, and no refusal was counted");
          assert.strictEqual(p.handCheck, 1, label + ": left widened and not flagged for a hand check");
        } else {
          for (const k of needs) assert.notStrictEqual(out[k], true, label + ": " + k + " was not narrowed");
          assert.strictEqual(p.liveNarrowed, 1, label + ": narrowed but not counted as narrowed");
        }
      } else if (out !== undefined) {
        assert.strictEqual(p.liveReshaped, 1, label + ": rewritten in shape only but not counted so");
      }
      /* The planner had to act when a flag needed narrowing or the private
         record is not one the rule accepts. Nothing written then means a
         refusal; nothing written otherwise means nothing was to be done. */
      if (out === undefined) {
        const mustAct = needs.length > 0 || !passesRuleShape(priv, sessionPurpose);
        assert.strictEqual(p.refused, mustAct ? 1 : 0, label + ": nothing written, refusal count wrong");
        if (!needs.length) assert.strictEqual(p.handCheck, 0, label + ": hand check counted with nothing readers saw as no");
      }
    }
  }
  assert.ok(needsNarrowing >= 200, "only " + needsNarrowing + " cases needed narrowing: the property is barely exercised");
  assert.ok(writes >= 5000, "only " + writes + " writes over the sample: the planner refuses almost everything");
  assert.ok(unarchivedWrites >= 200, "only " + unarchivedWrites + " writes for participants with no archived copy");
  assert.ok(purposeKept >= 50, "purpose was kept only " + purposeKept + " times: the teaching case is not exercised");
});

test("planConsentWrites: an erased client id gets no record, and a live leftover of theirs is removed", () => {
  const p = planFor({ consentsPath: "consents/X", records: { cA: YES, cB: YES },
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
    assert.deepStrictEqual(at(r.tree, "consents/DEF-234/cZ"), YES,
      "a participant who is not in the restored session had their private record changed");
    assert.strictEqual(at(r.tree, "sessions/DEF-234/pool/cZ"), null, "their pool row goes with the session body");
    assertNoPoolCopy(r);
    assert.doesNotMatch(r.out, /not in the archive/);
    assertNothingPrivateLogged(r.out);
  });
});

test("REAL restore, finding B: nothing is created for someone who joined after the snapshot, or for another session's participant", () => {
  withDir((dir) => {
    const file = snapshotFile(dir, { [DEF_KEY]: body(YES, NO) });
    const live = body(undefined, undefined);
    live.pool.cN = { name: "Nina Late", at: 12, consent: YES };
    live.clientMapping.cN = "uidN";
    const tree = { sessions: { "DEF-234": live } };
    const r = restore(file, tree);
    assert.strictEqual(r.code, 0, r.out);
    assert.deepStrictEqual(Object.keys(at(r.tree, "consents/DEF-234")).sort(), ["cA", "cB"],
      "a consent record was created for a client id the restored session does not hold");
    assertNoPoolCopy(r);
  });
});

test("REAL restore, finding C: an erased participant's live leftover under an unknown client id gets no record", () => {
  withDir((dir) => {
    const file = snapshotFile(dir, { [DEF_KEY]: body(YES, YES) });
    const rec = buildRecord({ locationKey: DEF_KEY, identity: { uid: "uidA", clientIds: ["cA"] },
      at: new Date(NOW - DAY).toISOString() });
    const live = body(undefined, undefined);
    live.pool.cA2 = { name: "Ann Dupont", at: 13, consent: YES };
    live.clientMapping.cA2 = "uidA";
    const tree = { erasures: { "-e1": { records: [rec] } }, sessions: { "DEF-234": live } };
    const r = restore(file, tree);
    assert.strictEqual(r.code, 0, r.out);
    assert.deepStrictEqual(at(r.tree, "consents/DEF-234"), { cB: YES });
    assertNoPoolCopy(r);
  });
});

test("REAL restore, round 4: someone still in the session with no archived copy keeps the refusal their pool copy held", () => {
  withDir((dir) => {
    const file = snapshotFile(dir, { [DEF_KEY]: body(undefined, NO) });
    const tree = { sessions: { "DEF-234": body(NO, undefined) }, consents: { "DEF-234": { cA: YES } } };
    const r = restore(file, tree);
    assert.strictEqual(r.code, 0, r.out);
    assert.strictEqual(at(r.tree, "consents/DEF-234/cA/research"), false,
      "after the restore the private record alone says research true: a widening");
    assertNoPoolCopy(r);
  });
});

test("REAL restore: a refused record left saying yes where readers saw no is named for a hand check; a malformed one is not", () => {
  withDir((dir) => {
    const file = snapshotFile(dir, { [DEF_KEY]: body(YES, YES) });
    const invalidYes = { workshop: true, research: true, version: 9, at: 1 };
    const tree = { sessions: { "DEF-234": body(NO, NO) }, consents: { "DEF-234": { cA: invalidYes, cB: "garbage" } } };
    const r = restore(file, tree);
    assert.strictEqual(r.code, 0, r.out);
    assert.match(r.out, /2 participant\(s\) whose consent could not be written/);
    assert.match(r.out, /1 of them keep a private record that says yes where readers saw no, because their pool copy went with the session body: check those consent records by hand/);
    assertNothingPrivateLogged(r.out);
  });
});

test("REAL restore: rewritten in the rule's shape only is reported apart from narrowed", () => {
  withDir((dir) => {
    const file = snapshotFile(dir, { [DEF_KEY]: body(undefined, undefined) });
    const tree = { sessions: { "DEF-234": body(YES, NO) },
      consents: { "DEF-234": { cA: Object.assign({ note: "x" }, YES), cB: YES } } };
    const r = restore(file, tree);
    assert.strictEqual(r.code, 0, r.out);
    assert.deepStrictEqual(at(r.tree, "consents/DEF-234/cA"), YES);
    assert.strictEqual(at(r.tree, "consents/DEF-234/cB/research"), false);
    assert.match(r.out, /1 participant\(s\) in the restored session with no archived copy: a flag narrowed to what readers saw/);
    assert.match(r.out, /1 rewritten in the consents rule's shape only, no yes taken away/);
  });
});

test("REAL restore, finding A: a field the consents rule refuses is not written to the private node", () => {
  withDir((dir) => {
    const file = snapshotFile(dir, { [DEF_KEY]: body(Object.assign({}, YES, { note: "x", verification: "yes" }), undefined) });
    const r = restore(file, {});
    assert.strictEqual(r.code, 0, r.out);
    const out = at(r.tree, "consents/DEF-234/cA");
    assert.ok(!("note" in out), JSON.stringify(out));
    assert.ok(!("verification" in out), "a non-boolean optional flag is dropped");
    assert.ok(passesRuleShape(out, "research"));
  });
});

test("REAL restore: a live record that is not an object refuses that participant and is left as it is", () => {
  withDir((dir) => {
    const file = snapshotFile(dir, { [DEF_KEY]: body(YES, NO) });
    const r = restore(file, { consents: { "DEF-234": { cA: "garbage" } } });
    assert.strictEqual(r.code, 0, r.out);
    assert.deepStrictEqual(at(r.tree, "consents/DEF-234"), { cA: "garbage", cB: NO });
    assertNoPoolCopy(r);
    assert.match(r.out, /1 participant\(s\) whose consent could not be written: their live record is not an object, or the record would not be one the consents rule accepts \(left as it is\)/);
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

test("REAL restore: an unreadable live pool stops a DRY run too (exit 4), before any plan is printed", () => {
  withDir((dir) => {
    const file = snapshotFile(dir, { [DEF_KEY]: body(YES, NO) });
    const tree = { sessions: { "DEF-234": body(NO, NO) } };
    const r = restore(file, tree, { throwOn: "sessions/DEF-234/pool", env: {} });
    assert.strictEqual(r.code, 4, r.out);
    assert.doesNotMatch(r.out, /Would restore/);
    assert.deepStrictEqual(r.writes, []);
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
