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
function fnSource(name) { return fnSourceIn(SCRIPT, name); }
function fnSourceIn(SCRIPT, name) {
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

function leaderboardCtx(myRoom, opts) {
  const o = opts || {};
  const db = o.db || fakeDb(TREE);
  const ctx = vm.createContext({
    db, roomNames, roomCount: o.roomCount || 2, myRoom, sPath: (p) => S + "/" + p, console,
    renders: 0, timers: [], Object,
    setTimeout: (fn) => { ctx.timers.push(fn); return ctx.timers.length; },
  });
  vm.runInContext(
    "var allRooms = {}, lbSubs = [], lbTimer = 0;\n" +
    (o.render || "function renderLeaderboard() { renders++; }") + "\n" +
    ["watchLeaderboard", "unwatchLeaderboard", "lbSet"].map(fnSource).join("\n"), ctx);
  return { db, ctx };
}

/* A fake RTDB whose listeners fire only when told to: what a re-subscription
   looks like over the network, where the new listeners' first values arrive
   some time after .on(). */
function asyncDb(tree) {
  const subs = [];
  const at = (p) => p.split("/").reduce((n, k) => (n && typeof n === "object" ? n[k] : undefined), tree);
  return {
    subs,
    deliver() {
      subs.filter((x) => x.live && !x.fired).forEach((x) => {
        x.fired = true;
        const v = at(x.p);
        x.cb({ val: () => (v === undefined ? null : v) });
      });
    },
    ref(p) {
      return {
        on(ev, cb) { subs.push({ p, cb, live: true, fired: false }); return cb; },
        off(ev, cb) { subs.forEach((x) => { if (x.p === p && x.cb === cb) x.live = false; }); },
      };
    },
  };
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

test("leaderboard: a value going away removes the field; the watched room keeps its entry", () => {
  const { ctx } = leaderboardCtx("room1");
  vm.runInContext("allRooms = { room3: { teamName: 'x' } }; lbSet('room3', 'teamName', null)", ctx);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(vm.runInContext("allRooms", ctx))), { room3: {} });
});

/* Review of #507, point 3: every consumer of allRooms that filters on
   `allRooms[r] != null` (takehome.js _bookletTeamData) must still list a room
   of the session that has participants but no points and no team name yet,
   at 0, as the whole-rooms snapshot did (that room had presence, so it
   existed). The other consumers (renderLeaderboard, the score toasts' cohort
   total, renderStudentDebrief) read `allRooms[r] || {}` or the own room, which
   an empty entry satisfies the same way. */
test("leaderboard: every watched room has an entry, even with no score and no team name", () => {
  const tree = { sessions: { ABC123: { rooms: { room1: room(1), room2: { presence: { [PEER]: { name: "Peer" } } } } } } };
  const { ctx } = leaderboardCtx("room1", { db: fakeDb(tree) });
  vm.runInContext("watchLeaderboard()", ctx);
  const all = JSON.parse(JSON.stringify(vm.runInContext("allRooms", ctx)));
  assert.deepStrictEqual(all.room2, {}, "a room with only presence is listed, empty");

  const book = vm.createContext({ allRooms: all, roomNames, roomCount: 2, myRoom: "room1",
    roomScore: {}, teamName: "", scoreTotal: (d) => ((d && d.score && d.score.auto) ? 10 : 0),
    scoreEventMeta: () => null, window: {} });
  vm.runInContext(fnSourceIn(read("takehome.js"), "_bookletTeamData"), book);
  const cohort = vm.runInContext("_bookletTeamData().cohort", book);
  assert.strictEqual(cohort.length, 2, "both rooms of the session are in the booklet's cohort");
  assert.deepStrictEqual(JSON.parse(JSON.stringify(cohort.find((c) => c.label === "room2"))),
    { label: "room2", score: 0, you: false });
});

/* Review of #507, point 1: a facilitator may lower roomCount while students
   sit in a higher room (or a resume lands in one); the own room is watched
   anyway, so renderStudentDebrief() finds allRooms[myRoom] at session end. */
test("leaderboard: the own room is watched even when roomCount no longer names it", () => {
  const tree = { sessions: { ABC123: { rooms: { room1: room(1), room2: room(2) } } } };
  const { db, ctx } = leaderboardCtx("room2", { db: fakeDb(tree), roomCount: 1 });
  vm.runInContext("watchLeaderboard()", ctx);
  assert.ok(db.reads.includes(S + "/rooms/room2/votes"));
  const own = JSON.parse(JSON.stringify(vm.runInContext("allRooms.room2", ctx)));
  assert.deepStrictEqual(own.votes, tree.sessions.ABC123.rooms.room2.votes);
  assert.strictEqual(own.stage, 2);
  assert.strictEqual(own.stageAt, 1000);
});

/* Review of #507, point 5: a roomCount change re-watches. Resetting allRooms
   first painted every room at 0 until the new listeners delivered, and the
   returning values then pulsed as gains. The stand-in renderLeaderboard below
   applies the real board's bump rule (a row pulses when its total went up
   since the last paint). */
test("leaderboard: re-watching keeps the previous values, so no row pulses as a gain", () => {
  const tree = { sessions: { ABC123: { rooms: { room1: room(1), room2: room(2) } } } };
  const db = asyncDb(tree);
  const render = "var prev = null, bumped = [];\n" +
    "function renderLeaderboard() { renders++; const now = {};\n" +
    "  roomNames(roomCount).forEach(r => { const s = (allRooms[r] || {}).score; now[r] = s && s.auto ? Object.keys(s.auto).length : 0; });\n" +
    "  if (prev) Object.keys(now).forEach(r => { if (prev[r] != null && now[r] > prev[r]) bumped.push(r); });\n" +
    "  prev = now; }";
  const { ctx } = leaderboardCtx("room1", { db, render });
  vm.runInContext("watchLeaderboard()", ctx);
  db.deliver();
  vm.runInContext("renderLeaderboard()", ctx);           // the board as it stands
  vm.runInContext("watchLeaderboard()", ctx);             // roomCount changed: re-watch
  vm.runInContext("renderLeaderboard()", ctx);           // a paint before the new values land
  db.deliver();
  vm.runInContext("renderLeaderboard()", ctx);
  assert.deepStrictEqual(Array.from(vm.runInContext("bumped", ctx)), [], "no row pulsed");
  assert.strictEqual(db.subs.filter((x) => x.live).length, 7, "the first listeners were detached");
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

/* Review of #507, point 4: roomSlotBuckets() (script.js) falls back to
   rooms/<r>/<LEGACY_SLOT_KEY[type]> for a slot's revealed/hypotheses state,
   and for a branched slot that key is `moduleBranched`. readTakeawayRoom()
   does not read rooms/<r>/moduleBranched, deliberately: NOTHING CAN WRITE IT.
   The rules declare no `moduleBranched` child under rooms/$roomId and grant no
   write above it, so every client write there is refused (the only
   `moduleBranched` the client writes is answers/moduleBranched, which the
   take-away reads with `answers`; branched-render.js's "moduleBranched" is an
   answers bucket key, routed to answers/sections/<slot>). The owner-bypass
   ops scripts write nothing under a room. So the fallback always reads
   undefined, and leaving the child out changes nothing.
   Pinned: the day the rules declare a writable rooms/$roomId/moduleBranched,
   or a client path addresses one, this fails until it joins the read list. */
test("takehome: rooms/<r>/moduleBranched has no writer, so the take-away need not read it", () => {
  const RULES = JSON.parse(read("database.rules.json")).rules;
  const rooms = [RULES.sessions.$sessionId.rooms.$roomId, RULES.orgs.$orgSlug.sessions.$sessionId.rooms.$roomId];
  const list = vm.runInContext(read("takehome.js").match(/const TAKEAWAY_CHILDREN = (\[[^\]]*\]);/)[1], vm.createContext({}));
  for (const r of rooms) {
    if (r.moduleBranched) assert.ok(list.includes("moduleBranched"), "rooms/$roomId/moduleBranched is declared: read it");
    assert.strictEqual(r[".write"], undefined, "a write grant on the room would cover moduleBranched");
  }
  for (const f of PARTICIPANT_FILES.concat([...ADMIN_ONLY])) {
    assert.doesNotMatch(read(f), /["'`/]moduleBranched\/(?:revealed|hypotheses|phase|triage|roleAssign)|\+\s*["']\/moduleBranched["']/,
      f + " addresses rooms/<r>/moduleBranched: add it to TAKEAWAY_CHILDREN");
  }
});
