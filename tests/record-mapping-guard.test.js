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
 *
 * Since the review of #508's merged head the WRITE rules need the writer's own
 * mapping too (tests/round3-clientmapping.test.js): the check above is then
 * what keeps a participant from answering into a refusal.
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
  // the last read asks whether the id has a waiting-list row (it has none here)
  assert.deepStrictEqual(await guard({}), { ok: "missing", claims: 3, reads: 5 });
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
  assert.match(body, /const taken = why === "taken" \|\| why === "rowed";/);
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
function poolSandbox({ firstSetFails = true, mapping = "missing", inRoom = false } = {}) {
  const calls = { sets: 0, blocked: [], consentRetries: 0 };
  const sandbox = {
    retryConsentRecord: () => { calls.consentRetries++; },
    refMyPool: { set: () => { calls.sets++; return calls.sets === 1 && firstSetFails ? Promise.reject(new Error("denied")) : Promise.resolve(); } },
    poolRow: (room) => ({ room }),
    el: (id) => ({ id, classList: { contains: (c) => c === "hidden" && id === "app" && !inRoom } }),
    ensureOwnMapping: () => Promise.resolve(mapping),
    recordBlocked: (card, retry, why, atTop) => calls.blocked.push({ card: card && card.id, retry: typeof retry, why, atTop }),
  };
  vm.createContext(sandbox);
  vm.runInContext("var poolRowState = '', poolJoin = 0;\n" +
    ["resetPoolRowState", "screenOnView", "writeOwnPoolRow"].map(fnSource).join("\n"), sandbox);
  return { sandbox, calls };
}

test("pool row: written at once when the binding is there", async () => {
  const { sandbox, calls } = poolSandbox({ firstSetFails: false });
  await vm.runInContext("writeOwnPoolRow(null)", sandbox);
  assert.strictEqual(calls.sets, 1);
  assert.strictEqual(vm.runInContext("poolRowState", sandbox), "");
  assert.deepStrictEqual(calls.blocked, [{ card: "waiting", retry: "undefined", why: undefined, atTop: undefined }], "any notice is cleared");
  /* A row that landed shows the id is this account's: an unsaved consent
     record is written again then (tests/consent-record.test.js). */
  assert.strictEqual(calls.consentRetries, 1);
});

test("pool row: refused, then the binding lands: written on the second try", async () => {
  const { sandbox, calls } = poolSandbox({ mapping: "ok" });
  await vm.runInContext("writeOwnPoolRow('Room 1')", sandbox);
  assert.strictEqual(calls.sets, 2);
  assert.strictEqual(vm.runInContext("poolRowState", sandbox), "");
});

test("pool row: refused and no binding: stops, and the screen on view says so, at its top", async () => {
  for (const [mapping, why] of [["missing", ""], ["taken", "taken"]]) {
    const { sandbox, calls } = poolSandbox({ mapping });
    await vm.runInContext("writeOwnPoolRow(null)", sandbox);
    assert.strictEqual(calls.sets, 1, "no second write without a binding");
    assert.strictEqual(vm.runInContext("poolRowState", sandbox), "refused");
    assert.deepStrictEqual(calls.blocked, [{ card: "waiting", retry: "function", why, atTop: true }]);
    assert.strictEqual(calls.consentRetries, 0, "no consent retry without a row that landed");
  }
});

/* Review round 3, finding 1: in a room the waiting screen is hidden, so the
   notice goes to the room (#app). */
test("pool row: refused while in a room: the notice is put in the room", async () => {
  const { sandbox, calls } = poolSandbox({ inRoom: true });
  await vm.runInContext("writeOwnPoolRow(null)", sandbox);
  assert.deepStrictEqual(calls.blocked, [{ card: "app", retry: "function", why: "", atTop: true }]);
});

/* Review round 3, finding 2: the state belongs to one join. A write from
   before Leave or a rejoin that is refused late must not mark the next join. */
test("pool row: a stale write from an earlier join cannot mark the next one refused", async () => {
  let rejectFirst;
  const calls = { blocked: [] };
  const sandbox = {
    refMyPool: { set: (() => { let n = 0; return () => (++n === 1 ? new Promise((_, rej) => { rejectFirst = rej; }) : Promise.resolve()); })() },
    poolRow: (room) => ({ room }),
    el: (id) => ({ id, classList: { contains: () => true } }),
    ensureOwnMapping: () => Promise.resolve("missing"),
    recordBlocked: (card, retry) => calls.blocked.push(typeof retry),
    retryConsentRecord: () => {},
  };
  vm.createContext(sandbox);
  vm.runInContext("var poolRowState = '', poolJoin = 0;\n" +
    ["resetPoolRowState", "screenOnView", "writeOwnPoolRow"].map(fnSource).join("\n"), sandbox);
  vm.runInContext("resetPoolRowState()", sandbox);
  const stale = vm.runInContext("writeOwnPoolRow(null)", sandbox);    // join 1, pending
  vm.runInContext("resetPoolRowState()", sandbox);                     // Leave / rejoin
  await vm.runInContext("writeOwnPoolRow(null)", sandbox);             // join 2 succeeds
  assert.strictEqual(vm.runInContext("poolRowState", sandbox), "");
  rejectFirst(new Error("denied"));                                    // join 1 refused, late
  await stale;
  assert.strictEqual(vm.runInContext("poolRowState", sandbox), "", "the new join is not marked refused");
  assert.deepStrictEqual(calls.blocked, ["undefined"], "only join 2's clear; no notice from the stale write");
});

test("pool row: the state is reset on each join and on Leave", () => {
  const wire = fnSource("_joinParticipantWireUp");
  assert.match(wire, /resetPoolRowState\(\);\s*consentAutoTries = 0;\s*writeOwnPoolRow\(resumeRoom\);/);
  assert.match(SCRIPT, /if \(refMyPool\) refMyPool\.remove\(\);\s*resetPoolRowState\(\);/);
});

/* Review round 3, finding 6: a participant whose tab id already has a
   waiting-list row but no binding (an older shell's join whose binding failed)
   can never bind that id; the claim takes a fresh id and the join goes on. */
test("claim (join path): refused because the id already has an unbound row: a fresh id is taken and bound", async () => {
  const sets = [];
  let minted = 0;
  const sandbox = {
    db: { ref: (p) => ({
      once: () => Promise.resolve({ val: () => (p.includes("/pool/cLEGACY") ? { name: "Aiko" } : null),
        exists: () => p.includes("/pool/cLEGACY") }),
      set: (v) => { sets.push(p); return p.includes("clientMapping/cLEGACY") ? Promise.reject(Object.assign(new Error("d"), { code: "PERMISSION_DENIED" })) : Promise.resolve(); },
    }) },
    currentUser: { uid: "u1" }, sessionNum: "abc123", clientId: "cLEGACY",
    sPath: (p) => "sessions/abc123/" + p,
    mintClientId: () => "cFRESH" + (++minted),
    console: { warn() {} },
  };
  vm.createContext(sandbox);
  vm.runInContext(fnSource("claimClientMapping"), sandbox);
  await vm.runInContext("claimClientMapping(0, true)", sandbox);
  assert.strictEqual(vm.runInContext("clientId", sandbox), "cFRESH1");
  assert.deepStrictEqual(sets, ["sessions/abc123/clientMapping/cLEGACY", "sessions/abc123/clientMapping/cFRESH1"]);
});

/* Review of #508 after the merge with main. The ops script LOCKS such an id
   (its mapping then EXISTS, with a reserved value no uid can equal), and the
   join read "a mapping that is not mine" and kept the id: the waiting-list
   write was refused and the participant was told the page is linked to
   another sign-in. On the join path a locked id is swapped like a rowed one;
   anywhere else, and for an id bound to a real account, nothing changes. */
function claimWith(mappingOf, args) {
  const sets = [];
  let minted = 0;
  const sandbox = {
    db: { ref: (p) => ({
      once: () => {
        const v = Object.prototype.hasOwnProperty.call(mappingOf, p) ? mappingOf[p] : null;
        return Promise.resolve({ val: () => v, exists: () => v !== null });
      },
      set: (v) => { sets.push(p); return Promise.resolve(); },
    }) },
    currentUser: { uid: "u1" }, sessionNum: "abc123", clientId: "cOLD",
    sPath: (p) => "sessions/abc123/" + p,
    mintClientId: () => "cFRESH" + (++minted),
    console: { warn() {} },
  };
  vm.createContext(sandbox);
  vm.runInContext(fnSource("claimClientMapping"), sandbox);
  return vm.runInContext("claimClientMapping(" + args + ")", sandbox)
    .then(() => ({ clientId: vm.runInContext("clientId", sandbox), sets }));
}
const { LOCKED_CLIENT_MAPPING } = require("../scripts/lib/locked-mapping");
const OLD = "sessions/abc123/clientMapping/cOLD";

test("claim (join path): a LOCKED id is replaced by a fresh one, bound at once", async () => {
  assert.ok(LOCKED_CLIENT_MAPPING.length > 128, "the client tells a lock by its length: longer than any uid");
  const r = await claimWith({ [OLD]: LOCKED_CLIENT_MAPPING }, "0, true");
  assert.strictEqual(r.clientId, "cFRESH1");
  assert.deepStrictEqual(r.sets, ["sessions/abc123/clientMapping/cFRESH1"], "the locked mapping is never written to");
});

test("claim: a locked id is kept off the join path, and an id bound to an account is kept on it", async () => {
  /* ensureOwnMapping()'s re-claim, mid-session: the id never changes there. */
  const mid = await claimWith({ [OLD]: LOCKED_CLIENT_MAPPING }, "");
  assert.strictEqual(mid.clientId, "cOLD");
  assert.deepStrictEqual(mid.sets, []);
  /* Somebody else's account (128 characters is still a uid), and one's own. */
  for (const owner of ["uOTHER", "x".repeat(128), "u1"]) {
    const r = await claimWith({ [OLD]: owner }, "0, true");
    assert.strictEqual(r.clientId, "cOLD", owner.slice(0, 8));
    assert.deepStrictEqual(r.sets, []);
  }
});

test("claim: refused with no row for the id: the id is kept (closed session, a race)", async () => {
  const sandbox = {
    db: { ref: (p) => ({
      once: () => Promise.resolve({ val: () => null, exists: () => false }),
      set: () => Promise.reject(Object.assign(new Error("d"), { code: "PERMISSION_DENIED" })),
    }) },
    currentUser: { uid: "u1" }, sessionNum: "abc123", clientId: "cKEEP",
    sPath: (p) => "sessions/abc123/" + p, mintClientId: () => "cNEW", console: { warn() {} },
  };
  vm.createContext(sandbox);
  vm.runInContext(fnSource("claimClientMapping"), sandbox);
  await vm.runInContext("claimClientMapping()", sandbox);
  assert.strictEqual(vm.runInContext("clientId", sandbox), "cKEEP");
});

test("pool row: the listener's safety net does not re-assert while a write is in flight or refused", () => {
  assert.match(SCRIPT, /if \(!mine && joined\) \{[\s\S]{0,120}if \(!poolRowState\) writeOwnPoolRow\(myRoom \|\| null\);/);
  assert.doesNotMatch(SCRIPT, /refMyPool\.set\(poolRow\(myRoom \|\| null\)\)/);
});

/* Review round 4, finding 1 (MUST FIX). The fresh-id swap is for the join
   path only. From ensureOwnMapping() (the test card, the survey card, the
   waiting-list write) the participant is already wired: refs, the pool row,
   records under the id. Changing the id there orphaned the pre-test and lost
   the pre/post linkage. There the id never changes; the state is "rowed" and
   the card says to reload and join again. */
function rowedSandbox() {
  let minted = 0;
  const sandbox = {
    MODE: "shared", db: { ref: (p) => ({
      once: () => Promise.resolve({ val: () => (p.includes("/pool/cOLD") ? { name: "Aiko" } : null),
        exists: () => p.includes("/pool/cOLD") }),
      set: () => Promise.reject(Object.assign(new Error("d"), { code: "PERMISSION_DENIED" })),
    }) },
    currentUser: { uid: "u1" }, sessionNum: "abc123", clientId: "cOLD",
    sPath: (p) => "sessions/abc123/" + p,
    mintClientId: () => "cNEW" + (++minted), console: { warn() {} },
    setTimeout: (fn) => fn(),
  };
  vm.createContext(sandbox);
  vm.runInContext(fnSource("claimClientMapping") + "\n" + fnSource("ensureOwnMapping"), sandbox);
  return { sandbox, minted: () => minted };
}

test("ensureOwnMapping never changes the tab's id; an unbound id with a row is \"rowed\"", async () => {
  const { sandbox, minted } = rowedSandbox();
  const st = await vm.runInContext("ensureOwnMapping(3)", sandbox);
  assert.strictEqual(st, "rowed");
  assert.strictEqual(vm.runInContext("clientId", sandbox), "cOLD", "the id is unchanged");
  assert.strictEqual(minted(), 0, "no fresh id was minted");
});

test("claim outside the join path: refused with a row, the id is kept", async () => {
  const { sandbox, minted } = rowedSandbox();
  await vm.runInContext("claimClientMapping()", sandbox);
  assert.strictEqual(vm.runInContext("clientId", sandbox), "cOLD");
  assert.strictEqual(minted(), 0);
});

test("only the join chain asks for the swap, before the wire-up builds a ref", () => {
  const at = SCRIPT.indexOf("function _joinParticipantAfterAuth(");
  const join = SCRIPT.slice(at, SCRIPT.indexOf("\n}\n", at));
  assert.ok(join.indexOf("claimClientMapping(0, true)") > 0 &&
    join.indexOf("claimClientMapping(0, true)") < join.indexOf("_joinParticipantWireUp()"));
  assert.strictEqual(SCRIPT.split("claimClientMapping(0, true)").length - 1, 1, "no other caller passes `joining`");
  assert.match(fnSource("ensureOwnMapping"), /claimClientMapping\(\)\.then/, "ensureOwnMapping claims without `joining`");
});

test("\"rowed\" gets the reload-and-join-again notice", () => {
  const body = fnSource("recordBlocked");
  assert.match(body, /const taken = why === "taken" \|\| why === "rowed";/);
  assert.match(body, /could not be linked to you/);
  assert.match(fnSource("writeOwnPoolRow"), /st === "taken" \|\| st === "rowed" \? st : ""/);
});

/* Second review of #508's merged head. Mid-session the id never changes, so a
   locked id still ends in the notice; but it is nobody's sign-in, and the
   notice must not say the page is linked to another one. */
test("ensureOwnMapping: a LOCKED id is 'rowed' (could not be linked to you), another account's is 'taken'", async () => {
  const locked = await guard({ mapped: LOCKED_CLIENT_MAPPING });
  assert.strictEqual(locked.ok, "rowed");
  assert.strictEqual(locked.claims, 0, "nothing to claim again: the mapping exists");
  assert.strictEqual((await guard({ mapped: "uOTHER" })).ok, "taken");
  assert.strictEqual((await guard({ mapped: "x".repeat(128) })).ok, "taken", "128 characters is still a uid");
  assert.strictEqual((await guard({ mapped: "u1" })).ok, "ok");
  assert.match(fnSource("recordBlocked"), /why === "rowed"\s*\? "This page could not be linked to you/);
});
