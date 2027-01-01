/* tests/messages-take-turns.test.js
 *
 * One toast for the whole page (shell v232). A result this student opened and
 * the reason of a locked-in vote keep it for 8 seconds; what waits behind them
 * follows in order. Runs the real toastInTurn() on a clock of its own. The
 * screens are in tests-e2e/emulator/vote-opens-after-result.spec.js.
 */
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");

const P = path.join(__dirname, "..", "docs", "Third_session", "PBL_platform");
const read = (f) => fs.readFileSync(path.join(P, f), "utf8").replace(/\r\n/g, "\n");
const SCRIPT = read("script.js");

function queue() {
  const from = SCRIPT.indexOf("let toastBusyUntil");
  const src = SCRIPT.slice(from, SCRIPT.indexOf("\n}\n", from) + 3);
  const clock = { now: 1000 }, timers = [], shown = [];
  const setTimeoutFake = (fn, ms) => timers.push({ fn, at: clock.now + ms, n: timers.length });
  const api = new Function("performance", "setTimeout",
    "let myRoom = 'Room 1';" + src +
    "return { toastInTurn, room: r => { myRoom = r; }, result: () => { resultUntil = toastBusyUntil = performance.now() + 8000; } };"
  )({ now: () => clock.now }, setTimeoutFake);
  const say = (text, hold) => api.toastInTurn(() => shown.push([text, clock.now - 1000]), hold);
  const run = (until) => {
    for (;;) {
      const due = timers.filter((t) => !t.done && t.at <= 1000 + until).sort((a, b) => a.at - b.at || a.n - b.n)[0];
      if (!due) break;
      clock.now = due.at; due.done = true; due.fn();
    }
    clock.now = 1000 + until;
  };
  return { ...api, say, run, shown };
}

test("with nothing on screen a message comes at once", () => {
  const q = queue();
  q.say("points"); q.say("news");
  assert.deepStrictEqual(q.shown, [["points", 0], ["news", 0]]);
});

test("the reason of a locked-in vote keeps the toast for 8 seconds", () => {
  const q = queue();
  q.say("reason", 8000); q.say("news"); q.run(20000);
  assert.deepStrictEqual(q.shown, [["reason", 0], ["news", 8000]]);
});

test("behind a result: in order, and the reason still gets its 8 seconds", () => {
  const q = queue();
  q.result();
  q.run(1000); q.say("points");
  q.run(2000); q.say("reason", 8000);
  q.run(3000); q.say("news");
  q.run(40000);
  assert.deepStrictEqual(q.shown, [["points", 8000], ["reason", 12000], ["news", 20000]]);
});

test("a result opened while messages wait goes first", () => {
  const q = queue();
  q.result(); q.say("points");
  q.run(5000); q.result();
  q.run(30000);
  assert.deepStrictEqual(q.shown, [["points", 13000]]);
});

test("what was waiting for another room is dropped", () => {
  const q = queue();
  q.result(); q.say("points"); q.room("Room 2"); q.run(30000);
  assert.deepStrictEqual(q.shown, []);
});

test("the room's celebrations may be missing: every call from script.js checks first", () => {
  // section-content.js is allowed to fail (ensureRoomStyles swallows it), and a
  // throw in the votes listener would stop the votes from being drawn.
  const content = read("section-content.js");
  for (const n of ["burst", "celebrateEvents", "penaltyToast", "announceDecision"]) {
    assert.ok(content.includes("root." + n + " = " + n + ";"), n + " is published");
    assert.ok(!SCRIPT.includes("function " + n + "("), n + " has one home");
  }
  for (const n of ["burst", "celebrateEvents", "announceDecision"]) {
    const calls = SCRIPT.split(n + "(").length - 1;
    assert.strictEqual(calls, 1, n + " is called from one place");
    const before = SCRIPT.slice(0, SCRIPT.indexOf(n + "("));
    assert.ok(before.slice(-400).includes("typeof " + n), n + " is checked before the call");
  }
});

test("points and penalties of a chat question wait for their turn too", () => {
  const src = read("modA-llm-init.js");
  const from = src.indexOf("  function _showScoreFeedback(");
  const fn = src.slice(from, src.indexOf("\n  }\n", from) + 5);
  const run = (win) => new Function("window", "_scoreLabel", "_renderScoreChip", "_t",
    fn + "return _showScoreFeedback;")(win, () => "label", () => {}, (_k, en) => en);
  const said = [], waiting = [];
  const turn = { score: { award: ["a"], penalty: ["p"] } };
  const family = () => ({ points: 3 });
  const toast = (msg) => said.push(msg);
  run({ toast, toastInTurn: (show) => waiting.push(show) })(turn, null, family);
  assert.deepStrictEqual(said, [], "nothing covers what is on screen");
  waiting.forEach((show) => show());
  assert.deepStrictEqual(said, ["+3 ✓ label", "−3 — label"]);
});
