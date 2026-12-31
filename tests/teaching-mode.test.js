"use strict";
/* tests/teaching-mode.test.js
 *
 * A SESSION HAS A PURPOSE, fixed when it is created: "research" (the platform
 * as it has always been, and what every session without the field is) or
 * "teaching" (a course activity, typically launched from a university's LMS).
 *
 * WHY THE SECOND ONE EXISTS. Until this change the only way into a session was
 * to tick the workshop-consent box, and consent was the only legal basis the
 * platform recorded. A course activity a student is required to take cannot
 * rest on consent: a consent that cannot be refused is not one. So taking part
 * in a teaching session — and the LMS completion mark that depends on its
 * post-test — must not depend on a tick.
 *
 * WHAT A TEACHING SESSION DOES, and what this file pins:
 *   1. the purpose is read as "teaching" only when it is exactly that; a
 *      missing field is "research"; anything else is "" — UNREADABLE. Then
 *      neither form is shown (asking for consent would be wrong in a course
 *      activity, waiving it wrong in a research workshop): a message and a
 *      Retry, Join disabled, and NOTHING exported for research (fail-closed).
 *      A refused read is retried first, and told apart from rules that
 *      predate the purpose, under which no session has one;
 *   2. Join works with nothing ticked — and a research session still refuses;
 *   3. the consent record says the purpose, names the notice shown, and holds
 *      no answer, whatever state a hidden box was left in (so an audit can
 *      tell "not asked" from "declined");
 *   4. less is written: no year of study, no English level, no research
 *      linkage id — on the pool row, on the tests, and no e-mail roster entry;
 *   5. the research questionnaire is not shown;
 *   6. the notice the participant reads carries the version the record names
 *      and the retention the cleanup job enforces, in EN, FR and JA;
 *   7. the rules: who may set the purpose, to what, and who may read it.
 *
 * Every function below is the page's own, sliced out of script.js and run in a
 * vm with the page's globals stubbed — not a copy. The reload/auto-resume side
 * is in tests/consent-records.test.js (its harness follows a page across
 * loads); the two in-browser research exports are in
 * tests/admin-tools-research-consent.test.js; the nightly export in
 * tests/pseudonymise-consent-scope.test.js and
 * tests/pseudonymise-export-run.test.js. What a sandbox cannot show — that the
 * boxes are really gone, that Join really is enabled, that the LMS completion
 * report still fires — is tests-e2e/teaching-mode.spec.js; that the rules
 * really refuse — tests-e2e/emulator/session-purpose-rules.spec.js.
 */

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const P = path.join(ROOT, "docs", "Third_session", "PBL_platform");
const read = (...p) => fs.readFileSync(path.join(...p), "utf8").replace(/\r\n/g, "\n");
const SCRIPT = read(P, "script.js");
const INDEX = read(P, "index.html");
const lib = require("../docs/Third_session/PBL_platform/lib.js");
const i18n = require("../docs/Third_session/PBL_platform/i18n.js");
const rules = JSON.parse(read(P, "database.rules.json")).rules;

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

const NOTICE = (SCRIPT.match(/const CONSENT_NOTICE_VERSION = "([^"]+)";/) || [])[1];
const TEACH_NOTICE = (SCRIPT.match(/const TEACHING_NOTICE_VERSION = "([^"]+)";/) || [])[1];
const NOW = 1764720000000;

// =========================================================== 1. the purpose

test("a session's purpose: missing is research, teaching is teaching, anything else is unknown", () => {
  /* Missing — every session created before the field, and every research
     session created after it (createSession() writes the field for a teaching
     session only). */
  assert.strictEqual(lib.sessionPurposeOf(undefined), "research");
  assert.strictEqual(lib.sessionPurposeOf(null), "research");
  assert.strictEqual(lib.sessionPurposeOf("research"), "research");
  assert.strictEqual(lib.sessionPurposeOf("teaching"), "teaching");
  /* Unknown is NOT research and NOT teaching. `false` is what a refused read
     is turned into (readSessionPurpose); the rest the rules cannot store, and
     must not be guessed at if something else ever did. */
  for (const v of [false, "", "Teaching", "TEACHING", " teaching", "research ", "course", 0, 1, true, {}, []]) {
    assert.strictEqual(lib.sessionPurposeOf(v), "", JSON.stringify(v) + " must not be read as a purpose");
  }
});

/* The three things a read of the purpose can come back with, and why the third
 * needs a probe.
 *
 * `once("value")` on the Realtime Database does not reject when the network
 * is down (it waits); it rejects when the RULES refuse it. For a signed-in
 * visitor the rule on `purpose` refuses nothing — so a refusal means one of
 * two very different things:
 *   (a) the rules deployed are from BEFORE the purpose existed. The deploy
 *       workflow ships hosting first and the rules after, best-effort, so
 *       this state is real: every session then refuses the read, and none of
 *       them can have a purpose (the same old rules refuse the write). That
 *       is a research platform, and must keep working as one;
 *   (b) something is wrong for THIS visitor (no usable sign-in yet): retry,
 *       and if it still fails say so — "" — rather than guess a form.
 * The rules that know the purpose also make `purposeProbe` readable by
 * anybody; rules from before it refuse that too. One read tells (a) from (b).
 */
function purposeReader(answers) {
  const reads = [], waits = [];
  const sandbox = {
    db: { ref: (p) => ({ once: () => {
      reads.push(p);
      const a = answers(p, reads.filter((x) => x === p).length);
      return a === "DENIED"
        ? Promise.reject(Object.assign(new Error("denied"), { code: "PERMISSION_DENIED" }))
        : Promise.resolve({ val: () => a });
    } }) },
    oPath: (code, p) => "sessions/" + code + "/" + p,
    /* The backoff, without the wait. */
    setTimeout: (fn, ms) => { waits.push(ms); fn(); },
    Promise
  };
  vm.createContext(sandbox);
  vm.runInContext(extractFn(SCRIPT, "readSessionPurpose"), sandbox);
  return { reads, waits, read: (tries) => sandbox.readSessionPurpose("abc-def", tries) };
}
const PURPOSE = "sessions/abc-def/purpose";

test("a purpose that reads is returned as stored, with no probe and no retry", async () => {
  for (const stored of ["teaching", "research", null]) {
    const r = purposeReader(() => stored);
    assert.strictEqual(await r.read(2), stored);
    assert.deepStrictEqual(r.reads, [PURPOSE]);
    assert.deepStrictEqual(r.waits, []);
  }
  assert.strictEqual(lib.sessionPurposeOf(null), "research",
    "a read that SUCCEEDS and finds nothing is a research session");
});

test("a refused read is retried, with a pause, and a retry that succeeds is the answer", async () => {
  const r = purposeReader((p, nth) => (p === PURPOSE ? (nth < 3 ? "DENIED" : "teaching") : null));
  assert.strictEqual(await r.read(2), "teaching", "the third attempt read it");
  assert.strictEqual(r.reads.filter((p) => p === PURPOSE).length, 3);
  assert.strictEqual(r.waits.length, 2, "one pause before each retry");
  assert.ok(r.waits.every((ms) => ms >= 300 && ms <= 2000), "a short backoff: " + r.waits);
});

test("a read still refused after its retries is 'unreadable' — never research, never teaching", async () => {
  const r = purposeReader((p) => (p === PURPOSE ? "DENIED" : null));     // the probe reads: the rules know the purpose
  const v = await r.read(2);
  assert.strictEqual(v, false, "it must resolve, and to something that is not a purpose");
  assert.strictEqual(lib.sessionPurposeOf(v), "");
  assert.strictEqual(r.reads.filter((p) => p === PURPOSE).length, 3, "the first attempt and two retries");
  assert.ok(r.reads.includes("purposeProbe"));
  /* The callers ask for the retries: a bare call would give up at once. */
  for (const fn of ["sessionStatus", "loadSessionScenario"]) {
    assert.match(extractFn(SCRIPT, fn), /readSessionPurpose\(code, 2\)/, fn);
  }
  assert.match(read(P, "script-admin.js"), /readSessionPurpose\(sessionNum, 2\)/);
});

test("rules from before the purpose: the refusal is recognised at once, and the session is a research one", async () => {
  const r = purposeReader(() => "DENIED");                               // the probe is refused too
  const v = await r.read(2);
  assert.strictEqual(v, null);
  assert.strictEqual(lib.sessionPurposeOf(v), "research",
    "under rules that predate the purpose every session is a research session: it must stay joinable");
  assert.deepStrictEqual(r.reads, [PURPOSE, "purposeProbe"], "no retry: nothing would change");
  assert.deepStrictEqual(r.waits, [], "and no pause on every session entry while the rules are behind");
});

test("rules: the probe is readable by anybody, writable by nobody, and holds nothing", () => {
  assert.deepStrictEqual(rules.purposeProbe, { ".read": true, ".write": false });
  assert.strictEqual(rules[".read"], false, "the root itself must stay closed");
});

test("the page starts as it always was (research), and every way into a session sets the purpose", () => {
  assert.match(SCRIPT, /^let sessionPurpose = "research";$/m);
  /* Before the lobby is shown, from the read sessionStatus() has just made… */
  const enter = extractFn(SCRIPT, "enterUnlockedSession");
  assert.match(enter, /^function enterUnlockedSession\(code, purpose\) \{\s*setSessionPurpose\(purpose\);\s*setUnlockedSession\(code\);/,
    "the purpose must be set BEFORE the splash is hidden, or a teaching session flashes the consent boxes");
  assert.match(extractFn(SCRIPT, "sessionStatus"), /readSessionPurpose\(code, 2\)/);
  assert.match(extractFn(SCRIPT, "sessionStatus"), /purpose: snaps\[3\]/);
  const callers = SCRIPT.match(/enterUnlockedSession\([^)]*\);/g) || [];
  assert.strictEqual(callers.length, 3, "a new caller of enterUnlockedSession() must pass the purpose it read");
  for (const c of callers) assert.match(c, /\.purpose\);$/, c + " does not pass the purpose its status read returned");
  /* …and handed on to the load of the session's content, which reads it
     itself only when nobody has (the post-create hand-off to the dashboard
     does not go through the status read). The next tests run both. */
  assert.match(enter, /return loadSessionScenario\(code, purpose\)\.then\(/);
  const load = extractFn(SCRIPT, "loadSessionScenario");
  assert.match(load, /purpose === undefined \? readSessionPurpose\(code, 2\) : purpose\s*\]\)\)\.then\(res => \{\s*setSessionPurpose\(res\[6\]\);/);
});

/* THE PURPOSE IS READ ONCE PER ENTRY. It used to be read twice — by
 * sessionStatus(), then again inside loadSessionScenario() — each with its own
 * retries, the second result overwriting the first. So a purpose read
 * correctly was thrown away when the later read failed (a teaching session
 * came up with "could not load" over a notice it had already been able to
 * show), and a failing read made the participant wait through the retries
 * twice. The real loadSessionScenario(), with the database counted.
 */
function scenarioLoad() {
  const reads = [], set = [];
  const sandbox = {
    db: { ref: (p) => ({ once: () => { reads.push(p); return Promise.resolve({ val: () => null }); } }) },
    oPath: (code, p) => "sessions/" + code + "/" + p,
    window: { CanamedLoader: { ensureCaseContent: () => Promise.resolve() } },
    dbInit() {}, rebuildCaseDerived() {}, ensureSignedIn: () => Promise.resolve({}),
    readSessionPurpose: (code, tries) => { reads.push("READ-PURPOSE:" + code + ":" + tries); return Promise.resolve("teaching"); },
    setSessionPurpose: (v) => { set.push(v); },
    setSessionModules() {}, registerSectionBodies() {}, setSessionSections() {},
    applyScenario: () => false, applyDefaultScenario: () => true, loadScenarioByRef: () => Promise.resolve(null),
    console: { error() {} }, Promise, JSON
  };
  vm.createContext(sandbox);
  vm.runInContext(extractFn(SCRIPT, "loadSessionScenario"), sandbox);
  return { reads, set, load: (purpose) => (purpose === "(none)"
    ? sandbox.loadSessionScenario("abc-def") : sandbox.loadSessionScenario("abc-def", purpose)) };
}

test("a purpose the caller has read is not read again: whatever it was, it stands", async () => {
  /* "teaching", "research", null (read, and absent: research) and false (read,
     and refused after its retries): each is an ANSWER, and is used as it is. */
  for (const known of ["teaching", "research", null, false]) {
    const w = scenarioLoad();
    await w.load(known);
    assert.deepStrictEqual(w.reads.filter((p) => /purpose/i.test(p)), [],
      "the purpose was read a second time, though the caller passed " + JSON.stringify(known));
    assert.deepStrictEqual(w.set, [known]);
    assert.strictEqual(w.reads.length, 6, "the six content reads are still made");
  }
});

test("a load nobody has read the purpose for reads it — once, with its retries", async () => {
  const w = scenarioLoad();
  await w.load("(none)");
  assert.deepStrictEqual(w.reads.filter((p) => /purpose/i.test(p)), ["READ-PURPOSE:abc-def:2"]);
  assert.deepStrictEqual(w.set, ["teaching"]);
  /* That is the post-create hand-off, the one caller that passes nothing. */
  /* (With arguments: "loadSessionScenario()" is how comments name it.) */
  const callers = SCRIPT.match(/[^\w.]loadSessionScenario\([^)]+\)/g).map((c) => c.slice(1));
  assert.deepStrictEqual(callers.sort(),
    ["loadSessionScenario(c.code)", "loadSessionScenario(code, purpose)", "loadSessionScenario(code, purpose)"],
    "(the declaration, the entry and the hand-off) a new caller must say whether it has read the purpose");
});

test("entering a session hands the purpose it was given to the content load, read or not", async () => {
  const calls = [];
  const sandbox = {
    setSessionPurpose: (v) => calls.push(["set", v]), setUnlockedSession() {},
    CanamedLoader: { ensureRoomStyles: () => Promise.resolve() },
    loadSessionScenario: (code, purpose) => { calls.push(["load", code, purpose]); return Promise.resolve(); },
    initLobby() {}, lobbyShowLockedSession() {}, applyLtiHandoff: () => false,
    subscribeClosedListener() {}, autoResume() {}
  };
  vm.createContext(sandbox);
  vm.runInContext(extractFn(SCRIPT, "enterUnlockedSession"), sandbox);
  await sandbox.enterUnlockedSession("abc-def", "teaching");
  await sandbox.enterUnlockedSession("abc-def", false);
  await sandbox.enterUnlockedSession("abc-def");
  assert.deepStrictEqual(plain(calls), plain([
    ["set", "teaching"], ["load", "abc-def", "teaching"],
    ["set", false], ["load", "abc-def", false],
    ["set", undefined], ["load", "abc-def", undefined]      // nobody read it: the load will
  ]));
});

test("the dashboard's own re-read never turns a known teaching session into a research one", () => {
  /* readSessionPurpose() gives false for a failed read, and null both for an
     absent purpose and for a refused probe. A purpose cannot change, so only
     "teaching" may replace one already known. */
  const admin = read(P, "script-admin.js");
  const m = /readSessionPurpose\(sessionNum, 2\)\.then\(v => \{\s*if \((.+)\) setSessionPurpose\(v\);\s*paintResearchExports\(\);\s*\}\);/.exec(admin);
  assert.ok(m, "enterAdminApp() no longer guards its second purpose read");
  // eslint-disable-next-line no-new-func
  const taken = (v, sessionPurpose) => !!new Function("v", "sessionPurpose", "return (" + m[1] + ");")(v, sessionPurpose);
  for (const v of [false, null, undefined, "research", ""]) {
    assert.strictEqual(taken(v, "teaching"), false, "a read of " + JSON.stringify(v) + " unlearned a teaching session");
  }
  assert.strictEqual(taken("teaching", "research"), true, "a later read of teaching must be taken");
  assert.strictEqual(taken(null, ""), true, "with nothing known, the read is taken");
});

// ==================================================== the page, for 2 to 5

function fakeNode(id) {
  const classes = new Set();
  return {
    id, value: "", checked: false, disabled: false, textContent: "", className: "", hidden: false,
    dataset: {}, attrs: {}, focused: 0, listeners: [],
    classList: {
      add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c),
      toggle: (c, on) => { if (on) classes.add(c); else classes.delete(c); return !!on; }
    },
    has: (c) => classes.has(c),
    addEventListener(type) { this.listeners.push(type); },
    focus() { this.focused++; },
    setAttribute(k, v) { this.attrs[k] = v; },
    removeAttribute(k) { delete this.attrs[k]; }
  };
}

/* The join screen with the REAL joinParticipant(), poolRow() and linkId().
   What it stops short of is the network: ensureSignedIn() never resolves, so
   nothing after "the participant is in the waiting room" runs. */
function joinPage(purpose, boxes) {
  const nodes = Object.create(null);
  const el = (id) => nodes[id] || (nodes[id] = fakeNode(id));
  const sandbox = {
    el, Promise,
    joined: false, role: null, MODE: "local", SDK_BROKEN_MSG: "broken",
    sessionPurpose: purpose, CONSENT_NOTICE_VERSION: NOTICE, TEACHING_NOTICE_VERSION: TEACH_NOTICE,
    sessionNum: "", myName: null, myUniversity: null, myYear: null, myEnglish: null,
    myConsent: null, stableId: "stable-0123456789abcdef",
    sharedExpectedButBroken: () => false,
    tt: (key, fallback) => fallback,
    /* Shows a string that follows the participant's language (script.js). */
    sayIn: (node, key, fallback) => { node.textContent = fallback; },
    readSession: () => "abc-def",
    readName: () => el("name-input").value || null,
    serverNow: () => NOW,
    keepLtiGrant() {}, ltiReportCompletion() {}, dbInit() {}, leaveAndReload() {}, ownStableId() {}, otherJoiner: () => "", _visitorAsked: false,
    _wireDataRightsExport() {}, runWithdrawalFlow() {}, focusHeading() {}, updateWaitingStatus() {},
    rebuildCaseDerived() {}, _joinParticipantAfterAuth() {},
    ensureSignedIn: () => new Promise(() => {}),
    window: { CanamedLoader: null }
  };
  vm.createContext(sandbox);
  vm.runInContext(["joinParticipant", "enterWaiting", "poolRow", "linkId"].map((n) => extractFn(SCRIPT, n)).join("\n"), sandbox);
  el("name-input").value = "Aiko";
  el("uni-input").value = "Nagoya";
  el("year-input").value = "3";
  el("english-input").value = "C1";
  const b = boxes || {};
  el("consent-workshop").checked = !!b.a;
  el("consent-research").checked = !!b.b;
  el("consent-transcript").checked = !!b.c;
  return {
    sandbox, el,
    press() { vm.runInContext("joinParticipant();", sandbox); return this; },
    row: (room) => plain(vm.runInContext("poolRow(" + JSON.stringify(room === undefined ? null : room) + ")", sandbox)),
    record: () => (sandbox.myConsent ? plain(sandbox.myConsent) : null)
  };
}

// ============================================================ 2. the gate

test("a teaching session is joined with nothing ticked", () => {
  const page = joinPage("teaching").press();
  assert.strictEqual(page.sandbox.joined, true, "Join did nothing in a teaching session with no box ticked");
  assert.strictEqual(page.sandbox.role, "participant");
  assert.strictEqual(page.el("lobby-hint").textContent, "", "and it must not ask for a tick");
  assert.strictEqual(page.el("consent-workshop").focused, 0);
});

test("a research session still refuses a join without the workshop box — the regression this change must not cause", () => {
  const refused = joinPage("research").press();
  assert.strictEqual(refused.sandbox.joined, false, "joined with the workshop-consent box unticked");
  assert.strictEqual(refused.record(), null, "and no consent record may be built");
  assert.match(refused.el("lobby-hint").textContent, /tick the consent box/);
  assert.strictEqual(refused.el("consent-workshop").focused, 1, "the box is focused, as before");

  /* The other two boxes do not open the gate. */
  assert.strictEqual(joinPage("research", { b: true, c: true }).press().sandbox.joined, false);

  /* THE ALLOW LEG: the same page, the same press, with the box ticked. */
  assert.strictEqual(joinPage("research", { a: true }).press().sandbox.joined, true,
    "a research join with the box ticked must still work");
});

test("a session whose purpose could not be read is joined by nobody, whatever is ticked", () => {
  /* Neither form is on screen in that state, so a tick can only be a stale
     one (an earlier session in this tab) — and Enter in the name field calls
     joinParticipant() without going through the disabled button. */
  for (const boxes of [undefined, { a: true }, { a: true, b: true, c: true }]) {
    const page = joinPage("", boxes).press();
    assert.strictEqual(page.sandbox.joined, false, "joined a session whose purpose is unknown");
    assert.strictEqual(page.record(), null, "a consent record was built for a session whose purpose is unknown");
    assert.strictEqual(page.sandbox.role, null);
  }
});

/* The Join button's own rule: refreshJoinBtnState, a closure inside
   initLobby(), lifted out as text and run. */
function joinButton(purpose, ticked) {
  const src = extractFn(SCRIPT, "initLobby");
  const a = src.indexOf("const refreshJoinBtnState = () => {");
  assert.notStrictEqual(a, -1, "initLobby() no longer defines refreshJoinBtnState");
  const closure = src.slice(a, src.indexOf("\n  };", a) + "\n  };".length);
  const joinBtn = fakeNode("join-btn");
  joinBtn.disabled = true;
  joinBtn.attrs.title = "Tick the workshop-consent box above to enable this button.";
  const sandbox = {
    sessionPurpose: purpose, joinBtn, cWorkshop: { checked: !!ticked },
    tt: (key, fallback) => fallback, CanamedI18n: { langOf: () => "en" }
  };
  vm.createContext(sandbox);
  vm.runInContext(closure + "\nrefreshJoinBtnState();", sandbox);
  return joinBtn;
}

test("the Join button: enabled in a teaching session, by the box in a research one, never when the purpose is unreadable", () => {
  /* TEACHING: enabled with nothing ticked, and no "tick the box" tooltip. */
  const teaching = joinButton("teaching", false);
  assert.strictEqual(teaching.disabled, false);
  assert.ok(!("title" in teaching.attrs));

  /* RESEARCH: locked until the box is ticked, and it says why. */
  const locked = joinButton("research", false);
  assert.strictEqual(locked.disabled, true);
  assert.match(locked.attrs.title, /Tick the workshop-consent box/);
  const open = joinButton("research", true);
  assert.strictEqual(open.disabled, false);
  assert.ok(!("title" in open.attrs));

  /* UNREADABLE: locked whatever a (hidden) box holds — and it must not tell
     the participant to tick a box that is not on screen. */
  for (const ticked of [false, true]) {
    const unknown = joinButton("", ticked);
    assert.strictEqual(unknown.disabled, true, "Join was enabled with the purpose unread (ticked: " + ticked + ")");
    assert.ok(!("title" in unknown.attrs), "the tooltip asks for a tick nobody can give");
  }
});

/* The Retry control of the "could not load" message: its handler, lifted out
   of initLobby() as text and run. */
function retryControl(o) {
  const src = extractFn(SCRIPT, "initLobby");
  const a = src.indexOf('const retry = el("purpose-retry");');
  assert.notStrictEqual(a, -1, "initLobby() no longer wires #purpose-retry");
  const handler = src.slice(a, src.indexOf("\n  };", a) + "\n  };".length);
  const msg = fakeNode("msg");
  msg.textContent = "Could not load this session's settings. Check your connection and try again.";
  msg.dataset = { busy: "Trying again…", again: "Still could not load this session's settings." };
  const box = fakeNode("purpose-unknown");
  box.firstElementChild = msg;
  const retry = fakeNode("purpose-retry");
  retry.parentNode = box;
  const log = [];
  const timers = [];
  let settle;
  const sandbox = {
    el: (id) => (id === "purpose-retry" ? retry : null),
    sessionNum: "abc-def", sessionPurpose: "", _ltiPendingGrant: o.grant ? { code: "abc-def", grant: "g" } : null,
    readSessionPurpose: (code, tries) => { log.push(["read", code, tries]); return new Promise((r) => { settle = r; }); },
    setSessionPurpose: (v) => { sandbox.sessionPurpose = lib.sessionPurposeOf(v); log.push(["set", v]); },
    refreshJoinBtnState: () => log.push(["join-button"]),
    autoResume: (confirmFirst) => log.push(["autoResume", confirmFirst]),
    setTimeout: (fn, ms, arg) => { timers.push({ ms, fire: () => fn(arg) }); },
    Promise
  };
  vm.createContext(sandbox);
  vm.runInContext(handler, sandbox);
  assert.strictEqual(typeof retry.onclick, "function");
  const state = () => ({ disabled: retry.disabled, busy: box.attrs["aria-busy"], text: msg.textContent });
  return { log, state, timers, click: () => retry.onclick(),
    answer: async (v) => { settle(v); await new Promise((r) => setImmediate(r)); },
    timeOut: async () => { timers[timers.length - 1].fire(); await new Promise((r) => setImmediate(r)); } };
}

test("Retry shows that it is working: its button is disabled and the message is busy while the read runs", async () => {
  const r = retryControl({});
  r.click();
  assert.deepStrictEqual(r.state(), { disabled: true, busy: true, text: "Trying again…" },
    "nothing changed on screen while the retry ran (about 1.5 s): the participant cannot tell it was pressed");
  assert.deepStrictEqual(plain(r.log), [["read", "abc-def", 2]], "one read, with its retries");
});

test("a Retry that fails says so in words that CHANGE, so a screen reader speaks them again", async () => {
  const r = retryControl({});
  const before = "Could not load this session's settings. Check your connection and try again.";
  r.click();
  await r.answer(false);
  const after = r.state();
  assert.strictEqual(after.disabled, false, "the button must come back");
  assert.strictEqual(String(after.busy), "false", "and the block is no longer busy");
  assert.strictEqual(after.text, "Still could not load this session's settings.");
  assert.notStrictEqual(after.text, before, "an alert whose text does not change is not announced again");
  assert.deepStrictEqual(plain(r.log), [["read", "abc-def", 2], ["set", false], ["join-button"]],
    "and nothing is resumed: the purpose is still unknown");
  /* A second failure goes through "Trying again…" first, so it changes again. */
  r.click();
  assert.strictEqual(r.state().text, "Trying again…");
  await r.answer(false);
  assert.strictEqual(r.state().text, "Still could not load this session's settings.");
});

test("a Retry that succeeds ends as a normal load does: the saved join is resumed", async () => {
  /* The load itself stopped before autoResume() restored anything (the
     purpose was unknown). Without the resume here a returning research
     participant got three UNTICKED boxes, ticked the first, joined — and that
     join overwrote their earlier research:true with false: a withdrawal from
     research they never made. */
  for (const purpose of ["research", null, "teaching"]) {
    const r = retryControl({});
    r.click();
    await r.answer(purpose);
    assert.deepStrictEqual(plain(r.log),
      plain([["read", "abc-def", 2], ["set", purpose], ["join-button"], ["autoResume", false]]),
      JSON.stringify(purpose) + ": the saved consent was not restored after a successful Retry");
    assert.strictEqual(r.state().disabled, false);
  }
  /* An LMS launch that carries a completion grant is still left to the person
     at the screen, exactly as at load: autoResume(true) shows the saved
     identity and joins nobody. */
  const lms = retryControl({ grant: true });
  lms.click();
  await lms.answer("teaching");
  assert.deepStrictEqual(lms.log[lms.log.length - 1], ["autoResume", true]);
  /* And what a load passes is the same fact: whether a grant waits. */
  assert.match(extractFn(SCRIPT, "applyLtiHandoff"),
    /if \(h\.grant\) _ltiPendingGrant = \{ code: sanitizeCode\(code\), grant: h\.grant \};[\s\S]*return !!h\.grant;\s*\}$/);
});

test("the Retry control and its two messages are in the page, in a live region", () => {
  /* An in-page retry, not a reload: an LMS launch's completion grant lives in
     this page until the join. */
  assert.match(INDEX, /<div class="consent-block hidden" id="purpose-unknown" data-purpose="unknown" role="alert">\s*<p data-busy="Trying again…"\s*data-again="Still could not load this session's settings\. Check your connection and try again\.">Could not load this session's settings\. Check your connection and try again\.<\/p>\s*<button type="button" class="splash-link" id="purpose-retry">Retry<\/button>\s*<\/div>/);
});

// ===================================================== 3. the consent record

test("research: the consent record is exactly what it was before teaching mode existed", () => {
  const every = joinPage("research", { a: true, b: true, c: true }).press().record();
  assert.deepStrictEqual(every, {
    workshop: true, research: true, transcript: true, verification: true, version: NOTICE, at: NOW
  });
  assert.ok(!("purpose" in every), "a research record carries no purpose: it is the default");
  const least = joinPage("research", { a: true }).press().record();
  assert.deepStrictEqual(least, {
    workshop: true, research: false, transcript: false, verification: true, version: NOTICE, at: NOW
  });
});

test("teaching: the record says the purpose, names the teaching notice, and holds no answer", () => {
  const expected = {
    purpose: "teaching", workshop: false, research: false, transcript: false,
    verification: true, version: TEACH_NOTICE, at: NOW
  };
  assert.deepStrictEqual(joinPage("teaching").press().record(), expected);
  /* The boxes are hidden in a teaching session, not removed: a box left
     ticked (an earlier research session in this tab, a stale shell that
     showed them) must not become an answer nobody was asked for. */
  assert.deepStrictEqual(joinPage("teaching", { a: true, b: true, c: true }).press().record(), expected,
    "a hidden box that was ticked was recorded as consent in a teaching session");
});

test("the two notices never share a version, and the rules accept the teaching record's shape", () => {
  assert.ok(NOTICE && TEACH_NOTICE);
  assert.notStrictEqual(TEACH_NOTICE, NOTICE);
  assert.ok(TEACH_NOTICE.length <= 40, "the consent rule caps `version` at 40 characters");
  /* The record's node (consents/<code>/<cid>, both trees): the pool row takes
     no new record since phase 2 (tests/consent-record.test.js). */
  for (const tree of [rules.consents.$sessionId, rules.consents.orgs.$orgSlug.$sessionId]) {
    const v = tree.$clientId[".validate"];
    /* workshop / research / version / at stay required, as for research… */
    assert.match(v, /newData\.hasChildren\(\['workshop','research','version','at'\]\)/);
    /* …and `purpose`, when a record carries one, can only be "teaching", in a
       teaching session, with research (and the transcript) not consented. */
    assert.match(v, /\(!newData\.hasChild\('purpose'\) \|\| \(newData\.child\('purpose'\)\.val\(\) == 'teaching' && root\.[^ ]+\.child\('purpose'\)\.val\(\) == 'teaching' && newData\.child\('research'\)\.val\(\) == false && newData\.child\('transcript'\)\.val\(\) != true\)\)/);
  }
});

// ========================================================== 4. collect less

test("research: the pool row is the one it always was, less the consent record", () => {
  /* Every participant reads the pool, so since shell v208 the record goes to
     consents/<code>/<cid>, and since v214 never into the row
     (tests/consent-record.test.js). */
  const page = joinPage("research", { a: true, b: true }).press();
  assert.deepStrictEqual(page.row("Room 2"), {
    name: "Aiko", university: "Nagoya", at: NOW, room: "Room 2",
    year: 3, english: "C1", stableId: "stable-0123456789abcdef"
  });
});

test("teaching: no year of study, no English level and no research linkage id are written", () => {
  const page = joinPage("teaching").press();
  const row = page.row("Room 2");
  assert.deepStrictEqual(row, { name: "Aiko", university: "Nagoya", at: NOW, room: "Room 2" });
  for (const field of ["year", "english", "stableId"]) {
    assert.ok(!(field in row), field + " was written to a teaching session's pool row");
  }
  /* What stays, and why: the name and the university are shown to the room
     and are what assignRooms() mixes the rooms by. */
  const assigned = lib.assignRooms([
    { clientId: "a", university: "Caen" }, { clientId: "b", university: "Nagoya" },
    { clientId: "c", university: "Caen" }, { clientId: "d", university: "Nagoya" }
  ], 2);
  assert.deepStrictEqual(Object.keys(assigned).sort(), ["a", "b", "c", "d"],
    "room allocation must work on rows that carry no year and no English level");
  const perRoom = {};
  for (const [cid, room] of Object.entries(assigned)) (perRoom[room] = perRoom[room] || []).push(cid);
  for (const cids of Object.values(perRoom)) {
    assert.deepStrictEqual(cids.map((c) => ("ac".includes(c) ? "Caen" : "Nagoya")).sort(), ["Caen", "Nagoya"],
      "each room still mixes the two universities");
  }
});

test("both pool writes build their row with poolRow(), so neither can write the fields back", () => {
  const wire = extractFn(SCRIPT, "_joinParticipantWireUp");
  // since #507 both go through writeOwnPoolRow() (tests/record-mapping-guard.test.js)
  const write = extractFn(SCRIPT, "writeOwnPoolRow");
  assert.strictEqual(wire.split("refMyPool.set(").length - 1, 0, "the wire-up writes the row only through writeOwnPoolRow()");
  assert.strictEqual(wire.split("writeOwnPoolRow(").length - 1, 2);
  assert.strictEqual(write.split("refMyPool.set(poolRow(").length - 1, 2);
  assert.strictEqual(write.split("refMyPool.set(").length - 1, 2, "a third pool write has appeared");
  assert.doesNotMatch(wire + write, /year:|english:|stableId:/);
});

test("the rules let a teaching session's row go without year and English level, and only a teaching session's", () => {
  for (const [label, tree, prefix] of [
    ["sessions", rules.sessions.$sessionId, "root.child('sessions').child($sessionId)"],
    ["orgs", rules.orgs.$orgSlug.sessions.$sessionId,
      "root.child('orgs').child($orgSlug).child('sessions').child($sessionId)"]
  ]) {
    const v = tree.pool.$clientId[".validate"];
    assert.ok(v.includes("newData.hasChildren(['name','university','at'])"), label);
    assert.ok(v.includes(
      "((newData.child('year').isNumber() && newData.child('english').isString() && " +
      "newData.child('english').val().length <= 4) || (" + prefix +
      ".child('purpose').val() == 'teaching' && !newData.hasChild('year') && !newData.hasChild('english')))"),
    label + ": year + English level must stay required outside a teaching session");
  }
});

test("the research linkage id is written to no test and no survey record in a teaching session", async () => {
  const run = async (purpose) => {
    const sets = [];
    const ref = {
      child: (k) => ({
        transaction: (fn) => { fn(null); return Promise.resolve(); },
        set: (v) => { sets.push([k, v]); return Promise.resolve(); }
      }),
      transaction: (fn) => { sets.push(["(record)", plain(fn(null))]); return Promise.resolve(); }
    };
    const sandbox = {
      sessionPurpose: purpose, stableId: "stable-0123456789abcdef", serverNow: () => NOW,
      _testRef: () => ref, _surveyRef: () => ref, console: { warn() {} }, Object, Promise
    };
    vm.createContext(sandbox);
    vm.runInContext(["linkId", "_saveTestStart", "_saveTestSkipped", "_saveSurveyStart", "_saveSurveySkipped"]
      .map((n) => extractFn(SCRIPT, n)).join("\n"), sandbox);
    await sandbox._saveTestStart("post");
    await sandbox._saveTestSkipped("post");
    await sandbox._saveSurveyStart();
    await sandbox._saveSurveySkipped();
    return JSON.stringify(sets);
  };
  const research = await run("research");
  assert.strictEqual(research.split("stable-0123456789abcdef").length - 1, 4,
    "control: a research session tags the tests and the survey with it, as before: " + research);
  const teaching = await run("teaching");
  assert.ok(!teaching.includes("stable-0123456789abcdef"), "written in a teaching session: " + teaching);
  assert.ok(teaching.includes("startedAt") && teaching.includes("skipped"),
    "the records themselves must still be written (the LMS completion mark reads the post-test): " + teaching);
});

test("a teaching session writes no e-mail roster entry, even for a signed-in participant", async () => {
  const run = async (purpose, boxes) => {
    const page = joinPage(purpose, boxes).press();
    const writes = [];
    Object.assign(page.sandbox, {
      db: { ref: (p) => ({ set: (v) => { writes.push([p, plain(v)]); return Promise.resolve(); } }) },
      currentUser: { uid: "uidGoogle", isAnonymous: false, email: "aiko@example.test" },
      sPath: (p) => "sessions/abc-def/" + p, console: { warn() {} }, String
    });
    vm.runInContext(extractFn(SCRIPT, "writeRoster"), page.sandbox);
    await page.sandbox.writeRoster();
    return writes;
  };
  const control = await run("research", { a: true, b: true });
  assert.strictEqual(control.length, 1, "control: a research participant who consented to research is on the roster");
  assert.strictEqual(control[0][1].email, "aiko@example.test");
  assert.deepStrictEqual(await run("teaching", { a: true, b: true, c: true }), [],
    "an e-mail address was written to the roster of a teaching session");
});

// ============================================== 5. what the participant sees

test("setSessionPurpose() shows the nodes of the session's purpose and hides the others", () => {
  const nodes = ["research", "research", "teaching", "unknown"].map((p, i) => {
    const n = fakeNode("n" + i);
    n.dataset.purpose = p;
    return n;
  });
  const uni = fakeNode("uni-input");
  uni.attrs["aria-describedby"] = "lobby-join-hint";          // as index.html ships it
  const sandbox = {
    sessionPurpose: "research", sessionPurposeOf: lib.sessionPurposeOf,
    document: { querySelectorAll: (sel) => { assert.strictEqual(sel, "[data-purpose]"); return nodes; } },
    el: (id) => (id === "uni-input" ? uni : null)
  };
  vm.createContext(sandbox);
  vm.runInContext(extractFn(SCRIPT, "setSessionPurpose"), sandbox);
  const hidden = () => nodes.map((n) => n.has("hidden"));

  sandbox.setSessionPurpose("teaching");
  assert.strictEqual(sandbox.sessionPurpose, "teaching");
  assert.deepStrictEqual(hidden(), [true, true, false, true]);
  /* The hint that says rooms are balanced by year and English level is hidden
     in a teaching lobby, and a hidden node still describes a field that
     points at it. The attribute is REMOVED: an empty aria-describedby is an
     IDREF list that names nothing. */
  assert.ok(!("aria-describedby" in uni.attrs), "aria-describedby must be removed, not emptied");

  /* Back to a research session in the same tab: everything returns. */
  sandbox.setSessionPurpose(undefined);
  assert.strictEqual(sandbox.sessionPurpose, "research");
  assert.deepStrictEqual(hidden(), [false, false, true, true]);
  assert.strictEqual(uni.attrs["aria-describedby"], "lobby-join-hint");

  /* UNREADABLE: neither form — only the message and its Retry. */
  sandbox.setSessionPurpose(false);
  assert.strictEqual(sandbox.sessionPurpose, "");
  assert.deepStrictEqual(hidden(), [true, true, true, false]);
  assert.ok(!("aria-describedby" in uni.attrs));

  /* …and a retry that reads it brings the right form up. */
  sandbox.setSessionPurpose("teaching");
  assert.deepStrictEqual(hidden(), [true, true, false, true]);
});

test("index.html tags what belongs to a research session, and the notice that replaces it", () => {
  const tagged = (re, what) => assert.match(INDEX, re, what + " is not tagged data-purpose=\"research\"");
  tagged(/<div class="consent-block" data-purpose="research">\s*<label class="consent-row">\s*<input type="checkbox" id="consent-workshop"/,
    "the block holding the three consent boxes");
  tagged(/<label data-purpose="research"><span data-i18n="lobby\.year-label">/, "the year-of-study field");
  tagged(/<label data-purpose="research"><span data-i18n="lobby\.english-label">/, "the English-level field");
  tagged(/id="lobby-english-hint" data-i18n="lobby\.english-hint" data-purpose="research"/, "the English-level hint");
  tagged(/id="lobby-join-hint" data-i18n="lobby\.join-hint" data-purpose="research"/, "the room-balancing hint");
  tagged(/<p class="data-rights-row" data-purpose="research">\s*<button type="button" id="gdpr-withdraw-btn"/,
    "the research-consent withdrawal button");
  /* BOTH copies of "Your grade and your standing are not affected by this
     workshop": the one above the consent boxes and the one on the Welcome
     stage. A course activity may well count, and the platform cannot know:
     in a teaching session neither is shown, and nothing about grades is said
     in their place. */
  const gradeNotes = INDEX.split('data-i18n="stage.welcome.grade-note"').length - 1;
  assert.strictEqual(gradeNotes, 2, "expected the lobby copy and the Welcome-stage copy of the grade note");
  const taggedNotes = INDEX.match(/<div class="card grade-note[^"]*" data-purpose="research">\s*<p data-i18n="stage\.welcome\.grade-note">/g) || [];
  assert.strictEqual(taggedNotes.length, 2,
    "a copy of the grade note is not tagged data-purpose=\"research\": it would be shown in a course activity");
  assert.doesNotMatch(i18n._T.en["lobby.consent-teaching"], /grade|standing/i,
    "the teaching notice must not make a claim about grades either");
  /* All three boxes are inside the tagged block (hidden together). */
  const block = INDEX.slice(INDEX.indexOf('<div class="consent-block" data-purpose="research">'),
    INDEX.indexOf('id="teaching-notice"'));
  for (const id of ["consent-workshop", "consent-research", "consent-transcript", "consent-version"]) {
    assert.ok(block.includes('id="' + id + '"'), id + " is outside the block a teaching session hides");
  }
  /* The research paragraphs of "How your data is used" are tagged; the two
     that hold for any session (Google sign-in, the certificate registry) are not. */
  const details = INDEX.slice(INDEX.indexOf('<details class="privacy-note"'), INDEX.indexOf("</details>",
    INDEX.indexOf('<details class="privacy-note"')));
  const researchParts = details.split('<div data-purpose="research">').slice(1).map((s) => s.split("</div>")[0]).join("");
  for (const key of ["lobby.privacy.p1", "lobby.privacy.p2", "lobby.privacy.p3", "lobby.privacy.transcript",
    "lobby.privacy.p5", "lobby.privacy.p6"]) {
    assert.ok(researchParts.includes('data-i18n-html="' + key + '"'), key + " is shown in a teaching session");
  }
  for (const key of ['data-i18n-html="lobby.privacy.p4"', 'data-i18n="lobby.consent-verification"']) {
    assert.ok(details.includes(key) && !researchParts.includes(key), key + " must stay for both purposes");
  }
  /* The notice: hidden until a teaching session is entered, where the boxes are. */
  assert.match(INDEX, /<div class="consent-block teaching-notice hidden" id="teaching-notice" data-purpose="teaching">\s*<p data-i18n-html="lobby\.consent-teaching">/);
  assert.ok(INDEX.indexOf('id="teaching-notice"') < INDEX.indexOf('id="join-btn"') &&
    INDEX.indexOf('id="teaching-notice"') > INDEX.indexOf('id="consent-transcript"'),
    "the notice stands between the consent boxes and the Join button");
  /* Nothing tagged for a teaching session can be ticked or typed into. */
  const notice = INDEX.slice(INDEX.indexOf('id="teaching-notice"'), INDEX.indexOf('id="join-btn"'));
  assert.doesNotMatch(notice.split("</div>")[0], /<input|<select|<textarea/);
});

test("the research questionnaire is not shown in a teaching session — to the students or as a preview", () => {
  const run = (purpose, isRoomAdmin) => {
    const card = fakeNode("survey-card");
    let mounted = 0, loaded = 0;
    const sandbox = {
      sessionPurpose: purpose, isRoomAdmin, myRoom: "Room 1", myConsent: null,
      el: (id) => (id === "survey-card" ? card : fakeNode(id)),
      _surveyBank: () => [{ id: "q1" }],
      _tFmt: (k, fallback) => fallback || k,
      _mountSurveyForm: () => { mounted++; },
      _loadSurveyStatus: () => { loaded++; return new Promise(() => {}); },
      // the participant's mapping is in place (tests/record-mapping-guard.test.js)
      ensureOwnMapping: () => ({ then: (f) => f("ok") }),
      setTimeout: () => 0, clearTimeout() {}   // the "no answer" notice: record-blocked-notice.spec
    };
    vm.createContext(sandbox);
    vm.runInContext(["testTextKey", "_setIntro", "_buttonsOffUntilBound", "_markBound", "_sayIfNoAnswer", "renderSurvey"].map((n) => extractFn(SCRIPT, n)).join("\n"), sandbox);
    card.classList.remove("hidden");
    sandbox.renderSurvey();
    return { hidden: card.has("hidden"), mounted, loaded };
  };
  assert.deepStrictEqual(run("teaching", false), { hidden: true, mounted: 0, loaded: 0 });
  assert.deepStrictEqual(run("teaching", true), { hidden: true, mounted: 0, loaded: 0 });
  /* THE ALLOW LEG: a research session shows it, as before. */
  assert.deepStrictEqual(run("research", false), { hidden: false, mounted: 0, loaded: 1 });
  assert.deepStrictEqual(run("research", true), { hidden: false, mounted: 1, loaded: 0 });
});

/* The pre- and post-test cards. Their research texts say the answers are
   "linked to you for the CaNaMED study"; the notice a teaching session shows on
   the way in says the data is not used for research. */
const RESEARCH_TEST_TEXTS = {
  "test.pre.intro": "Before today's workshop starts, your facilitator has set up a short multiple-choice check on the scenario you're about to discuss. It's optional and your answers do not affect your grade; your answers are linked to you for the CaNaMED study.",
  "test.post.intro": "Now that the workshop is finished, a short multiple-choice check helps us see what changed during today's session. It's optional and your answers do not affect your grade; your answers are linked to you for the CaNaMED study.",
  "test.thanks": "Thank you — your answers help us improve the workshop. They are linked to you and used for the CaNaMED study."
};

/** Run the page's own _renderTestCard() on a stub card; returns the intro node. */
async function renderCard(which, purpose, rec, intro) {
  const nodes = {};
  if (!intro) {                                          // as index.html ships it
    intro = fakeNode("intro");
    intro.dataset.i18n = "test." + which + ".intro";
    intro.textContent = RESEARCH_TEST_TEXTS[intro.dataset.i18n];
  }
  const sandbox = {
    sessionPurpose: purpose, isRoomAdmin: false, myRoom: "Room 1", _TEST_RUNTIME: {}, myConsent: null,
    el: (id) => (id === which + "test-card-intro" ? intro : (nodes[id] = nodes[id] || fakeNode(id))),
    _testBank: () => [{ id: "q1" }],
    _tFmt: (k) => i18n._T.en[k] || k,
    _loadTestStatus: () => Promise.resolve(rec || null),
    ensureOwnMapping: () => Promise.resolve("ok"),
    recordBlocked() {}, console, Promise, setTimeout, clearTimeout
  };
  vm.createContext(sandbox);
  vm.runInContext(["testTextKey", "_setIntro", "_buttonsOffUntilBound", "_markBound", "_sayIfNoAnswer", "_renderTestCard"].map((n) => extractFn(SCRIPT, n)).join("\n"), sandbox);
  sandbox._renderTestCard(which);
  intro.first = intro.textContent;                       // before the record has been read
  await new Promise((r) => setImmediate(r));
  assert.strictEqual(nodes[which + "test-card"].has("hidden"), false, "control: the card is shown");
  return intro;
}

test("a teaching session's test cards make no study, linkage or grade claim; a research session's are unchanged", async () => {
  for (const which of ["pre", "post"]) {
    const key = "test." + which + ".intro";
    const research = await renderCard(which, "research");
    assert.strictEqual(research.textContent, RESEARCH_TEST_TEXTS[key]);
    assert.strictEqual(research.dataset.i18n, key);

    const teaching = await renderCard(which, "teaching");
    assert.strictEqual(teaching.dataset.i18n, key + "-teaching",
      "the node must carry the teaching key: a language change repaints it from data-i18n");
    assert.strictEqual(teaching.textContent, i18n._T.en[key + "-teaching"]);
    assert.strictEqual(teaching.first, teaching.textContent,
      "the study claim was on screen until the participant's record had been read");

    /* The same tab, then in a research session: today's text is back. */
    const back = await renderCard(which, "research", null, teaching);
    assert.strictEqual(back.textContent, RESEARCH_TEST_TEXTS[key]);

    /* A test already taken or skipped still says so. */
    assert.strictEqual((await renderCard(which, "teaching", { completedAt: NOW })).textContent, i18n._T.en["test.already-done"]);
    assert.strictEqual((await renderCard(which, "teaching", { skipped: true })).textContent, i18n._T.en["test.skipped"]);
  }
  /* The line under the score, on the same card. */
  assert.match(extractFn(SCRIPT, "_mountTestRunner"), /_tFmt\(testTextKey\("test\.thanks"\)\)/);
});

test("the teaching texts of the test cards exist in English, French and Japanese, and are true", () => {
  /* Nor "optional" or anything about grades: a course activity may count, and
     an LMS completion mark depends on the post-test. */
  const CLAIMS = {
    en: /study|research|linked|CaNaMED|anonym|grade|optional/i,
    fr: /étude|recherche|associée|CaNaMED|anonym|note\b|facultati/i,
    ja: /研究|紐|CaNaMED|匿名|成績|任意/
  };
  /* What IS recorded: the answers and the score (_saveTestAnswer,
     _saveTestComplete), which the facilitators can read. */
  const RECORDED = {
    en: /records your answers and your score, and the facilitators can see them/,
    fr: /enregistre vos réponses et votre score, et les encadrant·e·s peuvent les voir/,
    ja: /回答と得点はプラットフォームに記録され、ファシリテーターが閲覧できます/
  };
  for (const lang of ["en", "fr", "ja"]) {
    for (const key of Object.keys(RESEARCH_TEST_TEXTS)) {
      assert.match(i18n._T[lang][key], CLAIMS[lang], "control: the research text makes the claim (" + lang + " " + key + ")");
      const s = i18n._T[lang][key + "-teaching"];
      assert.ok(typeof s === "string" && s, lang + ": no " + key + "-teaching");
      assert.doesNotMatch(s, CLAIMS[lang], lang + " " + key + "-teaching");
      if (key !== "test.thanks") assert.match(s, RECORDED[lang], lang + " " + key + "-teaching");
    }
  }
  for (const [key, text] of Object.entries(RESEARCH_TEST_TEXTS)) {
    assert.strictEqual(i18n._T.en[key], text, "the research text of " + key + " has changed");
  }
  /* The facilitators, and otherwise only the participant: tests/ sits outside
     every node the room can read. */
  for (const tree of [rules.sessions.$sessionId, rules.orgs.$orgSlug.sessions.$sessionId]) {
    assert.strictEqual(tree.rooms[".read"], undefined);
    assert.strictEqual(tree.rooms.$roomId[".read"], undefined);
    assert.strictEqual(tree.rooms.$roomId.tests[".read"], undefined);
    assert.match(tree.rooms.$roomId.tests.$cid[".read"], /child\('clientMapping'\)\.child\(\$cid\)\.val\(\) == auth\.uid$/);
  }
});

test("the waiting list and the dashboard do not print 'undefined' for a row with no year or English level", () => {
  assert.match(extractFn(SCRIPT, "renderWaitingList"),
    /\[p\.name, p\.university, p\.year && "Y" \+ p\.year, p\.english\]\.filter\(Boolean\)\.join\(" · "\)/);
  const admin = read(P, "script-admin.js");
  assert.match(admin, /entry\.year && "Year " \+ entry\.year,\s*entry\.english && "English " \+ entry\.english\]\.filter\(Boolean\)/);
  /* The same string as before for a full row. */
  const full = { name: "Aiko", university: "Nagoya", year: 3, english: "C1" };
  const line = (p) => [p.name, p.university, p.year && "Y" + p.year, p.english].filter(Boolean).join(" · ");
  assert.strictEqual(line(full), "Aiko · Nagoya · Y3 · C1");
  assert.strictEqual(line({ name: "Aiko", university: "Nagoya" }), "Aiko · Nagoya");
});

// ============================================================ 6. the notice

const NOTICE_KEY = "lobby.consent-teaching";
const cleanupSrc = read(ROOT, "scripts", "cleanup-stale-sessions.js");
const enforced = (envVar) => {
  const m = cleanupSrc.match(new RegExp(`retentionDays\\("${envVar}",\\s*(\\d+)\\)`));
  assert.ok(m, "could not read the " + envVar + " default out of cleanup-stale-sessions.js");
  return Number(m[1]);
};
/* The index.html fallback, as text (it is what an English reader sees before
   i18n.js has run, and it must say the same thing). */
const fallbackNotice = (() => {
  const m = INDEX.match(/<p data-i18n-html="lobby\.consent-teaching">([\s\S]*?)<\/p>/);
  assert.ok(m, "index.html is missing the lobby.consent-teaching fallback paragraph");
  return m[1].replace(/&middot;/g, "·").replace(/\s+/g, " ").trim();
})();
const noticeTexts = () => ["en", "fr", "ja"].map((l) => [l, i18n._T[l][NOTICE_KEY]])
  .concat([["index.html", fallbackNotice]]);

test("the notice exists in English, French and Japanese, and follows the participant's language", () => {
  assert.strictEqual(i18n.isLocalizedKey(NOTICE_KEY), true,
    "the notice must sit under a localised prefix: the interface is English-only, a notice about one's data is not");
  for (const lang of ["en", "fr", "ja"]) {
    const s = i18n._T[lang][NOTICE_KEY];
    assert.ok(typeof s === "string" && s.length > 200, lang + ": no teaching notice");
  }
  assert.notStrictEqual(i18n._T.fr[NOTICE_KEY], i18n._T.en[NOTICE_KEY], "the French notice is the English one");
  assert.notStrictEqual(i18n._T.ja[NOTICE_KEY], i18n._T.en[NOTICE_KEY], "the Japanese notice is the English one");
  /* The fallback in the page is the English string, word for word. */
  const strip = (s) => s.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
  /* ...with the session's controller filled in as the default one. */
  assert.strictEqual(strip(fallbackNotice), strip(i18n._T.en[NOTICE_KEY])
    .replace("{controllerName}", i18n._T.en["lobby.privacy.controller-plain"]));
});

test("every copy of the notice declares the version the consent record names", () => {
  /* "TEACH-v3-2026-12" in the record is shown as "TEACH v3 · 2026-12". If the
     wording changes materially, both move, and a participant who rejoins is
     left on the lobby to read the new one (tests/consent-records.test.js). */
  const m = /^TEACH-v(\d+)-(\d{4}-\d{2})$/.exec(TEACH_NOTICE);
  assert.ok(m, "TEACHING_NOTICE_VERSION is no longer of the form TEACH-v<n>-<yyyy-mm>: " + TEACH_NOTICE);
  const shown = "TEACH v" + m[1] + " · " + m[2];
  for (const [where, text] of noticeTexts()) {
    assert.ok(text.includes(shown), where + ": the notice does not declare " + shown);
    assert.strictEqual((text.match(/TEACH v\d+/g) || []).length, 1, where + ": declares more than one version");
  }
});

test("every copy states the retention the cleanup job enforces", () => {
  const closed = enforced("CLEANUP_RETENTION_CLOSED_DAYS");
  const open = enforced("CLEANUP_RETENTION_OPEN_DAYS");
  for (const [where, text] of noticeTexts()) {
    const numbers = (text.replace(/<[^>]+>/g, "").match(/\d+/g) || []).map(Number);
    assert.ok(numbers.includes(closed), `${where}: does not state the ${closed}-day period after a session closes`);
    assert.ok(numbers.includes(open), `${where}: does not state the ${open}-day period for a session never closed`);
  }
});

test("every copy says what the design asks of it — and does not name a legal basis", () => {
  const must = {
    en: [/course activity/i, /first name/i, /university/i, /quiz/i,
      /name and university are visible to everyone in the session/i,
      /what you type, your choices and your answers are visible to your group and the facilitators/i,
      /chat with a simulated patient/i, /that chat's processors/i, /its own notice/i,
      /not used for research/i, /not exported for research/i, /\bEU\b/, /backups/i,
      /download a certificate/i, /one-way hash/i, /verification registry/i,
      /data controller for this session is/i, /rights/i],
    fr: [/activité de cours/i, /prénom/i, /université/i, /quiz/i,
      /visibles par toutes les personnes de la séance/i, /visibles par votre groupe et par les encadrant/i,
      /patient simulé/i, /sous-traitants de ce dialogue/i, /sa propre notice/i,
      /pas utilisées pour la recherche/i, /pas exportées/i, /l'UE/, /sauvegardes/i,
      /téléchargez une attestation/i, /empreinte unidirectionnelle/i, /registre de vérification/i,
      /responsable de traitement de cette séance est/i, /droits/i],
    ja: [/授業/, /名前/, /大学/, /クイズ/, /参加者全員に表示/, /同じグループの参加者とファシリテーターが閲覧/,
      /模擬患者とのチャット/, /処理委託先/, /チャット内の説明/,
      /研究には使用されず/, /書き出される/, /EU域内/, /バックアップ/,
      /参加証明書をダウンロード/, /一方向ハッシュ/, /登録簿/, /このセッションの個人データの管理者は/, /権利/]
  };
  must["index.html"] = must.en;
  for (const [where, text] of noticeTexts()) {
    const body = text.replace(/<[^>]+>/g, "");
    for (const re of must[where]) assert.match(body, re, where + ": the notice no longer says " + re);
    /* The privacy notice is linked, and the contact is the existing one. */
    assert.match(text, /<a href="\/?privacy\.html" data-i18n-href="privacy" target="_blank" rel="noopener">/, where);
    assert.match(text, /<a href="mailto:canamed-ethics@unicaen\.fr">canamed-ethics@unicaen\.fr<\/a>/, where);
    /* The legal basis is the privacy notice's to state, once the controller
       has settled it: no article of the GDPR or the APPI in this string. */
    /* One reference is not a law's article: the privacy notice's own
       sections 6 and 7, which Japanese numbers the same way (TEACH v4). */
    const noSections = body.replace("プライバシーポリシーの第6条と第7条", "");
    assert.doesNotMatch(noSections, /Art\.|Article|art\. ?\d|GDPR|RGPD|APPI|第\s*\d+\s*条|legal basis|base légale|法的根拠/i,
      where + ": the notice names a legal basis or an article");
    /* And nothing here asks for, or thanks for, consent. */
    assert.doesNotMatch(body, /\bconsent|consentement|同意/i, where + ": a teaching notice must not speak of consent");
    /* The first version said only "your group and the facilitators can see
       them". The waiting list shows every participant's name and university
       to everyone in the session (renderWaitingList): the notice must not
       say less than the screen shows. */
    assert.doesNotMatch(body, /Your group and the facilitators can see them|Votre groupe et les encadrant·e·s peuvent les voir|これらは同じグループの参加者とファシリテーターが閲覧できます/,
      where + ": the notice still says only the group sees the data");
  }
});

test("what the notice says is visible to whom is what the screens show", () => {
  /* NAME + UNIVERSITY -> everyone in the session: the waiting list paints
     both for every row of the pool, and every member can read the pool. */
  const list = extractFn(SCRIPT, "renderWaitingList");
  assert.match(list, /Object\.keys\(pool\)\.map\(cid => pool\[cid\]\)/, "the waiting list no longer lists the whole pool");
  assert.match(list, /makeChip\(p\.name,\s*\[p\.name, p\.university,/, "the waiting list no longer shows name and university");
  /* THE SIMULATED-PATIENT CHAT has a notice of its own, which names its
     processors: the clause in the teaching notice points at something real. */
  for (const lang of ["en", "fr", "ja"]) {
    assert.match(i18n._T[lang]["modA.chat.disclosure"], /Scaleway/, lang + ": the chat's own notice no longer names its processors");
  }
});

test("the certificate clause is true: one can be issued in a teaching session, and its registry entry is kept no longer than stated", () => {
  const takehome = read(P, "takehome.js");
  /* Nothing in the take-home chunk looks at the session's purpose or at a
     consent answer: a certificate is offered in a teaching session too. */
  assert.doesNotMatch(takehome, /sessionPurpose|consent\.verification|myConsent/,
    "the certificate now depends on the purpose or on consent: re-read the notice's certificate clause");
  const m = takehome.match(/retentionUntil: serverNow\(\) \+ \((\d+) \* 365 - (\d+)\) \* 24 \* 60 \* 60 \* 1000/);
  assert.ok(m, "takehome.js no longer sets retentionUntil as (<years> * 365 - <days>) days");
  const keptDays = Number(m[1]) * 365 - Number(m[2]);
  const stated = { en: /for up to (\d+) years/, fr: /pendant (\d+) ans au plus/, ja: /最長(\d+)年間保存/ };
  stated["index.html"] = stated.en;
  for (const [where, text] of noticeTexts()) {
    const y = text.match(stated[where]);
    assert.ok(y, where + ": the notice does not state how long the registry entry is kept");
    assert.ok(keptDays <= Number(y[1]) * 365 && keptDays > (Number(y[1]) - 1) * 365,
      where + ": says " + y[1] + " years; the code keeps the entry " + keptDays + " days");
  }
  /* The rule caps it at the same horizon. */
  assert.match(rules.credentials.$certId[".validate"], /retentionUntil'\)\.val\(\) <= now \+ 157680000000/);
  assert.strictEqual(157680000000, 5 * 365 * 24 * 60 * 60 * 1000);
});

test("the Japanese notice follows the house style", () => {
  const ja = i18n._T.ja[NOTICE_KEY].replace(/<[^>]+>/g, "");
  const J = "\\u3040-\\u30ff\\u3400-\\u9fff";
  assert.doesNotMatch(ja, /[()]/, "half-width parentheses: use （）");
  assert.doesNotMatch(ja, new RegExp("[A-Za-z0-9] [" + J + "]|[" + J + "] [A-Za-z0-9]"),
    "a half-width space between Latin and Japanese text");
  assert.doesNotMatch(ja, /[—―–]/, "a dash");
  assert.match(ja, /EU域内（Google Firebase、ベルギー）/);
  /* Plain です/ます: every sentence ends politely. */
  const sentences = ja.split("。").map((x) => x.trim()).filter(Boolean)
    .filter((x) => !/^説明文書のバージョン/.test(x));
  for (const x of sentences) {
    assert.match(x, /(です|ます|ません|ください|ます（[^）]*）)$/, "not です/ます: 「" + x + "」");
  }
  assert.doesNotMatch(ja, /である|だ。|いたします|申し上げ|賜り/, "plain です/ます only");
  /* The deletion-request strings too. */
  for (const k of ["btn", "title", "confirm", "done", "err"]) {
    const v = i18n._T.ja["data-rights.delete-" + k];
    assert.doesNotMatch(v, /[()—―–]/, "data-rights.delete-" + k);
    assert.doesNotMatch(v, new RegExp("[A-Za-z0-9] [" + J + "]|[" + J + "] [A-Za-z0-9]"), "data-rights.delete-" + k);
  }
});

// ============================================================= 7. the rules

const TREES = [
  ["sessions/$sessionId", rules.sessions.$sessionId, "root.child('sessions').child($sessionId)"],
  ["orgs/$orgSlug/sessions/$sessionId", rules.orgs.$orgSlug.sessions.$sessionId,
    "root.child('orgs').child($orgSlug).child('sessions').child($sessionId)"]
];

test("rules: the purpose is the creator's to write, once, before the password, and only as one of two values", () => {
  for (const [label, tree, prefix] of TREES) {
    const node = tree.purpose;
    assert.ok(node, label + ": no `purpose` rule — the node would refuse every write and every read");
    assert.deepStrictEqual(Object.keys(node).sort(), [".read", ".validate", ".write"], label);
    /* Creator-only, write-once, and closed for good once the session has its
       password — which is what makes it immutable: createSession() sets the
       password last, and no rule lets anyone remove it. */
    assert.strictEqual(node[".write"],
      "auth != null && !data.exists() && " + prefix + ".child('creatorUid').val() == auth.uid && !" +
      prefix + ".child('adminPasswordHash').exists()", label);
    assert.strictEqual(node[".validate"], "newData.val() == 'research' || newData.val() == 'teaching'", label);
  }
});

test("rules: a signed-in visitor who is not a member can read the purpose — and the set of such nodes is known", () => {
  /* The lobby must know the purpose BEFORE the participant joins, and the
     session tree is readable by members only. So `purpose` carries its own
     read, like `created`. Every node that does is listed here: a new one is a
     field any signed-in visitor holding a session code can read, and must be
     looked at before it is added. */
  for (const [label, tree] of TREES) {
    /* Since 2026-12 the session read is its facilitators' (members who are
       the creator or hold the password proof); members read the children the
       client reads, child by child (tests/session-read-scope.test.js). */
    assert.match(tree[".read"], /^auth != null && data\.child\('members'\)\.hasChild\(auth\.uid\) && \(/,
      label + ": the session itself must stay readable by members only (now: its facilitators)");
    assert.strictEqual(tree.purpose[".read"], "auth != null", label);
    const open = Object.keys(tree).filter((k) => tree[k] && tree[k][".read"] === "auth != null").sort();
    assert.deepStrictEqual(open, [
      "adminPasswordHash", "closed", "controller", "created", "creatorUid", "modules", "purpose",
      "scenarioCustomJson", "scenarioId", "scenarioRef", "sectionBodies", "sections", "summary",
      "workshopLabel"
    ], label + ": the nodes a non-member may read have changed");
    /* And nothing a participant writes is among them. */
    for (const k of ["pool", "rooms", "members", "clientMapping", "roomOf", "poll"]) {
      assert.ok(!tree[k] || tree[k][".read"] !== "auth != null", label + "/" + k + " is readable by a non-member");
    }
  }
});

test("rules: the two trees say the same thing about the purpose, the pool row and the consent record", () => {
  const [, s, sp] = TREES[0];
  const [, o, op] = TREES[1];
  const same = (a, b, what) => assert.strictEqual(JSON.stringify(a).split(sp).join(op), JSON.stringify(b), what);
  same(s.purpose, o.purpose, "purpose");
  same(s.pool.$clientId[".validate"], o.pool.$clientId[".validate"], "pool/$clientId .validate");
  same(s.pool.$clientId.consent, o.pool.$clientId.consent, "pool/$clientId/consent");
});

// ================================== 8. a browser still on the previous shell
/* A returning browser runs the cached PREVIOUS shell on its first load after a
 * deploy. That shell knows nothing of a session's purpose: in a teaching
 * session it shows the consent boxes, and writes what it always wrote — an
 * e-mail roster entry for a signed-in participant who ticked research, and a
 * pool row with year, English level, stableId and the consent answers. The
 * rules are the only place that can stand in its way.
 *
 * WHAT THE RULES REFUSE, AND WHAT THEY CANNOT.
 *   - THE ROSTER ENTRY is refused in a teaching session. The old shell's
 *     writeRoster() is best-effort (a refused write is caught and the join goes
 *     on), so nothing is lost and no e-mail address is stored.
 *   - THE POOL ROW of a shell from before v208 is REFUSED since v214. That
 *     shell sends it in ONE set(): name, university, year, English level,
 *     stableId and the consent record together, with no catch — and that row
 *     is the participant. Until v214 it was tolerated, consent answers and
 *     all, so that a student on a stale page was not left in the waiting room
 *     of a required course activity with no message. Phase 2 of the consent
 *     move (tests/consent-record.test.js) refuses any NEW consent record in a
 *     pool row, because every participant reads the pool; so that one row is
 *     refused too. Such a browser runs the current shell from its next load,
 *     which stops at the lobby (the saved record names the other notice) and
 *     writes a row without the record on Join — tests/consent-records.test.js.
 *     The record of the current shell, at consents/<code>/<cid>, may say
 *     purpose "teaching" only in a teaching session, and then never carries
 *     consent.
 * Each of these is run against the real rules in
 * tests-e2e/emulator/session-purpose-rules.spec.js.
 */

test("rules: a roster entry is refused in a teaching session, and can still be deleted", () => {
  for (const [label, tree, prefix] of [
    ["rosters/sessions", rules.rosters.sessions.$sessionId, "root.child('sessions').child($sessionId)"],
    ["rosters/orgs", rules.rosters.orgs.$orgSlug.sessions.$sessionId,
      "root.child('orgs').child($orgSlug).child('sessions').child($sessionId)"]
  ]) {
    assert.strictEqual(tree.$uid[".write"],
      "auth != null && (auth.uid === $uid || " + prefix + ".child('creatorUid').val() === auth.uid) && !" +
      prefix + ".child('closed').exists() && (newData.val() == null || " + prefix +
      ".child('purpose').val() != 'teaching')", label);
  }
});

test("rules: since v214 the previous shell's pool row is refused for its consent record; the record's node judges purpose", () => {
  for (const tree of [rules.sessions.$sessionId, rules.orgs.$orgSlug.sessions.$sessionId]) {
    /* A pool row's `consent` must already exist (a legacy record): a new one,
       with or without a purpose, is refused. The strings and their runs are in
       tests/consent-record.test.js, section 7. */
    assert.match(tree.pool.$clientId.consent[".validate"], /^newData\.val\(\) == null \|\| \(data\.exists\(\) && /);
  }
  for (const tree of [rules.consents.$sessionId, rules.consents.orgs.$orgSlug.$sessionId]) {
    const v = tree.$clientId[".validate"];
    /* At the record's node, the only clause that looks at research /
       transcript is the one a record enters by carrying `purpose`. */
    const clauses = v.split("newData.child('research').val()").length - 1;
    assert.strictEqual(clauses, 1, "research consent is now refused somewhere else in the consent rule");
    assert.match(v, /\(!newData\.hasChild\('purpose'\) \|\| \(newData\.child\('purpose'\)\.val\(\) == 'teaching' && /);
  }
  /* And the previous shell's roster write really is best-effort: the same
     function, still caught, in this shell. */
  const roster = extractFn(SCRIPT, "writeRoster");
  assert.match(roster, /\.set\(entry\)\.catch\(e => \{/);
});

// ============================================ 9. asking for one's data to be deleted
/* The account dialog lists every session a signed-in participant has joined,
 * each with a button. For a research session it withdraws research consent
 * (and asks for deletion). For a TEACHING session there is no consent to
 * withdraw: the same request is offered there as what it is — "Request
 * deletion of my data" — with a dialog that says nothing about consent or
 * research. Underneath it is the same record: withdrawals/<code>/<uid> with
 * `erasure: true`, which is what the operator's erasure job reads.
 */

function withdrawalFlow(o) {
  const shown = [], said = [], calls = [];
  const sandbox = {
    currentUser: o.signedIn === false ? null : { uid: "uidAiko" },
    t: (key) => (key ? "T(" + key + ")" : ""),
    CanamedI18n: { langOf: (key) => "lang:" + key },
    sayIn: (node, key) => { said.push(key); },
    splashHintOk: (node, text) => { said.push("ok:" + text); },
    splashHintErr: (node, text) => { said.push("err:" + text); },
    canamedConfirm: (opts) => { shown.push(plain(opts)); return Promise.resolve(o.confirm !== false); },
    withdrawResearchConsent: (code, uid, opts) => {
      calls.push([code, uid, plain(opts)]);
      return o.fails ? Promise.reject(new Error("denied")) : Promise.resolve();
    },
    Promise
  };
  vm.createContext(sandbox);
  vm.runInContext(extractFn(SCRIPT, "runWithdrawalFlow"), sandbox);
  return { shown, said, calls, run: (deletion) => sandbox.runWithdrawalFlow("abc-def", { id: "hint" }, deletion) };
}

test("a teaching session: the dialog asks about deleting data, and says nothing of consent or research", async () => {
  const f = withdrawalFlow({});
  assert.strictEqual(await f.run(true), true);
  assert.deepStrictEqual(f.shown, [{
    title: "T(data-rights.delete-title)", message: "T(data-rights.delete-confirm)", detail: "",
    okLabel: "T(data-rights.delete-btn)",
    lang: ["lang:data-rights.delete-title", "lang:data-rights.delete-confirm", "lang:", "lang:data-rights.delete-btn"],
    danger: true
  }]);
  assert.deepStrictEqual(f.said, ["ok:T(data-rights.delete-done)", "data-rights.delete-done"]);
  /* THE SAME REQUEST underneath: the record the erasure job reads. */
  assert.deepStrictEqual(f.calls, [["abc-def", "uidAiko", { alsoRequestErasure: true }]]);

  for (const lang of ["en", "fr", "ja"]) {
    for (const k of ["btn", "title", "confirm", "done", "err"]) {
      const v = i18n._T[lang]["data-rights.delete-" + k];
      assert.ok(typeof v === "string" && v.length > 5, lang + ": data-rights.delete-" + k + " is missing");
      assert.doesNotMatch(v, /consent|research|withdraw|consentement|recherche|retrait|retirer|同意|研究|撤回/i,
        lang + ": data-rights.delete-" + k + " speaks of consent, research or withdrawal: " + v);
    }
  }
  assert.strictEqual(i18n._T.en["data-rights.delete-btn"], "Request deletion of my data");
  assert.strictEqual(i18n.isLocalizedKey("data-rights.delete-btn"), true, "it must follow the participant's language");
});

test("a teaching session: a refused request says so in the same words, and a cancelled one records nothing", async () => {
  const failed = withdrawalFlow({ fails: true });
  assert.strictEqual(await failed.run(true), false);
  assert.deepStrictEqual(failed.said, ["err:T(data-rights.delete-err)", "data-rights.delete-err"]);
  const cancelled = withdrawalFlow({ confirm: false });
  assert.strictEqual(await cancelled.run(true), false);
  assert.deepStrictEqual(cancelled.calls, []);
});

test("a research session: the withdrawal dialog is word for word what it was", async () => {
  for (const arg of [undefined, false]) {
    const f = withdrawalFlow({});
    assert.strictEqual(await f.run(arg), true);
    assert.deepStrictEqual(f.shown, [{
      title: "T(data-rights.withdraw-title)", message: "T(data-rights.withdraw-confirm)",
      detail: "T(data-rights.withdraw-detail)", okLabel: "T(data-rights.withdraw-ok)",
      lang: ["lang:data-rights.withdraw-title", "lang:data-rights.withdraw-confirm",
        "lang:data-rights.withdraw-detail", "lang:data-rights.withdraw-ok"],
      danger: true
    }]);
    assert.deepStrictEqual(f.said, ["ok:T(data-rights.withdraw-done)", "data-rights.withdraw-done"]);
    assert.deepStrictEqual(f.calls, [["abc-def", "uidAiko", { alsoRequestErasure: true }]]);
  }
  const failed = withdrawalFlow({ fails: true });
  await failed.run();
  assert.deepStrictEqual(failed.said, ["err:T(data-rights.withdraw-err)", "data-rights.withdraw-err"]);
  /* The waiting-screen button exists in a research session only, and asks for
     the withdrawal: it passes no third argument. */
  assert.match(extractFn(SCRIPT, "enterWaiting"), /runWithdrawalFlow\(sessionNum, el\("gdpr-withdraw-hint"\)\);/);
});

test("the history entry of a teaching session says so, and a research one is what it was", async () => {
  const run = async (purpose) => {
    const writes = [];
    const sandbox = {
      sessionPurpose: purpose,
      currentUser: { uid: "uidAiko", isAnonymous: false },
      db: { ref: (p) => ({ set: (v) => { writes.push([p, plain(v)]); return Promise.resolve(); } }) },
      CFG: { workshopName: "CaNaMED" }, window: { CURRENT_SCENARIO_NAME: "A case" },
      pickedSections: () => null, tc: (n) => n, serverNow: () => NOW,
      console: { warn() {} }, CanamedTelemetry: { record() {} }, Object
    };
    vm.createContext(sandbox);
    vm.runInContext(extractFn(SCRIPT, "pushSessionToHistory"), sandbox);
    await sandbox.pushSessionToHistory("abc-def");
    return writes;
  };
  const base = { code: "abc-def", workshopName: "CaNaMED", scenarioName: "A case", joinedAt: NOW };
  assert.deepStrictEqual(await run("research"), [["users/uidAiko/history/abc-def", base]]);
  assert.deepStrictEqual(await run("teaching"),
    [["users/uidAiko/history/abc-def", Object.assign({}, base, { teaching: true })]]);
});

test("the account dialog labels a teaching session's button as a deletion request, and only that one", () => {
  const ui = read(P, "account-ui.js");
  /* Research rows first, exactly as before (tests/html-lang.test.js pins the two lines)… */
  assert.match(ui, /wd\.textContent = t\("data-rights\.withdraw-btn-short"\);\s*wd\.lang = CanamedI18n\.langOf\("data-rights\.withdraw-btn-short"\);/);
  /* …then the teaching row's own wording, in its own language, and the flag
     passed on to the flow. Only an entry that SAYS teaching (a boolean true). */
  assert.match(ui, /const deletion = it\.teaching === true;\s*if \(deletion\) \{\s*wd\.textContent = t\("data-rights\.delete-btn"\);\s*wd\.lang = CanamedI18n\.langOf\("data-rights\.delete-btn"\);\s*\}/);
  assert.match(ui, /runWithdrawalFlow\(it\.code, el\("account-action-hint"\), deletion\);/);
});

test("a Retry whose read never settles gives the button back after its time limit", async () => {
  /* A realtime once() on a dropped connection never resolves. Without a limit
     the button stayed disabled on "Trying again…" until the network returned. */
  const r = retryControl({});
  r.click();
  assert.strictEqual(r.timers.length, 1, "the retry arms no time limit");
  assert.ok(r.timers[0].ms >= 3000 && r.timers[0].ms <= 15000, "limit of " + r.timers[0].ms + " ms");
  await r.timeOut();
  assert.deepStrictEqual(r.state(), { disabled: false, busy: false, text: "Still could not load this session's settings." });
  assert.deepStrictEqual(plain(r.log), [["read", "abc-def", 2], ["set", false], ["join-button"]]);
});

test("a Retry that succeeds puts the first sentence back, for the next time it is shown", async () => {
  const first = "Could not load this session's settings. Check your connection and try again.";
  const r = retryControl({});
  r.click();
  await r.answer(false);
  r.click();
  await r.answer("teaching");
  assert.strictEqual(r.state().text, first, 'a later first failure would have opened with "Still could not load…"');
});

test("the browser is told not to restore the consent boxes on a reload", () => {
  /* Firefox restores a ticked checkbox across a reload by itself. A consent
     box must be ticked by the participant, or restored by autoResume() from
     their saved answer for the notice version in force: never by the browser. */
  const html = read(P, "index.html");
  for (const id of ["consent-workshop", "consent-research", "consent-transcript"]) {
    const tag = new RegExp('<input[^>]*id="' + id + '"[^>]*>').exec(html);
    assert.ok(tag, "#" + id + " is no longer in index.html");
    assert.match(tag[0], /autocomplete="off"/, "#" + id + " may be re-ticked by the browser on reload");
  }
});
