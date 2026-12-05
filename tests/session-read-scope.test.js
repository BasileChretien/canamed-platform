/* tests/session-read-scope.test.js
 *
 * Pins WHO READS WHAT inside a session, in both rule trees, so a read grant
 * cannot silently move back up to the session (or to a room) and re-expose the
 * nodes it was taken down to protect.
 *
 * WHY THE GRANTS LIVE ON THE CHILDREN. An RTDB `.read` cascades and cannot be
 * revoked below: one granted at `sessions/$sessionId` gives every descendant to
 * whoever it names. Until 2026-12 that was every MEMBER, so any participant
 * could read every room's `tests/<cid>` (pre/post quiz answers) and
 * `survey/<cid>` (feedback survey). Now:
 *
 *   - `sessions/$sessionId` .read: members who are the session's facilitators
 *     (the creator, or a holder of the password proof in adminSecrets: the
 *     predicate every facilitator write rule already uses). The dashboard and
 *     the research exports read the session whole and keep working.
 *   - each child a participant's client reads: a member read of its own.
 *   - `rooms` and `rooms/$roomId`: NO read. Every child of a room carries its
 *     own decision, below.
 *   - `rooms/$roomId/tests/$cid`, `rooms/$roomId/survey/$cid`, and the unused
 *     `poll/$cid`: their owner (clientMapping/$cid == auth.uid). Facilitators
 *     read them through the session grant.
 *
 * THE DECISION TABLE IS THE POINT. Every child of the session node and of
 * `rooms/$roomId` is listed in DECISIONS with the read it gets and why. A child
 * added to the rules without a row here fails the test, and so does a row whose
 * child is gone: the next node keyed by participant data must be a decision in
 * review, not a member read it inherits by default (the default is now "no
 * read", which fails loudly in the emulator suite instead of leaking quietly).
 *
 * The list of children was taken from the rules AND from every client write
 * path (sPath/oPath first segments; `base + "/x"` and `"rooms/" + r + "/x"` in
 * script.js, script-admin.js, modA-*.js, takehome.js, data-rights.js): the
 * client writes no session or room child the rules do not declare (a write to
 * an undeclared child is refused, so none can exist in the data either).
 *
 * Children read by members with no client read found: `events` and
 * `answersDeleted` (logs the participant writes; member-readable before, kept
 * so for now: the brief was to narrow tests and survey, not the logs). Children
 * that LOSE their member read because no participant path reads them:
 * `_superadminReset` (the super-admin's name), `audit`, the `members`,
 * `roomOf`, `clientMapping` and `stableIdMapping` collections (each keeps its
 * existing per-entry read), and `poll` (owner-only, like the survey).
 *
 * Behaviour through the real rules: tests-e2e/emulator/session-read-scope.spec.js.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const RULES = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "docs", "Third_session",
  "PBL_platform", "database.rules.json"), "utf8")).rules;

const TREES = [
  {
    name: "sessions/$sessionId",
    node: RULES.sessions.$sessionId,
    S: "root.child('sessions').child($sessionId)",
    A: "root.child('adminSecrets').child($sessionId)",
  },
  {
    name: "orgs/$orgSlug/sessions/$sessionId",
    node: RULES.orgs.$orgSlug.sessions.$sessionId,
    S: "root.child('orgs').child($orgSlug).child('sessions').child($sessionId)",
    A: "root.child('adminSecrets').child('orgs').child($orgSlug).child($sessionId)",
  },
];

const exprs = (t) => ({
  session: "auth != null && data.child('members').hasChild(auth.uid) && " +
    "(data.child('creatorUid').val() == auth.uid || (" + t.A + ".child('hash').exists() && " +
    t.A + ".child('proof').child(auth.uid).val() == " + t.A + ".child('hash').val()))",
  member: "auth != null && " + t.S + ".child('members').hasChild(auth.uid)",
  owner: (k) => "auth != null && " + t.S + ".child('clientMapping').child(" + k + ").val() == auth.uid",
  public: "auth != null",
});

/* Session children. kind:
     public       `.read: auth != null` (configuration a joiner reads before joining)
     member       `.read` = the member expression
     owner        no read on the node; `.read` = owner expression on `<node>/<key>`
     perEntry     no read on the node; an existing narrower read on `<node>/<key>`
     facilitator  no read anywhere: the session grant alone */
const SESSION = {
  members: { kind: "perEntry", key: "$uid", why: "own entry only; no client reads the collection" },
  adminPasswordHash: { kind: "public", why: "the marker, read before joining" },
  _superadminReset: { kind: "facilitator", why: "write-only (delete); carries the super-admin's name" },
  _adminPresence: { kind: "member", why: "subscribeFacilitatorPresence(), the participant banner" },
  creatorUid: { kind: "public" }, created: { kind: "public" }, controller: { kind: "public" },
  purpose: { kind: "public" }, workshopLabel: { kind: "public" }, scenarioId: { kind: "public" },
  sections: { kind: "public" }, sectionBodies: { kind: "public" }, modules: { kind: "public" },
  scenarioCustomJson: { kind: "public" }, scenarioRef: { kind: "public" },
  started: { kind: "member", why: "refStarted; the LTI gateway's readPostTest()" },
  closed: { kind: "public" },
  audit: { kind: "facilitator", why: "facilitator-written log; no participant read" },
  summary: { kind: "public" },
  roomCount: { kind: "member", why: "refRoomCount; leaderboard and self-assignment" },
  teamsLink: { kind: "member", why: "refTeams" },
  questionnaireLink: { kind: "member", why: "refQuiz" },
  preQuestionnaireLink: { kind: "member", why: "refPreQuiz" },
  poll: { kind: "owner", key: "$cid", why: "unused end-poll; per-participant, like the survey" },
  pool: { kind: "member", why: "the waiting list and maybeSelfAssign() read it whole (consent stays readable: see PR)" },
  roomOf: { kind: "perEntry", key: "$uid", why: "own claim or facilitator, as before" },
  clientMapping: { kind: "perEntry", key: "$clientId", why: "per-entry member read, as before" },
  stableIdMapping: { kind: "perEntry", key: "$stableId", why: "per-entry member read, as before" },
  rooms: { kind: "facilitator", why: "NO read on rooms or rooms/$roomId; see ROOM" },
};

const ROOM = {
  events: { kind: "member", why: "activity log, member-readable as before" },
  stage: { kind: "member", why: "refStage; leaderboard own room; the LTI gateway" },
  teamName: { kind: "member", why: "refTeamName; the leaderboard reads every room's" },
  roleplayRound: { kind: "member" },
  score: { kind: "member", why: "refScore; the leaderboard reads every room's" },
  stageAt: { kind: "member" },
  callForHelp: { kind: "member" },
  presence: { kind: "member" },
  typing: { kind: "member" },
  sections: { kind: "member" },
  moduleA: { kind: "member" },
  moduleB: { kind: "member" },
  answers: { kind: "member" },
  answersDeleted: { kind: "member", why: "log, member-readable as before" },
  votes: { kind: "member" },
  answerReplies: { kind: "member" },
  observers: { kind: "member" },
  roleChoices: { kind: "member" },
  tests: { kind: "owner", key: "$cid", why: "pre/post quiz answers: the owner and facilitators" },
  survey: { kind: "owner", key: "$cid", why: "feedback survey: the owner and facilitators" },
};

const children = (n) => Object.keys(n).filter((k) => !k.startsWith(".")).sort();

/* Every `.read` at or below `node`, as [relative path, expression]. */
function readsBelow(node, at = "") {
  const out = [];
  for (const k of Object.keys(node || {})) {
    if (k === ".read") out.push([at || ".", node[k]]);
    else if (!k.startsWith(".") && node[k] && typeof node[k] === "object") {
      out.push(...readsBelow(node[k], at ? at + "/" + k : k));
    }
  }
  return out;
}

function check(t, node, name, d, x) {
  const where = t.name + " → " + name;
  if (d.kind === "public") assert.strictEqual(node[".read"], x.public, where);
  else if (d.kind === "member") assert.strictEqual(node[".read"], x.member, where);
  else {
    assert.strictEqual(node[".read"], undefined, where + " must carry NO read of its own (" + d.kind + ")");
    if (d.kind === "owner") {
      assert.ok(node[d.key], where + "/" + d.key + " must exist");
      assert.strictEqual(node[d.key][".read"], x.owner(d.key), where + "/" + d.key);
      assert.deepStrictEqual(readsBelow(node[d.key]), [[".", x.owner(d.key)]],
        where + "/" + d.key + ": the owner read is the only read in this subtree");
    } else if (d.kind === "perEntry") {
      assert.ok(node[d.key] && node[d.key][".read"], where + "/" + d.key + " keeps its per-entry read");
      assert.notStrictEqual(node[d.key][".read"], x.public, where + "/" + d.key);
    } else if (d.kind === "facilitator" && name !== "rooms") {
      assert.deepStrictEqual(readsBelow(node), [], where + " grants no read below the session");
    }
  }
}

for (const t of TREES) {
  const x = exprs(t);

  test(t.name + ": the session read is the facilitators', not every member's", () => {
    assert.strictEqual(t.node[".read"], x.session);
    assert.match(t.node[".read"], /creatorUid/);
    assert.match(t.node[".read"], /proof/);
    assert.notStrictEqual(t.node[".read"], "auth != null && data.child('members').hasChild(auth.uid)",
      "the member-wide session read is back: every room's tests and survey are readable by every participant");
  });

  test(t.name + ": every session child has a read decision, and holds to it", () => {
    assert.deepStrictEqual(children(t.node), Object.keys(SESSION).sort(),
      "a session child was added or removed without a row in SESSION (tests/session-read-scope.test.js)");
    for (const name of Object.keys(SESSION)) check(t, t.node[name], name, SESSION[name], x);
  });

  test(t.name + ": rooms and rooms/$roomId carry no read; every room child has a decision", () => {
    assert.deepStrictEqual(children(t.node.rooms), ["$roomId"]);
    assert.strictEqual(t.node.rooms[".read"], undefined, "a read on `rooms` would cascade over every room's tests and survey");
    const room = t.node.rooms.$roomId;
    assert.strictEqual(room[".read"], undefined, "a read on `rooms/$roomId` would cascade over the room's tests and survey");
    assert.deepStrictEqual(children(room), Object.keys(ROOM).sort(),
      "a room child was added or removed without a row in ROOM (tests/session-read-scope.test.js)");
    for (const name of Object.keys(ROOM)) check(t, room[name], "rooms/$roomId/" + name, ROOM[name], x);
  });

  test(t.name + ": nothing between the session and an owner-only entry carries a read", () => {
    const room = t.node.rooms.$roomId;
    const between = { rooms: t.node.rooms, "rooms/$roomId": room, "rooms/$roomId/tests": room.tests,
      "rooms/$roomId/survey": room.survey, poll: t.node.poll };
    for (const [name, n] of Object.entries(between)) {
      assert.strictEqual(n[".read"], undefined, t.name + "/" + name + " must carry no read: it would cascade over owner-only entries");
    }
  });
}
