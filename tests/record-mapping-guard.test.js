/* tests/record-mapping-guard.test.js
 *
 * Review of #508, finding 1. Under the narrowed rules a participant's own
 * rooms/<r>/tests/<cid> and rooms/<r>/survey/<cid> are READABLE only once
 * clientMapping/<cid> == auth.uid, while the sibling WRITE rules still accept a
 * write when no mapping exists. claimClientMapping() is best-effort (its
 * failure is logged and the join goes on), so a participant could end up able
 * to write but not read. The startedAt writes (_saveTestStart,
 * _saveSurveyStart) and the skips (_saveTestSkipped, _saveSurveySkipped) are
 * TRANSACTIONS, which need the read: refused, swallowed, and every later
 * answer then failed validation (no startedAt). A whole test lost, silently.
 *
 * The client therefore:
 *   - checks the mapping before a test or survey card offers Start/Skip, and
 *     claims it again if it is missing (ensureOwnMapping(3): three more claims,
 *     600 ms apart, then gives up);
 *   - if it still is not this account's, shows an in-card notice
 *     (recordBlocked(): role="alert", a Try again button) and no Start/Skip;
 *   - no longer swallows a refused start or skip: the same notice, and the
 *     question runner is taken away.
 * LOCAL mode has no rules and skips the check. The device-level rendering is
 * tests-e2e/record-blocked-notice.spec.js; the rule dependency itself is pinned
 * by the emulator spec on #508.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const SCRIPT = fs.readFileSync(path.join(__dirname, "..", "docs", "Third_session",
  "PBL_platform", "script.js"), "utf8");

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

/* ensureOwnMapping in a sandbox: `bindOnClaim` = the claim that lands. */
function guard({ mode = "shared", mapped = null, bindOnClaim = null, uid = "u1" } = {}) {
  let value = mapped, claims = 0, reads = 0;
  const sandbox = {
    MODE: mode, currentUser: uid ? { uid } : null, sessionNum: "abc123", clientId: "c1",
    sPath: (p) => "sessions/abc123/" + p,
    db: { ref: () => ({ once: () => { reads++; return Promise.resolve({ val: () => value }); } }) },
    claimClientMapping: () => { claims++; if (bindOnClaim && claims >= bindOnClaim) value = uid; return Promise.resolve(); },
    setTimeout: (fn) => fn(),
  };
  vm.createContext(sandbox);
  vm.runInContext(fnSource("ensureOwnMapping"), sandbox);
  return vm.runInContext("ensureOwnMapping(3)", sandbox).then((ok) => ({ ok, claims, reads }));
}

test("a mapping already this account's: true, nothing claimed", async () => {
  assert.deepStrictEqual(await guard({ mapped: "u1" }), { ok: true, claims: 0, reads: 1 });
});

test("a missing mapping is claimed again, and true once the claim lands", async () => {
  assert.deepStrictEqual(await guard({ bindOnClaim: 2 }), { ok: true, claims: 2, reads: 3 });
});

test("a mapping that never lands: false after three more claims (bounded)", async () => {
  assert.deepStrictEqual(await guard({}), { ok: false, claims: 3, reads: 4 });
});

test("a mapping held by another account is not ours: false", async () => {
  assert.strictEqual((await guard({ mapped: "someone-else" })).ok, false);
});

test("LOCAL mode (no rules): true without a read", async () => {
  assert.deepStrictEqual(await guard({ mode: "local" }), { ok: true, claims: 0, reads: 0 });
});

test("the test card and the survey card check the mapping before offering Start/Skip", () => {
  for (const name of ["_renderTestCard", "renderSurvey"]) {
    const body = fnSource(name);
    assert.match(body, /ensureOwnMapping\(3\)\.then\(ok => ok \? _load(Test|Survey)Status\([^)]*\) : Promise\.reject\(blocked\(\)\)\)/,
      name + " must check the mapping first and block when it is not there");
    assert.match(body, /recordBlocked\(card\);/, name + " clears the notice once the record is reachable");
  }
});

test("a refused start or skip is surfaced, not swallowed", () => {
  const t = fnSource("_renderTestCard");
  assert.match(t, /_saveTestStart\(which\)\.then\(ok => ok \|\| blocked\(\)\)/);
  assert.match(t, /_saveTestSkipped\(which\)\.then\(ok => ok \|\| blocked\(\)\)/);
  const s = fnSource("renderSurvey");
  assert.match(s, /_saveSurveyStart\(\)\.then\(ok => ok \|\| blocked\(\)\)/);
  assert.match(s, /_saveSurveySkipped\(\)\.then\(ok => ok \|\| blocked\(\)\)/);
});

test("the notice is announced and offers a retry; without a retry it is cleared", () => {
  const body = fnSource("recordBlocked");
  assert.match(body, /setAttribute\("role", "alert"\)/);
  assert.match(body, /"Try again"/);
  assert.match(body, /if \(!card \|\| !retry\) return;/);
});
