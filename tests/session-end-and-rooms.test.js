/* tests/session-end-and-rooms.test.js
 *
 * What a rehearsal with two small groups showed (shell v233):
 *   - a student who arrived late went to the room of four, not the room of
 *     three, and no facilitator could move anyone;
 *   - the answer boxes of a second section of the same type showed the first
 *     section's answers, and the "both answers are in" line came early;
 *   - the study booklet and the certificate described the back-pain case and
 *     the breaking-bad-news role-play whatever had been played, and the
 *     booklet gave every team 0 points.
 * These RUN the client's own functions, extracted from the source. The screens
 * are tests-e2e/session-end-and-rooms.spec.js; the move against the real rules
 * is tests-e2e/emulator/move-student.spec.js.
 *
 * Shell v234 adds what the review of those changes left: a second press on the
 * dashboard, role-plays without bad news, sessions that name no section, and a
 * moved student's role.
 */
"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const DIR = path.join(__dirname, "..", "docs", "Third_session", "PBL_platform");
const read = (f) => fs.readFileSync(path.join(DIR, f), "utf8").replace(/\r\n/g, "\n");
const SCRIPT = read("script.js");
const ADMIN = read("script-admin.js");
const TAKEHOME = read("takehome.js");
const PDF = require(path.join(DIR, "student-pdf.js"));

function fnSource(src, name) {
  const at = src.indexOf("function " + name + "(");
  assert.ok(at >= 0, "function " + name + " must exist");
  const end = src.indexOf("\n}", at);
  assert.ok(end > at, name + " has no end");
  return src.slice(at, end + 2);
}
/* Evaluate the named functions with every global they touch supplied. */
function load(src, names, env, give) {
  const keys = Object.keys(env);
  const code = names.map((n) => fnSource(src, n)).join("\n") + "\nreturn " + give + ";";
  return new Function(...keys, code)(...keys.map((k) => env[k]));
}

const roomNames = (n) => Array.from({ length: n }, (_, i) => "Room " + (i + 1));
const people = (room, unis) => unis.map((u) => ({ university: u, room }));

/* ---------------- a late student's room ---------------- */

const bestRoomFor = load(SCRIPT, ["bestRoomFor"], { roomNames }, "bestRoomFor");

test("a late student completes the room of three, not the room of four", () => {
  // The rehearsal: eight were expected, seven had joined at the start.
  const pool = [
    ...people("Room 1", ["Caen", "Nagoya", "Nagoya", "Nagoya"]),
    ...people("Room 2", ["Caen", "Caen", "Nagoya"]),
  ];
  for (const university of ["Caen", "Nagoya"]) {
    assert.strictEqual(bestRoomFor({ university }, pool, 2), "Room 2", university);
  }
});

test("the smaller room wins even when it holds more of the student's own university", () => {
  const pool = [
    ...people("Room 1", ["Nagoya", "Nagoya", "Nagoya", "Caen"]),
    ...people("Room 2", ["Caen", "Caen", "Nagoya"]),
  ];
  assert.strictEqual(bestRoomFor({ university: "Caen" }, pool, 2), "Room 2");
});

test("once every room has four, the mix of universities decides again", () => {
  const pool = [
    ...people("Room 1", ["Caen", "Caen", "Caen", "Nagoya"]),
    ...people("Room 2", ["Caen", "Nagoya", "Nagoya", "Nagoya", "Nagoya"]),
  ];
  assert.strictEqual(bestRoomFor({ university: "Caen" }, pool, 2), "Room 2");
  assert.strictEqual(bestRoomFor({ university: "Nagoya" }, pool, 2), "Room 1");
});

test("there is one bestRoomFor: the copy in lib.js, which nothing called, is gone", () => {
  assert.doesNotMatch(read("lib.js"), /bestRoomFor/);
});

/* ---------------- moving a student ---------------- */

function runMove({ uid = "uBen", refuse = false, mode = "shared", allRooms = {} } = {}) {
  const out = { updates: [], toasts: [], audit: [], renders: 0 };
  const env = {
    MODE: mode, allRooms, roomNames, roomCount: 2, pool: { cBen: { name: "Ben", room: "Room 1" } },
    sPath: (p) => "sessions/S/" + p,
    db: { ref: (p) => ({
      once: () => Promise.resolve({ val: () => (p === "sessions/S/clientMapping/cBen" ? uid : null) }),
      update: (u) => { out.updates.push([p, u]); return refuse ? Promise.reject(new Error("PERMISSION_DENIED")) : Promise.resolve(); },
    }) },
    toast: (m) => out.toasts.push(m),
    logAdminAction: (k, p) => out.audit.push([k, p]),
    renderDashboard: () => { out.renders++; },
    console: { error() {} },
  };
  const move = load(ADMIN, ["roomOfStudent", "moveStudent"], env, "moveStudent");
  return Promise.resolve(move("cBen", "Room 2")).then(() => out);
}

test("moving a student writes the room claim and the list row together", async () => {
  const out = await runMove();
  assert.deepStrictEqual(out.updates, [["sessions/S/", {
    "pool/cBen/room": "Room 2",
    "roomOf/uBen": { room: "Room 2", cid: "cBen" },
  }]]);
  assert.match(out.toasts.join(), /Ben.*Room 2/);
  assert.deepStrictEqual(out.audit, [["student.move", { from: "Room 1", to: "Room 2" }]],
    "the audit line names no one");
});

test("a move the database refuses is said, and not reported as done", async () => {
  const out = await runMove({ refuse: true });
  assert.match(out.toasts.join(), /could not/i);
  assert.deepStrictEqual(out.audit, []);
});

test("a student whose account cannot be read is not half moved", async () => {
  const out = await runMove({ uid: null });
  assert.deepStrictEqual(out.updates, [], "a row without its claim would be sent back by the claim");
  assert.match(out.toasts.join(), /could not/i);
});

test("a student is listed where the room card shows them, whatever their list row says", () => {
  const where = (allRooms) => load(ADMIN, ["roomOfStudent"],
    { allRooms, roomNames, roomCount: 2, pool: { cBen: { room: "Room 1" } } }, "roomOfStudent")("cBen");
  assert.strictEqual(where({ "Room 2": { presence: { cBen: { name: "Ben" } } } }), "Room 2");
  assert.strictEqual(where({}), "Room 1", "a closed laptop: the row");
});

/* The dashboard under two quick presses, on a clock the test turns. */
function pressing() {
  let now = 0, id = 0;
  const timers = new Map(), on = {};
  const listen = (type, fn) => { (on[type] = on[type] || []).push(fn); };
  const g = { redraws: 0 };
  const api = load(ADMIN, ["dashPressEnds", "watchDashPress"], {
    dashPress: null,
    renderDashboard: () => { g.redraws++; },
    document: { addEventListener: listen },
    setTimeout: (fn, ms) => { timers.set(++id, { at: now + ms, fn }); return id; },
    clearTimeout: (t) => timers.delete(t),
  }, "{ watchDashPress, pressed: () => !!dashPress, late: () => { dashPress.late = true; } }");
  api.watchDashPress({ dataset: {}, addEventListener: listen });
  return Object.assign(g, {
    fire: (type) => (on[type] || []).forEach((fn) => fn()),
    pressed: api.pressed, late: api.late,
    wait(ms) {
      const until = now + ms;
      for (;;) {
        const next = [...timers].filter(([, t]) => t.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        timers.delete(next[0]); now = next[1].at; next[1].fn();
      }
      now = until;
    },
  });
}

test("the end of one press on the dashboard does not end the next one", () => {
  const d = pressing();
  d.fire("pointerdown"); d.fire("pointerup"); d.fire("click");
  d.wait(50);
  d.fire("pointerdown");
  d.wait(120);
  assert.ok(d.pressed(), "still held: a redraw now would replace the button under the finger");
  d.late(); d.fire("pointerup");
  d.wait(99);
  assert.strictEqual(d.redraws, 0);
  d.wait(5);
  assert.strictEqual(d.redraws, 1, "the redraw it put off still comes");
});

/* The student's page: what it does as its claim changes. */
function watch(start) {
  const g = { myRoom: start, isRoomAdmin: false, moves: [] };
  let fire;
  // eslint-disable-next-line no-new-func
  new Function("g", "db", "sPath", "roomNames", `with (g) { let refClaim = null; const roomCount = 3;
    const followMove = (r) => { moves.push(r); g.myRoom = r; };
    ${fnSource(SCRIPT, "claimedRoom")} ${fnSource(SCRIPT, "watchClaim")} watchClaim("uBen"); watchClaim("uBen"); }`)(
    g, { ref: (p) => ({ on: (_, cb) => { assert.strictEqual(p, "S/roomOf/uBen"); assert.ok(!fire, "one listener"); fire = cb; } }) },
    (p) => "S/" + p, roomNames);
  return { g, claim: (room) => fire({ val: () => (room ? { room, cid: "cBen" } : null) }) };
}

test("the page follows its claim from this room to another, each time", () => {
  const w = watch("Room 1");
  ["Room 1", "Room 2", "Room 2", "Room 3"].forEach(w.claim);
  assert.deepStrictEqual(w.g.moves, ["Room 2", "Room 3"]);
});

test("following a move is not started again by its own first write (LOCAL mode)", async () => {
  const g = { myRoom: "Room 1", changes: 0 };
  // eslint-disable-next-line no-new-func
  const follow = new Function("g", "tFallback", `with (g) {
    const changeRoom = (r) => { if (++g.changes > 5) throw new Error("loop"); followMove(r); g.myRoom = r; };
    ${fnSource(SCRIPT, "followMove")} return followMove; }`)(g, (_, t) => t);
  follow("Room 2");
  await new Promise((r) => setTimeout(r, 5));
  assert.deepStrictEqual([g.changes, g.myRoom], [1, "Room 2"]);
});

test("a first claim, a claim found elsewhere, an unknown room and a facilitator move no page", () => {
  const first = watch("Room 1");
  [null, "Room 1"].forEach(first.claim);
  assert.deepStrictEqual(first.g.moves, []);
  const elsewhere = watch("Room 1");
  elsewhere.claim("Room 2");
  assert.deepStrictEqual(elsewhere.g.moves, [], "startRoom takes them there and says why");
  const unknown = watch("Room 1");
  ["Room 1", "Room 9"].forEach(unknown.claim);
  assert.deepStrictEqual(unknown.g.moves, []);
  const fac = watch("Room 1");
  fac.claim("Room 1"); fac.g.isRoomAdmin = true; fac.claim("Room 2");
  assert.deepStrictEqual(fac.g.moves, []);
});

/* ---------------- the answers on screen ---------------- */

function answersEnv(viewStage, slots) {
  const sectionState = { 1: { answers: { a: { text: "first" } } }, 2: { answers: {} } };
  return {
    viewStage,
    answers: { moduleA: { a: { text: "first" } }, moduleB: { b: { text: "talk" } }, moduleBranched: {} },
    slotAtStage: (s) => slots.find((x) => x.stage === s) || null,
    slotState: (n) => sectionState[n],
    ANSWER_KEY_FOR_TYPE: { pbl: "moduleA", roleplay: "moduleB", branched: "moduleBranched" },
  };
}
const TWO_PBL = [{ position: 1, stage: 1, type: "pbl" }, { position: 2, stage: 2, type: "pbl" }];
const shown = (stage, slots) =>
  load(SCRIPT, ["answersKeyOf", "shownAnswers"], answersEnv(stage, slots), "shownAnswers");

test("the second section of a type starts with empty answer boxes", () => {
  assert.deepStrictEqual(shown(2, TWO_PBL)("moduleA"), {});
  assert.deepStrictEqual(Object.keys(shown(1, TWO_PBL)("moduleA")), ["a"], "the first keeps its own");
});

test("off a section, or for another type, the whole session's answers are read", () => {
  assert.deepStrictEqual(Object.keys(shown(3, TWO_PBL)("moduleA")), ["a"]);
  assert.deepStrictEqual(Object.keys(shown(1, TWO_PBL)("moduleB")), ["b"]);
});

test("a branched case played alone is read under the key it writes", () => {
  const alone = [{ position: 1, stage: 1, type: "branched", standalone: true }];
  assert.deepStrictEqual(Object.keys(shown(1, alone)("moduleA")), ["a"]);
});

/* ---------------- the booklet and the certificate ---------------- */

const SECTIONS = {
  "chronic-pain-pbl": { type: "pbl", caseId: "chronic-pain", content: {} },
  "chronic-pain-roleplay": { type: "roleplay", caseId: "chronic-pain", content: {} },
  "ken-pbl": { type: "pbl", caseId: "ken", content: { references: { guidelines: { label: "G" } } } },
  "own-talk": { type: "roleplay", caseId: "x", roleplay: { framework: "calgary-cambridge", panels: {} }, content: {} },
};
const partsOf = (ids, win) => load(TAKEHOME, ["_slotSection", "_sessionParts"], {
  window: Object.assign({ CANAMED_SECTIONS: SECTIONS }, win),
  sectionSlots: () => ids.map((id, i) => ({
    position: i + 1, sectionId: id, type: id ? SECTIONS[id].type : "pbl" })),
}, "_sessionParts")();

test("what was played decides what the two PDFs say", () => {
  assert.deepStrictEqual(partsOf(["ken-pbl", "ken-pbl"]),
    { workup: true, talk: false, badNews: false, backPain: false });
  assert.deepStrictEqual(partsOf(["chronic-pain-pbl", "chronic-pain-roleplay"]),
    { workup: true, talk: true, badNews: true, backPain: true });
  assert.deepStrictEqual(partsOf(["own-talk"]),
    { workup: false, talk: true, badNews: false, backPain: false });
  assert.deepStrictEqual(partsOf([null]),
    { workup: true, talk: false, badNews: false, backPain: true }, "a session without a pick runs the built-in case");
});

/* The library as the site builds it. */
const REAL = (() => {
  const win = {};
  // eslint-disable-next-line no-new-func
  new Function("window", "self", read("case-content.js")).call(win, win, win);
  return require(path.join(DIR, "section-registry.js")).buildSectionRegistry(win.CANAMED_SCENARIOS);
})();

test("only the role-plays about bad news are called that", () => {
  const badNews = {};
  Object.keys(REAL).filter((id) => REAL[id].type === "roleplay").forEach((id) => {
    badNews[id] = load(TAKEHOME, ["_slotSection", "_sessionParts"], {
      window: { CANAMED_SECTIONS: REAL },
      sectionSlots: () => [{ position: 1, sectionId: id, type: "roleplay" }],
    }, "_sessionParts")().badNews;
  });
  assert.deepStrictEqual(badNews,
    { "chronic-pain-roleplay": true, "jaundice-roleplay": true, "sore-throat-roleplay": false });
});

test("an older session that names a case, not its sections, is described as that case", () => {
  const D = { CANAMED_DEFAULT_SCENARIO_ID: "chronic-pain-opioids" };
  const none = { workup: true, talk: false, badNews: false, backPain: false };
  assert.strictEqual(partsOf([null], { ...D, CURRENT_SCENARIO_ID: "chronic-pain-opioids" }).backPain, true);
  assert.deepStrictEqual(partsOf([null], { ...D, CURRENT_SCENARIO_ID: "respiratory-stewardship" }), none);
  assert.deepStrictEqual(partsOf([null], { ...D, CURRENT_SCENARIO_ID: "" }), none, "an authored case without an id");
});

/* What the booklet takes from the reference panels of a session without a pick. */
function bookletOf(type, win) {
  const node = (t) => ({ nodeType: 1, text: t });
  const shipped = { children: [node("SHIPPED")] };
  return load(TAKEHOME, ["_slotSection", "_collectBookletSections"], {
    window: Object.assign({ CANAMED_DEFAULT_SCENARIO_ID: "chronic-pain-opioids" }, win),
    sectionSlots: () => [{ position: 1, type }],
    document: {
      getElementById: (id) => (/-panel-history$/.test(id) ? Object.assign({ id }, shipped) : null),
      createElement: () => ({ children: [] }),
    },
    _fillRoleplayPanel: (box, panel) => { box.children.push(node(panel.body)); },
    _bookletBlocks: (n, blocks) => blocks.push(n.text),
    _slotLabel: () => "Section 1",
  }, "_collectBookletSections")().flatMap((s) => s.blocks);
}

test("the booklet of an authored case prints its own panels, and no other case's", () => {
  const own = { CURRENT_SCENARIO_ID: "x", CURRENT_SECTION_ROLEPLAY: { panels: { history: { body: "AUTHORED" } } } };
  assert.deepStrictEqual(bookletOf("roleplay", own), ["AUTHORED"]);
  assert.deepStrictEqual(bookletOf("pbl", own), [], "the shipped work-up panels are about back pain");
  const builtIn = { CURRENT_SCENARIO_ID: "chronic-pain-opioids", CURRENT_SECTION_ROLEPLAY: null };
  assert.deepStrictEqual(bookletOf("pbl", builtIn), ["SHIPPED"]);
  assert.deepStrictEqual(bookletOf("roleplay", builtIn), ["SHIPPED"]);
});

const KEN = { workup: true, talk: false, badNews: false, backPain: false };
const text = (doc) => JSON.stringify(doc.content);

test("a booklet of another case has no SPIKES, no opioids and no back-pain references", () => {
  const out = text(PDF.buildBookletDocDefinition({ name: "Yui", parts: KEN,
    sections: [{ title: "Guidelines", blocks: [{ type: "p", text: "Eradication first." }] }],
    team: { name: "Room 1", score: 259 } }));
  assert.match(out, /Eradication first\./);
  assert.match(out, /259 points/);
  assert.doesNotMatch(out, /SPIKES|[Bb]reaking bad news|[Oo]pioid|back pain|lombalgie|Glossary|References &/);
});

test("the certificate of a session without a role-play does not mention one", () => {
  const out = text(PDF.buildCertificateDocDefinition({ name: "Yui", parts: KEN }));
  assert.match(out, /structured clinical reasoning/);
  assert.doesNotMatch(out, /roleplay|role-play|SPIKES|bad news/i);
});

test("a role-play of another kind is named without the bad news", () => {
  const out = text(PDF.buildCertificateDocDefinition({ name: "Yui",
    parts: { workup: false, talk: true, badNews: false, backPain: false } }));
  assert.match(out, /role-?play/);
  assert.doesNotMatch(out, /SPIKES|bad.news|structured clinical reasoning/i);
});

test("the built-in session keeps its full text", () => {
  for (const parts of [undefined, { workup: true, talk: true, badNews: true, backPain: true }]) {
    const book = text(PDF.buildBookletDocDefinition({ name: "Yui", parts, sections: [] }));
    assert.match(book, /Key framework — SPIKES/);
    assert.match(book, /Opioid/);
    assert.match(book, /lombalgie/);
    assert.match(text(PDF.buildCertificateDocDefinition({ name: "Yui", parts })),
      /structured clinical reasoning and a breaking-bad-news roleplay/);
  }
});

test("the booklet gives the team its own points", () => {
  const lib = require(path.join(DIR, "lib.js"));
  const data = load(TAKEHOME, ["_bookletTeamData"], {
    roomScore: { auto: { x: { points: 30 } }, penalties: { y: { points: 5 } } },
    scoreTotal: lib.scoreTotal, roomNames, roomCount: 1, allRooms: {}, myRoom: "Room 1", teamName: "",
    scoreEventMeta: () => null,
  }, "_bookletTeamData")();
  assert.strictEqual(data.score, 25);
});
