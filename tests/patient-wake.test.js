/* tests/patient-wake.test.js
 *
 * The AI patient's first answer took 17-21 s (shell v234). Measured on
 * 2027-01-02: of a relay left alone for 25 minutes, the first EMPTY request was
 * answered after 18.3 s and the next after 2.5 s. The host closes the relay after
 * 15 minutes without a request, and its extra copies after 30 s; one copy answers
 * one question at a time. So the pages call it, with nothing in the call:
 *   - the facilitator's, while the session is open;
 *   - a student's, once they have accepted the chat's notice and not before.
 */
"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const DIR = path.join(__dirname, "..", "docs", "Third_session", "PBL_platform");
const read = (f) => fs.readFileSync(path.join(DIR, f), "utf8").replace(/\r\n/g, "\n");
const ADMIN = read("script-admin.js");
const INIT = read("modA-llm-init.js");
const URL_ = "https://relay.example";

function fnSource(src, name, indent) {
  const at = src.indexOf(indent + "function " + name + "(");
  assert.ok(at >= 0, "function " + name + " must exist");
  return src.slice(at, src.indexOf("\n" + indent + "}", at) + indent.length + 2);
}

/* The student page's call: `_wakeRelay = function () { … };` */
function wakeSource() {
  const m = /_wakeRelay = (function \(\) \{[\s\S]*?\n      \});/.exec(INIT);
  assert.ok(m, "_wakeRelay must be set");
  return m[1];
}

/* One beat of the facilitator's page. */
function beat({ mode = "shared", proxy = { url: URL_ }, closed = false, started = true, roomCount = 3, openFor = 0 } = {}) {
  const calls = [];
  const env = {
    MODE: mode, started, roomCount,
    window: { CANAMED_LLM_PROXY: proxy, CANAMED_SESSION_CLOSED: closed },
    fetch: (url, opts) => { calls.push([url, opts]); return Promise.reject(new Error("offline")); },
  };
  const hours = /const PATIENT_WAKE_HOURS = (\d+);/.exec(ADMIN);
  assert.ok(hours, "the limit is a constant");
  // eslint-disable-next-line no-new-func
  new Function(...Object.keys(env), `const PATIENT_WAKE_HOURS = ${hours[1]};
    ${fnSource(ADMIN, "wakePatient", "")} wakePatient(Date.now() - ${openFor} * 3600000);`)(...Object.values(env));
  return calls;
}

test("the facilitator's page keeps one copy of the relay awake per room, with an empty call", async () => {
  const calls = beat();
  assert.strictEqual(calls.length, 3);
  calls.forEach((c) => assert.deepStrictEqual(c, [URL_, { method: "OPTIONS" }], "no body, no sign-in, no session"));
  assert.strictEqual(beat({ started: false }).length, 1, "before the start, one is enough to be awake");
  assert.strictEqual(beat({ roomCount: 20 }).length, 6, "never more than six at once");
  await new Promise((r) => setImmediate(r));   // an unreachable relay is no unhandled rejection
});

test("no call in test mode, without a relay, after the end, or from a page left open", () => {
  assert.deepStrictEqual(beat({ mode: "local" }), []);
  assert.deepStrictEqual(beat({ proxy: null }), []);
  assert.deepStrictEqual(beat({ closed: true }), []);
  assert.deepStrictEqual(beat({ openFor: 24 }), []);
});

test("the dashboard starts the calls when it opens, more often than copies close", () => {
  const start = fnSource(ADMIN, "startAdmin", "");
  const every = /wakePatient\(opened\);\s*clearInterval\(patientWakeTimer\);\s*patientWakeTimer = setInterval\(\(\) => wakePatient\(opened\), (\d+)\)/.exec(start);
  assert.ok(every, "at once, then again and again");
  assert.ok(Number(every[1]) < 30000, "the host closes an unused copy after 30 s");
});

test("a student's page calls only once the chat's notice is accepted", () => {
  const run = (accepted) => {
    const calls = [];
    // eslint-disable-next-line no-new-func
    const wake = new Function("localStorage", "fetch", "proxyUrl",
      fnSource(INIT, "_hasConsent", "  ") + "\nreturn " + wakeSource() + ";")(
      { getItem: () => (accepted ? "1" : null) },
      (...a) => { calls.push(a); return Promise.reject(new Error("offline")); }, URL_);
    wake();
    return calls;
  };
  assert.deepStrictEqual(run(false), []);
  assert.deepStrictEqual(run(true), [[URL_, { method: "OPTIONS" }]]);
  assert.match(INIT, /_wakeRelay\(\);\s*if \(consentBtnEl\) consentBtnEl\.addEventListener\("click", _wakeRelay\);/);
});

test("leaving a room takes back every listener put on the accept button", () => {
  /* The chat panel outlives the room: a listener left on it made a student moved
     twice send one call per room with a single click. */
  const body = fnSource(INIT, "init", "  ");
  const destroy = fnSource(INIT, "destroy", "    ");
  const added = [...body.matchAll(/consentBtnEl\.addEventListener\("click", (\w+)\)/g)].map((m) => m[1]);
  assert.deepStrictEqual(added, ["_onConsentClick", "_wakeRelay"]);
  added.forEach((name) =>
    assert.ok(destroy.includes(`consentBtnEl.removeEventListener("click", ${name})`), name + " is left behind"));
});
