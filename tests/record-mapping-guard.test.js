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
  return vm.runInContext("ensureOwnMapping(3)", sandbox).then((st) => ({ ok: st, claims, reads }));
}

test("a mapping already this account's: true, nothing claimed", async () => {
  assert.deepStrictEqual(await guard({ mapped: "u1" }), { ok: "ok", claims: 0, reads: 1 });
});

test("a missing mapping is claimed again, and true once the claim lands", async () => {
  assert.deepStrictEqual(await guard({ bindOnClaim: 2 }), { ok: "ok", claims: 2, reads: 3 });
});

test("a mapping that never lands: \"missing\" after three more claims (bounded)", async () => {
  assert.deepStrictEqual(await guard({}), { ok: "missing", claims: 3, reads: 4 });
});

/* Review round 2, finding 4: a mapping held by ANOTHER account is not a
   connection problem and no claim can change it (the binding is write-once).
   No retry loop; the card says to reload and join again, and its button
   drops the tab's id so the rejoin binds a fresh one. */
test("a mapping held by another account: \"taken\" at once, nothing claimed", async () => {
  assert.deepStrictEqual(await guard({ mapped: "someone-else" }), { ok: "taken", claims: 0, reads: 1 });
});

test("the \"taken\" notice says to reload and rejoin, and its button starts a fresh tab id", () => {
  const body = fnSource("recordBlocked");
  assert.match(body, /const taken = why === "taken";/);
  assert.match(body, /Reload the page and join the session again\./);
  assert.match(body, /"Reload and join again"/);
  assert.match(body, /sessionStorage\.removeItem\("canamed_client"\)[\s\S]{0,40}location\.reload\(\)/);
  assert.match(body, /if \(!taken\) return retry\(\);/, "the connection case keeps its retry");
});

test("LOCAL mode (no rules): true without a read", async () => {
  assert.deepStrictEqual(await guard({ mode: "local" }), { ok: "ok", claims: 0, reads: 0 });
});

test("the test card and the survey card check the mapping before offering Start/Skip", () => {
  for (const name of ["_renderTestCard", "renderSurvey"]) {
    const body = fnSource(name);
    assert.match(body, /ensureOwnMapping\(3\)\.then\(st => st === "ok" \? _load(Test|Survey)Status\([^)]*\) : Promise\.reject\(blocked\(st\)\)\)/,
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

/* Review of #508, round 2, finding 6: a pool row is writable only under this
   tab's own clientMapping. A refused row write used to be re-asserted by the
   pool listener's safety net, and every refusal reverts the row locally and
   fires that listener again: a write loop. writeOwnPoolRow() checks the
   binding once (ensureOwnMapping), retries the row if the binding lands, and
   otherwise stops and says so on the waiting screen; the listener re-asserts
   only when no write is in flight or refused. */
function poolSandbox({ firstSetFails = true, mapping = "missing" } = {}) {
  const calls = { sets: 0, blocked: [] };
  const sandbox = {
    refMyPool: { set: () => { calls.sets++; return calls.sets === 1 && firstSetFails ? Promise.reject(new Error("denied")) : Promise.resolve(); } },
    poolRow: (room) => ({ room }),
    el: (id) => ({ id }),
    ensureOwnMapping: () => Promise.resolve(mapping),
    recordBlocked: (card, retry, why) => calls.blocked.push({ card: card && card.id, retry: typeof retry, why }),
  };
  vm.createContext(sandbox);
  vm.runInContext("var poolRowState = '';\n" + fnSource("writeOwnPoolRow"), sandbox);
  return { sandbox, calls };
}

test("pool row: written at once when the binding is there", async () => {
  const { sandbox, calls } = poolSandbox({ firstSetFails: false });
  await vm.runInContext("writeOwnPoolRow(null)", sandbox);
  assert.strictEqual(calls.sets, 1);
  assert.strictEqual(vm.runInContext("poolRowState", sandbox), "");
  assert.deepStrictEqual(calls.blocked, [{ card: "waiting", retry: "undefined", why: undefined }], "any notice is cleared");
});

test("pool row: refused, then the binding lands: written on the second try", async () => {
  const { sandbox, calls } = poolSandbox({ mapping: "ok" });
  await vm.runInContext("writeOwnPoolRow('Room 1')", sandbox);
  assert.strictEqual(calls.sets, 2);
  assert.strictEqual(vm.runInContext("poolRowState", sandbox), "");
});

test("pool row: refused and no binding: stops, and the waiting screen says so", async () => {
  for (const [mapping, why] of [["missing", ""], ["taken", "taken"]]) {
    const { sandbox, calls } = poolSandbox({ mapping });
    await vm.runInContext("writeOwnPoolRow(null)", sandbox);
    assert.strictEqual(calls.sets, 1, "no second write without a binding");
    assert.strictEqual(vm.runInContext("poolRowState", sandbox), "refused");
    assert.deepStrictEqual(calls.blocked, [{ card: "waiting", retry: "function", why }]);
  }
});

test("pool row: the listener's safety net does not re-assert while a write is in flight or refused", () => {
  assert.match(SCRIPT, /if \(!mine && joined\) \{[\s\S]{0,120}if \(!poolRowState\) writeOwnPoolRow\(myRoom \|\| null\);/);
  assert.doesNotMatch(SCRIPT, /refMyPool\.set\(poolRow\(myRoom \|\| null\)\)/);
});
