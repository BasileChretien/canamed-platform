/* tests/controller-notice.test.js
 *
 * Annex VI L1 — the join screen must name the controller of THIS session.
 *
 * It used to state as a fact that Caen and Nagoya are the joint controllers of
 * every session. Any signed-in facilitator can create one (facilitatorGate is
 * inert by default), so a session run by a third institution told its
 * participants the wrong controller at the moment of collection — GDPR
 * Art. 13(1)(a).
 *
 * ⚠️ THE FIRST ATTEMPT AT THIS WAS WRONG IN AN INSTRUCTIVE WAY, and these tests
 * exist mostly to stop it coming back. It substituted only the institution
 * NAME inside the existing sentence, which rendered
 *   "The CaNaMED research team (Universiteit Leiden, joint controllers under
 *    GDPR Art. 26 / joint users under APPI Art. 27(5)) collects…"
 * — a single institution described as "joint controllers", still attributed to
 * the CaNaMED research team. Grammatical nonsense AND a fresh false statement.
 * The replaceable unit is the whole CLAUSE, not the name inside it.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

// Dummy globals the UMD wrapper expects, present BEFORE require — same as
// tests/i18n.test.js.
global.window = undefined;
global.self = undefined;
const i18n = require("../docs/Third_session/PBL_platform/i18n.js");
const T = i18n._T;

const ROOT = path.join(__dirname, "..");
const PLATFORM = path.join(ROOT, "docs", "Third_session", "PBL_platform");
const read = (...p) => fs.readFileSync(path.join(...p), "utf8");

const LANGS = ["en", "fr", "ja", "de", "es", "pt", "ko", "zh"];

function render(lang, controller) {
  i18n.setLang(lang);
  global.CANAMED_SESSION_CONTROLLER = controller;
  return i18n.t("lobby.privacy.p1");
}

test("every language carries both controller clauses", () => {
  for (const lang of LANGS) {
    for (const k of ["lobby.privacy.controller-default", "lobby.privacy.controller-named"]) {
      assert.ok(T[lang][k], `${lang} is missing ${k}`);
    }
    assert.match(T[lang]["lobby.privacy.p1"], /\{controller\}/,
      `${lang}'s p1 does not carry the {controller} placeholder, so that ` +
      `language would keep naming the wrong controller`);
  }
});

test("the named clause replaces the WHOLE clause, not the name inside it", () => {
  /* The exact regression from the first attempt. If `controller-named` ever
     shrinks back to just the institution, this fails. */
  for (const lang of LANGS) {
    const named = T[lang]["lobby.privacy.controller-named"];
    assert.match(named, /\{name\}/, `${lang}: controller-named has no {name}`);
    assert.ok(!/26|27\(5\)|Art\./.test(named),
      `${lang}: controller-named still carries the joint-controller citations. ` +
      `A single named institution is not "joint controllers under Art. 26".`);
  }
});

test("with no session controller, every language renders the default clause", () => {
  /* A session predating the field names nobody, and gets the default. */
  for (const lang of LANGS) {
    const out = render(lang, "");
    assert.ok(out.startsWith(T[lang]["lobby.privacy.controller-default"]),
      `${lang}: the default rendering changed`);
    assert.ok(!out.includes("{controller}"), `${lang}: placeholder left unsubstituted`);
  }
  i18n.setLang("en");
});

test("a named controller replaces the joint-controller claim outright", () => {
  const out = render("en", "Universiteit Leiden");
  assert.match(out, /Universiteit Leiden/);
  assert.ok(!/joint controllers/i.test(out),
    "the sentence still calls a single named institution 'joint controllers' — " +
    "this is the first attempt's bug, back again");
  assert.ok(!/CaNaMED research team/.test(out),
    "the sentence still attributes the collection to the CaNaMED research team");
  i18n.setLang("en");
});

test("the interpolated name is HTML-escaped — p1 reaches innerHTML", () => {
  /* lobby.privacy.p1 is rendered with data-i18n-html. The value is typed by a
     facilitator, so it is untrusted input at an HTML sink. */
  const out = render("en", '<img src=x onerror=alert(1)>"x"');
  assert.ok(!out.includes("<img"), "raw markup survived into an innerHTML sink");
  assert.match(out, /&lt;img/);
  assert.match(out, /&quot;x&quot;/);
  i18n.setLang("en");
});

test("a whitespace-only controller falls back rather than rendering an empty subject", () => {
  const out = render("en", "   ");
  assert.ok(out.startsWith(T.en["lobby.privacy.controller-default"]),
    "a blank controller produced a sentence with no subject");
  i18n.setLang("en");
});

// ------------------------------------------------------------------ wiring

test("the rules accept a controller on the session, write-once, in both trees", () => {
  const rules = JSON.parse(read(PLATFORM, "database.rules.json")).rules;
  for (const [label, node] of [
    ["default", rules.sessions.$sessionId.controller],
    ["orgs", rules.orgs.$orgSlug.sessions.$sessionId.controller],
  ]) {
    assert.ok(node, `${label}: no controller rule`);
    assert.match(node[".write"], /!data\.exists\(\)/, `${label}: not write-once`);
    assert.match(node[".validate"], /length <= 120/, `${label}: unbounded`);
  }
});

test("the create flow collects it, refuses a blank, and writes it", () => {
  const src = read(PLATFORM, "script.js");
  assert.match(src, /splash-create-controller/,
    "the create form never reads the field");
  assert.match(src, /controller-required/,
    "a blank controller is accepted, which silently names the platform's own " +
    "institutions for somebody else's session");
  assert.match(src, /oPath\(code, "controller"\)/, "it is never written");
  assert.match(src, /CANAMED_SESSION_CONTROLLER/,
    "it is never published for the notice to read");
});

test("the field is on the create form and required", () => {
  const html = read(PLATFORM, "index.html");
  assert.match(html, /id="splash-create-controller"[\s\S]{0,400}required/,
    "the controller field is missing or not marked required");
});

test("a session naming the platform's operator gets the default clause", () => {
  /* The create form PREFILLS the controller, so every ordinary session carries
     a `controller` value. It must render the full default clause, which says
     who that person is, and not the bare named one. */
  for (const lang of LANGS) {
    const plain = T[lang]["lobby.privacy.controller-plain"] ||
      T.en["lobby.privacy.controller-plain"];
    assert.ok(plain, `${lang}: no controller-plain to compare against`);
    const out = render(lang, plain);
    assert.ok(out.startsWith(T[lang]["lobby.privacy.controller-default"]),
      `${lang}: the prefilled controller did not render the default clause`);
  }
  i18n.setLang("en");
});

test("the comparison is not case- or whitespace-sensitive to the point of uselessness", () => {
  const plain = T.en["lobby.privacy.controller-plain"];
  assert.ok(render("en", "  " + plain.toUpperCase() + "  ")
    .startsWith(T.en["lobby.privacy.controller-default"]),
    "a differently-cased or padded copy of the default was treated as a " +
    "third-party controller");
  /* …but a genuinely different institution must still be named. */
  assert.match(render("en", "Universiteit Leiden"), /Universiteit Leiden/);
  i18n.setLang("en");
});

test("the default is recognised whatever language the FACILITATOR typed it in", () => {
  /* The value is written by the facilitator and read by a participant who may
     have chosen another language. Comparing only against the reader's language
     lost the default clause for every non-English reader — caught by the
     French lobby e2e, not by the first version of this file. */
  const forms = LANGS.map((l) => T[l]["lobby.privacy.controller-plain"]).filter(Boolean);
  assert.ok(forms.length >= 3, "not enough plain forms to make this meaningful");
  for (const reader of LANGS) {
    for (const typed of forms) {
      assert.ok(render(reader, typed).startsWith(T[reader]["lobby.privacy.controller-default"]),
        `reader=${reader} lost the default clause when the facilitator ` +
        `typed "${typed.slice(0, 40)}"`);
    }
  }
  i18n.setLang("en");
});

/* ── 2026-12: the default names the operator, not the two universities ─────
 *
 * The workshops the project runs are outside the curriculum, so neither
 * university is their controller; the platform's operator is (privacy.html,
 * section 1). The join screen went on saying "Caen x Nagoya, joint controllers
 * under GDPR Art. 26" after the privacy notice stopped saying it. */

test("no language's default clause claims joint controllership or names the universities", () => {
  const claims = /Art\.?\s*26|art\.\s*26|第\s*26\s*条|제\s*26\s*조|27\(5\)|joint controll|responsables conjoints|gemeinsame Verantwortliche|corresponsables|controladores conjuntos|共同管理者|공동관리자|Caen|Nagoya|名古屋|나고야|卡昂/i;
  for (const lang of LANGS) {
    const d = T[lang]["lobby.privacy.controller-default"];
    assert.ok(!claims.test(d), `${lang}: the default clause still says: ${d}`);
    assert.match(d, /<strong>Basile Chrétien<\/strong>/,
      `${lang}: the default clause does not name the controller`);
  }
  const html = read(PLATFORM, "index.html");
  const p1 = /data-i18n-html="lobby\.privacy\.p1">([\s\S]*?)<\/p>/.exec(html);
  assert.ok(p1, "the notice's first paragraph was not found in index.html");
  assert.ok(!claims.test(p1[1]),
    "the page's own text, shown before the strings load, still makes the claim");
});

test("a session that stored the old prefilled default is not told the universities are its controller", () => {
  /* Until 2026-12 the create form prefilled the two universities, which were
     never the controller of these workshops; every session made before then
     carries that string, and rendering it through the named clause would
     repeat the false statement under a new wording. Only the prefilled PAIR is
     recognised: a session made by a facilitator with a saved profile stored
     that university alone ("Nagoya University") and still renders it as a
     named controller, because the same string is a legitimate value for an
     institution running its own course activity. */
  const old = [
    "Université de Caen Normandie × Nagoya University",
    "Université de Caen Normandie × Université de Nagoya",
    "カーン・ノルマンディー大学 × 名古屋大学",
  ];
  for (const reader of LANGS) {
    for (const typed of old) {
      const out = render(reader, typed);
      assert.ok(out.startsWith(T[reader]["lobby.privacy.controller-default"]),
        `reader=${reader}: a session made before 2026-12 renders "${typed}" as its controller`);
    }
  }
  i18n.setLang("en");
});

test("the create form prefills the operator, never the facilitator's own university", () => {
  /* The workshops sit outside the curriculum, so a facilitator employed by
     Caen or Nagoya must not have their employer proposed as controller. */
  const src = read(PLATFORM, "script.js");
  const at = src.indexOf('const c = el("splash-create-controller");');
  assert.ok(at > 0, "the prefill was not found");
  const block = src.slice(at, at + 400);
  assert.match(block, /controller-plain/, "the prefill no longer uses the plain default");
  assert.ok(!/currentProfile/.test(block),
    "the prefill reads the facilitator's profile again: a facilitator employed " +
    "by Caen or Nagoya would name their employer as controller of a workshop " +
    "it does not run");
  assert.match(T.en["splash.create.controller-hint"], /own course activity/,
    "the hint no longer says when to replace the default");
});

test("the corrected controller statement was issued under a new notice version (PIS v13 or later)", () => {
  /* Naming a different controller is a material change: a consent record
     stamped v12 would point at a notice that named the two universities. */
  const privacy = read(PLATFORM, "privacy.html");
  assert.match(privacy, /data-controller-statement="operator-2026-12"/,
    "the controller paragraph this test is about is gone");
  const declared = [...privacy.matchAll(/PIS v(\d+)\s*(?:·|&middot;)/g)].map((m) => Number(m[1]));
  assert.ok(declared.length > 0, "privacy.html declares no notice version");
  for (const v of declared) assert.ok(v >= 13, "privacy.html still declares PIS v" + v);
  const stamp = /const CONSENT_NOTICE_VERSION = "PIS-v(\d+)-/.exec(read(PLATFORM, "script.js"));
  assert.ok(stamp && Number(stamp[1]) >= 13,
    "consent records are still stamped with a version that named the universities as controllers");
});

/* ── The TEACHING notice names the controller too ──────────────────────────
 *
 * It said only "the organiser of this activity", and the paragraph that names
 * the controller is hidden in a teaching session: a participant in a course
 * activity was never told who is responsible for their data (Art. 13(1)(a)).
 * The notice takes the NAME alone, {controllerName}, since its own sentence
 * already says "the data controller for this session is". */

const TEACH = "lobby.consent-teaching";
function renderTeaching(lang, controller) {
  i18n.setLang(lang);
  global.CANAMED_SESSION_CONTROLLER = controller;
  return i18n.t(TEACH);
}

test("the teaching notice carries the controller placeholder in every language it exists in", () => {
  for (const lang of ["en", "fr", "ja"]) {
    assert.match(T[lang][TEACH], /\{controllerName\}/, `${lang}: the teaching notice names no controller`);
    assert.ok(!/organiser of this activity|organisateur de cette activité|この活動の主催者/.test(T[lang][TEACH]),
      `${lang}: the teaching notice is back to "the organiser of this activity"`);
  }
});

test("a teaching session names its controller: the one typed, or the operator by default", () => {
  for (const lang of ["en", "fr", "ja"]) {
    const plain = T[lang]["lobby.privacy.controller-plain"];
    for (const stored of ["", "   ", plain, "Université de Caen Normandie × Nagoya University"]) {
      const out = renderTeaching(lang, stored);
      assert.ok(!out.includes("{controller"), `${lang}: placeholder left in the notice`);
      assert.ok(out.includes("<strong>" + plain + "</strong>"),
        `${lang}: a session storing "${stored}" does not name the default controller`);
    }
    const named = renderTeaching(lang, "Nagoya University");
    assert.ok(named.includes("<strong>Nagoya University</strong>"), `${lang}: the named institution is not shown`);
    assert.ok(!named.includes("Basile Chrétien"), `${lang}: a named institution is shown beside the default`);
  }
  i18n.setLang("en");
});

test("the name typed by a facilitator is escaped in the teaching notice", () => {
  const out = renderTeaching("en", '<img src=x onerror=alert(1)> & "Co"');
  assert.ok(!out.includes("<img"), "raw HTML from the controller field reached the notice");
  assert.match(out, /&lt;img src=x onerror=alert\(1\)&gt; &amp; &quot;Co&quot;/);
  i18n.setLang("en");
  global.CANAMED_SESSION_CONTROLLER = "";
});

test("a status probe of a listed session cannot change the controller the lobby names", () => {
  /* sessionStatus() runs once per session in "my sessions" as well as for the
     session being entered, and used to write the one global each time: a probe
     resolving late put another session's controller on the lobby. */
  const src = read(PLATFORM, "script.js");
  const at = src.indexOf("function sessionStatus(code, probeOnly)");
  assert.ok(at > 0, "sessionStatus no longer takes probeOnly");
  const body = src.slice(at, src.indexOf("\nfunction ", at + 10));
  const set = body.indexOf("window.CANAMED_SESSION_CONTROLLER =");
  const guard = body.lastIndexOf("if (!probeOnly)", set);
  assert.ok(set > 0 && guard > 0 && set - guard < 80,
    "the controller global is written without the probeOnly guard");
  assert.strictEqual((body.match(/CANAMED_SESSION_CONTROLLER\s*=/g) || []).length, 1);
  /* Each caller: the two list probes pass true, the entering paths do not. */
  const calls = [...src.matchAll(/sessionStatus\(([^()]*(?:\([^()]*\))?[^()]*)\)/g)]
    .map((m) => m[1]).filter((a) => a !== "code, probeOnly" && a !== "");
  const probes = calls.filter((a) => /,\s*true$/.test(a));
  assert.deepStrictEqual(probes.sort(), ["c, true", "sanitizeCode(s.code), true"]);
  assert.ok(calls.length - probes.length >= 3, "the entering paths were not found: " + calls.join(" | "));
});

/* ── A course activity the project runs itself (PI decision, 2026-12-04) ───
 *
 * A teaching session may keep the prefilled controller, so its notice names
 * Basile Chrétien. The privacy notice used to say that a course activity is
 * always an institution's, with the institution as controller and its public
 * task as the basis: the two contradicted each other on the default path. The
 * notice therefore carries a third case. If the case is removed, or the
 * teaching notice stops naming the operator by default, this fails. */

test("the privacy notice covers a course activity whose controller is the operator, in each language", () => {
  const privacy = read(PLATFORM, "privacy.html");
  const blocks = [...privacy.matchAll(/<p data-legal-basis="teaching-operator">([\s\S]*?)<\/p>/g)].map((m) => m[1]);
  assert.strictEqual(blocks.length, 3, "expected the case once per language (EN, FR, JA)");
  for (const b of blocks) {
    assert.match(b, /Basile Chrétien/, "the case does not say whose sessions it covers");
    assert.match(b, /6\(1\)\(f\)|第6条第1項\(f\)/, "the case names no legal basis");
    assert.match(b, /Art\. 21|art\. 21|第21条/, "a legitimate-interest basis must state the right to object");
    assert.ok(!/6\(1\)\(e\)|第6条第1項\(e\)/.test(b),
      "the public-task basis belongs to an institution, not to the operator");
  }
  /* Section 2 no longer says a course activity is always an institution's. */
  assert.ok(!/is part of a\s+course an institution organises/.test(privacy));
  assert.ok(!/fait partie d'un enseignement organisé par un\s+établissement/.test(privacy));
  assert.ok(!/は、機関が実施する授業の一部です/.test(privacy));
  /* And the default path it exists for is still the default. */
  assert.ok(renderTeaching("en", "").includes("<strong>" + T.en["lobby.privacy.controller-plain"] + "</strong>"));
  i18n.setLang("en");
});
