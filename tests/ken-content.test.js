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
const labIndex = (re) => KEN.case.labs.findIndex((l) => !l.key && re.test(l.q.en));
/* One top-level function of script.js, by name, as source. */
const fnSource = (src, name) => {
  const m = new RegExp("\\nfunction " + name + "\\([\\s\\S]*?\\n}\\n").exec(src);
  assert.ok(m, name + " exists");
  return m[0];
};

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
  assert.deepEqual(d.unlockWhen.revealedAny,
    ["labs:" + labIndex(/breath or stool/i), "labs:" + labIndex(/gastroscopy/i)],
    "and after a result that shows the infection");
});

test("the treatment vote opens on a result that shows the infection, not on any result", () => {
  // eslint-disable-next-line no-new-func
  const gate = new Function("revealed", "roomVotes",
    fnSource(read("script.js"), "revealedCountByGroup") + fnSource(read("script.js"), "decisionUnlocked") +
    "return decisionUnlocked;");
  const voted = { dec_ken_test: { committed: { choice: 1 } } };
  const open = (revealed, votes) => gate(revealed, votes)(vote("dec_ken_treatment")).unlocked;
  assert.equal(open({ ["labs:" + labIndex(/scan/i)]: true, ["labs:" + labIndex(/blood count/i)]: true }, voted), false);
  assert.equal(open({ ["labs:" + labIndex(/breath or stool/i)]: true }, voted), true);
  assert.equal(open({ ["labs:" + labIndex(/gastroscopy/i)]: true }, voted), true);
  assert.equal(open({ ["labs:" + labIndex(/gastroscopy/i)]: true }, {}), false, "still after the test vote");
});

test("the guidelines say what a careful student would otherwise miss", () => {
  const g = KEN.references.guidelines;
  const text = (c) => JSON.stringify(g.blocks.find((b) => b.title === c));
  const shared = g.bullets.join("\n");
  assert.match(shared, /France:[^\n]*resistance[^\n]*10 days/i, "the French treatment guided by a resistance test");
  assert.match(text("France"), /helicobacter_guide_durees/, "with its source");
  assert.match(KEN.case.labs[labIndex(/gastroscopy/i)].a.en, /resistance[^.]*not/i, "and Ken's resistance is not known");
  assert.match(text("United States"), /can be offered earlier/i, "an offer, not a rule");
  assert.match(shared, /breath or stool test[^\n]*2 weeks/i, "acid medicine stopped before the test, as in the answers");
  const facilitator = load(["ken-seed.js"]).FACILITATOR_NOTES[KEN.id].en;
  [KEN.case.labs[0].a.en, KEN.preTest[3].explanation.en, facilitator].forEach((t) =>
    assert.match(t, /4 weeks after the antibiotics,? and 2 weeks after the acid medicine/));
  const japan = vote("dec_ken_treatment").options.find((o) => /^Japan/.test(o.text.en));
  assert.match(japan.why.en, /insurance[^.]*gastroscopy/i, "the Japanese treatment needs a gastroscopy first");
});

test("14 days is the French duration when the resistance is not known, wherever it is asked", () => {
  [KEN.preTest, KEN.postTest].forEach((items) => {
    const q = items.find((x) => x.id === "q1");
    assert.match(q.q.en + q.explanation.en, /resistance[^.?]*not known/i);
  });
});

test("the hint of a vote that waits for a result names the results", () => {
  // eslint-disable-next-line no-new-func
  const hint = new Function("CASE", "tc", "_curLang", "window",
    fnSource(read("script.js"), "decisionUnlockHint") + "return decisionUnlockHint;")(
    KEN.case, (v) => v.en, () => "en", undefined);
  const text = hint([{ key: "revealedAny", ids: vote("dec_ken_treatment").unlockWhen.revealedAny }]);
  assert.match(text, /Breath or stool test/);
  assert.match(text, /Gastroscopy/);
});

test("the after-test does not call a treatment with clarithromycin acceptable as it stands", () => {
  const q = KEN.postTest.find((x) => /NOT acceptable/.test(x.q.en));
  q.options.filter((o) => /French|Japanese treatment/.test(o.text.en)).forEach((o) =>
    assert.match(o.text.en, /simvastatin paused/, o.text.en));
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
  const card = fnSource(src, "buildDecision");
  assert.match(card, /length > 1 \? "a safe answer" : "the safest answer"/);
  /* The screen reader is given the card's own words, and both are made here: a
     lazy file that failed to load once stopped every locked vote from showing. */
  assert.equal(card.split("safest answer").length - 1, 2, "the words are written once");
  assert.doesNotMatch(card, /_answerVerdict/);
  assert.doesNotMatch(src, /locked in the safest answer/);
  assert.doesNotMatch(read("takehome.js"), /safest/i);
  assert.doesNotMatch(read("i18n.js"), /team chose the safest/);
  // The facilitator's reports count the same options.
  ["admin-tools.js", "script-admin.js"].forEach((f) => assert.doesNotMatch(read(f), /safest/i, f));
  const debrief = (l) => /"debrief\.student\.agreed": "([^"]*)"/.exec(read("locales/" + l + ".js"))[1];
  Object.entries({ fr: /la plus sûre/, ja: /最も安全/, de: /sicherste/, es: /más segura/, pt: /mais segura/, ko: /가장 안전/, zh: /最稳妥/ })
    .forEach(([l, re]) => assert.doesNotMatch(debrief(l), re, l));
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
    ken_q_travel: "Where will you be in the next month?",
    ken_q_worry: "Are you worried you have cancer?"
  };
  Object.keys(cases).forEach((id) => assert.ok(award(cases[id]).includes(id), id + " ← " + cases[id]));
  ["Are you on medication?", "Are you taking any tablets?"].forEach((q) => assert.ok(award(q).includes("ken_q_medicines"), q));
  assert.deepEqual(award("Good morning, I am your doctor today."), [], "a greeting earns nothing");
  ["Are you allergic to any drugs?", "Are you allergic to any medicines?"].forEach((q) =>
    assert.deepEqual(award(q), ["ken_q_allergy"], q));
  ["Do you take any medication?", "Are you on any medicine?"].forEach((q) => assert.ok(award(q).includes("ken_q_medicines"), q));
  assert.ok(!award("Do you think it is worse after meals?").includes("ken_q_worry"));
  assert.ok(award("Do you think it's cancer?").includes("ken_q_worry"));
  /* Ken is afraid of cancer and is meant to be asked about it. A stem cannot
     tell the question from the announcement, so nothing here costs points. */
  ["Are you worried you have cancer?", "Do you think it's cancer?", "I don't think you have cancer."].forEach((q) =>
    assert.deepEqual(SC.scoreQuestion(q, {}, who).penalty, [], q));
  const written = writtenConcepts();
  ["Breath test 4 weeks later", "Stool test in 4 weeks", "Test at least 4 weeks after the antibiotics"].forEach((t) =>
    assert.ok(written(t).includes("ken_a_check"), t));
  assert.ok(!written("breath test within 4 weeks").includes("ken_a_check"), "too early");
  /* "Continue simvastatin" is right with the American treatment and wrong with
     the French one: the point is for having thought of it. */
  assert.doesNotMatch(KEN.scoring.moduleA.find((f) => f.id === "ken_a_statin").label.en, /dealt/i);
});

/* The words a team is likely to type, and what each is worth. `not` lists the
   phrases a rule does not see ("don't worry" is not a question about worries). */
test("points follow the meaning of a sentence, not a word in it", () => {
  const SC = prompts().modAQuestionScoring;
  const award = (q) => SC.scoreQuestion(q, {}, KEN.characters[0].id).award;
  const asks = (id, yes, no) => {
    yes.forEach((q) => assert.ok(award(q).includes(id), id + " missed: " + q));
    no.forEach((q) => assert.ok(!award(q).includes(id), id + " wrongly given: " + q));
  };
  asks("ken_q_medicines",
    ["What drugs do you take?", "What tablets do you take?", "Which pills are you taking?", "What medicines do you take?",
      "Do you have any medication at home?", "Do you take any medicaments?", "What medicaments do you take?",
      "Do you have any medical treatment?", "What kind of tablets are you taking?", "What drugs are you currently taking?", "Are you allergic to any drugs, and what medicines do you take?",
      "Can you tell me what drugs you take?", "What tablets have you been taking?", "What pills did your doctor prescribe?", "Do you have any medicaments with you?",
      "Do you take any medical treatment?", "What prescription drugs do you take?", "Which blood pressure tablets are you taking?", "How many tablets do you take a day?"],
    ["Do you have any medical problems?", "Do you have any other medical conditions?", "What medicines are you allergic to?",
      "Are you allergic to any other medicines?", "Do you have any medication allergies?", "Do you have any drug allergies?",
      "What drugs give you a reaction?", "Do you have any medical history?", "Do you have any medical allergies?", "Do you have any medical concerns?", "Do you have any medical insurance?", "Are you allergic to any medical treatment?",
      "Do you have any drug or food allergies?", "What drugs have you had a reaction to?"]);
  assert.deepEqual(award("How many ibuprofen tablets do you take?"), ["ken_q_ibuprofen"]);
  ["What medicines are you allergic to?", "Do you have any drug allergies?"].forEach((q) =>
    assert.deepEqual(award(q), ["ken_q_allergy"], q));
  asks("ken_q_worry",
    ["What worries you most?", "Are you worried?", "Are you afraid of something?", "Don't worry. What are you afraid of?", "Do you think it\u2019s cancer?", "Do you have to worry about anything at work?", "You don't worry about your father's cancer?", "Do you try not to worry?"],
    ["Don't worry, Mr Morel.", "Don\u2019t worry, Mr Morel.", "Please do not worry.", "There is nothing to worry about.", "Don't be afraid.", "Dont worry.", "You don't need to worry.", "You don\u2019t have to worry.", "There is no need to worry.", "You won't need to worry."]);

  const written = writtenConcepts();
  const says = (id, yes, no) => {
    yes.forEach((t) => assert.ok(written(t).includes(id), id + " missed: " + t));
    no.forEach((t) => assert.ok(!written(t).includes(id), id + " wrongly given: " + t));
  };
  says("ken_a_check",
    /* The award is for having planned a check. A stem cannot tell "within 4
       weeks after treatment" from "not within", so neither loses the points. */
    ["Breath test 4 weeks after treatment", "Stool test in 4 weeks", "Breath test after the antibiotics", "Four weeks after the antibiotics, breath test",
      "Breath test not before 4 weeks after the antibiotics", "No breath test within 4 weeks after treatment", "Breath test 12 weeks after treatment",
      "In 4 weeks, do a stool test", "Stool test (in 4 weeks)", "Breath test, but not within 4 weeks of the antibiotics", "Breath test and restart simvastatin 4 weeks after treatment"],
    ["Pause simvastatin 4 weeks", "Amoxicillin 4 weeks", "Aspirin four weeks", "Clarithromycin 4 weeks", "Levofloxacin 4 weeks", "Stomach pain four weeks"]);
  says("ken_a_duration",
    ["Amoxicillin 1 g twice a day for 14 days", "Take everything for two weeks, after meals", "One week of treatment", "Amoxicillin 750 mg, twice a day for 7 days after the meals", "Omeprazole 20 mg for 14 days before a meal",
      "Omeprazole for 14 days before the meals", "14 days. Breath test two weeks after stopping the PPI", "Antibiotics for 14 days after the endoscopy", "PPI for 14 days before the meals", "PPI for 14 days after stopping ibuprofen"],
    ["Breath test two weeks after stopping the PPI", "Stop the PPI for two weeks before the breath test", "Breath test two weeks later", "Breath test two weeks after the end of the antibiotics", "Breath test two weeks after the end."]);
});

test("an exported copy of the case keeps the phrases its rules ignore, and a badly written one is refused", () => {
  const change = (not) => Object.assign({}, KEN, { scoring: Object.assign({}, KEN.scoring, {
    moduleA: KEN.scoring.moduleA.map((f) => f.id === "ken_a_check" ? Object.assign({}, f, { not }) : f) }) });
  const copy = JSON.parse(JSON.stringify(openInEditor(KEN).toJson())).scoring;
  const rules = (list) => JSON.parse(JSON.stringify(list.map((f) => [f.id, f.points, f.any.map((t) => t.trim()), f.not || null])));
  ["moduleA", "moduleA_questions"].forEach((k) => assert.deepEqual(rules(copy[k]), rules(KEN.scoring[k]), k));
  // An author's capitals and accents do not matter, as in the answers.
  assert.equal(pageFamilyHits()({ any: ["fievre"], not: ["Pas de Fi\u00e8vre"] }, "pas de fievre"), false);
  assert.match(authorErrors(change("within 4 weeks")).join(), /'not' must be a list/);
});

/* The three screening awards name the back-pain case ("cauda equina", "the
   legs"). Ken's third question is about ibuprofen. */
test("Ken's room is not told it screened for cauda equina, and declining a blood count costs nothing", () => {
  const src = read("script.js");
  const run = (o) => {
    const got = [];
    const env = Object.assign({
      isRoomAdmin: false, roomScore: { auto: {} }, refScore: { child: () => ({ child: (ev) => ev }) },
      scoreEventMeta: () => ({ points: 1 }), ITEM_IDS: [], revealed: {}, triage: {}, TRIAGE_ON: false,
      CASE: KEN.case, SYNTH_PREREQS: KEN.synthPrereqs, phaseGateOpen: () => true, answers: {},
      SCORE_MICRO_BULLETS: { A: [], B: [] }, COHORT_IDS: [], normalizeForScore: String, familyHits: () => false,
      SCORING: undefined, PENALTIES: undefined, _triageWants: undefined, DECISIONS: [],
      serverNow: () => 1, logEvent: () => {}, myRoom: 1,
      scoreTx: (ev) => { got.push(ev); return Promise.resolve(null); }
    }, o);
    // eslint-disable-next-line no-new-func
    new Function(...Object.keys(env), fnSource(src, "checkScoreEvents") + "checkScoreEvents();")(...Object.values(env));
    return got;
  };
  const screening = { revealed: { "history:1": true, "history:2": true, "exam:3": true } };
  const flags = (got) => got.filter((e) => /^redflag/.test(e));
  assert.deepEqual(flags(run(screening)), []);
  assert.deepEqual(flags(run(Object.assign({ SYNTH_PREREQS: ["history:1", "history:2", "exam:3"] }, screening))),
    ["redflag1", "redflag2", "redflag3"], "the back-pain case keeps them");

  const declined = (id) => run({ TRIAGE_ON: true, triage: { [id]: { disposition: "ruleout" } } }).includes("restraint");
  assert.equal(declined("labs:2"), true, "a blood count is not a scan");
  assert.equal(declined("labs:1"), false, "declining the scan is already paid by the triage award");
});

/* A session built by picking sections starts on the default (back-pain) case
   and then puts the picked section's content over it. */
test("a picked section brings its own screening steps, even when it has none", () => {
  const src = read("script.js");
  const after = (content) => {
    const win = { CANAMED_SECTIONS: { s: { content } } };
    // eslint-disable-next-line no-new-func
    return new Function("window", "let _appliedSectionId = null, SYNTH_PREREQS = ['history:1', 'history:2', 'exam:3'], SYNTH_ID;" +
      "const rebuildCaseDerived = () => {}, namespaceDecisions = (d) => d, SECTION_MODULE_FOR_TYPE = { pbl: 'A' };" +
      fnSource(src, "applySectionContent") + "applySectionContent({ position: 1, sectionId: 's', type: 'pbl' }); return SYNTH_PREREQS;")(win);
  };
  assert.deepEqual(after({ synthPrereqs: KEN.synthPrereqs }), []);
  assert.deepEqual(after({ synthPrereqs: ["exam:0"] }), ["exam:0"]);
  assert.deepEqual(after({}), ["history:1", "history:2", "exam:3"], "a section that says nothing leaves them alone");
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

/* The scorer the page runs on what a team writes. */
function pageFamilyHits() {
  const { normalizeForScore } = require("../docs/Third_session/PBL_platform/lib.js");
  // eslint-disable-next-line no-new-func
  return new Function("normalizeForScore", fnSource(read("script.js"), "familyHits") + "return familyHits;")(normalizeForScore);
}
function writtenConcepts() {
  const hits = pageFamilyHits();
  return (t) => KEN.scoring.moduleA.filter((f) => hits(f, t.toLowerCase())).map((f) => f.id);
}

/* ── plumbing ──────────────────────────────────────────────────────────── */

test("a panel left open does not leave its button saying so after Ken's case", () => {
  /* Open the back-pain case's History, move to Ken (who has no History panel),
     then to a case with none of its own: the button comes back CLOSED, so the
     first tap opens it. */
  const nodes = {};
  const node = (id) => (nodes[id] = nodes[id] || {
    hidden: true, childNodes: [], attrs: { "aria-expanded": "false" }, cls: new Set(),
    replaceChildren() {}, appendChild() {}, set textContent(_) {}, style: { setProperty() {} },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    classList: { toggle(c, on) { nodes[id].cls[on ? "add" : "delete"](c); }, remove(c) { nodes[id].cls.delete(c); }, add() {} }
  });
  const make = () => node("made-" + Object.keys(nodes).length);
  const win = {};
  // eslint-disable-next-line no-new-func
  new Function("window", "document", read("section-content.js")).call(win, win,
    { getElementById: node, createElement: make, createTextNode: make, querySelectorAll: () => [], querySelector: () => null });
  node("refA-panel-history").hidden = false;
  node("refA-btn-history").attrs["aria-expanded"] = "true";
  win.CURRENT_SECTION_REFERENCES = KEN.references;
  win.renderPblPanels();
  assert.equal(nodes["refA-panel-history"].hidden, true);
  assert.ok(nodes["refA-btn-history"].cls.has("hidden"));
  win.CURRENT_SECTION_REFERENCES = null;
  win.renderPblPanels();
  assert.ok(!nodes["refA-btn-history"].cls.has("hidden"), "the button is back");
  assert.equal(nodes["refA-btn-history"].attrs["aria-expanded"], String(!nodes["refA-panel-history"].hidden));
});

test("the author's validate() refuses a gate on a result that does not exist", () => {
  const errs = authorErrors(Object.assign({}, KEN, { decisions: KEN.decisions.map((d) => d.id === "dec_ken_treatment"
    ? Object.assign({}, d, { unlockWhen: { revealedAny: ["labs:3", "labs:99"] } }) : d) }));
  assert.equal(errs.length, 1);
  assert.match(errs[0], /labs:99/);
  // The room reads a list; a bare id would stop the votes from being drawn.
  const bare = authorErrors(Object.assign({}, KEN, { decisions: KEN.decisions.map((d) => d.id === "dec_ken_treatment"
    ? Object.assign({}, d, { unlockWhen: { revealedAny: "labs:3" } }) : d) }));
  assert.match(bare.join(), /must be a list/);
  const none = authorErrors(Object.assign({}, KEN, { decisions: KEN.decisions.map((d) => d.id === "dec_ken_treatment"
    ? Object.assign({}, d, { unlockWhen: { revealedAny: [] } }) : d) }));
  assert.match(none.join(), /must be a list/, "an empty list would never open");
});

function openInEditor(scenario) {
  const win = {};
  // eslint-disable-next-line no-new-func
  new Function("window", "document", read("scenario-author.js"))(win, { readyState: "loading", addEventListener() {} });
  const api = win.__scenarioAuthor;
  const parsed = api.fromJson(JSON.parse(JSON.stringify(scenario)));
  const live = api.getState();
  Object.keys(live).forEach((k) => { delete live[k]; });
  Object.assign(live, parsed);
  return api;
}
function authorErrors(scenario) { return Array.from(openInEditor(scenario).validate()); }

test("the author's validate() accepts the case", () => {
  assert.deepStrictEqual(authorErrors(KEN), []);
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
