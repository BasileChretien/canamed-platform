/* tests/room-list-and-texts.test.js
 *
 * Faults a simulated session of 2026-12-31 met in one room:
 *   - a phone that lost the connection left the list of people present for
 *     good, and the votes then read "4 of 3 voted";
 *   - the box for the prescription stayed shut after the treatment was voted;
 *   - someone who refused research was told that the answers go to the study;
 *   - the questionnaire asked about cases that nobody had played.
 * And one that a session with a teacher's own case met the same day:
 *   - the case was dropped from the room once the page asked for the case
 *     library a second time.
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const P = path.join(__dirname, "..", "docs", "Third_session", "PBL_platform");
const read = (f) => fs.readFileSync(path.join(P, f), "utf8").replace(/\r\n/g, "\n");
const SCRIPT = read("script.js");
const fn = (name) => {
  const start = SCRIPT.indexOf("function " + name + "(");
  assert.ok(start > -1, name + " exists");
  const oneLine = /^function [^\n]*\}\n/.exec(SCRIPT.slice(start));
  return oneLine ? oneLine[0] : SCRIPT.slice(start, SCRIPT.indexOf("\n}", start) + 3);
};
const tick = () => new Promise((r) => setImmediate(r));

/* assertPresence() against a small server: `reply` answers each write. */
function room(o) {
  const log = [];
  const node = (name) => ({ child: (id) => ({
    onDisconnect: () => ({ remove: () => log.push("arm " + name + "/" + id) }),
    set: (v) => { log.push("set " + name + "/" + id + " " + v.name); return api.reply(); }
  }) });
  // eslint-disable-next-line no-new-func
  const api = new Function("refPresence", "refTyping", "refRoleChoices", "isRoomAdmin",
    "const clientId = 'me', myName = 'Yui', serverNow = () => 1, sPath = (p) => p; let presence = {}, presenceState = '';" +
    "const db = { ref: (p) => ({ once: () => api.owner(p).then((v) => ({ val: () => v })) }) };" + fn("assertPresence") +
    "const api = { assertPresence, reply: () => Promise.resolve(), owner: () => Promise.resolve('uid')," +
    " list: (p) => { presence = p; if (!presence[clientId]) assertPresence(true); }," +
    " state: (s) => s === undefined ? presenceState : (presenceState = s), move: (r) => { refPresence = r; presenceState = ''; } }; return api;")(
    node("presence"), node("typing"), node("roleChoices"), !!(o && o.admin));
  return { api, log, node, sets: () => log.filter((l) => /^set/.test(l)).length };
}

test("a participant whom the server took off the list is put back, with the removal armed again", async () => {
  const r = room();
  r.api.assertPresence();
  await tick();
  r.api.list({ me: { name: "Yui" }, you: { name: "Hugo" } });
  assert.equal(r.sets(), 1, "on the list: nothing to write");
  r.api.list({ you: { name: "Hugo" } });                      // the phone was locked
  await tick();
  assert.equal(r.sets(), 2);
  assert.deepEqual(r.log.slice(-4), ["arm presence/me", "arm typing/me", "arm roleChoices/me", "set presence/me Yui"]);
});

test("a removal that lands while the line is being written is not lost", async () => {
  const r = room();
  let land;
  r.api.reply = () => new Promise((ok) => { land = ok; });
  r.api.assertPresence();
  r.api.list({ you: { name: "Hugo" } });
  assert.equal(r.sets(), 1, "one write at a time");
  land();
  await tick();
  await tick();
  assert.equal(r.sets(), 2);
});

test("someone erased from the session is not written back by a tab left open", async () => {
  for (const owner of [() => Promise.resolve(null), () => Promise.reject(new Error("PERMISSION_DENIED"))]) {
    const r = room();
    r.api.assertPresence();
    await tick();
    r.api.owner = owner;
    for (let i = 0; i < 3; i++) { r.api.list({ you: { name: "Hugo" } }); await tick(); await tick(); }
    assert.equal(r.sets(), 1, "the line of the first entry only");
  }
  const src = SCRIPT.slice(SCRIPT.indexOf("refPresence.on("), SCRIPT.indexOf("refTyping.on("));
  assert.match(src, /assertPresence\(true\)/, "the listener asks the server first");
});

test("moving to another room while the server is asked writes nothing in the room before", async () => {
  const r = room();
  r.api.assertPresence();
  await tick();
  let answer;
  r.api.owner = () => new Promise((ok) => { answer = ok; });
  r.api.list({ you: { name: "Hugo" } });
  r.api.move(r.node("next"));
  answer("uid");
  await tick();
  assert.equal(r.sets(), 1);
});

test("a refused line, a facilitator, and someone who leaves write nothing more", async () => {
  const refused = room();
  refused.api.reply = () => Promise.reject(new Error("PERMISSION_DENIED"));
  refused.api.assertPresence();
  await tick();
  for (let i = 0; i < 5; i++) { refused.api.list({}); await tick(); }
  assert.equal(refused.sets(), 1, "each refusal brings the same list back");

  const admin = room({ admin: true });
  admin.api.list({});
  assert.equal(admin.sets(), 0);

  const left = room();
  left.api.assertPresence();
  left.api.state("left");
  await tick();
  left.api.list({});
  assert.equal(left.sets(), 1);
  assert.equal(left.api.state(), "left", "a write that lands late does not undo it");
});

test("a write from the room before does not speak for the next room", async () => {
  const r = room();
  let refuse;
  r.api.reply = () => new Promise((_, no) => { refuse = no; });
  r.api.assertPresence();
  r.api.move(r.node("next"));
  refuse(new Error("PERMISSION_DENIED"));
  await tick();
  assert.equal(r.api.state(), "");
});

test("the paths that take the line out on purpose say so first", () => {
  for (const [name, removal] of [["leaveAndReload", "refPresence.child(clientId).remove()"], ["changeRoom", "refPresence.child(clientId).remove()"]]) {
    const body = fn(name);
    const at = body.indexOf(removal);
    assert.ok(at > -1, name + " removes it");
    assert.ok(body.slice(0, at).includes('presenceState = "left"'), name);
  }
});

test("the vote count never shows more votes than people", () => {
  // eslint-disable-next-line no-new-func
  const count = (presence, ballots) => new Function("presence", fn("votablePresentCount") + fn("votersCount") +
    "return votersCount(" + ballots + ");")(presence);
  assert.equal(count({ a: {}, b: {}, c: {} }, 4), 4);
  assert.equal(count({ a: {}, b: {}, c: {} }, 1), 3);
  assert.equal((SCRIPT.match(/= votersCount\(totalBallots\)/g) || []).length, 2, "on the card and for a screen reader");
});

test("the answer boxes open with a hypothesis, or once every vote of the case is locked", () => {
  const open = (o) => {
    const env = Object.assign({ hypothesisCount: () => 0, DECISIONS: [], roomVotes: {} }, o);
    // eslint-disable-next-line no-new-func
    return new Function(...Object.keys(env), fn("phaseGateOpen") + fn("answersOpen") + "return answersOpen();")(...Object.values(env));
  };
  const DECISIONS = [{ id: "test", module: "A" }, { id: "treat", module: "A" }, { id: "talk", module: "B" }];
  const locked = { committed: { choice: 0 } };
  assert.equal(open({}), false, "a case with no vote waits for a hypothesis");
  assert.equal(open({ hypothesisCount: () => 1 }), true);
  assert.equal(open({ DECISIONS, roomVotes: { test: locked } }), false, "the treatment is not chosen yet");
  assert.equal(open({ DECISIONS, roomVotes: { test: locked, treat: { ballots: {} } } }), false);
  assert.equal(open({ DECISIONS, roomVotes: { test: locked, treat: locked } }), true);
  assert.match(fn("checkScoreEvents"), /phaseGateOpen\(\)/, "the awards keep to the hypothesis");
  assert.doesNotMatch(fn("checkScoreEvents"), /answersOpen/);
});

test("someone who refused research is not told that the answers go to the study", () => {
  const key = (sessionPurpose, myConsent) =>
    // eslint-disable-next-line no-new-func
    new Function("sessionPurpose", "myConsent", fn("testTextKey") + "return testTextKey('survey.intro');")(sessionPurpose, myConsent);
  assert.equal(key("research", { research: true }), "survey.intro");
  assert.equal(key("research", { research: false }), "survey.intro-teaching");
  assert.equal(key("research", null), "survey.intro", "a facilitator, or a record not read yet");
  assert.equal(key("teaching", null), "survey.intro-teaching");

  const i18n = require(path.join(P, "i18n.js"));
  const dict = { en: i18n._T.en };
  for (const lang of ["fr", "ja"]) dict[lang] = i18n._T[lang];
  const study = { en: /study|research|linked/i, fr: /étude|recherche|associé/i, ja: /研究|紐/ };
  for (const lang of Object.keys(dict)) {
    for (const k of ["survey.intro", "survey.thanks"]) {
      assert.match(dict[lang][k], study[lang], "control: " + lang + " " + k);
      assert.ok(dict[lang][k + "-teaching"], lang + " " + k);
      assert.doesNotMatch(dict[lang][k + "-teaching"], study[lang], lang + " " + k);
    }
  }
});

test("the questionnaire asks about a case only when it was played", () => {
  const cc = read("case-content.js");
  const from = cc.indexOf("var SURVEY = [");
  // eslint-disable-next-line no-new-func
  const SURVEY = new Function(cc.slice(from, cc.indexOf("\n];", from) + 3) + "return SURVEY;")();
  const asked = (slots) =>
    // eslint-disable-next-line no-new-func
    new Function("window", "sectionSlots", fn("_surveyBank") + "return _surveyBank();")({ SURVEY }, () => slots).map((i) => i.id);
  const about = ["learn_drugrequest", "rp_chronicpain", "rp_breakbadnews", "rp_familywithhold", "open_request"];
  const all = SURVEY.map((i) => i.id);
  assert.deepEqual(asked([{ sectionId: undefined }]), all, "a session with no picked section");
  assert.deepEqual(asked([{ sectionId: "chronic-pain-pbl" }]), all);
  assert.deepEqual(asked([{ sectionId: "ken-pbl" }]), all.filter((i) => !about.includes(i)));
  assert.deepEqual(asked([{ sectionId: "ken-pbl" }, { sectionId: "jaundice-roleplay" }]).filter((i) => about.includes(i)),
    ["rp_breakbadnews", "rp_familywithhold"]);
  const registry = read("section-registry.js");
  SURVEY.forEach((i) => (i.cases || []).forEach((c) => assert.ok(registry.includes('slug: "' + c + '"'), c + " is a case")));
});

test("the score of a finished test stays on its card", () => {
  assert.match(fn("_renderTestCard"), /test\.already-done"\) \+ \(typeof rec\.score === "number"[\s\S]{0,80}test\.score-line/);
});

test("no page or certificate carries the number of an earlier session", () => {
  for (const f of ["index.html", "platform-config.js", "i18n.js", ...fs.readdirSync(path.join(P, "locales")).map((l) => "locales/" + l)]) {
    assert.doesNotMatch(read(f), /(Session|Sitzung|Sesión|Sessão|séance|セッション|세션) ?3\b|第 3 次会话/, f);
  }
});

test("asking for the case library again keeps the session's own cases", async () => {
  /* The real loader, on a page where every script "loads" at once. */
  const window = { addEventListener() {}, CANAMED_SCENARIOS: { a: 1 }, buildSectionRegistry: () => ({ "a-pbl": { id: "a-pbl" } }) };
  const document = {
    readyState: "complete", addEventListener() {}, querySelector: () => null, querySelectorAll: () => [],
    getElementById: () => null,
    createElement: () => { const on = {}; return { dataset: {}, addEventListener: (n, f) => { on[n] = f; }, on }; },
    head: { appendChild: (tag) => setImmediate(() => tag.on.load && tag.on.load()) }
  };
  // eslint-disable-next-line no-new-func
  new Function("window", "document", "navigator", "location", "setTimeout", read("script-loader.js"))(
    window, document, {}, { search: "", pathname: "/" }, () => 0);
  await window.CanamedLoader.ensureCaseContent();
  assert.deepEqual(Object.keys(window.CANAMED_SECTIONS), ["a-pbl"], "control: the library is built");
  window.CANAMED_SECTIONS["custom-2"] = { id: "custom-2", type: "pbl" };
  await window.CanamedLoader.ensureCaseContent();
  assert.deepEqual(Object.keys(window.CANAMED_SECTIONS).sort(), ["a-pbl", "custom-2"]);
});
