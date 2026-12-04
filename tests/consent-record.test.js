"use strict";
/* tests/consent-record.test.js
 *
 * PHASE 1 OF MOVING THE CONSENT RECORD OUT OF THE POOL ROW (shell v208).
 *
 * `sessions/<code>/pool/<cid>` holds a participant's name, university and
 * room, and held their consent record too: the workshop / research /
 * transcript / verification answers, the notice version and the time. Every
 * participant must read the whole pool — the waiting-room list
 * (renderWaitingList), room balancing (maybeSelfAssign / bestRoomFor), finding
 * one's own room (_joinParticipantWireUp) — and the session node's `.read`
 * cascades to every child. RTDB cannot hide one field of a child, so every
 * participant could read everybody's consent choices, including who had
 * refused research use.
 *
 * The record now has its own node OUTSIDE the session cascade, like certIds/
 * and withdrawals/ before it:
 *
 *   consents/<code>/<cid>                default tree
 *   consents/orgs/<slug>/<code>/<cid>    organisation tree
 *
 * read by its owner (clientMapping/<cid> == auth.uid) and the session's
 * facilitators (creatorUid, or the adminSecrets password proof — the predicate
 * certIds/ already uses), written by its owner only.
 *
 * WHY NOT sessions/<code>/consents/<cid>. Under the session node it would be
 * exactly as readable as the pool row it replaces, until the session-level
 * `.read` is narrowed (separate work), and RTDB cannot revoke a read deeper
 * down. Outside the cascade the gain is immediate, and does not depend on that
 * change. The price is the one certIds/ already pays: the purge, the erasure
 * tool, the backup and the research export each have to name the node, and
 * each does below.
 *
 * WRITE ONLY TO THE NEW NODE — decision (a) — with a fallback. The join writes
 * the record to consents/; the pool row no longer carries it. If the node
 * refuses the write (the client shipped before the rules: the deploy workflow
 * ships hosting first and the rules best-effort after), the record goes into
 * the pool row as before, so a lagging rules deploy loses no consent. (a) is
 * safe because all three hold, each pinned below:
 *   1. nothing requires `consent` in the pool row to join or to be placed: the
 *      pool validator names name/university/at (+ year/english), the room
 *      claim and the facilitator's room write never read it, and no client
 *      placement or listing function touches it;
 *   2. every reader reads the new node first and falls back to the pool row,
 *      through ONE decision — effectiveConsent() in lib.js — used by the
 *      dashboard (admin-tools.js) and, via scripts/lib/consent-record.js, by
 *      every node script;
 *   3. a facilitator on a STALE shell reads only the pool row; for a new
 *      joiner it holds no consent, and the old gate is fail-closed (only
 *      `consent.research === true` counts), so the participant is EXCLUDED
 *      from that facilitator's research files, never included.
 *
 * BOTH PLACES, THE STRICTER WINS. A pool row may still hold a record (a
 * browser on a cached older shell, a session from before, the fallback) while
 * the new node holds another. Then, flag by flag:
 *   - false if EITHER copy says false, or holds anything but a boolean;
 *   - decided by the other copy if one copy does not have the flag (a v12
 *     row has no transcript or verification answer: the new record's stands);
 *   - true only if a copy says true and no copy says otherwise.
 * So a refusal or a withdrawal recorded in either place excludes, and
 * research never becomes true unless some copy says true. (The first version
 * counted a missing flag as a refusal; review showed that lowered answers the
 * participant had given, e.g. `verification` present only in the new record.)
 * A participant who declined on the new shell and later consented on an old
 * one stays excluded until they rejoin on the new shell — conservative, and
 * said so in the PR.
 *
 * THE DASHBOARD'S THREE STATES (startAdmin): `window._consentByCid` is null
 * while the records load, false when the read was REFUSED, a map once loaded.
 * Loading and refused both block the research exports, the e-mail roster and
 * the closing archive's silent fallback: a refused read is NOT "no records" —
 * a participant who withdrew after the close has only the new node lowered
 * (the pool flag is closed-guarded), and the pool row's old "yes" would stand.
 * The export script makes the same call (exit 4).
 */

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const P = path.join(ROOT, "docs", "Third_session", "PBL_platform");
const read = (f) => fs.readFileSync(path.join(P, f), "utf8").replace(/\r\n/g, "\n");
const SCRIPT = read("script.js");
const ADMIN = read("script-admin.js");
const TOOLS = read("admin-tools.js");
const RIGHTS = read("data-rights.js");
const LIB_SRC = read("lib.js");
const rules = JSON.parse(read("database.rules.json")).rules;

const lib = require("../docs/Third_session/PBL_platform/lib.js");
const { effectiveConsent } = lib;
const { applyConsentRecords } = require("../scripts/lib/consent-record");
const { applyWithdrawals, pseudonymiseSession, isIncluded, sessionHasConsent } =
  require("../scripts/lib/pseudonymise");
const { sessionLocations, locationForKey } = require("../scripts/lib/session-trees");
const { runOpsScript } = require("./fixtures/run-ops-script");

function extractFn(src, name) {
  const start = src.indexOf("function " + name + "(");
  assert.notStrictEqual(start, -1, "could not find function " + name);
  let depth = 0;
  for (let i = src.indexOf("{", start); i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}" && --depth === 0) return src.slice(start, i + 1);
  }
  throw new Error("unbalanced braces in " + name);
}
const plain = (v) => JSON.parse(JSON.stringify(v));

const YES = { workshop: true, research: true, transcript: true, verification: true,
  version: "PIS-v13-2026-12", at: 100 };
const NO = { workshop: true, research: false, transcript: false, verification: true,
  version: "PIS-v13-2026-12", at: 100 };
const OLD_YES = { workshop: true, research: true, version: "PIS-v12-2026-10", at: 50 };
const OLD_NO = { workshop: true, research: false, version: "PIS-v12-2026-10", at: 50 };

// ================================================= 1. the one decision

test("effectiveConsent: the new node only — its record", () => {
  assert.deepStrictEqual(effectiveConsent(undefined, YES), YES);
  assert.deepStrictEqual(effectiveConsent(null, NO), NO);
});

test("effectiveConsent: the pool row only — its record (every session from before v208)", () => {
  assert.deepStrictEqual(effectiveConsent(OLD_YES, undefined), OLD_YES);
  assert.deepStrictEqual(effectiveConsent(OLD_NO, null), OLD_NO);
});

test("effectiveConsent: both, agreeing — the flags stand; version and date are the new record's", () => {
  const c = effectiveConsent(OLD_YES, YES);
  assert.strictEqual(c.research, true);
  assert.strictEqual(c.workshop, true);
  assert.strictEqual(c.version, YES.version);
  assert.strictEqual(c.at, YES.at);
  /* A flag only one copy has is decided by that copy: the v12 row never
     recorded a transcript or verification answer, so the new record's stand. */
  assert.strictEqual(c.transcript, true);
  assert.strictEqual(c.verification, true);
  assert.strictEqual(effectiveConsent(NO, NO).research, false);
});

test("effectiveConsent: verification present only in the node record comes out true (review case)", () => {
  const rowWithout = { workshop: true, research: true, transcript: true, version: "PIS-v12-2026-10", at: 50 };
  assert.strictEqual(effectiveConsent(rowWithout, YES).verification, true);
  assert.strictEqual(effectiveConsent(YES, rowWithout).verification, true, "and the other way round");
});

test("effectiveConsent: research is never true unless some copy says true", () => {
  const noResearch = { workshop: true, version: "v", at: 1 };
  const c = effectiveConsent(noResearch, noResearch);
  assert.notStrictEqual(c.research, true);
  assert.ok(!("research" in c), "a flag neither copy has is not invented");
  assert.strictEqual(effectiveConsent(noResearch, YES).research, true, "the copy that has it decides");
  assert.strictEqual(effectiveConsent(noResearch, NO).research, false);
});

test("effectiveConsent: both, disagreeing — the stricter wins, in either direction", () => {
  assert.strictEqual(effectiveConsent(OLD_YES, NO).research, false,
    "a refusal recorded in the new node must exclude, whatever the pool row says");
  assert.strictEqual(effectiveConsent(OLD_NO, YES).research, false,
    "a refusal (or a withdrawal) recorded in the pool row must exclude too");
  assert.strictEqual(effectiveConsent(Object.assign({}, YES, { transcript: false }), YES).transcript, false);
  assert.strictEqual(effectiveConsent(YES, Object.assign({}, YES, { workshop: false })).workshop, false);
  /* What applyWithdrawals() leaves on a row with no record of its own. */
  assert.strictEqual(effectiveConsent({ research: false }, YES).research, false);
});

test("effectiveConsent: neither, or nothing usable — null, and nobody is included", () => {
  assert.strictEqual(effectiveConsent(undefined, undefined), null);
  assert.strictEqual(effectiveConsent(null, null), null);
  for (const junk of ["yes", 1, true, [YES], []]) {
    assert.strictEqual(effectiveConsent(junk, undefined), null, JSON.stringify(junk));
    assert.strictEqual(effectiveConsent(undefined, junk), null, JSON.stringify(junk));
    assert.deepStrictEqual(effectiveConsent(junk, YES), YES, "junk in the row: the record stands");
    assert.deepStrictEqual(effectiveConsent(YES, junk), YES, "junk in the node: the row stands");
  }
  /* A research answer that is not a boolean is not consent, wherever it is,
     and drags a true in the other place down with it. */
  assert.strictEqual(effectiveConsent(YES, Object.assign({}, YES, { research: "true" })).research, false);
  assert.strictEqual(effectiveConsent(Object.assign({}, YES, { research: 1 }), YES).research, false);
  assert.strictEqual(effectiveConsent(Object.assign({}, YES, { research: null }), YES).research, false,
    "null is present and not a boolean");
  /* A copy WITHOUT the flag leaves it to the other one. */
  const noFlag = Object.assign({}, YES); delete noFlag.research;
  assert.strictEqual(effectiveConsent(YES, noFlag).research, true);
  assert.strictEqual(effectiveConsent(noFlag, NO).research, false);
});

test("effectiveConsent: copies; neither input is changed", () => {
  const row = plain(OLD_YES), rec = plain(NO);
  const c = effectiveConsent(row, rec);
  assert.deepStrictEqual(row, OLD_YES);
  assert.deepStrictEqual(rec, NO);
  assert.notStrictEqual(c, row);
  assert.notStrictEqual(c, rec);
});

test("effectiveConsent is ONE function for both runtimes: lib.js, required by the scripts", () => {
  assert.strictEqual(require("../scripts/lib/consent-record").effectiveConsent, effectiveConsent);
  assert.match(fs.readFileSync(path.join(ROOT, "scripts", "lib", "consent-record.js"), "utf8"),
    /require\("\.\.\/\.\.\/docs\/Third_session\/PBL_platform\/lib\.js"\)/);
  assert.match(LIB_SRC, /effectiveConsent: effectiveConsent,/, "lib.js exports it (and so puts it on window)");
});

// ============================================ 2. the scripts' fold

const UID_A = "uidAnn", UID_B = "uidBen";
function session(poolConsentA, poolConsentB) {
  const row = (name, c) => Object.assign({ name, university: "Caen", at: 10, room: "Room 1" },
    c === undefined ? {} : { consent: c });
  return {
    created: { by: "Fac", at: 1 }, closed: { by: "Fac", at: 2 },
    clientMapping: { cA: UID_A, cB: UID_B },
    pool: { cA: row("Ann Dupont", poolConsentA), cB: row("Ben Sato", poolConsentB) },
    rooms: { "Room 1": { answers: { moduleA: {
      a1: { cid: "cA", by: "Ann Dupont", university: "Caen", text: "Ann's answer", at: 30 },
      b1: { cid: "cB", by: "Ben Sato", university: "Caen", text: "Ben's answer", at: 31 }
    } } } }
  };
}

test("applyConsentRecords: a record is folded into its pool row; the input is not changed", () => {
  const before = session(undefined, undefined);
  const snapshot = plain(before);
  const report = {};
  const out = applyConsentRecords(before, { cA: YES, cB: NO }, report);
  assert.deepStrictEqual(before, snapshot, "the session passed in was mutated");
  assert.deepStrictEqual(out.pool.cA.consent, YES);
  assert.deepStrictEqual(out.pool.cB.consent, NO);
  assert.deepStrictEqual(report, { records: 2, folded: 2, disagreed: 0, orphaned: 0 });
});

test("applyConsentRecords: a record with no pool row invents none", () => {
  const report = {};
  const out = applyConsentRecords(session(undefined, undefined), { cGhost: YES }, report);
  assert.ok(!("cGhost" in out.pool), "a pool row was made up from a consent record");
  assert.deepStrictEqual(report, { records: 1, folded: 0, disagreed: 0, orphaned: 1 });
  assert.strictEqual(sessionHasConsent(out), false);
});

test("applyConsentRecords: disagreement is counted, and the stricter record is the one kept", () => {
  const report = {};
  const out = applyConsentRecords(session(OLD_YES, OLD_NO), { cA: NO, cB: YES }, report);
  assert.strictEqual(out.pool.cA.consent.research, false);
  assert.strictEqual(out.pool.cB.consent.research, false);
  assert.strictEqual(report.disagreed, 2);
});

test("applyConsentRecords: integer keys (an ARRAY from .val()) are read as a map", () => {
  const s = session(undefined, undefined);
  s.pool = [{ name: "Ann", at: 1 }, { name: "Ben", at: 2 }];
  s.clientMapping = [UID_A, UID_B];
  const out = applyConsentRecords(s, [YES, NO]);
  assert.strictEqual(out.pool[0].consent.research, true);
  assert.strictEqual(out.pool[1].consent.research, false);
});

test("applyConsentRecords: no records, unreadable shapes — the session as it was", () => {
  const s = session(OLD_YES, undefined);
  for (const recs of [null, undefined, {}, "x", { cA: "yes" }, { cA: null }]) {
    assert.deepStrictEqual(applyConsentRecords(s, recs), s, JSON.stringify(recs));
  }
});

// ============ 3. the same inclusion, wherever the record is

/* The research export's pipeline for one session, as pseudonymise-export.js
   runs it: consent records folded, then withdrawals, then the filter. */
function exported(sess, records, withdrawals) {
  const folded = applyConsentRecords(sess, records || {});
  const s = applyWithdrawals(folded, withdrawals || {});
  return {
    included: ["cA", "cB"].filter((cid) => isIncluded(s, cid)),
    file: sessionHasConsent(s) ? pseudonymiseSession(s, "ABC234", {}, {}) : null
  };
}

test("identical inclusion: a record in the pool row, in the new node, or in both (agreeing)", () => {
  const oldPlace = exported(session(YES, NO));
  const newPlace = exported(session(undefined, undefined), { cA: YES, cB: NO });
  const bothPlaces = exported(session(YES, NO), { cA: YES, cB: NO });
  assert.deepStrictEqual(oldPlace.included, ["cA"]);
  assert.deepStrictEqual(newPlace.included, ["cA"]);
  assert.deepStrictEqual(bothPlaces.included, ["cA"]);
  /* Not only who: WHAT goes out is the same, consent record included. */
  assert.deepStrictEqual(newPlace.file, oldPlace.file);
  assert.deepStrictEqual(bothPlaces.file, oldPlace.file);
  assert.ok(!JSON.stringify(newPlace.file).includes("Ben's answer"));
});

test("identical inclusion: nobody, with no record anywhere", () => {
  assert.deepStrictEqual(exported(session(undefined, undefined)).included, []);
  assert.strictEqual(exported(session(undefined, undefined)).file, null);
});

test("a v12 pool row and the new record together: the flags the row never had are the record's", () => {
  const r = exported(session(OLD_YES, undefined), { cA: YES });
  assert.deepStrictEqual(r.included, ["cA"]);
  const consent = r.file.pool[Object.keys(r.file.pool)[0]].consent;
  assert.strictEqual(consent.transcript, true, "the transcript answer only the new record holds was lowered");
  assert.strictEqual(consent.verification, true);
  assert.deepStrictEqual(exported(session({ workshop: true, version: "v", at: 1 }, undefined), { cA: YES }).included,
    ["cA"], "a row without a research answer leaves it to the record");
});

test("disagreeing places exclude — in both directions", () => {
  assert.deepStrictEqual(exported(session(YES, YES), { cA: NO, cB: NO }).included, []);
  assert.deepStrictEqual(exported(session(NO, NO), { cA: YES, cB: YES }).included, []);
});

test("a withdrawal (withdrawals/<code>/<uid>) excludes a participant whose record is in the new node", () => {
  const w = { [UID_A]: { research: false, at: 200 } };
  assert.deepStrictEqual(exported(session(undefined, undefined), { cA: YES, cB: YES }, w).included, ["cB"]);
  assert.deepStrictEqual(exported(session(YES, YES), {}, w).included, ["cB"], "control: the old place");
});

test("a record in the new node does not include an UNBOUND row (inclusion still needs clientMapping)", () => {
  const s = session(undefined, undefined);
  delete s.clientMapping.cA;
  assert.deepStrictEqual(exported(s, { cA: YES, cB: YES }).included, ["cB"]);
});

// ============ 4. the browser decides exactly as the scripts do

function dashboard(pool, records, purpose) {
  const s = { pool, sessionPurpose: purpose || "research", window: { _consentByCid: records },
    effectiveConsent, toast() {} };
  vm.createContext(s);
  vm.runInContext(["_notAResearchSession", "_hasResearchConsent"].map((n) => extractFn(TOOLS, n)).join("\n"), s);
  return s;
}

test("the dashboard's gate and the scripts' agree on every combination of the two places", () => {
  /* Including copies that LACK the research flag (decided by the other copy)
     and that hold null for it (present, not a boolean: false). 10 × 10. */
  const values = [undefined, YES, NO, OLD_YES, OLD_NO, { research: "true" }, "yes",
    { workshop: true, version: "v", at: 1 }, { research: null }, { verification: true }];
  let truths = 0;
  for (const inPool of values) {
    for (const inNode of values) {
      const pool = { cA: Object.assign({ name: "Ann" }, inPool === undefined ? {} : { consent: inPool }) };
      const records = inNode === undefined ? {} : { cA: inNode };
      const browser = vm.runInContext('_hasResearchConsent("cA")', dashboard(pool, records));
      const s = applyConsentRecords({ clientMapping: { cA: UID_A }, pool }, records);
      const scripts = isIncluded(s, "cA");
      const label = "pool " + JSON.stringify(inPool) + ", node " + JSON.stringify(inNode);
      assert.strictEqual(browser, scripts, label);
      /* …and both say what the rule says, written out independently here:
         in only if a usable copy says research === true and no usable copy
         has a research value that is anything else. */
      const copies = [inPool, inNode].filter((c) => c && typeof c === "object" && !Array.isArray(c));
      const has = copies.filter((c) => "research" in c);
      const expected = has.length > 0 && has.every((c) => c.research === true);
      assert.strictEqual(scripts, expected, label);
      if (expected) truths++;
    }
  }
  assert.ok(truths > 0 && truths < 100, "the matrix must hold both outcomes");
});

test("the dashboard: no pool row, no participant — whatever the node holds", () => {
  assert.strictEqual(vm.runInContext('_hasResearchConsent("cX")', dashboard({}, { cX: YES })), false);
});

test("the dashboard: a teaching session includes nobody, whatever the node holds", () => {
  const s = dashboard({ cA: { name: "Ann" } }, { cA: YES }, "teaching");
  assert.strictEqual(vm.runInContext('_hasResearchConsent("cA")', s), false);
});

test("startAdmin(): null while loading, the map once loaded, FALSE when the read is refused", () => {
  const start = extractFn(ADMIN, "startAdmin");
  assert.match(start, /window\._consentByCid = null;\n\s*if \(refConsents\) refConsents\.off\(\);\n\s*refConsents = db\.ref\(consentBasePath\(sessionNum\)\);/);
  assert.match(start, /refConsents\.on\("value", function \(snap\) \{ window\._consentByCid = snap\.val\(\) \|\| \{\}; \},\n\s*function \(\) \{ window\._consentByCid = false; \}\);/);
  /* Run the two callbacks: a refusal is not "loaded and empty". */
  const handlers = {};
  const sb = { window: {}, db: { ref: () => ({ on: (ev, ok, err) => { handlers.ok = ok; handlers.err = err; }, off() {} }) },
    consentBasePath: (c) => "consents/" + c, sessionNum: "abc-def" };
  vm.createContext(sb);
  vm.runInContext("var refConsents = null;\n" + start.slice(start.indexOf("window._consentByCid = null;"),
    start.indexOf("refTeams =")) .replace(/^/, "(function(){") + "})();", sb);
  assert.strictEqual(sb.window._consentByCid, null, "loading");
  handlers.ok({ val: () => null });
  assert.deepStrictEqual(plain(sb.window._consentByCid), {}, "loaded, nobody has a record yet");
  handlers.err(Object.assign(new Error("denied"), { code: "PERMISSION_DENIED" }));
  assert.strictEqual(sb.window._consentByCid, false, "refused");
  /* The binding is the lazy chunk's own: eager code may not name it. */
  assert.match(ADMIN, /\nlet refConsents = null;\nfunction startAdmin\(\) \{/);
  assert.doesNotMatch(SCRIPT, /refConsents/);
});

test("the dashboard's research exports wait while the records are still loading", () => {
  const loading = dashboard({}, null);
  assert.strictEqual(vm.runInContext("_notAResearchSession()", loading), true,
    "an export started before the records arrived would leave every new joiner out");
  const loaded = dashboard({}, {});
  assert.strictEqual(vm.runInContext("_notAResearchSession()", loaded), false);
});

test("a REFUSED read blocks the research exports: pool rows alone are not enough", () => {
  /* The case: Ann withdrew after the close. Her pool row still says yes (the
     pool flag is closed-guarded), only the node was lowered. A dashboard that
     cannot read the node must not decide on the pool row. */
  const toasts = [];
  const s = dashboard({ cA: { name: "Ann", consent: plain(OLD_YES) } }, false);
  s.toast = (m) => toasts.push(m);
  assert.strictEqual(vm.runInContext("_notAResearchSession()", s), true);
  assert.match(toasts[0], /could not be read, so nothing is exported for research/);
  assert.match(toasts[0], /Reload the page and open the dashboard again with the session password/);
  assert.strictEqual(vm.runInContext('_hasResearchConsent("cA")', s), false,
    "and row by row: a refused read includes nobody");
});

test("a REFUSED read: the CSV export and the e-mail roster produce nothing, and say why", () => {
  for (const name of ["generateResearchExportCSV", "generateEmailRoster"]) {
    const toasts = [], touched = [];
    const trap = new Proxy({}, { get: (_, k) => { touched.push(String(k)); return () => { throw new Error("touched " + String(k)); }; } });
    const sb = { sessionPurpose: "research", window: { _consentByCid: false }, toast: (m) => toasts.push(m),
      db: trap, download: () => touched.push("download"), pool: { cA: { name: "Ann", consent: plain(YES) } } };
    vm.createContext(sb);
    vm.runInContext(extractFn(TOOLS, "_notAResearchSession") + "\n" + extractFn(TOOLS, name), sb);
    vm.runInContext(name + "()", sb);
    assert.deepStrictEqual(touched, [], name + " read or downloaded something after a refused read");
    assert.match(toasts.join("\n"), /could not be read/, name + " did not tell the facilitator");
    /* Each research artefact starts with the gate: nothing reaches around it. */
    assert.match(extractFn(TOOLS, name), /^function \w+\(\) \{\n\s*if \(_notAResearchSession\(\)\) return;/);
  }
  assert.match(extractFn(TOOLS, "generateResearchExport"), /^function \w+\(\) \{\n\s*if \(_notAResearchSession\(\)\) return;/);
});

/* closeSession(): the archive folds the records into the pool rows, so it
   waits for them, and a refused read is said out loud before it goes on. */
function closing(map, confirmAnswer) {
  const said = [], refs = [];
  const sb = {
    window: { _consentByCid: map }, sessionNum: "abc-def", el: () => null,
    db: { ref: (p) => { refs.push(p); return { once: () => new Promise(() => {}) }; } },
    sPath: (p) => "sessions/abc-def/" + p,
    alert: (m) => said.push(["alert", m]),
    confirm: (m) => { said.push(["confirm", m]); return confirmAnswer; }
  };
  vm.createContext(sb);
  vm.runInContext(extractFn(ADMIN, "consentRecordsForArchive") + "\n" +
    extractFn(ADMIN, "closeSession") + "\ncloseSession();", sb);
  assert.match(extractFn(ADMIN, "closeSession"), /^function closeSession\(\) \{\n[^]*?\n  if \(!consentRecordsForArchive\(\)\) return;\n  const btn = el\("admin-close-btn"\);/);
  return { said, refs };
}

test("closing: while the records load, no archive is built; the facilitator is told to wait", () => {
  const r = closing(null);
  assert.deepStrictEqual(r.refs, [], "the close went ahead before the consent records had loaded");
  assert.strictEqual(r.said[0][0], "alert");
  assert.match(r.said[0][1], /still loading/);
});

test("closing after a REFUSED read: asked first, stopped on No, and only then built on pool rows", () => {
  const no = closing(false, false);
  assert.strictEqual(no.said[0][0], "confirm");
  assert.match(no.said[0][1], /could not be read: this archive will hold only consent recorded in pool rows/);
  assert.deepStrictEqual(no.refs, [], "a No still closed the session");
  const yes = closing(false, true);
  assert.deepStrictEqual(yes.refs, ["sessions/abc-def/closed"], "a Yes did not go on");
  const loaded = closing({}, true);
  assert.deepStrictEqual(loaded.said, [], "a loaded map asks nothing");
  assert.deepStrictEqual(loaded.refs, ["sessions/abc-def/closed"]);
});

test("the facilitator's own archive carries the record in the pool row, as it always did", () => {
  const close = ADMIN.slice(ADMIN.indexOf("const recs = window._consentByCid || {};"),
    ADMIN.indexOf("downloadFullArchive(tree, sessionNum);"));
  assert.match(close, /row\.consent = effectiveConsent\(row\.consent, recs\[cid\]\);/);
});

// ============ 5. the client writes the new node

const CLIENT = "c0ffee0000000001";
function joinPage(o) {
  const writes = [];
  const refuse = (o && o.refuse) || null;
  const ref = (p) => ({
    set: (v) => {
      writes.push({ path: p, value: plain(v) });
      return refuse && refuse.test(p)
        ? Promise.reject(Object.assign(new Error("denied"), { code: "PERMISSION_DENIED" }))
        : Promise.resolve();
    },
    child: (c) => ref(p + "/" + c)
  });
  const s = {
    db: { ref }, sessionNum: "abc-def", clientId: CLIENT, currentOrg: (o && o.org) || "caen-nagoya",
    DEFAULT_ORG: "caen-nagoya", myName: "Aiko", myUniversity: "Nagoya", myYear: 3, myEnglish: "B2",
    stableId: "s0123456789abcdef", sessionPurpose: "research", serverNow: () => 1000,
    myConsent: plain(YES), consentInPool: false
  };
  vm.createContext(s);
  vm.runInContext(["_sessionPrefix", "oPath", "sPath", "consentBasePath", "linkId", "poolRow",
    "writeConsentRecord"].map((n) => extractFn(SCRIPT, n)).join("\n") +
    "\nvar refMyPool = db.ref(sPath('pool/' + clientId));", s);
  return { s, writes, run: (code) => vm.runInContext(code, s) };
}

test("the join writes the record to consents/<code>/<cid>, and the pool row carries none", async () => {
  const page = joinPage();
  assert.ok(!("consent" in page.run("poolRow(null)")), "the pool row still carries the record");
  await page.run("writeConsentRecord()");
  assert.deepStrictEqual(page.writes, [{ path: "consents/abc-def/" + CLIENT, value: YES }]);
  assert.strictEqual(page.s.consentInPool, false);
  assert.ok(!("consent" in page.run("poolRow('Room 1')")));
});

test("org sessions: consents/orgs/<slug>/<code>/<cid>", async () => {
  const page = joinPage({ org: "partner" });
  await page.run("writeConsentRecord()");
  assert.deepStrictEqual(page.writes.map((w) => w.path), ["consents/orgs/partner/abc-def/" + CLIENT]);
});

test("refused by the node (rules older than it): into the pool row, as before — no consent is lost", async () => {
  const page = joinPage({ refuse: /^consents\// });
  await page.run("writeConsentRecord()");
  assert.deepStrictEqual(page.writes, [
    { path: "consents/abc-def/" + CLIENT, value: YES },
    { path: "sessions/abc-def/pool/" + CLIENT + "/consent", value: YES }
  ]);
  assert.strictEqual(page.s.consentInPool, true);
  /* …and every later pool write (the safety net) keeps carrying it. */
  assert.deepStrictEqual(page.run("poolRow('Room 1')").consent, YES);
});

test("the join calls it once, after the pool row; poolRow() adds the record only on the fallback", () => {
  const wire = extractFn(SCRIPT, "_joinParticipantWireUp");
  assert.match(wire, /refMyPool\.set\(poolRow\(resumeRoom\)\);\n\s*writeConsentRecord\(\);/);
  assert.strictEqual(wire.split("writeConsentRecord()").length - 1, 1);
  assert.match(SCRIPT, /\nlet consentInPool = false;\n/);
  assert.match(extractFn(SCRIPT, "poolRow"), /if \(consentInPool\) row\.consent = myConsent;/);
  assert.doesNotMatch(extractFn(SCRIPT, "poolRow"), /consent: myConsent/);
});

test("a withdrawal made inside the session lowers the record's flag, and the pool row's only where it holds a record", () => {
  /* The runs are in tests/consent-records.test.js (IN_SESSION_WRITES, and the
     "still switches research off" test with an older shell's row). Writing the
     pool flag unconditionally created a partial {research:false} in a row
     that held no record (LocalDB has no rules to refuse it). The condition is
     what the row HOLDS, not this tab's consentInPool: an older shell may have
     written one in an earlier visit, and that one must be lowered too. */
  const w = extractFn(SCRIPT, "withdrawResearchConsent");
  assert.match(w, /db\.ref\(consentBasePath\(code\) \+ "\/" \+ clientId \+ "\/research"\)\.set\(false\)/);
  assert.match(w, /const c = sPath\("pool\/" \+ clientId \+ "\/consent"\);/);
  assert.match(w, /db\.ref\(c\)\.once\("value"\)\.then\(s => s\.val\(\) != null && db\.ref\(c \+ "\/research"\)\.set\(false\)\)/);
  assert.match(w, /\.map\(p => p\.catch\(\(\) => null\)\)/);
  assert.doesNotMatch(w, /consentInPool/);
});

test("Leave keeps the consent record the leaver's answers are read against, as before", () => {
  /* NOT CHANGED, deliberately (review item 5 was declined, pending the PI).
     The premise was that the record used to go with the pool row on Leave. It
     did not: leaveAndReload() removed the row while `joined` was still true,
     and the pool listener's safety net re-wrote it at once — consent included
     (CLAUDE.md, "Leave does not take a participant off the list"). The
     emulator test "the next student on a shared browser" pins that Ben's
     consent record survives his Leave and Zed's join; deleting it on Leave
     made that test fail and would exclude a leaver's answers from research
     without their asking. So Leave writes nothing to consents/. */
  const leave = extractFn(SCRIPT, "leaveAndReload");
  assert.match(leave, /if \(refMyPool\) refMyPool\.remove\(\);/);
  assert.doesNotMatch(leave, /consentBasePath/);
  /* The rules do let the owner delete her own record while the session is
     open (a delete runs no validator) and refuse it after the close: emulator
     spec. A facilitator's "remove from the waiting list" cannot (facilitators
     write no record); that one stays until the purge or the erasure tool. */
  const w = rules.consents.$sessionId.$clientId[".write"];
  assert.match(w, /clientMapping'\)\.child\(\$clientId\)\.val\(\) == auth\.uid && !root[^ ]*closed'\)\.exists\(\)$/);
});

test("the fallback to the pool row is signalled once per session, with no personal data", async () => {
  const page = joinPage({ refuse: /^consents\// });
  const signals = [];
  page.s.CanamedTelemetry = { record: (kind, payload) => signals.push([kind, plain(payload)]) };
  await page.run("writeConsentRecord()");
  await page.run("writeConsentRecord()");
  assert.deepStrictEqual(signals, [["consent-record-fallback", { code: "PERMISSION_DENIED" }]]);
  const ok = joinPage();
  const none = [];
  ok.s.CanamedTelemetry = { record: (k) => none.push(k) };
  await ok.run("writeConsentRecord()");
  assert.deepStrictEqual(none, [], "a record that landed is not a fallback");
  /* A telemetry failure does not stop the fallback write. */
  const broken = joinPage({ refuse: /^consents\// });
  broken.s.CanamedTelemetry = { record: () => { throw new Error("buffer full"); } };
  await broken.run("writeConsentRecord()");
  assert.strictEqual(broken.writes.length, 2);
  assert.strictEqual(broken.s.consentInPool, true);
});

test("the participant's own data export (Art. 15) includes the record from its new node", () => {
  const dl = extractFn(RIGHTS, "downloadMyData");
  assert.match(dl, /db\.ref\(consentBasePath\(sessionNum\) \+ "\/" \+ clientId\)\.once\("value"\)\n\s*\.then\(s => \{ out\.consent = s\.val\(\); \}, \(\) => \{ out\.consent = null; \}\)\);/);
});

// ============ 6. nothing needs the record in the pool row to join or be placed

test("joining and placement never read `consent` from the pool row", () => {
  for (const [label, tree] of [["default", rules.sessions.$sessionId], ["org", rules.orgs.$orgSlug.sessions.$sessionId]]) {
    const pool = tree.pool.$clientId;
    const required = pool[".validate"].match(/hasChildren\(\[([^\]]*)\]\)/)[1];
    assert.doesNotMatch(required, /consent/, label + ": the pool row's validator requires a consent record");
    assert.doesNotMatch(pool[".write"], /consent/, label);
    assert.doesNotMatch(pool.room[".write"] + pool.room[".validate"], /consent/, label);
    assert.doesNotMatch(JSON.stringify(tree.roomOf), /consent/, label + ": the room claim reads consent");
    assert.doesNotMatch(JSON.stringify(tree.clientMapping) + JSON.stringify(tree.members), /consent/, label);
  }
  for (const fn of ["renderWaitingList", "maybeSelfAssign", "bestRoomFor", "ownClientId",
    "_joinParticipantAfterAuth", "claimClientMapping", "enterRoom"]) {
    assert.doesNotMatch(extractFn(SCRIPT, fn), /consent/i, fn + "() reads the consent record");
  }
  assert.doesNotMatch(extractFn(LIB_SRC, "assignRooms"), /consent/i);
  assert.doesNotMatch(extractFn(ADMIN, "startSession"), /consent/i);
});

// ============ 7. the rules

const TREES = [
  ["default", rules.consents.$sessionId, "root.child('sessions').child($sessionId)",
    "root.child('adminSecrets').child($sessionId)", rules.sessions.$sessionId],
  ["org", rules.consents.orgs.$orgSlug.$sessionId,
    "root.child('orgs').child($orgSlug).child('sessions').child($sessionId)",
    "root.child('adminSecrets').child('orgs').child($orgSlug).child($sessionId)",
    rules.orgs.$orgSlug.sessions.$sessionId]
];

for (const [label, node, S, SECRET, sessionTree] of TREES) {
  test(`rules (${label}): read by the session's facilitators (the certIds predicate) and the record's owner`, () => {
    const fac = `auth != null && (${S}.child('creatorUid').val() == auth.uid || (${SECRET}.child('hash').exists() && ${SECRET}.child('proof').child(auth.uid).val() == ${SECRET}.child('hash').val()))`;
    assert.strictEqual(node[".read"], fac);
    assert.strictEqual(node.$clientId[".read"],
      `auth != null && ${S}.child('clientMapping').child($clientId).val() == auth.uid`);
    /* The same people certIds/ lets list a session's certificates. */
    const certs = label === "default" ? rules.certIds.$sessionId : rules.certIds.orgs.$orgSlug.$sessionId;
    for (const who of [".child('creatorUid').val() == auth.uid", ".child('proof').child(auth.uid).val() =="]) {
      assert.ok(certs[".read"].includes(who) && node[".read"].includes(who), who);
    }
    /* Nothing above the node grants a read: not the root, not `consents`. */
    assert.strictEqual(rules[".read"], false);
    assert.ok(!(".read" in rules.consents));
    if (label === "org") assert.ok(!(".read" in rules.consents.orgs) && !(".read" in rules.consents.orgs.$orgSlug));
  });

  test(`rules (${label}): written by its owner only — a bound client id, never an unbound one — while the session is open`, () => {
    const w = node.$clientId[".write"];
    assert.strictEqual(w, `auth != null && ${S}.child('clientMapping').child($clientId).val() == auth.uid && !${S}.child('closed').exists()`);
    assert.doesNotMatch(w, /!root[^ ]*clientMapping[^ ]*\.exists\(\)/,
      "the pool row's tolerant first-write branch (an id nobody bound) must not be here");
    assert.ok(!(".write" in node), "a write granted at consents/<code> would reach every record");
  });

  test(`rules (${label}): after the session closes, the owner can still lower research — and only that`, () => {
    const r = node.$clientId.research;
    assert.strictEqual(r[".write"],
      `auth != null && ${S}.child('clientMapping').child($clientId).val() == auth.uid && data.exists() && newData.val() == false`);
    assert.strictEqual(r[".validate"], "newData.isBoolean()");
    for (const k of ["workshop", "transcript", "verification", "version", "at", "purpose"]) {
      assert.ok(!(".write" in node.$clientId[k]), k + " is writable on its own");
    }
  });

  test(`rules (${label}): the record is validated as the pool row's is, and holds nothing else`, () => {
    const v = node.$clientId[".validate"];
    const old = sessionTree.pool.$clientId.consent[".validate"];
    /* Every clause of the pool row's consent validator, verbatim. */
    for (const clause of [
      "newData.hasChildren(['workshop','research','version','at'])",
      "newData.child('workshop').isBoolean() && newData.child('research').isBoolean()",
      "(!newData.hasChild('transcript') || newData.child('transcript').isBoolean())",
      "newData.child('version').isString() && newData.child('version').val().length <= 40",
      "newData.child('at').isNumber()",
      `(!newData.hasChild('purpose') || (newData.child('purpose').val() == 'teaching' && ${S}.child('purpose').val() == 'teaching' && newData.child('research').val() == false && newData.child('transcript').val() != true))`
    ]) {
      assert.ok(old.includes(clause), "fixture: the pool validator has " + clause);
      assert.ok(v.includes(clause), "the new node's validator lacks " + clause);
    }
    /* Two additions: `verification` typed, and a date the server can vouch
       for (unchanged, or within a day of now) — the pool's is unbounded. */
    assert.ok(v.includes("(!newData.hasChild('verification') || newData.child('verification').isBoolean())"));
    assert.ok(v.includes("(data.child('at').val() == newData.child('at').val() || (newData.child('at').val() <= now + 5000 && newData.child('at').val() >= now - 86400000))"));
    assert.deepStrictEqual(Object.keys(node.$clientId).filter((k) => !k.startsWith(".")).sort(),
      ["$other", "at", "purpose", "research", "transcript", "verification", "version", "workshop"]);
    assert.strictEqual(node.$clientId.$other[".validate"], false);
  });

  test(`rules (${label}): PHASE 1 — the pool row still accepts a consent record (older shells, existing sessions)`, () => {
    assert.ok(sessionTree.pool.$clientId.consent, "phase 2 refuses it; not this PR");
  });
}

test("the record the client writes fits the node's children", () => {
  const join = extractFn(SCRIPT, "joinParticipant");
  const keys = new Set();
  for (const m of join.matchAll(/myConsent = \{([^}]+)\}/g)) {
    for (const k of m[1].matchAll(/([a-z]+):/g)) keys.add(k[1]);
  }
  assert.deepStrictEqual([...keys].sort(),
    ["at", "purpose", "research", "transcript", "verification", "version", "workshop"]);
  for (const k of keys) assert.ok(rules.consents.$sessionId.$clientId[k], k + " would hit $other");
});

// ============ 8. the scripts name the node

test("session-trees: every location names its consents path, in both trees", () => {
  assert.strictEqual(locationForKey("ABC234").consentsPath, "consents/ABC234");
  assert.strictEqual(locationForKey("orgs/partner/ABC234").consentsPath, "consents/orgs/partner/ABC234");
  const locs = sessionLocations({ A1: {} }, { partner: { sessions: { B2: {} } } });
  assert.deepStrictEqual(locs.map((l) => l.consentsPath), ["consents/A1", "consents/orgs/partner/B2"]);
});

const NOW = Date.UTC(2026, 11, 4, 4, 0, 0);
const DAY = 86400000;
function liveTree(poolA, poolB, recs) {
  const s = session(poolA, poolB);
  s.created = { by: "Fac", at: NOW - DAY };
  s.closed = { by: "Fac", at: NOW - 3600000 };
  s.members = { [UID_A]: { at: 1 }, [UID_B]: { at: 2 } };
  return Object.assign({ sessions: { ABC234: s } }, recs ? { consents: { ABC234: recs } } : {});
}

function runExport(tree, extra) {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "canamed-consent-export-"));
  try {
    const run = runOpsScript("pseudonymise-export.js", Object.assign({
      tree, now: NOW,
      env: { EXPORT_OUT_DIR: outDir, EXPORT_GCS_BUCKET: "", EXPORT_REQUIRE_GCS: "",
             BACKUP_S3_BUCKET: "", SCW_ACCESS_KEY: "", SCW_SECRET_KEY: "" }
    }, extra || {}));
    const name = fs.readdirSync(outDir).find((f) => f.startsWith("canamed-pseudonymised-"));
    const file = name ? JSON.parse(fs.readFileSync(path.join(outDir, name), "utf8")) : null;
    return { run, sessions: file ? file.sessions : null };
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
}

test("REAL export job: the same file whether the records are in the pool rows or in their own node", () => {
  const oldPlace = runExport(liveTree(YES, NO));
  const newPlace = runExport(liveTree(undefined, undefined, { cA: YES, cB: NO }));
  assert.strictEqual(oldPlace.run.code, 0, oldPlace.run.out);
  assert.strictEqual(newPlace.run.code, 0, newPlace.run.out);
  assert.ok(oldPlace.sessions && oldPlace.sessions.ABC234, "fixture: the old-place session is exported");
  assert.deepStrictEqual(newPlace.sessions, oldPlace.sessions);
  assert.ok(!JSON.stringify(newPlace.sessions).includes("Ben's answer"), "the participant who declined is in the file");
  assert.match(newPlace.run.out, /Consent records: +2 in their own node; 2 read with their pool row/);
  assert.deepStrictEqual(newPlace.run.writes, [], "the export never writes");
});

test("REAL export job: a refusal recorded only in the new node excludes a pool row that says yes", () => {
  const r = runExport(liveTree(YES, YES, { cA: NO }));
  assert.strictEqual(r.run.code, 0, r.run.out);
  const pool = r.sessions.ABC234.pool;
  assert.deepStrictEqual(Object.keys(pool), ["cB"]);
  assert.ok(!JSON.stringify(r.sessions).includes("Ann's answer"));
});

test("REAL export job: nobody consents anywhere — the session is not exported", () => {
  const r = runExport(liveTree(undefined, undefined, { cA: NO, cB: NO }));
  assert.strictEqual(r.run.code, 0, r.run.out);
  assert.deepStrictEqual(r.sessions, {});
});

test("REAL export job: an unreadable consents node stops the export (fail closed)", () => {
  const r = runExport(liveTree(YES, YES, { cA: NO }), { throwOn: "consents/ABC234" });
  assert.strictEqual(r.run.code, 4, r.run.out);
  assert.strictEqual(r.sessions, null, "a file was written although a refusal could not be read");
  assert.match(r.run.out, /an unreadable consent node looks exactly like an empty one/);
});

test("REAL backup: the record goes into the archive inside its pool row; the database is left alone", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "canamed-consent-backup-"));
  try {
    const out = path.join(dir, "backup.json");
    const tree = liveTree(undefined, OLD_YES, { cA: YES, cB: NO, cGhost: YES });
    const r = runOpsScript("backup-sessions.js", { tree, now: NOW,
      env: { BACKUP_OUT_PATH: out, BACKUP_S3_BUCKET: "", BACKUP_GCS_BUCKET: "", BACKUP_REQUIRE_GCS: "" } });
    assert.strictEqual(r.code, 0, r.out);
    const pool = JSON.parse(fs.readFileSync(out, "utf8")).sessions.ABC234.pool;
    assert.deepStrictEqual(pool.cA.consent, YES);
    assert.strictEqual(pool.cB.consent.research, false, "the stricter of the two");
    assert.ok(!("cGhost" in pool));
    assert.match(r.out, /Consent records: 2 archived in their pool row, 1 with no pool row/);
    assert.deepStrictEqual(r.tree, tree);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("REAL erasure: erasing a participant removes their record from the new node, and nobody else's", () => {
  const tree = liveTree(undefined, undefined, { cA: YES, cB: YES });
  delete tree.sessions.ABC234.closed;
  const r = runOpsScript("erase-participant.js", { tree, now: NOW, args: ["--uid", UID_A],
    env: { ERASE_CONFIRM: "1" } });
  assert.strictEqual(r.code, 0, r.out);
  const after = r.tree.consents && r.tree.consents.ABC234;
  assert.ok(!after || !("cA" in after), "the erased participant's consent record is still there");
  assert.deepStrictEqual(after && after.cB, YES, "another participant's record went with it");
  assert.ok(!("cA" in r.tree.sessions.ABC234.pool), "control: the pool row went too");
});
