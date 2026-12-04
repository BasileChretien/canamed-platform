/* tests/participant-reads-narrow.test.js
 *
 * Three participant code paths used to read a whole room, or every room, in one
 * snapshot:
 *
 *   - the live leaderboard        script.js   db.ref(sPath("rooms")).on("value")
 *   - the "My data" export        data-rights.js  db.ref(sPath("rooms")).once()
 *   - the take-away download      takehome.js db.ref(sPath("rooms/" + myRoom)).once()
 *
 * Under the session-wide member read those snapshots carried every room's
 * `tests/<cid>` (pre/post quiz answers) and `survey/<cid>` (feedback survey) to
 * every participant. The rules change that narrows `tests` and `survey` to their
 * owner (fix/session-read-scope-rules) cannot land while any shipped client
 * still reads that way: RTDB refuses a read of a parent the caller cannot read
 * whole, so each of these would start failing. This change re-points the three
 * paths at the specific children they use, and it works under TODAY's rules too
 * (the member read still covers every child), which is why it ships first.
 *
 * What is pinned here:
 *   1. Behaviour, against a recording fake database: each path reads only
 *      `rooms/<room>/<child>` locations from a fixed list, with `tests` and
 *      `presence`/`typing` addressed by the participant's own clientId; no
 *      read lands on `rooms` or on `rooms/<room>`; a peer's tests and survey
 *      never come back; and the data handed to the existing builders has the
 *      same shape the whole-room snapshot gave them.
 *   2. Source: no participant-side file reads `rooms` or `rooms/<room>` whole
 *      (the admin dashboard, script-admin.js, still does: facilitators keep a
 *      session-wide read).
 *
 * Why the leaderboard reads `votes`, `stage` and `stageAt` for the OWN room
 * only: renderStudentDebrief() reads exactly those three of allRooms[myRoom];
 * every other consumer of allRooms on the participant side (renderLeaderboard,
 * the cohort totals in the score toasts and the take-home comparison) reads
 * only `score` and `teamName`.
 *
 * Why a 120 ms coalescing timer in lbSet(): the old single snapshot arrived as
 * one event; per-field listeners deliver their first values one by one, and
 * renderLeaderboard() pulses every row whose total went up since the last
 * paint, so painting per event would flash every room as a "gain" on entry.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const P = path.join(__dirname, "..", "docs", "Third_session", "PBL_platform");
const read = (f) => fs.readFileSync(path.join(P, f), "utf8");
const SCRIPT = read("script.js");

const S = "sessions/ABC123";
const ME = "cme0000000000000";
const PEER = "cpeer00000000000";

/* A fake RTDB over a plain tree that records every location it is asked for. */
function fakeDb(tree) {
  const reads = [];
  const subs = [];
  const at = (p) => p.split("/").reduce((n, k) => (n && typeof n === "object" ? n[k] : undefined), tree);
  const snap = (p) => ({ val: () => { const v = at(p); return v === undefined ? null : v; } });
  return {
    reads, subs,
    ref(p) {
      return {
        once() { reads.push(p); return Promise.resolve(snap(p)); },
        on(ev, cb) { subs.push({ p, cb, live: true }); reads.push(p); cb(snap(p)); return cb; },
        off(ev, cb) { subs.forEach((s) => { if (s.p === p && s.cb === cb) s.live = false; }); },
      };
    },
  };
}

function room(n) {
  return {
    presence: { [ME]: { name: "Me" }, [PEER]: { name: "Peer" } },
    typing: { [ME]: true, [PEER]: true },
    answers: { sections: { 1: { e1: { cid: ME, text: "mine" + n }, e2: { cid: PEER, text: "theirs" } } } },
    sections: { 1: { revealed: { hx1: { by: "Me" } }, hypotheses: { h1: { cid: ME, text: "hyp" } } } },
    votes: { d1: { ballots: { [ME]: "a", [PEER]: "b" }, committed: "a" } },
    tests: { [ME]: { pre: { score: 50 } }, [PEER]: { pre: { score: 90 } } },
    survey: { [ME]: { responses: { q1: 3 } }, [PEER]: { responses: { q1: 1 } } },
    score: { auto: { ev1: { points: 10 * n } }, manual: { m1: { by: "Me", points: 5 } } },
    callForHelp: { by: "Me", at: 1 },
    teamName: "Team " + n,
    stage: 2,
    stageAt: 1000,
  };
}
const TREE = { sessions: { ABC123: { rooms: { room1: room(1), room2: room(2) } } } };

const roomNames = (n) => Array.from({ length: n }, (_, i) => "room" + (i + 1));

function assertNarrow(reads) {
  assert.ok(reads.length > 0, "the path must read something");
  for (const p of reads) {
    assert.ok(p.startsWith(S + "/rooms/"), "read outside the rooms tree: " + p);
    const rest = p.slice((S + "/rooms/").length).split("/");
    assert.ok(rest.length >= 2 && rest[1], "read of a whole room or of every room: " + p);
    assert.notStrictEqual(rest[1], "survey", "a participant path read the survey: " + p);
    if (rest[1] === "tests") assert.strictEqual(rest[2], ME, "tests read not keyed by own cid: " + p);
  }
}

test("data-rights: readOwnRoomData reads only per-room children, own cid where keyed", async () => {
  const db = fakeDb(TREE);
  const ctx = vm.createContext({
    db, roomNames, roomCount: 2, myRoom: "room1", clientId: ME,
    sPath: (p) => S + "/" + p, console,
  });
  vm.runInContext(read("data-rights.js"), ctx);
  const rooms = await vm.runInContext("readOwnRoomData()", ctx);

  assertNarrow(db.reads);
  const children = new Set(db.reads.map((p) => p.split("/").slice(4).join("/")));
  assert.deepStrictEqual([...children].sort(), [
    "answers", "callForHelp", "presence/" + ME, "score/manual", "tests/" + ME, "typing/" + ME, "votes",
  ]);

  // The same shape the downloadMyData() walk read off the whole-room snapshot,
  // minus every peer-keyed entry it never exported anyway.
  const r1 = JSON.parse(JSON.stringify(rooms.room1));
  assert.deepStrictEqual(r1.presence, { [ME]: { name: "Me" } });
  assert.deepStrictEqual(r1.typing, { [ME]: true });
  assert.deepStrictEqual(r1.tests, { [ME]: { pre: { score: 50 } } });
  assert.deepStrictEqual(r1.score, { manual: { m1: { by: "Me", points: 5 } } });
  assert.deepStrictEqual(r1.votes, TREE.sessions.ABC123.rooms.room1.votes);
  assert.deepStrictEqual(r1.answers, TREE.sessions.ABC123.rooms.room1.answers);
  assert.deepStrictEqual(r1.callForHelp, { by: "Me", at: 1 });
  assert.strictEqual(r1.survey, undefined);
  assert.ok(rooms.room2, "every room of the session is walked, not only the own room");
});

test("data-rights: a room with nothing in it is left out, as the whole-tree read left it out", async () => {
  const db = fakeDb(TREE);
  const ctx = vm.createContext({
    db, roomNames, roomCount: 3, myRoom: "room1", clientId: ME,
    sPath: (p) => S + "/" + p, console,
  });
  vm.runInContext(read("data-rights.js"), ctx);
  const rooms = await vm.runInContext("readOwnRoomData()", ctx);
  assert.deepStrictEqual(Object.keys(rooms).sort(), ["room1", "room2"]);
});

test("data-rights: downloadMyData walks readOwnRoomData(), not a rooms snapshot", () => {
  const src = read("data-rights.js");
  assert.match(src, /tasks\.push\(readOwnRoomData\(\)\.then\(rooms =>/);
});

test("takehome: readTakeawayRoom reads only the children the take-away uses", async () => {
  const db = fakeDb(TREE);
  const ctx = vm.createContext({
    db, myRoom: "room1", clientId: ME, sPath: (p) => S + "/" + p, console,
    window: {},
  });
  vm.runInContext(read("takehome.js"), ctx);
  const data = await vm.runInContext("readTakeawayRoom('room1')", ctx);

  assertNarrow(db.reads);
  assert.ok(db.reads.every((p) => p.startsWith(S + "/rooms/room1/")), "the take-away reads the own room only");
  const children = db.reads.map((p) => p.split("/")[4]).sort();
  assert.deepStrictEqual(children,
    ["answers", "moduleA", "moduleB", "score", "sections", "teamName", "votes"]);

  const want = TREE.sessions.ABC123.rooms.room1;
  const got = JSON.parse(JSON.stringify(data));
  for (const k of ["answers", "sections", "votes", "teamName", "score"]) {
    assert.deepStrictEqual(got[k], want[k], k + " reaches buildRoomTakeawayMarkdown unchanged");
  }
  assert.strictEqual(got.tests, undefined);
  assert.strictEqual(got.survey, undefined);
});

test("takehome: downloadMyRoomAnswers goes through readTakeawayRoom", () => {
  const src = read("takehome.js");
  assert.match(src, /function downloadMyRoomAnswers\(\) \{[\s\S]{0,120}readTakeawayRoom\(myRoom\)/);
});

/* Crude brace-matched extraction, as in tests/leaderboard-resilience.test.js. */
function fnSource(name) {
  const at = SCRIPT.indexOf("function " + name + "(");
  assert.ok(at >= 0, "function " + name + " must exist");
  let depth = 0, started = false;
  for (let i = at; i < SCRIPT.length; i++) {
    const c = SCRIPT[i];
    if (c === "{") { depth++; started = true; }
    else if (c === "}") { depth--; if (started && depth === 0) return SCRIPT.slice(at, i + 1); }
  }
  throw new Error("unterminated " + name);
}

function leaderboardCtx(myRoom) {
  const db = fakeDb(TREE);
  const ctx = vm.createContext({
    db, roomNames, roomCount: 2, myRoom, sPath: (p) => S + "/" + p, console,
    renders: 0, timers: [],
    setTimeout: (fn) => { ctx.timers.push(fn); return ctx.timers.length; },
  });
  vm.runInContext(
    "var allRooms = {}, lbSubs = [], lbTimer = 0;\n" +
    "function renderLeaderboard() { renders++; }\n" +
    ["watchLeaderboard", "unwatchLeaderboard", "lbSet"].map(fnSource).join("\n"), ctx);
  return { db, ctx };
}

test("leaderboard: per-room score and teamName, plus the own room's debrief fields", () => {
  const { db, ctx } = leaderboardCtx("room1");
  vm.runInContext("watchLeaderboard()", ctx);

  assertNarrow(db.reads);
  assert.deepStrictEqual(db.reads.map((p) => p.slice((S + "/rooms/").length)).sort(), [
    "room1/score", "room1/stage", "room1/stageAt", "room1/teamName", "room1/votes",
    "room2/score", "room2/teamName",
  ]);

  const all = JSON.parse(JSON.stringify(vm.runInContext("allRooms", ctx)));
  const want = TREE.sessions.ABC123.rooms;
  assert.deepStrictEqual(all.room2, { score: want.room2.score, teamName: "Team 2" });
  assert.deepStrictEqual(all.room1, {
    score: want.room1.score, teamName: "Team 1", votes: want.room1.votes, stage: 2, stageAt: 1000,
  });

  // The first values are painted once, not once per listener.
  assert.strictEqual(ctx.renders, 0);
  assert.strictEqual(ctx.timers.length, 1);
  ctx.timers[0]();
  assert.strictEqual(ctx.renders, 1);
});

test("leaderboard: teardown detaches exactly what it attached", () => {
  const { db, ctx } = leaderboardCtx("room2");
  vm.runInContext("watchLeaderboard()", ctx);
  assert.strictEqual(db.subs.filter((s) => s.live).length, 7);
  vm.runInContext("unwatchLeaderboard()", ctx);
  assert.strictEqual(db.subs.filter((s) => s.live).length, 0);
  assert.strictEqual(vm.runInContext("lbSubs.length", ctx), 0);
});

test("leaderboard: a value going away removes the field, and an empty room the entry", () => {
  const { ctx } = leaderboardCtx("room1");
  vm.runInContext("allRooms = { room3: { teamName: 'x' } }; lbSet('room3', 'teamName', null)", ctx);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(vm.runInContext("allRooms", ctx))), {});
});

test("leaderboard: a refused read is logged, painted and retried once", () => {
  const body = fnSource("watchLeaderboard");
  assert.match(body, /ref\.on\("value", cb, onErr\)/, "the subscription passes an error callback");
  assert.match(body, /setTimeout\([\s\S]{0,120}ref\.on\("value", cb, onErr\)/, "the retry passes it too");
  assert.match(body, /\[leaderboard\] read failed/);
  assert.match(body, /if \(!retried\)/);
});

test("leaderboard: startRoom watches, teardownRoom unwatches, a room-count change re-watches", () => {
  assert.match(fnSource("startRoom"), /if \(!isRoomAdmin\) watchLeaderboard\(\);/);
  assert.match(fnSource("teardownRoom"), /unwatchLeaderboard\(\);/);
  assert.match(SCRIPT, /if \(lbSubs\.length\) watchLeaderboard\(\);/);
});

/* Every participant-side file. The admin dashboard and the research exports
   (script-admin.js, admin-tools.js) read whole rooms on purpose: the session
   read they rely on stays with facilitators. */
const ADMIN_ONLY = new Set(["script-admin.js", "admin-tools.js"]);
const PARTICIPANT_FILES = fs.readdirSync(P)
  .filter((f) => f.endsWith(".js") && !f.endsWith(".min.js") && f !== "vfs_fonts.js" && !ADMIN_ONLY.has(f));

test("no participant-side file reads `rooms` or `rooms/<room>` whole", () => {
  const WHOLE = [
    /db\.ref\(\s*sPath\(\s*["']rooms["']\s*\)\s*\)/,
    /db\.ref\(\s*sPath\(\s*["']rooms\/["']\s*\+\s*[\w.]+\s*\)\s*\)/,
    /db\.ref\(\s*(?:base|roomBase)\s*\)/,
  ];
  const hits = [];
  for (const f of PARTICIPANT_FILES) {
    const src = read(f);
    for (const re of WHOLE) if (re.test(src)) hits.push(f + ": " + re);
  }
  assert.deepStrictEqual(hits, []);
});
