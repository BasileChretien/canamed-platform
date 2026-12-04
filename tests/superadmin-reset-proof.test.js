/* tests/superadmin-reset-proof.test.js
 *
 * A super-admin who resets a session's password with its recovery code
 * (joinSuperAdmin(), script.js) now also writes the password PROOF,
 * adminSecrets/<code>/proof/<uid> = the new hash, before entering the
 * dashboard: the same record verifyAdminPassword() writes for a facilitator who
 * types the password.
 *
 * Why. The rules know a facilitator by `creatorUid == auth.uid` or by that
 * proof. The reset wrote the new hash and nothing that names the super-admin,
 * so the rules took them for a plain member. Under the member-wide session
 * read that cost them only the facilitator WRITES (stage, rooms, …); once the
 * session read is the facilitators' (fix/session-read-scope-rules) it would
 * also cost the dashboard's reads of `rooms` and the exports, and the
 * recovered session would open on an empty dashboard. Writing the proof adds no
 * reach: anyone who knows the new password writes the same record by logging
 * in, and the super-admin has just chosen it.
 *
 * It is best-effort (a refused write still enters the dashboard, as before),
 * and only where the hash lives in adminSecrets (MODE "shared"; LOCAL mode
 * has no rules and keeps the hash at the session path).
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

const body = fnSource("joinSuperAdmin");

test("the reset keeps the hash it wrote", () => {
  assert.match(body, /let newHash = null;/);
  assert.match(body, /\.then\(h => \{\s*newHash = h;/);
});

test("the proof is written with that hash, under the super-admin's own uid, only when there is one", () => {
  assert.match(body, /useAdminSecrets\(\) && currentUser && currentUser\.uid &&\s*db\.ref\(adminSecretPath\(sessionNum, "proof\/" \+ currentUser\.uid\)\)\.set\(newHash\)/);
});

/* Run joinSuperAdmin() itself in a sandbox: shared mode, the initial-set path
   (no marker yet), with or without a signed-in user. Review of #507, point 2:
   with no uid the proof is skipped, not a TypeError that rejects the chain and
   leaves the facilitator outside the dashboard with "Could not reach the
   session database". */
function runSuperAdmin(user) {
  const writes = [];
  const fields = { "superadmin-key-input": "", "new-pass-input": "a-new-pass-2026",
    "new-pass-confirm-input": "a-new-pass-2026", "recovery-code-input": "", "admin-hint": "" };
  const nodes = {};
  const el = (id) => (nodes[id] = nodes[id] || { value: fields[id] || "", textContent: "" });
  const ref = (p) => ({
    once: () => Promise.resolve({ val: () => null }),
    set: (v) => { writes.push([p, v]); return Promise.resolve(); },
    remove: () => Promise.resolve(),
  });
  const sandbox = {
    joined: false, sessionNum: null, myName: null, role: null, currentUser: user, SUPERADMIN_KEY: null,
    SDK_BROKEN_MSG: "", console: { error() {}, warn() {} },
    sharedExpectedButBroken: () => false, el, readSession: () => "abc123", readName: () => "Fac",
    tFallback: (k, en) => en, sessionPassError: () => "", dbInit: () => {},
    ensureSignedIn: () => Promise.resolve(), hashPassword: () => Promise.resolve("v2$100000$abcd"),
    db: { ref }, sPath: (p) => "sessions/abc123/" + p, useAdminSecrets: () => true,
    adminSecretPath: (c, leaf) => "adminSecrets/" + c + "/" + leaf, randomAdminMarker: () => "m".repeat(64),
    claimFacilitator: () => Promise.resolve(), entered: 0,
    window: {}, firebase: undefined,
  };
  sandbox._enterAdminAppLazy = () => { sandbox.entered++; };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(body, sandbox);
  vm.runInContext("joinSuperAdmin()", sandbox);
  return new Promise((r) => setTimeout(r, 30)).then(() => ({ writes, entered: sandbox.entered,
    hint: el("admin-hint").textContent, adminProof: sandbox._adminProof }));
}

test("signed in: the proof is written with the new hash and the dashboard is entered", async () => {
  const out = await runSuperAdmin({ uid: "u-super" });
  assert.deepStrictEqual(out.writes.find(([p]) => p.endsWith("/proof/u-super")), ["adminSecrets/abc123/proof/u-super", "v2$100000$abcd"]);
  assert.strictEqual(out.entered, 1);
  /* #506: consentRefused() (script-admin.js) takes a non-creator facilitator
     without window._adminProof for a legacy (client-verified) login. The
     recovered super-admin wrote a proof, so it must say so, as
     verifyAdminPassword() does. */
  assert.strictEqual(out.adminProof, true, "window._adminProof is set once the proof is written");
});

test("no signed-in user: no proof, and the dashboard is still entered", async () => {
  const out = await runSuperAdmin(null);
  assert.ok(!out.writes.some(([p]) => /proof/.test(p)), "no proof written without a uid");
  assert.ok(out.writes.some(([p]) => p === "adminSecrets/abc123/hash"), "the hash is still written");
  assert.strictEqual(out.entered, 1, "_enterAdminAppLazy is still called");
  assert.strictEqual(out.hint, "", "no database error shown");
  assert.notStrictEqual(out.adminProof, true, "no proof, no _adminProof");
});

test("before the dashboard is entered, and without blocking it", () => {
  const proof = body.indexOf('"proof/" + currentUser.uid');
  const enter = body.indexOf('claimFacilitator("superadmin")');
  assert.ok(proof > 0 && enter > proof, "the proof must be written before claimFacilitator / _enterAdminAppLazy");
  // the hash write chain comes first: the proof equals the hash only once it is set
  assert.ok(body.indexOf("refSecret.set(h)") < proof);
});
