/* tests/ken-content.test.js
 *
 * "Ken's stomach pain" (ken-seed.js): part 1 of Session 4, one PBL section
 * with one AI patient and the guidelines of four countries. These tests pin
 * the CONTRACTS the case relies on, not its clinical prose:
 *   - one scenario, one PBL section, one patient who owns every fact;
 *   - the four countries are presented alike, each with a source;
 *   - SEVERAL answers are correct (that is the point of the session), and a
 *     mixture of two countries' treatments is not one of them;
 *   - what the team must find out for itself is not given away beforehand;
 *   - the two answer boxes ask Ken's questions, and go back to the shipped
 *     ones when the room moves to another case.
 */
"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const P = path.join(__dirname, "..", "docs", "Third_session", "PBL_platform");
const read = (f) => fs.readFileSync(path.join(P, f), "utf8").replace(/\r\n/g, "\n");
const KEN = require(path.join(P, "ken-seed.js"));
const COUNTRIES = ["France", "Japan", "United Kingdom", "United States"];

function load(files) {
  const ctx = {};
  ctx.module = { exports: {} };
  files.forEach((f) => {
    // eslint-disable-next-line no-new-func
    new Function("window", "self", "module", read(f)).call(ctx, ctx, ctx, ctx.module);
  });
  return ctx;
}
const registry = () => {
  const ctx = load(["case-content.js", "branched-seed.js", "mayumi-seed.js", "ken-seed.js", "section-registry.js"]);
  return { ctx, sections: ctx.buildSectionRegistry(ctx.CANAMED_SCENARIOS) };
};
const prompts = () => {
  const ctx = load(["modA-question-scoring.js", "modA-llm-prompts.js", "modA-llm-bridge.js"]);
  ctx.CURRENT_SCENARIO_CHARACTERS = KEN.characters;
  ctx.CASE = KEN.case;
  ctx.SCORING = KEN.scoring;
  return ctx;
};
const vote = (id) => KEN.decisions.find((d) => d.id === id);

/* ── shape ─────────────────────────────────────────────────────────────── */

test("the seed is one PBL-only scenario with one patient, who owns every fact", () => {
  assert.equal(KEN.id, "ken-stomach-pain");
  assert.deepEqual(KEN.modules, ["A"]);
  assert.ok(!KEN.moduleBName && !KEN.scoring.moduleB, "no roleplay half");
  assert.equal(KEN.characters.length, 1);
  assert.equal(KEN.characters[0].role, "patient");
  assert.equal(KEN.characters[0].present, "start");
  KEN.case.history.forEach((f, i) => {
    assert.ok(f.q.en && f.a.en, "fact " + i);
    assert.ok(f.who == null || f.who === KEN.characters[0].id, "fact " + i + " belongs to Ken");
  });
});

test("the real registry derives exactly one section from it, with every test item classified", () => {
  const { ctx, sections } = registry();
  assert.deepEqual(Object.keys(sections).filter((k) => k.startsWith("ken")), ["ken-pbl"]);
  assert.deepEqual(ctx.unclassifiedTestItems(ctx.CANAMED_SCENARIOS), []);
  const sec = sections["ken-pbl"];
  assert.equal(sec.type, "pbl");
  assert.equal(sec.preTest.length, KEN.preTest.length);
  assert.equal(sec.postTest.length, KEN.postTest.length);
  assert.ok(sec.summary.en.length <= 140, "the blurb is one line for the agenda");
  assert.match(sec.vignette.en, /Ken Morel/);
  assert.deepEqual(sec.content.answerPrompts, KEN.answerPrompts, "the section carries its own answer questions");
  // Another case declares none, so it keeps the shipped questions.
  assert.equal(sections["chronic-pain-pbl"].content.answerPrompts, undefined);
});

/* ── what Ken knows, and what he does not give away ─────────────────────── */

test("Ken can answer everything the plan says he knows", () => {
  const sys = prompts().modALLMPrompts.buildPatientPrompt("en", { characterId: KEN.characters[0].id });
  [/lost (any )?weight|weight has not/i, /black/i, /swallow/i, /ibuprofen/i, /simvastatin/i, /amoxicillin/i,
   /antibiotic/i, /60 kilos/i, /wine or beer/i, /stomach cancer/i, /Emi/].forEach((re) => assert.match(sys, re));
});

test("the case card does not give away what the team has to ask for", () => {
  const card = KEN.vignette.en + " " + KEN.summary.en;
  [/simvastatin/i, /statin/i, /allerg/i, /penicillin/i, /pylori/i, /alcohol/i, /60 kg/i].forEach((re) =>
    assert.doesNotMatch(card, re));
});

test("the trap is not announced before the prescription is written", () => {
  /* Simvastatin with clarithromycin is what the team has to notice. It may be
     named by Ken when asked, and in the take-home and the after-test; never in
     the guidelines, the questions, the votes or the before-test. */
  const before = JSON.stringify([KEN.vignette, KEN.references, KEN.answerPrompts, KEN.decisions, KEN.preTest, KEN.case.prompts,
    KEN.case.exam, KEN.case.labs.filter((l) => !l.key)]);
  assert.doesNotMatch(before, /statin/i);
  assert.match(KEN.case.labs[0].a.en, /simvastatin/i, "the take-home explains it");
  assert.match(JSON.stringify(KEN.postTest), /simvastatin/i, "the after-test checks it");
});

/* ── the four countries ─────────────────────────────────────────────────── */

test("the guidelines panel presents the four countries alike, each with a source", () => {
  const g = KEN.references.guidelines;
  assert.deepEqual(g.blocks.map((b) => b.title), COUNTRIES);
  const labels = g.blocks[0].items.map((i) => i.label);
  assert.deepEqual(labels, ["Which test?", "Who is treated?", "First treatment", "How long?", "Did it work?"]);
  g.blocks.forEach((b) => {
    assert.deepEqual(b.items.map((i) => i.label), labels, b.title + " answers the same questions");
    b.items.forEach((i) => assert.ok(i.text.length, b.title + " " + i.label));
    assert.ok(b.links.length >= 1, b.title + " cites a source");
    b.links.forEach((l) => { assert.match(l.url, /^https:\/\//); assert.ok(l.text); });
  });
  const days = g.blocks.map((b) => b.items.find((i) => i.label === "How long?").text);
  assert.deepEqual(days, ["14 days", "7 days", "7 days", "14 days"]);
  assert.deepEqual(Object.keys(KEN.references), ["guidelines"], "no other panel: the default case's must not show");
});

test("the test vote: both routes can be defended, tablets alone and a scan cannot", () => {
  const d = vote("dec_ken_test");
  assert.equal(d.options.filter((o) => o.correct).length, 2);
  assert.match(d.options.filter((o) => o.correct).map((o) => o.text.en).join("|"), /gastroscopy.*\|.*breath or stool|breath or stool.*\|.*gastroscopy/i);
});

test("the treatment vote: each country's treatment is correct, a mixture is not", () => {
  const d = vote("dec_ken_treatment");
  const right = d.options.filter((o) => o.correct).map((o) => o.text.en);
  assert.equal(right.length, 4);
  COUNTRIES.forEach((c, i) => assert.match(right[i], new RegExp("^" + c)));
  const wrong = d.options.filter((o) => !o.correct);
  assert.equal(wrong.length, 1);
  assert.match(wrong[0].text.en, /mix/i);
  assert.equal(d.unlockWhen.afterDecision, "dec_ken_test", "decided after the test");
  assert.equal(d.unlockWhen.labsRevealed, 1, "and after a result");
});

test("every vote option explains itself, and vote ids are unique", () => {
  assert.equal(new Set(KEN.decisions.map((d) => d.id)).size, KEN.decisions.length);
  KEN.decisions.forEach((d) => {
    assert.equal(d.module, "A");
    d.options.forEach((o) => assert.ok(o.text.en && o.why.en, d.id));
  });
});

test("a vote with several correct options does not call one of them THE safest answer", () => {
  const src = read("script.js");
  assert.match(src, /Locked in — a safe answer/);
});

/* ── results, scoring, tests ───────────────────────────────────────────── */

test("the results are the plan's, the scan is the trap, and the useful tests cost nothing", () => {
  const labs = KEN.case.labs;
  assert.equal(KEN.synthId, "labs:0");
  assert.equal(labs[0].key, true);
  assert.equal(labs.filter((l) => l.key).length, 1);
  assert.equal(labs[1].indicated, false);
  assert.match(labs[1].q.en, /scan/i);
  assert.deepEqual(KEN.penalties.map((p) => p.item), ["labs:1"]);
  const all = labs.map((l) => l.q.en + ": " + l.a.en).join("\n");
  [/14\.6 g\/dL/, /breath or stool.*positive/i, /gastroscopy[\s\S]*no ulcer[\s\S]*no tumour/i].forEach((re) => assert.match(all, re));
  /* The engine counts labs:1–4 as imaging and withholds a "restraint" award
     once one is opened. Ken's blood, breath and gastroscopy items say they are
     not, so a team is not marked down for the test every guideline asks for. */
  labs.slice(2).forEach((l) => assert.equal(l.imaging, false, l.q.en));
  assert.match(read("script.js"), /imaging !== false/);
});

test("chat questions score on what they ask, and stems are safe substrings", () => {
  const fams = [].concat(KEN.scoring.moduleA, KEN.scoring.moduleA_questions, KEN.scoring.moduleA_question_penalties);
  assert.equal(new Set(fams.map((f) => f.id)).size, fams.length);
  fams.forEach((f) => f.any.forEach((st) => {
    assert.equal(st, st.toLowerCase(), f.id + ": the scorer lower-cases the question only");
    assert.ok(st.trim().length >= 4 || ["ppi", "emi"].includes(st.trim()), f.id + " stem '" + st + "' is too short to be safe");
  }));
  const SC = prompts().modAQuestionScoring;
  const who = KEN.characters[0].id;
  const award = (q) => SC.scoreQuestion(q, {}, who).award;
  const cases = {
    ken_q_medicines: "Do you take any other medicines every day?",
    ken_q_allergy: "Are you allergic to anything?",
    ken_q_danger: "Have you lost weight recently?",
    ken_q_family: "Has anyone in your family had stomach problems?",
    ken_q_ibuprofen: "How often do you take ibuprofen?",
    ken_q_alcohol: "Do you drink alcohol?",
    ken_q_antibiotics: "When did you last take antibiotics?",
    ken_q_weight: "How much do you weigh?",
    ken_q_travel: "Where will you be in the next month?"
  };
  Object.keys(cases).forEach((id) => assert.ok(award(cases[id]).includes(id), id + " ← " + cases[id]));
  assert.deepEqual(award("Good morning, I am your doctor today."), [], "a greeting earns nothing");
});

test("every knowledge item has one correct option and an explanation", () => {
  [["pre", KEN.preTest], ["post", KEN.postTest]].forEach(([which, items]) => {
    assert.equal(items.length, 4, which);
    items.forEach((it) => {
      assert.equal(it.options.filter((o) => o.correct).length, 1, which + " " + it.id);
      assert.ok(it.explanation.en, which + " " + it.id);
      assert.ok(it.options.length >= 3);
    });
  });
});

/* ── plumbing ──────────────────────────────────────────────────────────── */

test("the author's validate() accepts the case", () => {
  const win = {};
  // eslint-disable-next-line no-new-func
  new Function("window", "document", read("scenario-author.js"))(win, { readyState: "loading", addEventListener() {} });
  const api = win.__scenarioAuthor;
  const parsed = api.fromJson(JSON.parse(JSON.stringify(KEN)));
  const live = api.getState();
  Object.keys(live).forEach((k) => { delete live[k]; });
  Object.assign(live, parsed);
  assert.deepStrictEqual(api.validate(), []);
});

test("the seed is chained before the registry everywhere the library is built", () => {
  const order = (src, names) => {
    const at = names.map((n) => src.indexOf(n));
    at.forEach((i, k) => assert.ok(i > 0 && (k === 0 || i > at[k - 1]), names[k] + " in order"));
  };
  order(read("script-loader.js"), ["mayumi-seed.js", "ken-seed.js", "section-registry.js"].map((f) => 'loadScript(v("' + f + '"))'));
  order(read("revisit.html"), ["mayumi-seed.js", "ken-seed.js", "section-registry.js"].map((f) => 'src="' + f));
  assert.match(read("sw.js"), /"\/ken-seed\.js",/);
});

test("applySectionContent publishes the section's answer questions, and null when it has none", () => {
  assert.match(read("script.js"), /window\.CURRENT_SECTION_ANSWER_PROMPTS = c\.answerPrompts \|\| null;/);
  const content = read("section-content.js");
  const view = content.slice(content.indexOf("function renderPblView()"));
  assert.ok(view.indexOf("renderPblAnswerPrompts()") > 0 &&
    view.indexOf("renderPblAnswerPrompts()") < view.indexOf("reapplyPblStrings()"),
    "the shipped keys are put back BEFORE the strings are re-applied");
});

test("the messages around the two answers name no other case", () => {
  const src = read("i18n.js");
  ["modA.coach.open-discussion", "modA.answers.complete.msg", "modA.answers.complete.cta", "modA.answers.complete.callMsg"].forEach((k) => {
    const line = src.split("\n").find((l) => l.includes('"' + k + '":'));
    assert.ok(line, k);
    assert.doesNotMatch(line, /pain across cultures|roleplay|Module B/, k);
  });
});
