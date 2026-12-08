/* tests/admin-read-lost.test.js
 *
 * Review of #508, finding 2. Under the narrowed rules the session read needs a
 * password proof equal to the CURRENT hash (or being the creator). When one
 * facilitator resets the password, another co-facilitator's open dashboard
 * loses the read: RTDB cancels its `rooms` listener for good. Their writes
 * were already refused before the narrowing; what is new is that the dashboard
 * would freeze silently. The rooms listener now has a cancel callback,
 * adminReadLost(), which puts one in-page notice (role="alert") at the top of
 * the dashboard asking the facilitator to reload and enter the current
 * password. The notice's rendering on the four device projects is
 * tests-e2e/record-blocked-notice.spec.js; the cancel itself, through the real
 * rules, is tests-e2e/emulator/reset-flag-unreadable.spec.js on #508.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const ADMIN = fs.readFileSync(path.join(__dirname, "..", "docs", "Third_session",
  "PBL_platform", "script-admin.js"), "utf8");

test("the dashboard's rooms listener passes adminReadLost as its cancel callback", () => {
  assert.match(ADMIN, /refRooms\.on\("value", snap => \{[\s\S]*?\n  \}, adminReadLost\);/);
});

/* Review round 2, finding 5: a cancel has several possible causes (a reset,
   a revoked proof, a membership removed), so the words say only what is true
   for all of them. */
test("adminReadLost shows one announced notice with a reload, in neutral words, and logs the cancel", () => {
  const at = ADMIN.indexOf("function adminReadLost(");
  assert.ok(at >= 0);
  const body = ADMIN.slice(at, ADMIN.indexOf("\n}\n", at));
  assert.match(body, /querySelector\("\.admin-read-lost"\)\) return;/, "one notice, however many cancels");
  assert.match(body, /setAttribute\("role", "alert"\)/);
  assert.match(body, /location\.reload\(\)/);
  assert.match(body, /lost access to the session data/);
  assert.doesNotMatch(body, /password may have been changed/);
  assert.match(body, /console\.warn\("\[dashboard\] rooms read cancelled:"/);
});
