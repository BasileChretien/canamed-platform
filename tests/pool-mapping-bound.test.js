/* tests/pool-mapping-bound.test.js
 *
 * Review of #508, round 2, finding 6. The owner read on rooms/<r>/tests/<cid>
 * and survey/<cid> trusts clientMapping/<cid>. That binding was write-once but
 * open to ANY signed-in user while empty, and the pool (readable by every
 * member) lists every cid. So a member could claim the empty mapping of
 * another participant's cid and then read that participant's test and survey.
 * Nothing else bound a cid to its joiner: the pool row carries no uid, and
 * its write rule accepted anyone while the mapping was absent.
 *
 * THE RULE NOW, both trees:
 *   - clientMapping/$clientId is writable only while NO pool row for that cid
 *     exists (plus the existing write-once, open-session and == auth.uid);
 *   - pool/$clientId is writable only under a mapping the writer owns (the
 *     "mapping absent" branch is gone).
 * Together: a cid can only get a pool row after its mapping, so no cid in the
 * pool is unmapped and claimable, and nobody can remove an unmapped row to
 * make room for a claim. That includes rows written by older shells.
 *
 * THE REAL PATHS IT WAS CHECKED AGAINST:
 *   - fresh join: _joinParticipantAfterAuth() claims the mapping
 *     (claimClientMapping) BEFORE _joinParticipantWireUp() writes the pool row
 *     (pinned below), so the mapping is written while no row exists;
 *   - rejoin with the same cid (Leave, then back with the same name): the
 *     mapping already exists and is the joiner's, so the pool row is written
 *     under it; claimClientMapping reads first and writes nothing;
 *   - a facilitator's join (#500, claimFacilitator -> claimClientMapping(2)):
 *     binds a tab id that has no pool row; an id somebody else holds is
 *     replaced by a fresh one, which has none either;
 *   - room placement: pool/<cid>/room keeps its own rule (owner or
 *     facilitator), so startSession()'s multi-path update and self-assignment
 *     are unchanged; the withdrawal's pool/<cid>/consent write is the owner's;
 *   - the LTI gateway only reads (roomOf, clientMapping, started, stage, the
 *     post-test) and is unaffected;
 *   - the admin-credential ops scripts bypass the rules.
 *
 * WHAT IT COSTS, said rather than implied:
 *   - adminRemoveStudent() (script-admin.js) deletes a pool row; that was
 *     already refused for every mapped row, and is now refused for all;
 *   - a legacy row whose mapping write failed on an older shell stays
 *     unmapped: neither its owner nor anyone else can claim that cid now.
 *     Its owner can rejoin under a different name (a fresh cid).
 *
 * Behaviour through the real rules: tests-e2e/emulator/session-read-scope.spec.js.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const P = path.join(__dirname, "..", "docs", "Third_session", "PBL_platform");
const rules = JSON.parse(fs.readFileSync(path.join(P, "database.rules.json"), "utf8")).rules;
const SCRIPT = fs.readFileSync(path.join(P, "script.js"), "utf8");

const TREES = [
  ["sessions", rules.sessions.$sessionId, "root.child('sessions').child($sessionId)"],
  ["orgs", rules.orgs.$orgSlug.sessions.$sessionId, "root.child('orgs').child($orgSlug).child('sessions').child($sessionId)"],
];

for (const [name, t, S] of TREES) {
  test(name + ": a mapping can be claimed only while the cid has no pool row", () => {
    const w = t.clientMapping.$clientId[".write"];
    assert.ok(w.includes("!" + S + ".child('pool').child($clientId).exists()"), w);
    assert.ok(w.includes("!data.exists()"), "still write-once");
    assert.strictEqual(t.clientMapping.$clientId[".validate"], "newData.isString() && newData.val() == auth.uid");
  });

  /* Round 3, finding 7: the facilitator's "Remove from the waiting list"
     (adminRemoveStudent) needs a DELETE of the row. Delete-only: a
     facilitator cannot create or edit a row, and a deleted row's mapping
     stays (nothing here touches clientMapping), so the cid cannot be claimed
     afterwards by anyone else. Review of the final head: that holds only if
     the row HAS a mapping, so the delete is allowed only when one exists (an
     unmapped leftover row is removable once the ops script has locked it). */
  test(name + ": a pool row is written only under the writer's own mapping; a facilitator may only delete it", () => {
    const w = t.pool.$clientId[".write"];
    const A = name === "sessions" ? "root.child('adminSecrets').child($sessionId)"
      : "root.child('adminSecrets').child('orgs').child($orgSlug).child($sessionId)";
    const fac = "(" + S + ".child('adminPasswordHash').exists() && (" + S + ".child('creatorUid').val() == auth.uid || " +
      A + ".child('hash').exists() && " + A + ".child('proof').child(auth.uid).val() == " + A + ".child('hash').val()))";
    assert.strictEqual(w, "auth != null && !" + S + ".child('closed').exists() && (" +
      S + ".child('clientMapping').child($clientId).val() == auth.uid || (!newData.exists() && " +
      S + ".child('clientMapping').child($clientId).exists() && " + fac + "))");
  });

  test(name + ": room placement keeps its own rule (owner or facilitator)", () => {
    const w = t.pool.$clientId.room[".write"];
    assert.match(w, /clientMapping'\)\.child\(\$clientId\)\.val\(\) == auth\.uid/);
    assert.match(w, /creatorUid/);
  });
}

test("the client claims the mapping before it writes the pool row", () => {
  const at = SCRIPT.indexOf("function _joinParticipantAfterAuth(");
  const body = SCRIPT.slice(at, SCRIPT.indexOf("\n}\n", at));
  const claim = body.indexOf("claimClientMapping(0, true)");
  const wire = body.indexOf("_joinParticipantWireUp()");
  assert.ok(claim > 0 && wire > claim, "claimClientMapping() must run before _joinParticipantWireUp()");
  const wireAt = SCRIPT.indexOf("function _joinParticipantWireUp(");
  assert.match(SCRIPT.slice(wireAt, wireAt + 2000), /writeOwnPoolRow\(resumeRoom\)/, "the pool row is written from _joinParticipantWireUp()");
  const w = SCRIPT.indexOf("function writeOwnPoolRow(");
  assert.match(SCRIPT.slice(w, w + 800), /refMyPool\.set\(poolRow\(room\)\)/, "…by writeOwnPoolRow(), which checks the binding when refused");
});
