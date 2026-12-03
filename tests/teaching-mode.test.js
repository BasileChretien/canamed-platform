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
 *      missing field is "research"; anything else is "" — consent is then asked
 *      as for research and NOTHING is exported for research (fail-closed);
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

test("a refused read of the purpose is 'unknown', never 'research'", async () => {
  const src = extractFn(SCRIPT, "readSessionPurpose");
  const run = (once) => {
    const sandbox = { db: { ref: (p) => ({ path: p, once }) }, oPath: (code, p) => "sessions/" + code + "/" + p };
    vm.createContext(sandbox);
    vm.runInContext(src, sandbox);
    return sandbox.readSessionPurpose("abc-def");
  };
  assert.strictEqual(await run(() => Promise.resolve({ val: () => "teaching" })), "teaching");
  assert.strictEqual(await run(() => Promise.resolve({ val: () => null })), null);
  const refused = await run(() => Promise.reject(Object.assign(new Error("denied"), { code: "PERMISSION_DENIED" })));
  assert.strictEqual(refused, false, "a refused read must resolve, and to something that is not a purpose");
  assert.strictEqual(lib.sessionPurposeOf(refused), "");
  assert.strictEqual(lib.sessionPurposeOf(null), "research",
    "control: a read that SUCCEEDS and finds nothing is a research session");
});

test("the page starts as it always was (research), and every way into a session sets the purpose", () => {
  assert.match(SCRIPT, /^let sessionPurpose = "research";$/m);
  /* Before the lobby is shown, from the read sessionStatus() has just made… */
  const enter = extractFn(SCRIPT, "enterUnlockedSession");
  assert.match(enter, /^function enterUnlockedSession\(code, purpose\) \{\s*setSessionPurpose\(purpose\);\s*setUnlockedSession\(code\);/,
    "the purpose must be set BEFORE the splash is hidden, or a teaching session flashes the consent boxes");
  assert.match(extractFn(SCRIPT, "sessionStatus"), /readSessionPurpose\(code\)/);
  assert.match(extractFn(SCRIPT, "sessionStatus"), /purpose: snaps\[3\]/);
  const callers = SCRIPT.match(/enterUnlockedSession\([^)]*\);/g) || [];
  assert.strictEqual(callers.length, 3, "a new caller of enterUnlockedSession() must pass the purpose it read");
  for (const c of callers) assert.match(c, /\.purpose\);$/, c + " does not pass the purpose its status read returned");
  /* …and again with the session's content, which every way in loads (the
     post-create hand-off to the dashboard does not go through the status read). */
  const load = extractFn(SCRIPT, "loadSessionScenario");
  assert.match(load, /readSessionPurpose\(code\)\s*\]\)\)\.then\(res => \{\s*setSessionPurpose\(res\[6\]\);/);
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
    keepLtiGrant() {}, ltiReportCompletion() {}, dbInit() {}, leaveAndReload() {},
    _wireDataRightsExport() {}, runWithdrawalFlow() {}, focusHeading() {}, updateWaitingStatus() {},
    rebuildCaseDerived() {}, _joinParticipantAfterAuth() {},
    ensureSignedIn: () => new Promise(() => {}),
    window: { CanamedLoader: null }
  };
  vm.createContext(sandbox);
  vm.runInContext(["joinParticipant", "poolRow", "linkId"].map((n) => extractFn(SCRIPT, n)).join("\n"), sandbox);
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
  for (const purpose of ["research", ""]) {
    const refused = joinPage(purpose).press();
    assert.strictEqual(refused.sandbox.joined, false,
      JSON.stringify(purpose) + ": joined with the workshop-consent box unticked");
    assert.strictEqual(refused.record(), null, "and no consent record may be built");
    assert.match(refused.el("lobby-hint").textContent, /tick the consent box/);
    assert.strictEqual(refused.el("consent-workshop").focused, 1, "the box is focused, as before");

    /* The other two boxes do not open the gate. */
    assert.strictEqual(joinPage(purpose, { b: true, c: true }).press().sandbox.joined, false);

    /* THE ALLOW LEG: the same page, the same press, with the box ticked. */
    assert.strictEqual(joinPage(purpose, { a: true }).press().sandbox.joined, true,
      JSON.stringify(purpose) + ": a research join with the box ticked must still work");
  }
});

test("the Join button follows the same rule as the join itself", () => {
  /* refreshJoinBtnState is a closure inside initLobby(); the e2e spec presses
     the real button. Here: the one expression that decides it. */
  assert.match(extractFn(SCRIPT, "initLobby"),
    /const ok = sessionPurpose === "teaching" \|\| !!\(cWorkshop && cWorkshop\.checked\);\s*joinBtn\.disabled = !ok;/);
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
  for (const tree of [rules.sessions.$sessionId, rules.orgs.$orgSlug.sessions.$sessionId]) {
    const v = tree.pool.$clientId.consent[".validate"];
    /* workshop / research / version / at stay required, as for research… */
    assert.match(v, /newData\.hasChildren\(\['workshop','research','version','at'\]\)/);
    /* …and `purpose`, when a record carries one, can only be "teaching", in a
       teaching session, with research (and the transcript) not consented. */
    assert.match(v, /\(!newData\.hasChild\('purpose'\) \|\| \(newData\.child\('purpose'\)\.val\(\) == 'teaching' && root\.[^ ]+\.child\('purpose'\)\.val\(\) == 'teaching' && newData\.child\('research'\)\.val\(\) == false && newData\.child\('transcript'\)\.val\(\) != true\)\)\)$/);
  }
});

// ========================================================== 4. collect less

test("research: the pool row is the one it always was", () => {
  const page = joinPage("research", { a: true, b: true }).press();
  assert.deepStrictEqual(page.row("Room 2"), {
    name: "Aiko", university: "Nagoya", at: NOW, room: "Room 2", consent: page.record(),
    year: 3, english: "C1", stableId: "stable-0123456789abcdef"
  });
});

test("teaching: no year of study, no English level and no research linkage id are written", () => {
  const page = joinPage("teaching").press();
  const row = page.row("Room 2");
  assert.deepStrictEqual(row, {
    name: "Aiko", university: "Nagoya", at: NOW, room: "Room 2", consent: page.record()
  });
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
  assert.strictEqual(wire.split("refMyPool.set(poolRow(").length - 1, 2);
  assert.strictEqual(wire.split("refMyPool.set(").length - 1, 2, "a third pool write has appeared");
  assert.doesNotMatch(wire, /year:|english:|stableId:/);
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
  const nodes = ["research", "research", "teaching"].map((p, i) => {
    const n = fakeNode("n" + i);
    n.dataset.purpose = p;
    return n;
  });
  const uni = fakeNode("uni-input");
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
  assert.deepStrictEqual(hidden(), [true, true, false]);
  assert.strictEqual(uni.attrs["aria-describedby"], "",
    "the hint that says rooms are balanced by year and English level must not describe the field");

  /* Back to a research session in the same tab: everything returns. */
  sandbox.setSessionPurpose(undefined);
  assert.strictEqual(sandbox.sessionPurpose, "research");
  assert.deepStrictEqual(hidden(), [false, false, true]);
  assert.strictEqual(uni.attrs["aria-describedby"], "lobby-join-hint");

  /* Unreadable: the consent boxes are shown — a join then needs a tick. */
  sandbox.setSessionPurpose(false);
  assert.strictEqual(sandbox.sessionPurpose, "");
  assert.deepStrictEqual(hidden(), [false, false, true]);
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
      sessionPurpose: purpose, isRoomAdmin, myRoom: "Room 1",
      el: (id) => (id === "survey-card" ? card : fakeNode(id)),
      _surveyBank: () => [{ id: "q1" }],
      _tFmt: (k, fallback) => fallback || k,
      _mountSurveyForm: () => { mounted++; },
      _loadSurveyStatus: () => { loaded++; return new Promise(() => {}); }
    };
    vm.createContext(sandbox);
    vm.runInContext(extractFn(SCRIPT, "renderSurvey"), sandbox);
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
  assert.strictEqual(strip(fallbackNotice), strip(i18n._T.en[NOTICE_KEY]));
});

test("every copy of the notice declares the version the consent record names", () => {
  /* "TEACH-v1-2026-12" in the record is shown as "TEACH v1 · 2026-12". If the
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
    en: [/course activity/i, /first name/i, /university/i, /quiz/i, /facilitators/i,
      /not used for research/i, /not exported for research/i, /\bEU\b/, /backups/i,
      /organiser of this activity/i, /rights/i],
    fr: [/activité de cours/i, /prénom/i, /université/i, /quiz/i, /encadrant/i,
      /pas utilisées pour la recherche/i, /pas exportées/i, /l'UE/, /sauvegardes/i,
      /organisateur de cette activité/i, /droits/i],
    ja: [/授業/, /名前/, /大学/, /クイズ/, /ファシリテーター/, /研究には使用されず/, /書き出される/, /EU/,
      /バックアップ/, /主催者/, /権利/]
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
    assert.doesNotMatch(body, /Art\.|Article|art\. ?\d|GDPR|RGPD|APPI|第\s*\d+\s*条|legal basis|base légale|法的根拠/i,
      where + ": the notice names a legal basis or an article");
    /* And nothing here asks for, or thanks for, consent. */
    assert.doesNotMatch(body, /\bconsent|consentement|同意/i, where + ": a teaching notice must not speak of consent");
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
    assert.strictEqual(tree[".read"], "auth != null && data.child('members').hasChild(auth.uid)",
      label + ": the session itself must stay readable by its members only");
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
