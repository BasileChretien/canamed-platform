"use strict";
/* tests/research-json-export-consent.test.js
 *
 * THE JSON RESEARCH EXPORT INCLUDED PARTICIPANTS WHO HAD NOT CONSENTED TO
 * RESEARCH USE — by name.
 *
 * The facilitator's dashboard has two research exports. The CSV one
 * (generateResearchExportCSV) has gone through _hasResearchConsent() since
 * 2026-07-24: a participant who did not tick the research box is in none of
 * its files (tests/admin-tools-research-consent.test.js). The JSON one
 * (generateResearchExport, "Research export (JSON)") never did. It built its
 * participant rows from participantRows(), which lists everyone PRESENT, and
 * walked every clientId under tests/ and survey/. So a participant who had
 * declined research use, or whose row had no consent record at all, left the
 * platform in research_export.json with:
 *   - their NAME and university, beside their contribution counts;
 *   - their pre- and post-test scores;
 *   - every answer they gave to the end-of-session questionnaire;
 * and counted in the room's `present` / `contributing` / `gini` and in the
 * knowledge-gain summary. The bundle's own note said the rows were there "per
 * the consent the participants gave".
 *
 * NOW. Every structure in the bundle that is about one person goes through
 * the same gate as the CSV files, fail-closed: only `consent.research === true`
 * counts. The team's committed decisions and the team's score stay, for the
 * whole room, exactly as research_decisions.csv keeps them — they are not a
 * person's — and the bundle's note says which is which.
 *
 * HOW THIS TESTS IT. The real generateResearchExport() is sliced out of
 * admin-tools.js and RUN, with the real helpers it calls, over a room in which
 * five people did the same things. The bundle it hands to download() is then
 * searched AS TEXT for everything that belongs to the four who must not be in
 * it — name, clientId, university, test score, questionnaire answer — because
 * a value can hide under a key nobody thought to check. Each of the five
 * plants values no other one has, so a hit names its owner.
 */

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const P = path.join(__dirname, "..", "docs", "Third_session", "PBL_platform");
const read = (f) => fs.readFileSync(path.join(P, f), "utf8").replace(/\r\n/g, "\n");
const TOOLS = read("admin-tools.js");
const SCRIPT = read("script.js");
const ADMIN = read("script-admin.js");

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

const YES = { workshop: true, research: true, version: "PIS-v12-2026-10", at: 5 };

/* Five people, one room. `consent` is what their pool row holds. Only the
   first may appear anywhere in the bundle. Scores are out of 20 and all
   different, as are the questionnaire answers, so each can be looked for. */
const PEOPLE = [
  { cid: "cidYES001", name: "Yvonne Consenting", univ: "Univ-Of-Yes", pre: 11, post: 17, said: "SURVEY-YES",
    consent: YES, included: true, what: "a participant who ticked the research box" },
  { cid: "cidNO0002", name: "Noel Declined", univ: "Univ-Of-No", pre: 3, post: 5, said: "SURVEY-NO",
    consent: { workshop: true, research: false, version: "PIS-v12-2026-10", at: 5 },
    what: "a participant who did NOT tick the research box" },
  { cid: "cidOLD003", name: "Olga Norecord", univ: "Univ-Of-Old", pre: 7, post: 9, said: "SURVEY-OLD",
    consent: undefined, what: "a participant whose row has no consent record at all" },
  { cid: "cidBAD004", name: "Bart Malformed", univ: "Univ-Of-Bad", pre: 13, post: 15, said: "SURVEY-BAD",
    consent: { workshop: true, research: "true", version: "PIS-v12-2026-10", at: 5 },
    what: "a participant whose `research` is the STRING \"true\", not the boolean" },
  { cid: "cidBAD005", name: "Cleo Notanobject", univ: "Univ-Of-Odd", pre: 2, post: 19, said: "SURVEY-ODD",
    consent: "yes", what: "a participant whose consent is not an object" }
];
const OUT = PEOPLE.filter((p) => !p.included);

function world(purpose, peopleOverride) {
  const people = peopleOverride || PEOPLE;
  const pool = {}, presence = {}, tests = {}, survey = {}, answers = {}, hyps = {}, ballots = {};
  people.forEach((p, i) => {
    pool[p.cid] = Object.assign({ name: p.name, university: p.univ }, p.consent === undefined ? {} : { consent: p.consent });
    presence[p.cid] = { name: p.name, at: 1 };
    tests[p.cid] = { pre: { score: p.pre, startedAt: 1, completedAt: 2 }, post: { score: p.post, startedAt: 3, completedAt: 4 } };
    survey[p.cid] = { startedAt: 5, completedAt: 6, responses: { q_open: { v: p.said, at: 6 }, q_likert: { v: i + 1, at: 6 } } };
    answers["a" + i] = { cid: p.cid, by: p.name, university: p.univ, text: "answer of " + p.name, at: 10 + i };
    answers["b" + i] = { cid: p.cid, by: p.name, university: p.univ, text: "second answer of " + p.name, at: 20 + i };
    hyps["h" + i] = { cid: p.cid, by: p.name, university: p.univ, text: "hypothesis of " + p.name, at: 30 + i };
    ballots[p.cid] = { choice: 1, at: 40 + i };
  });
  const downloads = [], toasts = [];
  const s = {
    sessionNum: "abc-def", pool,
    allRooms: {
      "Room 1": {
        presence, tests, survey,
        answers: { sections: { 1: answers } },
        sections: { 1: { hypotheses: hyps } },
        votes: { d1: { committed: { choice: 1 }, ballots } },
        score: { total: 42 }
      }
    },
    DECISIONS: [{ id: "d1", module: "A", options: [{ correct: false }, { correct: true }] }],
    activeRooms: () => ["Room 1"],
    sectionSlots: () => [{ position: 1, stage: 1, type: "pbl", sectionId: "s" }],
    LEGACY_SLOT_KEY: { pbl: "moduleA", roleplay: "moduleB", branched: "moduleBranched" },
    _debriefBucket: (d) => ({ total: d.score.total }),
    effectiveConsent: require("../docs/Third_session/PBL_platform/lib.js").effectiveConsent,
    window: { PRETEST: new Array(20).fill(0), POSTTEST: new Array(20).fill(0),
      SURVEY: [{ id: "q_open" }, { id: "q_likert" }], _certIdByCid: {} },
    download: (text, name, mime) => { downloads.push({ text, name, mime }); },
    toast: (msg) => { toasts.push(msg); },
    Date, JSON, Math, Array, Object
  };
  if (purpose !== undefined) s.sessionPurpose = purpose;
  vm.createContext(s);
  vm.runInContext(
    extractFn(SCRIPT, "roomSlotBuckets") + "\n" + extractFn(SCRIPT, "roomEntries") + "\n" +
    extractFn(ADMIN, "gini") + "\n" +
    ["_notAResearchSession", "_hasResearchConsent", "_tallyByCid", "_surveyColumns",
      "researchCsvParticipantRows", "_gainOver", "generateResearchExport"]
      .map((n) => extractFn(TOOLS, n)).join("\n"), s);
  return { s, downloads, toasts, run() { vm.runInContext("generateResearchExport()", s); return this; } };
}

/* The one file a research session's export downloads, as text and parsed. */
function bundleOf(w) {
  assert.strictEqual(w.downloads.length, 1, "expected exactly one download, got " + w.downloads.length);
  assert.strictEqual(w.downloads[0].name, "research_export.json");
  return { text: w.downloads[0].text, json: JSON.parse(w.downloads[0].text) };
}

test("the fixture plants every excluded person's data where the export reads it", () => {
  /* A test that plants nothing cannot fail. */
  const w = world("research");
  const db = JSON.stringify({ pool: w.s.pool, rooms: w.s.allRooms });
  for (const p of PEOPLE) {
    for (const v of [p.name, p.cid, p.univ, p.said]) {
      assert.ok(db.includes(v), "fixture is broken: " + v + " is not in the session");
    }
    const t = w.s.allRooms["Room 1"].tests[p.cid];
    assert.deepStrictEqual([t.pre.score, t.post.score], [p.pre, p.post]);
  }
  assert.strictEqual(new Set(PEOPLE.flatMap((p) => [p.pre, p.post])).size, PEOPLE.length * 2,
    "fixture is broken: every test score must be different, to be traceable to its owner");
});

for (const p of OUT) {
  test(`${p.what}: nothing of theirs is anywhere in the JSON bundle`, () => {
    const { text, json } = bundleOf(world("research").run());
    for (const [what, value] of [["name", p.name], ["clientId", p.cid], ["university", p.univ],
      ["questionnaire answer", p.said], ["first name", p.name.split(" ")[0]]]) {
      assert.ok(!text.includes(value), `${p.name}'s ${what} (${value}) is in research_export.json`);
    }
    /* Their test scores: nowhere in the per-participant rows. */
    for (const row of json.tests) {
      assert.ok(row.pre !== p.pre && row.post !== p.post,
        `${p.name}'s test scores (${p.pre} -> ${p.post}) are in the bundle: ${JSON.stringify(row)}`);
    }
  });
}

test("what is exported is the one consenting participant, whole", () => {
  const { json } = bundleOf(world("research").run());
  const yes = PEOPLE[0];
  assert.deepStrictEqual(json.participants, [
    { pid: "P1", name: yes.name, room: "Room 1", university: yes.univ, answers: 2, hypotheses: 1, contributed: 1 }
  ]);
  assert.deepStrictEqual(json.tests, [
    { room: "Room 1", idx: "Room 1-1", pre: yes.pre, post: yes.post, preMax: 20, postMax: 20 }
  ]);
  assert.deepStrictEqual(json.survey, [
    { room: "Room 1", idx: "Room 1-1", qid: "q_open", value: yes.said },
    { room: "Room 1", idx: "Room 1-1", qid: "q_likert", value: 1 }
  ]);
});

test("the indexes carry no trace of who was left out", () => {
  /* The consenting participant is the THIRD clientId here. A filter applied
     after the index had moved would export her as "Room 1-3" / "P3", which
     says two people before her were removed. */
  const people = [PEOPLE[1], PEOPLE[2], PEOPLE[0], PEOPLE[3]];
  const { json } = bundleOf(world("research", people).run());
  assert.deepStrictEqual(json.participants.map((r) => r.pid), ["P1"]);
  assert.deepStrictEqual(json.tests.map((r) => r.idx), ["Room 1-1"]);
  assert.deepStrictEqual([...new Set(json.survey.map((r) => r.idx))], ["Room 1-1"]);
});

test("the room's participation figures and the knowledge gain count consenting participants only", () => {
  const { json } = bundleOf(world("research").run());
  assert.deepStrictEqual(json.rooms, [{ room: "Room 1", present: 1, contributing: 1, gini: 0, score: 42 }],
    "present / contributing / gini were computed over people who are not in the export");
  const yes = PEOPLE[0];
  assert.deepStrictEqual(json.knowledgeGain, {
    preMax: 20, postMax: 20, nPre: 1, nPost: 1, nPaired: 1,
    meanPrePct: Math.round(yes.pre / 20 * 100), meanPostPct: Math.round(yes.post / 20 * 100),
    meanNormGain: Math.round(((yes.post - yes.pre) / (20 - yes.pre)) * 100) / 100
  }, "the gain summary was computed over people who are not in the export");
});

test("with two consenting participants the spread is theirs", () => {
  const second = Object.assign({}, PEOPLE[1], { consent: YES });
  const w = world("research", [PEOPLE[0], second, PEOPLE[2]]);
  /* One more answer for the second, so the two differ: 3 vs 4 contributions. */
  w.s.allRooms["Room 1"].answers.sections[1].extra = { cid: second.cid, by: second.name, text: "x", at: 99 };
  const { json } = bundleOf(w.run());
  assert.deepStrictEqual(json.participants.map((p) => [p.pid, p.name, p.answers + p.hypotheses]),
    [["P1", PEOPLE[0].name, 3], ["P2", second.name, 4]]);
  const g = Math.abs(3 - 4) * 2 / (2 * 2 * 7);
  assert.deepStrictEqual(json.rooms.map((r) => [r.present, r.contributing, r.gini]), [[2, 2, g]]);
  assert.strictEqual(json.knowledgeGain.nPaired, 2);
  assert.ok(!bundleOf(w).text.includes(PEOPLE[2].name));
});

test("what belongs to the TEAM stays for the whole room, and the bundle says which is which", () => {
  const { json } = bundleOf(world("research").run());
  /* As research_decisions.csv: the committed choice is the room's, not a person's. */
  assert.deepStrictEqual(json.decisions,
    [{ room: "Room 1", decision: "d1", module: "A", committed_choice: 1, correct: 1 }]);
  assert.strictEqual(json.rooms[0].score, 42);
  assert.strictEqual(json.pseudonymous, false);
  assert.match(json.note, /ONLY participants whose record carries research consent are in it/);
  assert.match(json.note, /committed decisions and the score are the TEAM's, and are those of the whole room/);
});

test("a session in which nobody consented exports no person at all", () => {
  const { text, json } = bundleOf(world("research", OUT).run());
  assert.deepStrictEqual([json.participants, json.tests, json.survey], [[], [], []]);
  assert.deepStrictEqual(json.rooms, [{ room: "Room 1", present: 0, contributing: 0, gini: 0, score: 42 }]);
  assert.strictEqual(json.knowledgeGain.nPaired, 0);
  for (const p of OUT) assert.ok(!text.includes(p.name) && !text.includes(p.cid), p.name);
});

for (const [label, purpose] of [["a teaching session", "teaching"], ["a session whose purpose could not be read", ""],
  ["a shell with no purpose at all", undefined]]) {
  test(`${label}: nothing is downloaded, though a row in it records research consent`, () => {
    const w = world(purpose).run();
    assert.strictEqual(w.s.pool[PEOPLE[0].cid].consent.research, true, "fixture: the row records research consent");
    assert.deepStrictEqual(w.downloads, [], "a research file was downloaded");
    assert.strictEqual(w.toasts.length, 1, "the facilitator must be told why nothing was exported");
  });
}

test("the bundle is built from the gated rows, and no ungated walk is left in the function", () => {
  /* Source-level, on top of the runs above: the two ways the defect could come
     back are a participant list that is not the CSV's, and a clientId loop
     that does not start with the gate. */
  const fn = extractFn(TOOLS, "generateResearchExport");
  assert.match(fn, /const participants = researchCsvParticipantRows\(\)\.rows\.map\(/);
  assert.doesNotMatch(fn, /participantRows\(\)\.map|[^v]participantRows\(\)/,
    "participantRows() lists everyone present: it must not feed the research bundle");
  assert.doesNotMatch(fn, /roomParticipation\(|_knowledgeGain\(/,
    "the dashboard's helpers count everyone in the room");
  const loops = fn.match(/Object\.keys\((?:tnode|snode)\)\.forEach\(function \(cid\) \{\s*[^\n]*/g) || [];
  assert.strictEqual(loops.length, 2, "expected the tests loop and the survey loop");
  for (const l of loops) {
    assert.match(l, /\{\s*if \(!_hasResearchConsent\(cid\)\) return;$/,
      "a per-participant loop must skip a non-consenting clientId FIRST, before its index moves: " + l);
  }
});

test("consent records that could not be READ (consents/<code> refused): no bundle, and the facilitator is told", () => {
  /* Since shell v208 the record lives at consents/<code>/<cid>; the dashboard
     holds window._consentByCid = false when that read is refused. A pool row
     that says yes is then not enough: the node may hold a refusal or a
     withdrawal made after the close (tests/consent-record.test.js). */
  const w = world("research");
  w.s.window._consentByCid = false;
  w.run();
  assert.strictEqual(w.downloads.length, 0, "a research bundle was built on pool rows alone");
  assert.ok(w.toasts.some((m) => /could not be read, so nothing is exported for research/.test(m)), w.toasts.join(" | "));
  /* The control: the same world with the records loaded (none in the node). */
  const loaded = world("research");
  loaded.s.window._consentByCid = {};
  loaded.run();
  assert.strictEqual(loaded.downloads.length, 1);
});

test("a refusal recorded only in the new node keeps a pool-row yes out of the bundle", () => {
  const w = world("research");
  w.s.window._consentByCid = { [PEOPLE[0].cid]: { workshop: true, research: false, version: "PIS-v13-2026-12", at: 9 } };
  w.run();
  const { text } = bundleOf(w);
  assert.ok(!text.includes(PEOPLE[0].name), "the participant whose record says no is in the bundle");
});
