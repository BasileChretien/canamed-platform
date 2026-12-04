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

test("the proof is written with that hash, under the super-admin's own uid", () => {
  assert.match(body,
    /useAdminSecrets\(\) &&\s*db\.ref\(adminSecretPath\(sessionNum, "proof\/" \+ currentUser\.uid\)\)\.set\(newHash\)\.catch\(\(\) => \{\}\)/);
});

test("before the dashboard is entered, and without blocking it", () => {
  const proof = body.indexOf('"proof/" + currentUser.uid');
  const enter = body.indexOf('claimFacilitator("superadmin")');
  assert.ok(proof > 0 && enter > proof, "the proof must be written before claimFacilitator / _enterAdminAppLazy");
  // the hash write chain comes first: the proof equals the hash only once it is set
  assert.ok(body.indexOf("refSecret.set(h)") < proof);
});
