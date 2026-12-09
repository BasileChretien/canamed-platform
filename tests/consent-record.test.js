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
 * The export script makes the same call (exit 4). A FOURTH state: when the
 * deployed rules have no consents/ node at all, the refusal is everyone's,
 * every record fell back to the pool row, and the dashboard reads pool rows as
 * before this PR (an empty map) and says so once — see "WHY THE COLLECTION
 * READ WAS REFUSED" below for how the two refusals are told apart.
 *
 * PHASE 2 (shell v214): NO NEW RECORD IN A POOL ROW.
 *   - The client has no fallback. writeConsentRecord() writes the node only;
 *     poolRow() never carries `consent`. A refusal is said on the screen in
 *     view (recordBlocked(…, "consent"), a notice of its own kind) with a
 *     retry, one telemetry event per session, and the workshop goes on.
 *   - The rules refuse a `consent` child that is new, or changed in any way
 *     but one: an existing record (a session from before v208) may be kept as
 *     it is (a rewrite of the row that carries it), have `research` lowered to
 *     false (withdrawResearchConsent()), or be deleted. Section 7 states the
 *     strings and runs them on every case; the emulator spec runs them for real.
 *   - Review fix 1 (#512): the record is also written again by itself, at
 *     most CONSENT_AUTO_TRIES times per join (after the refusal when the id
 *     is found to be this account's, when a pool row lands, on entering the
 *     room), and while it is unsaved its notice is on the screen in view, the
 *     room included. Section 5.
 *   - Shells v208 to v213 are affected on one path: see the comment above the
 *     first "PHASE 2 rules, run" test in section 7.
 *   - Readers keep effectiveConsent()'s pool-row fallback: the records still in
 *     pool rows are moved by scripts/ops/move-pool-consent.js, run by hand
 *     after these rules are deployed (tests/move-pool-consent.test.js).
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
  assert.match(start, /refConsents\.on\("value", function \(snap\) \{ window\._consentByCid = snap\.val\(\) \|\| \{\}; \},\n\s*function \(\) \{ window\._consentByCid = false; consentRefused\(\); \}\);/);
  /* Run the two callbacks: a refusal is not "loaded and empty". */
  const handlers = {};
  let asked = 0;
  const sb = { window: {}, db: { ref: () => ({ on: (ev, ok, err) => { handlers.ok = ok; handlers.err = err; }, off() {} }) },
    consentBasePath: (c) => "consents/" + c, sessionNum: "abc-def", consentRefused: () => { asked++; } };
  vm.createContext(sb);
  vm.runInContext("var refConsents = null;\n" + start.slice(start.indexOf("window._consentByCid = null;"),
    start.indexOf("refTeams =")) .replace(/^/, "(function(){") + "})();", sb);
  assert.strictEqual(sb.window._consentByCid, null, "loading");
  handlers.ok({ val: () => null });
  assert.deepStrictEqual(plain(sb.window._consentByCid), {}, "loaded, nobody has a record yet");
  assert.strictEqual(asked, 0);
  handlers.err(Object.assign(new Error("denied"), { code: "PERMISSION_DENIED" }));
  assert.strictEqual(sb.window._consentByCid, false, "refused");
  assert.strictEqual(asked, 1, "a refusal asks why");
  /* The binding is the lazy chunk's own: eager code may not name it. */
  assert.match(ADMIN, /\nlet refConsents = null;\n/);
  assert.doesNotMatch(SCRIPT, /refConsents/);
});

/* WHY THE COLLECTION READ WAS REFUSED (consentRefused, script-admin.js).
 *
 * Two causes look the same from consents/<code>: this facilitator may not
 * read the records, or the DEPLOYED rules predate the node (hosting ships
 * first, the rules deploy is best-effort), so the root `.read: false` refuses
 * everyone — and then every participant's record fell back to the pool row,
 * and the pool rows are the whole truth. Blocking in that case would stop a
 * correctly signed-in facilitator from exporting at all, and tell them to
 * sign in again, which cannot help.
 *
 * The probe: the facilitator's own client id is bound to their account at
 * join (claimFacilitator()). Under the new rules the owner may read
 * consents/<code>/<own cid> even when nothing is there (null); under rules
 * without the node, the root refuses it. So: probe readable → the node exists
 * and this account lacks the right (blocked: "rights", or "legacy" for a
 * session whose login wrote no password proof and whose creator this is not);
 * probe refused for PERMISSION → the rules are behind (fourth state: an empty
 * map, i.e. pool rows as before this PR, and one toast); id not bound to this
 * account, or any other error → cannot tell ("unknown": blocked, and the
 * message names both causes). Verified on the emulator against both rule
 * sets: tests-e2e/emulator/consent-record-private.spec.js. */
function probe(o) {
  const toasts = [], reads = [];
  const deny = () => Promise.reject(Object.assign(new Error("permission_denied"), { code: "PERMISSION_DENIED" }));
  const sb = {
    window: Object.assign({ _consentByCid: false }, o.window || {}),
    currentUser: o.uid === undefined ? { uid: "uFac" } : (o.uid ? { uid: o.uid } : null),
    clientId: "cfac", sessionNum: "abc-def", toast: (m) => toasts.push(m),
    sPath: (p) => "sessions/abc-def/" + p, consentBasePath: (c) => "consents/" + c,
    db: { ref: (p) => ({ once: () => {
      reads.push(p);
      if (p.endsWith("/clientMapping/cfac")) return Promise.resolve({ val: () => (o.bound === undefined ? "uFac" : o.bound) });
      if (p.endsWith("/creatorUid")) return Promise.resolve({ val: () => o.creator || "uSomeoneElse" });
      if (p === "consents/abc-def/cfac") return o.probe === "allowed" ? Promise.resolve({ val: () => null })
        : o.probe === "network" ? Promise.reject(new Error("disconnected")) : deny();
      throw new Error("unexpected read " + p);
    } }) }
  };
  vm.createContext(sb);
  vm.runInContext(extractFn(ADMIN, "consentRefused"), sb);
  return vm.runInContext("consentRefused()", sb).then(() => ({ sb, toasts, reads }));
}

test("refused, and the probe of our own id is refused too: the rules are behind — pool rows, as before, said once", async () => {
  const r = await probe({ probe: "refused" });
  assert.strictEqual(r.sb.window._consentRefusal, "rules");
  assert.deepStrictEqual(plain(r.sb.window._consentByCid), {}, "pool rows are the whole truth then");
  assert.strictEqual(r.toasts.length, 1);
  assert.match(r.toasts[0], /database rules are behind the app: consent is read from the session records/);
  /* …and the exports run, on pool rows, exactly as before this PR. */
  const s = dashboard({ cA: { name: "Ann", consent: plain(OLD_YES) } }, r.sb.window._consentByCid);
  assert.strictEqual(vm.runInContext("_notAResearchSession()", s), false);
  assert.strictEqual(vm.runInContext('_hasResearchConsent("cA")', s), true);
});

test("refused, but our own id's record is readable: this account lacks the right — blocked", async () => {
  const proofed = await probe({ probe: "allowed", window: { _adminProof: true } });
  assert.strictEqual(proofed.sb.window._consentRefusal, "rights");
  assert.strictEqual(proofed.sb.window._consentByCid, false, "still blocked");
  assert.deepStrictEqual(proofed.toasts, []);
  const creator = await probe({ probe: "allowed", creator: "uFac" });
  assert.strictEqual(creator.sb.window._consentRefusal, "rights");
});

test("refused, readable probe, no password proof at login and not the creator: a legacy session — blocked", async () => {
  const r = await probe({ probe: "allowed" });
  assert.strictEqual(r.sb.window._consentRefusal, "legacy");
  assert.strictEqual(r.sb.window._consentByCid, false);
  /* verifyAdminPassword() marks the proof path; legacyVerify() writes none. */
  const v = extractFn(SCRIPT, "verifyAdminPassword");
  assert.match(v, /\.set\(candidate\)\n\s*\.then\(\(\) => \{ window\._adminProof = true; return "ok"; \}\)/);
  assert.doesNotMatch(v.slice(v.indexOf("const legacyVerify"), v.indexOf("return hashPassword")), /_adminProof/);
});

test("cannot tell (our id not bound to us, signed out, or a non-permission error): blocked, both causes named", async () => {
  for (const o of [{ bound: "uSomebody", probe: "refused" }, { bound: null, probe: "refused" },
    { uid: null, probe: "refused" }, { probe: "network" }]) {
    const r = await probe(o);
    assert.strictEqual(r.sb.window._consentRefusal, "unknown", JSON.stringify(o));
    assert.strictEqual(r.sb.window._consentByCid, false, "a refusal that cannot be explained must stay blocked");
    assert.deepStrictEqual(r.toasts, []);
  }
  const unbound = await probe({ bound: null, probe: "refused" });
  assert.ok(!unbound.reads.includes("consents/abc-def/cfac"), "an unbound id is not probed: its answer means nothing");
});

test("the dashboard's research exports wait while the records are still loading", () => {
  const loading = dashboard({}, null);
  assert.strictEqual(vm.runInContext("_notAResearchSession()", loading), true,
    "an export started before the records arrived would leave every new joiner out");
  const loaded = dashboard({}, {});
  assert.strictEqual(vm.runInContext("_notAResearchSession()", loaded), false);
});

function blockedToast(refusal) {
  const toasts = [];
  const s = dashboard({ cA: { name: "Ann", consent: plain(OLD_YES) } }, false);
  s.toast = (m) => toasts.push(m);
  s.window._consentRefusal = refusal;
  assert.strictEqual(vm.runInContext("_notAResearchSession()", s), true);
  assert.strictEqual(vm.runInContext('_hasResearchConsent("cA")', s), false,
    "and row by row: a refused read includes nobody");
  return toasts[0];
}

test("a REFUSED read blocks the research exports: pool rows alone are not enough", () => {
  /* The case: Ann withdrew after the close. Her pool row still says yes (the
     pool flag is closed-guarded), only the node was lowered. A dashboard that
     cannot read the node must not decide on the pool row. */
  for (const why of ["rights", "legacy", "unknown", undefined]) {
    assert.match(blockedToast(why), /^Consent records could not be read, so nothing is exported for research\. /);
  }
});

test("the blocked message says what will help, by cause", () => {
  assert.match(blockedToast("rights"), /Reload the page and open the dashboard again with the session password\.$/);
  /* A session from before adminSecrets: signing in again writes no proof the
     rule accepts, so sending the facilitator back to the login leads nowhere. */
  const legacy = blockedToast("legacy");
  assert.match(legacy, /This session's records cannot be read from the dashboard: the research export has to be produced by the operator's export script\.$/);
  assert.doesNotMatch(legacy, /session password/);
  const unknown = blockedToast("unknown");
  assert.match(unknown, /reload and open the dashboard again with the session password/);
  assert.match(unknown, /database rules are behind the app \(tell the operator\)/);
  assert.strictEqual(blockedToast(undefined), unknown, "no verdict yet reads as 'cannot tell'");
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
   waits for them, and a refused read is put to the facilitator first — in the
   dashboard's own dialog (canamedConfirm) and toast, one dialog at a time:
   the consent question is answered before closeSession(true) opens its own
   "End session" confirm. */
async function closing(map, confirmAnswer) {
  const said = [], refs = [];
  const sb = {
    window: { _consentByCid: map }, sessionNum: "abc-def", el: () => null,
    db: { ref: (p) => { refs.push(p); return { once: () => new Promise(() => {}) }; } },
    sPath: (p) => "sessions/abc-def/" + p,
    toast: (m) => said.push(["toast", m]),
    canamedConfirm: (opts) => { said.push(["dialog", opts]); return Promise.resolve(confirmAnswer); },
    alert: (m) => said.push(["NATIVE alert", m]), confirm: (m) => { said.push(["NATIVE confirm", m]); return true; }
  };
  vm.createContext(sb);
  vm.runInContext(extractFn(ADMIN, "consentRecordsForArchive") + "\n" +
    extractFn(ADMIN, "closeSession") + "\nvar done = closeSession({ type: 'click' });", sb);
  await new Promise((r) => setImmediate(r));
  return { said: plain(said), refs };
}

test("closing: the gate runs on a click (an Event is not `true`), and only closeSession(true) skips it", () => {
  const cs = extractFn(ADMIN, "closeSession");
  assert.match(cs, /^function closeSession\(checked\) \{\n[^]*?\n  if \(checked !== true\) return void consentRecordsForArchive\(\)\.then\(ok => \{ if \(ok\) closeSession\(true\); \}\);\n  const btn = el\("admin-close-btn"\);/);
  assert.match(ADMIN, /closeBtn\.addEventListener\("click", closeSession\);/);
  assert.doesNotMatch(extractFn(ADMIN, "consentRecordsForArchive"), /\balert\(|\bconfirm\(/, "no native prompts");
});

test("closing: while the records load, no archive is built; the facilitator is told to wait (toast)", async () => {
  const r = await closing(null);
  assert.deepStrictEqual(r.refs, [], "the close went ahead before the consent records had loaded");
  assert.deepStrictEqual(r.said.map((x) => x[0]), ["toast"]);
  assert.match(r.said[0][1], /still loading/);
});

test("closing after a REFUSED read: the in-page dialog first; No stops, Yes goes on to the close", async () => {
  const no = await closing(false, false);
  assert.deepStrictEqual(no.said.map((x) => x[0]), ["dialog"]);
  assert.strictEqual(no.said[0][1].title, "Consent records could not be read");
  assert.match(no.said[0][1].message, /This archive will hold only consent recorded in pool rows/);
  assert.strictEqual(no.said[0][1].danger, true);
  assert.deepStrictEqual(no.refs, [], "a No still closed the session");
  const yes = await closing(false, true);
  assert.deepStrictEqual(yes.refs, ["sessions/abc-def/closed"], "a Yes did not go on");
  const loaded = await closing({}, true);
  assert.deepStrictEqual(loaded.said, [], "a loaded map asks nothing");
  assert.deepStrictEqual(loaded.refs, ["sessions/abc-def/closed"]);
  const rules = await closing({}, true);
  assert.deepStrictEqual(rules.refs, ["sessions/abc-def/closed"], "rules behind (an empty map): closes as before");
});

test("the facilitator's own archive carries the record in the pool row, as it always did", () => {
  const close = ADMIN.slice(ADMIN.indexOf("const recs = window._consentByCid || {};"),
    ADMIN.indexOf("downloadFullArchive(tree, sessionNum);"));
  assert.match(close, /row\.consent = effectiveConsent\(row\.consent, recs\[cid\]\);/);
});

// ============ 5. the client writes the new node, and nowhere else

const CLIENT = "c0ffee0000000001";
function joinPage(o) {
  const writes = [];
  const blocked = [];
  const mappingChecks = [];
  let refuse = (o && o.refuse) || null;
  let mapping = (o && o.mapping) || "missing";
  const ref = (p) => ({
    set: (v) => {
      writes.push({ path: p, value: plain(v) });
      const no = typeof refuse === "function" ? refuse(p, writes.length) : refuse && refuse.test(p);
      const denied = () => Object.assign(new Error("denied"), { code: "PERMISSION_DENIED" });
      /* A promise from refuse(): the answer comes when it settles (true: refused). */
      if (no && typeof no.then === "function") return no.then((r) => (r ? Promise.reject(denied()) : undefined));
      return no ? Promise.reject(denied()) : Promise.resolve();
    },
    child: (c) => ref(p + "/" + c)
  });
  /* A screen knows whether the consent box is on it: recordBlocked() below
     puts it there (a retry) or takes it off (null), as the real one does. */
  const screen = (id) => { const c = { id, box: false, querySelector: () => (c.box ? {} : null) }; return c; };
  const screens = { waiting: screen("waiting"), app: screen("app") };
  const s = {
    db: { ref }, sessionNum: "abc-def", clientId: CLIENT, currentOrg: (o && o.org) || "caen-nagoya",
    DEFAULT_ORG: "caen-nagoya", myName: "Aiko", myUniversity: "Nagoya", myYear: 3, myEnglish: "B2",
    stableId: "s0123456789abcdef", sessionPurpose: "research", serverNow: () => 1000,
    myConsent: plain(YES), joined: true, onView: "waiting", myRoom: null,
    el: (id) => screens[id] || null,
    recordBlocked: (card, retry, why, atTop) => { if (card) card.box = !!retry; blocked.push({ card: card && card.id, retry, why, atTop }); },
    screenOnView: () => screens[s.onView],
    ensureOwnMapping: (tries) => { mappingChecks.push(tries); return typeof mapping === "function" ? mapping() : Promise.resolve(mapping); }
  };
  vm.createContext(s);
  const decl = SCRIPT.match(/\nconst CONSENT_AUTO_TRIES = 3;\nlet consentNotice = null, consentRefusedIn = "", consentUnsaved = ""[^\n]*\n/);
  assert.ok(decl, "the notice's state is no longer declared as the harness expects");
  vm.runInContext(decl[0].replace(/\b(const|let) /g, "var ") + ["_sessionPrefix", "oPath", "sPath", "consentBasePath", "linkId", "poolRow",
    "clearConsentNotice", "showConsentNotice", "writeConsentRecord", "consentNoticeInView", "retryConsentRecord"].map((n) => extractFn(SCRIPT, n)).join("\n") +
    "\nvar refMyPool = db.ref(sPath('pool/' + clientId));", s);
  return {
    s, writes, blocked, mappingChecks, screens, run: (code) => vm.runInContext(code, s),
    setRefuse: (r) => { refuse = r; }, setMapping: (m) => { mapping = m; }
  };
}
const consentWrites = (page) => page.writes.filter((w) => w.path.startsWith("consents/")).length;

test("the join writes the record to consents/<code>/<cid>, and the pool row carries none", async () => {
  const page = joinPage();
  assert.ok(!("consent" in page.run("poolRow(null)")), "the pool row still carries the record");
  await page.run("writeConsentRecord()");
  assert.deepStrictEqual(page.writes, [{ path: "consents/abc-def/" + CLIENT, value: YES }]);
  assert.deepStrictEqual(page.blocked, [], "a record that landed raises no notice");
  assert.deepStrictEqual(page.mappingChecks, [], "a record that landed checks nothing");
  assert.ok(!("consent" in page.run("poolRow('Room 1')")));
});

test("org sessions: consents/orgs/<slug>/<code>/<cid>", async () => {
  const page = joinPage({ org: "partner" });
  await page.run("writeConsentRecord()");
  assert.deepStrictEqual(page.writes.map((w) => w.path), ["consents/orgs/partner/abc-def/" + CLIENT]);
});

test("PHASE 2 — refused, the id not this account's: nothing goes into the pool row; the participant is told, with a retry", async () => {
  const page = joinPage({ refuse: /^consents\// });
  await page.run("writeConsentRecord()");
  assert.deepStrictEqual(page.writes, [{ path: "consents/abc-def/" + CLIENT, value: YES }],
    "the refused record was written somewhere else");
  assert.ok(!("consent" in page.run("poolRow('Room 1')")), "a later pool write carries the record");
  assert.deepStrictEqual(page.mappingChecks, [1], "the binding is checked (and claimed) once");
  /* The notice: on the screen in view, of the consent kind, at the top, and
     its retry is the same write. */
  assert.strictEqual(page.blocked.length, 1);
  const n = page.blocked[0];
  assert.deepStrictEqual([n.card, n.why, n.atTop], ["waiting", "consent", true]);
  assert.strictEqual(n.retry, page.s.writeConsentRecord, "the retry is not the record write");
  assert.strictEqual(page.s.consentUnsaved, "abc-def");
  /* Try again once the node accepts it: the notice is cleared from the card
     it was put on, even when the participant has moved on to their room. */
  page.setRefuse(null);
  page.s.onView = "app";
  await n.retry();
  const last = page.blocked[page.blocked.length - 1];
  assert.deepStrictEqual([last.card, last.retry, last.why], ["waiting", null, "consent"]);
  assert.strictEqual(page.s.consentUnsaved, "");
  assert.strictEqual(page.writes.filter((w) => !w.path.startsWith("consents/")).length, 0);
});

test("review fix 1 — refused, then the id is found to be this account's: written again by itself, no click, no notice", async () => {
  /* The mapping was late at the join: the node refused the record; the check
     that follows finds (or claims) the binding, and the record lands. */
  const page = joinPage({ refuse: (p, n) => n === 1, mapping: "ok" });
  await page.run("writeConsentRecord()");
  assert.strictEqual(consentWrites(page), 2);
  assert.deepStrictEqual(page.blocked, [], "a notice for a record that landed on its own");
  assert.strictEqual(page.s.consentUnsaved, "");
});

test("review fix 1 — the automatic writes are bounded: three per join, then the notice; no loop", async () => {
  const page = joinPage({ refuse: /^consents\//, mapping: "ok" });
  await page.run("writeConsentRecord()");
  assert.strictEqual(consentWrites(page), 1 + 3, "the join's write and three automatic ones");
  assert.deepStrictEqual(page.blocked.filter((b) => b.retry).map((b) => b.card), ["waiting"], "one notice, once the budget is spent");
  /* Later prompts (a pool row that landed, the room) write nothing more:
     they bring the notice to the screen in view. */
  page.s.myRoom = "Room 1";
  page.s.onView = "app";
  await page.run("retryConsentRecord()");
  assert.strictEqual(consentWrites(page), 4);
  const shown = page.blocked.filter((b) => b.retry).map((b) => b.card);
  assert.deepStrictEqual(shown, ["waiting", "app"], "the notice did not follow the participant into the room");
  assert.deepStrictEqual(page.blocked.slice(-2).map((b) => [b.card, b.retry && "retry"]), [["waiting", null], ["app", "retry"]],
    "the waiting screen's notice was left behind");
  /* Try again still writes (it is the participant's, not the budget's). */
  await page.blocked[page.blocked.length - 1].retry();
  assert.strictEqual(consentWrites(page), 5);
});

test("review fix 1 — entering the room writes an unsaved record again, and the notice goes to the room", async () => {
  /* The facilitator starts before the participant pressed Try again: the
     waiting screen, where the notice was, is hidden. */
  const page = joinPage({ refuse: /^consents\// });   // mapping "missing": no automatic write at the join
  await page.run("writeConsentRecord()");
  assert.strictEqual(consentWrites(page), 1);
  page.s.myRoom = "Room 1";             // enterRoom() sets it before it calls retryConsentRecord()
  await page.run("retryConsentRecord()");
  assert.strictEqual(consentWrites(page), 2, "entering the room did not write the record again");
  const shown = page.blocked.filter((b) => b.retry).map((b) => b.card);
  assert.strictEqual(shown[shown.length - 1], "app", "the notice stayed on the hidden waiting screen");
  /* …and if the node takes it by then, the notice is gone. */
  page.setRefuse(null);
  await page.run("retryConsentRecord()");
  assert.strictEqual(page.s.consentUnsaved, "");
  assert.deepStrictEqual(page.blocked[page.blocked.length - 1], { card: "app", retry: null, why: "consent", atTop: undefined });
  /* Nothing unsaved: entering the room writes nothing. */
  await page.run("retryConsentRecord()");
  assert.strictEqual(consentWrites(page), 3);
});

test("review fix 1 — the prompts: after the refusal, on a pool row that landed, on entering the room; the budget is reset per join", () => {
  assert.match(extractFn(SCRIPT, "writeConsentRecord"),
    /return ensureOwnMapping\(1\)\.then\(st => st === "ok" \? retryConsentRecord\(\) : notice\(\), notice\);/);
  assert.match(extractFn(SCRIPT, "writeOwnPoolRow"),
    /const done = \(\) => \{ if \(mine\(\)\) \{ poolRowState = ""; recordBlocked\(screenOnView\(\)\); retryConsentRecord\(\); \} \};/);
  assert.match(extractFn(SCRIPT, "enterRoom"), /\n  if \(!asAdmin\) retryConsentRecord\(\);\n/);
  assert.match(extractFn(SCRIPT, "_joinParticipantWireUp"), /consentAutoTries = 0;/);
  assert.match(extractFn(SCRIPT, "showConsentNotice"), /consentNotice = \(myRoom && el\("app"\)\) \|\| screenOnView\(\);/);
});

test("review round 2 — a mapping check that resolves after a later write saved the record raises no notice", async () => {
  /* W1 (the join's) is refused and its chain waits on the mapping check; the
     pool row lands and W2 saves the record; then the check answers. */
  for (const outcome of ["rowed", "missing", "taken", "reject"]) {
    let settle;
    const held = new Promise((res, rej) => { settle = (v) => (v === "reject" ? rej(new Error("x")) : res(v)); });
    const page = joinPage({ refuse: (p, n) => n === 1, mapping: () => held });
    const w1 = page.run("writeConsentRecord()");
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(page.s.consentUnsaved, "abc-def", "fixture: W1 was refused");
    await page.run("retryConsentRecord()");
    assert.strictEqual(page.s.consentUnsaved, "", "fixture: W2 saved it");
    settle(outcome);
    await w1;
    assert.deepStrictEqual(page.blocked.filter((b) => b.retry), [], outcome + ": a notice over a saved record");
  }
});

test("review round 2 — a held mapping check after the participant left, or moved session, raises no notice", async () => {
  for (const leave of [(s) => { s.joined = false; }, (s) => { s.sessionNum = "bbb-222"; }]) {
    let settle;
    const held = new Promise((res) => { settle = res; });
    const page = joinPage({ refuse: /^consents\//, mapping: () => held });
    const w1 = page.run("writeConsentRecord()");
    await new Promise((r) => setImmediate(r));
    leave(page.s);
    settle("rowed");
    await w1;
    assert.deepStrictEqual(page.blocked.filter((b) => b.retry), []);
  }
});

test("review round 2 — a refusal that arrives after a later write landed does not mark the record unsaved", async () => {
  /* W1 is slow to be refused; meanwhile Try again (W2) lands. */
  let refuseW1;
  const slow = new Promise((res) => { refuseW1 = () => res(true); });
  const page = joinPage({ refuse: (p, n) => (n === 1 ? slow : false), mapping: "ok" });
  const w1 = page.run("writeConsentRecord()");
  await page.run("writeConsentRecord()");
  refuseW1();
  await w1;
  assert.strictEqual(page.s.consentUnsaved, "", "a saved record marked unsaved");
  assert.deepStrictEqual(page.blocked.filter((b) => b.retry), []);
  assert.strictEqual(consentWrites(page), 2, "a saved record written again");
});

test("review round 4 — a refusal of the record an EARLIER write already saved raises no notice", async () => {
  /* Two automatic writes of the same record are in flight; the first lands,
     the second is refused afterwards (the session closed in between). */
  let refuseW2;
  const slow = new Promise((res) => { refuseW2 = () => res(true); });
  const page = joinPage({ refuse: (p, n) => (n === 2 ? slow : false), mapping: "ok" });
  await page.run("writeConsentRecord()");
  const w2 = page.run("writeConsentRecord()");
  refuseW2();
  await w2;
  assert.strictEqual(page.s.consentUnsaved, "", "a saved record marked unsaved");
  assert.deepStrictEqual(page.blocked.filter((b) => b.retry), [], "a notice over a saved record");
  assert.strictEqual(consentWrites(page), 2, "a saved record written again");
});

test("review round 4 — only the SAME record, session and tab: a changed record refused after an earlier one landed is said", async () => {
  const page = joinPage({ refuse: (p, n) => n >= 2 });   // mapping "missing": no automatic write
  await page.run("writeConsentRecord()");
  page.s.myConsent = Object.assign({}, page.s.myConsent, { research: false });
  await page.run("writeConsentRecord()");
  assert.strictEqual(page.s.consentUnsaved, "abc-def", "a refused change was taken for saved");
  assert.strictEqual(page.blocked.filter((b) => b.retry).length, 1);
});

test("review round 4 — a new join forgets what the last one saved (the budget's reset also resets it)", () => {
  const wire = extractFn(SCRIPT, "_joinParticipantWireUp");
  assert.match(wire, /consentSavedAs = "";\s*resetPoolRowState\(\);\s*consentAutoTries = 0;\s*writeOwnPoolRow\(resumeRoom\);\s*writeConsentRecord\(\);/);
});

test("review round 4 — entering the room moves a notice already shown BEFORE the new write is answered", async () => {
  /* The retry on entering the room may be slow, or never answered offline:
     the notice must not wait for it on the hidden waiting screen. */
  let answer;
  const held = new Promise((res) => { answer = res; });
  const page = joinPage({ refuse: (p, n) => (n === 1 ? true : held) });   // mapping "missing"
  await page.run("writeConsentRecord()");
  assert.deepStrictEqual(page.blocked.filter((b) => b.retry).map((b) => b.card), ["waiting"], "fixture: the notice is on the waiting screen");
  page.s.myRoom = "Room 1";
  page.s.onView = "app";
  const w2 = page.run("retryConsentRecord()");
  assert.strictEqual(consentWrites(page), 2, "fixture: the write is out, unanswered");
  assert.deepStrictEqual(page.blocked.slice(-2).map((b) => [b.card, b.retry && "retry"]), [["waiting", null], ["app", "retry"]],
    "the notice waited for the answer on the hidden waiting screen");
  answer(false);
  await w2;
  assert.strictEqual(page.s.consentUnsaved, "");
  assert.deepStrictEqual(page.blocked[page.blocked.length - 1], { card: "app", retry: null, why: "consent", atTop: undefined });
  /* A notice already on the screen in view is left alone until the answer:
     no flash, no scroll, for a retry that may well land. */
  const same = joinPage({ refuse: (p, n) => n === 1 });   // mapping "missing"
  await same.run("writeConsentRecord()");
  const before = same.blocked.length;
  assert.strictEqual(before, 1, "fixture: one notice, on the waiting screen");
  await same.run("retryConsentRecord()");
  assert.deepStrictEqual(same.blocked.slice(before), [{ card: "waiting", retry: null, why: "consent", atTop: undefined }],
    "the notice was shown again on the screen it was already on");
  assert.strictEqual(same.s.consentUnsaved, "");
  /* Past the budget too: a notice in view is not shown again. */
  const spent = joinPage({ refuse: /^consents\// });
  await spent.run("writeConsentRecord()");
  spent.s.consentAutoTries = 3;
  const n0 = spent.blocked.length;
  await spent.run("retryConsentRecord()");
  assert.strictEqual(spent.blocked.length, n0, "past the budget, a notice already in view was shown again");
  assert.strictEqual(consentWrites(spent), 1);
  /* Try again took the box off and its write hangs (offline): the next
     automatic retry puts the notice back, on the same screen. */
  const hung = joinPage({ refuse: (p, n) => (n === 1 ? true : new Promise(() => {})) });
  await hung.run("writeConsentRecord()");
  hung.screens.waiting.box = false;            // the click's box.remove()
  hung.run("writeConsentRecord()");            // the click's write: never answered
  hung.run("retryConsentRecord()");            // a pool row that landed
  assert.strictEqual(hung.screens.waiting.box, true, "no notice while the record is unsaved and the write unanswered");
  /* No notice up: a retry shows none before its answer. */
  const quiet = joinPage({ refuse: (p, n) => n === 1, mapping: "ok" });
  await quiet.run("writeConsentRecord()");
  assert.deepStrictEqual(quiet.blocked, [], "a retry with no notice up showed one");
});

test("review round 3 — a write for session A that lands after the move to B leaves B's notice up", async () => {
  /* W1 (session A) is slow; the participant leaves and joins B; B's write is
     refused and its notice shows; then A's write lands. */
  let landW1;
  const slow = new Promise((res) => { landW1 = () => res(false); });
  const page = joinPage({ refuse: (p, n) => (n === 1 ? slow : true), mapping: "missing" });
  const w1 = page.run("writeConsentRecord()");
  page.s.sessionNum = "bbb-222";
  await page.run("writeConsentRecord()");
  const up = () => page.blocked.filter((b) => b.why === "consent").slice(-1)[0];
  assert.ok(up() && up().retry, "fixture: B's notice is up");
  landW1();
  await w1;
  assert.ok(up().retry, "A's landed write cleared B's notice");
  assert.strictEqual(page.s.consentUnsaved, "bbb-222", "B's record marked saved by A's write");
});

test("PHASE 2 — a refusal after the participant left, or for another session, shows nothing", async () => {
  const left = joinPage({ refuse: /^consents\// });
  left.s.joined = false;
  await left.run("writeConsentRecord()");
  assert.deepStrictEqual(left.blocked, []);
  const moved = joinPage({ refuse: /^consents\// });
  const p = moved.run("writeConsentRecord()");
  moved.s.sessionNum = "bbb-222";
  await p;
  assert.deepStrictEqual(moved.blocked, [], "a notice for session A shown in session B");
  assert.strictEqual(consentWrites(moved), 1, "session A's record written again from session B");
});

test("the join calls it once, after the pool row; poolRow() never carries the record", () => {
  const wire = extractFn(SCRIPT, "_joinParticipantWireUp");
  // the pool row goes through writeOwnPoolRow() since #507 (tests/record-mapping-guard.test.js)
  assert.match(wire, /writeOwnPoolRow\(resumeRoom\);\r?\n\s*writeConsentRecord\(\);/);
  assert.strictEqual(wire.split("writeConsentRecord()").length - 1, 1);
  assert.doesNotMatch(SCRIPT, /consentInPool/, "the phase-1 fallback flag is back");
  assert.doesNotMatch(extractFn(SCRIPT, "poolRow"), /consent/);
  /* No client code writes a consent record into a pool row. The one pool
     consent write left is the withdrawal's `research` flag, on a row that
     already holds a record (next test). */
  const poolConsentWrites = SCRIPT.match(/pool\/[^\n]*consent[^\n]*/g) || [];
  assert.deepStrictEqual(poolConsentWrites, ['pool/" + clientId + "/consent");'],
    "a new client write into pool/<cid>/consent");
  assert.doesNotMatch(SCRIPT, /refMyPool\.child\("consent"\)/);
});

test("the notice of the consent kind is its own: clearing one kind leaves the other", () => {
  const body = extractFn(SCRIPT, "recordBlocked");
  assert.match(body, /const kind = why === "consent" \? "consent" : "answers";/);
  assert.match(body, /card\.querySelector\('\.record-blocked\[data-kind="' \+ kind \+ '"\]'\)/);
  assert.match(body, /box\.dataset\.kind = kind;/);
  assert.match(body, /Your consent choice could not be saved\. You can go on with the workshop; check your connection, then try again\./);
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
     (docs/security-follow-ups.md, "Leave does not take a participant off the list"). The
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

test("a refusal is signalled once per session, with no personal data", async () => {
  const page = joinPage({ refuse: /^consents\// });
  const signals = [];
  page.s.CanamedTelemetry = { record: (kind, payload) => signals.push([kind, plain(payload)]) };
  await page.run("writeConsentRecord()");
  await page.run("writeConsentRecord()");
  assert.deepStrictEqual(signals, [["consent-record-refused", { code: "PERMISSION_DENIED" }]]);
  /* Keyed to the SESSION, not the page: a second session in the same page
     gets its own signal. */
  page.s.sessionNum = "bbb-222";
  await page.run("writeConsentRecord()");
  assert.deepStrictEqual(signals.map((x) => x[0]), ["consent-record-refused", "consent-record-refused"]);
  assert.strictEqual(page.writes[page.writes.length - 1].path, "consents/bbb-222/" + CLIENT);
  assert.ok(!("consent" in page.run("poolRow(null)")));
  const ok = joinPage();
  const none = [];
  ok.s.CanamedTelemetry = { record: (k) => none.push(k) };
  await ok.run("writeConsentRecord()");
  assert.deepStrictEqual(none, [], "a record that landed is not a refusal");
  /* A telemetry failure does not stop the notice. */
  const broken = joinPage({ refuse: /^consents\// });
  broken.s.CanamedTelemetry = { record: () => { throw new Error("buffer full"); } };
  await broken.run("writeConsentRecord()");
  assert.strictEqual(broken.writes.length, 1);
  assert.deepStrictEqual(broken.blocked.map((b) => b.why), ["consent"]);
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
    /* The one sanctioned mention: enterRoom() writes an unsaved record again
       (review fix 1). It writes the participant's own record to its node; it
       reads nothing, and placement does not depend on it. */
    const sanctioned = "\n  // an unsaved consent record: written again, its notice brought into the room\n  if (!asAdmin) retryConsentRecord();\n";
    const src = extractFn(SCRIPT, fn);
    if (fn === "enterRoom") assert.ok(src.includes(sanctioned), "enterRoom()'s retry is no longer the sanctioned line");
    assert.doesNotMatch(fn === "enterRoom" ? src.replace(sanctioned, "\n") : src, /consent/i, fn + "() reads the consent record");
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

  test(`rules (${label}): the record is validated as the pool row's was, and holds nothing else`, () => {
    const v = node.$clientId[".validate"];
    /* Every clause of the pool row's consent validator before phase 2, verbatim. */
    for (const clause of [
      "newData.hasChildren(['workshop','research','version','at'])",
      "newData.child('workshop').isBoolean() && newData.child('research').isBoolean()",
      "(!newData.hasChild('transcript') || newData.child('transcript').isBoolean())",
      "newData.child('version').isString() && newData.child('version').val().length <= 40",
      "newData.child('at').isNumber()",
      `(!newData.hasChild('purpose') || (newData.child('purpose').val() == 'teaching' && ${S}.child('purpose').val() == 'teaching' && newData.child('research').val() == false && newData.child('transcript').val() != true))`
    ]) {
      assert.ok(v.includes(clause), "the new node's validator lacks " + clause);
    }
    /* Two additions: `verification` typed, and a date the server can vouch
       for (unchanged, or within a day of now) — the pool's was unbounded. */
    assert.ok(v.includes("(!newData.hasChild('verification') || newData.child('verification').isBoolean())"));
    assert.ok(v.includes("(data.child('at').val() == newData.child('at').val() || (newData.child('at').val() <= now + 5000 && newData.child('at').val() >= now - 86400000))"));
    assert.deepStrictEqual(Object.keys(node.$clientId).filter((k) => !k.startsWith(".")).sort(),
      ["$other", "at", "purpose", "research", "transcript", "verification", "version", "workshop"]);
    assert.strictEqual(node.$clientId.$other[".validate"], false);
  });

  test(`rules (${label}): PHASE 2 — the pool row takes no new consent record; a legacy one is kept, lowered or deleted`, () => {
    const c = sessionTree.pool.$clientId.consent;
    assert.strictEqual(c[".validate"], POOL_CONSENT_VALIDATE);
    assert.deepStrictEqual(c.$other, { ".validate": POOL_CONSENT_OTHER });
    assert.deepStrictEqual(Object.keys(c).sort(), ["$other", ".validate"], "a rule added beside the two");
    /* The row's own rules say nothing about consent; the row's validator keeps
       the clause that lets a child write (the withdrawal's `research`) through
       on a row whose `at` is old — the stale-`at` fix
       (tests-e2e/emulator/pool-stale-at-rules.spec.js). */
    const row = sessionTree.pool.$clientId;
    assert.doesNotMatch(row[".write"] + row[".validate"], /consent/);
    assert.ok(row[".validate"].includes("(data.child('at').val() == newData.child('at').val() || (newData.child('at').val() <= now + 5000 && newData.child('at').val() >= now - 120000))"));
  });
}

/* PHASE 2: the pool row's consent rules, as strings, and run. Both trees hold
   the same two strings: they name no path, so there is nothing to differ.
     .validate  null (a delete) — or a record already there (`data.exists()`,
                so a NEW record is refused) whose every known field is
                unchanged, except `research`, which may also become false
                (the withdrawal);
     $other     every child as it was, except `research`, which may become
                false — so no child is added and none changes another way.
   The .validate's field-by-field comparison is what refuses a REMOVED field
   (a removed child runs no rule of its own); $other is what refuses an ADDED
   one. Existing data is never judged by a rule until it is written. */
const POOL_CONSENT_VALIDATE = "newData.val() == null || (data.exists() && " +
  "newData.child('workshop').val() == data.child('workshop').val() && " +
  "(newData.child('research').val() == data.child('research').val() || newData.child('research').val() == false) && " +
  "newData.child('transcript').val() == data.child('transcript').val() && " +
  "newData.child('verification').val() == data.child('verification').val() && " +
  "newData.child('version').val() == data.child('version').val() && " +
  "newData.child('at').val() == data.child('at').val() && " +
  "newData.child('purpose').val() == data.child('purpose').val())";
const POOL_CONSENT_OTHER = "newData.val() == data.val() || ($other == 'research' && newData.val() == false)";

/* A small evaluator for exactly these two strings: each construct they use is
   translated, and anything else left over fails the translation. */
function compileRule(src) {
  const js = src
    .replace(/newData\.child\('(\w+)'\)\.val\(\)/g, "C(nd,'$1')")
    .replace(/data\.child\('(\w+)'\)\.val\(\)/g, "C(d,'$1')")
    .replace(/newData\.val\(\)/g, "V(nd)")
    .replace(/data\.val\(\)/g, "V(d)")
    .replace(/\$other/g, "key")
    .replace(/==/g, "===")
    .replace(/data\.exists\(\)/g, "(V(d) !== null)");
  assert.doesNotMatch(js.replace(/C\(n?d,'\w+'\)|V\(n?d\)|key|'\w+'|null|false|true|===|!==|&&|\|\||[()\s]/g, ""), /./,
    "the rule uses a construct the evaluator does not know: " + js);
  const V = (x) => (x === undefined ? null : x);
  const C = (x, k) => (x !== null && typeof x === "object" && k in x ? x[k] : null);
  return new Function("V", "C", "return (d, nd, key) => " + js + ";")(V, C);
}
const poolConsentVerdict = (() => {
  const parent = compileRule(POOL_CONSENT_VALIDATE);
  const other = compileRule(POOL_CONSENT_OTHER);
  return (before, after) => {
    if (after === null || after === undefined) return true;   // a delete runs no validator
    if (!parent(before === undefined ? null : before, after)) return false;
    if (typeof after !== "object") return true;
    return Object.keys(after).every((k) => other(before && typeof before === "object" ? before[k] : null, after[k], k));
  };
})();

/* What this refusal does to shells v208 to v213 (review item 3, #512). They
   write the pool row, then the record to its node, and fall back to the pool
   row only when the node refuses the record. On that path, and only on it:
   the fallback write (pool/<cid>/consent) is refused by this rule, AND it has
   set `consentInPool`, so from then on every poolRow() of that page carries
   the record. Each such row write (refMyPool.set: the retry after a refused
   row, the pool listener's re-write of a row that went missing) adds a `consent` child that was not there, so this rule
   refuses the whole row write. The join's first row was written before the
   refusal and does land; but once that participant's row has to be written
   again, they are MISSING from the waiting list (and from placement) until a
   v214 shell loads: a reload, or the service worker's next update. Their room
   assignment (a write of pool/<cid>/room only) is not refused. A v208-v213
   participant whose record the node took is not affected: their rows carry
   no record. Before v208 every row carries one, so every such participant is
   refused (section 8 of tests/teaching-mode.test.js). */
test("PHASE 2 rules, run: a new record in a pool row is refused, however it is written", () => {
  for (const rec of [YES, NO, OLD_YES, { research: false }, Object.assign({}, YES, { purpose: "teaching" })]) {
    assert.strictEqual(poolConsentVerdict(null, rec), false, JSON.stringify(rec));
  }
});

test("PHASE 2 rules, run: a legacy record may be kept as it is, have research lowered, or be deleted", () => {
  for (const rec of [YES, NO, OLD_YES, OLD_NO]) {
    assert.strictEqual(poolConsentVerdict(rec, rec), true, "kept (the owner rewrites the row that holds it): " + JSON.stringify(rec));
    assert.strictEqual(poolConsentVerdict(rec, Object.assign({}, rec, { research: false })), true, "lowered");
    assert.strictEqual(poolConsentVerdict(rec, null), true, "deleted");
  }
  const teach = { purpose: "teaching", workshop: false, research: false, transcript: false,
    verification: true, version: "TEACH-v3-2026-12", at: 7 };
  assert.strictEqual(poolConsentVerdict(teach, teach), true);
});

test("PHASE 2 rules, run: nothing else changes in a legacy record", () => {
  const cases = [
    ["research raised", NO, Object.assign({}, NO, { research: true })],
    ["research as a string", YES, Object.assign({}, YES, { research: "false" })],
    ["research removed", YES, (({ research, ...r }) => r)(YES)],
    ["workshop changed", YES, Object.assign({}, YES, { workshop: false })],
    ["transcript changed", YES, Object.assign({}, YES, { transcript: false })],
    ["transcript removed", YES, (({ transcript, ...r }) => r)(YES)],
    ["transcript added", OLD_YES, Object.assign({}, OLD_YES, { transcript: false })],
    ["verification added", OLD_NO, Object.assign({}, OLD_NO, { verification: true })],
    ["version changed", YES, Object.assign({}, YES, { version: "PIS-v14" })],
    ["date changed", YES, Object.assign({}, YES, { at: 101 })],
    ["purpose added", NO, Object.assign({}, NO, { purpose: "teaching" })],
    ["another child added", YES, Object.assign({}, YES, { note: "x" })],
    ["replaced by a partial record", YES, { research: false }],
    ["replaced by another record", OLD_YES, YES],
  ];
  for (const [what, before, after] of cases) {
    assert.strictEqual(poolConsentVerdict(before, after), false, what);
  }
});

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
