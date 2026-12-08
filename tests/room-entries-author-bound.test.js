"use strict";
/* tests/room-entries-author-bound.test.js
 *
 * An entry that carries its author is its author's. Seven nodes of a room hold
 * such entries — each one names the tab that wrote it, as `cid`:
 *
 *     rooms/$roomId/answers/sections/$slot/$entryId
 *     rooms/$roomId/answers/moduleA/$entryId          (the addresses before
 *     rooms/$roomId/answers/moduleB/$entryId           slots; no client writer
 *     rooms/$roomId/answers/moduleBranched/$entryId    is left, see below)
 *     rooms/$roomId/sections/$slot/hypotheses/$entryId
 *     rooms/$roomId/moduleA/hypotheses/$entryId       (before slots, likewise)
 *     rooms/$roomId/answerReplies/$entryId/$replyId
 *
 * Until this file was written, each `.write` asked that the writer hold the
 * room (for a reply: or be the facilitator) and asked nothing about WHICH
 * entry. `cid` and `by` were strings of the writer's choosing. So a participant
 * of the room could rewrite a peer's answer, delete it, append to its history,
 * or post one under a peer's client id — the id the research export attributes
 * contributions by.
 *
 * THE RULE NOW — one clause appended to each of the seven, in both trees:
 *
 *     (  (   the writer is the session's facilitator
 *         && the entry as written names nobody's id, or the writer's
 *                                                     (or is a delete)  )
 *     || (   the entry as it stands is the writer's   (or does not exist)
 *         && the entry as written is the writer's     (or is a delete)  )  )
 *
 * where "is the writer's" is `clientMapping/<cid> == auth.uid`: the write-once
 * binding of a client id to an account that the room claim already rests on,
 * and "nobody's" is an id with no binding. Nothing is taken away from what
 * each rule had.
 *
 * THE FACILITATOR HALF IS NARROW ON PURPOSE. A facilitator removes any entry,
 * and writes its own under its tab's id — which its join binds to its own
 * account (claimFacilitator(), since 2026-12-03; until then it was bound to
 * nobody, see below). It does not write an entry that names a participant's
 * id: with a bare "or the facilitator" anybody who proved the
 * session password could post as a student, or rewrite a student's answer
 * and leave the student's id on it, and the export would say the student
 * wrote it. No client path does either (asserted below).
 *
 * It is in `.write`, and has to be: a delete runs no `.validate`, so a clause
 * there would have stopped a forged entry and left every real one deletable.
 * And no rule above these nodes grants a write, which would have cascaded over
 * them whatever they said (asserted below).
 *
 * Two more rules are pinned here, for the same reason:
 *   - `votes/$voteId/committed` is written once. It carries no author; it is
 *     the room's locked-in decision, and any participant of the room could
 *     rewrite or delete it.
 *   - `answersDeleted/$pushId/cid`: the record of a withdrawn answer may name
 *     only a client id its writer owns (or come from the facilitator).
 *
 * WHAT IS PINNED HERE AND NOT ON THE EMULATOR. The text, in both trees; and the
 * client facts the clause rests on. Whether a rule may refuse something depends
 * on what the client does, so those facts are asserted: if one stops being
 * true, these say which rule to look at again.
 *
 * WHAT THIS DOES NOT SAY.
 *   - That an entry under an id NOBODY bound is anybody's but a facilitator's
 *     to keep. A binding is claimed by whoever writes it first, and an entry
 *     shows its id to the room. Until 2026-12-03 that was every facilitator's
 *     entry: the facilitator's join bound no id, so a participant could bind
 *     the facilitator's to their own account, be taken for the author of its
 *     entries, post more under it — and the facilitator's own next entry under
 *     it was refused. Not closable in the rules (an entry carries no uid; the
 *     binding's rule sees an id and a claimant, not who has been using the
 *     id), so it was closed in the client: every way into the dashboard binds
 *     the tab's id first, and an id somebody else already holds is replaced by
 *     a fresh one (the tests under "the facilitator's id" below; the emulator
 *     spec runs the real join against a participant trying to take the id).
 *     WHAT IS LEFT: the binding is best-effort, like the participant's. A
 *     facilitator whose binding did not land (the write failed and the join
 *     went on) writes under an unbound id — the rule's "nobody's" branch is
 *     there for exactly that — and so did every facilitator before this
 *     change, in a session still open: those entries can still be taken.
 *   - That `by` is the writer's name. It is a display name the participant
 *     typed when joining; nothing binds it, and two participants may share
 *     one. The identity on an entry is `cid`.
 *   - That an account is a person. Two tabs of one browser are one account,
 *     and each may edit the other's entries.
 *   - That the locked-in decision is the room's majority. The tally is made
 *     in the browser; the rule only keeps the first lock-in.
 */

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const P = path.join(__dirname, "..", "docs", "Third_session", "PBL_platform");
const rules = JSON.parse(fs.readFileSync(path.join(P, "database.rules.json"), "utf8")).rules;
/* Normalised at the read site: a CRLF checkout must not change what a regex
   that walks lines sees. */
const read = (f) => fs.readFileSync(path.join(P, f), "utf8").replace(/\r\n/g, "\n");
const SCRIPT = read("script.js");
const ADMIN = read("script-admin.js");

const TREES = [
  ["sessions/$sessionId", rules.sessions.$sessionId,
    "root.child('sessions').child($sessionId)"],
  ["orgs/$orgSlug/sessions/$sessionId", rules.orgs.$orgSlug.sessions.$sessionId,
    "root.child('orgs').child($orgSlug).child('sessions').child($sessionId)"],
];

const closedOf = (p) => "!" + p + ".child('closed').exists()";
const roomClaim = (p) => p + ".child('roomOf').child(auth.uid).child('room').val() == $roomId";

/* The facilitator predicate, cut out of the rule that has carried it since
   Phase 4a (`stage` is `auth != null && <facilitator> && !closed`), exactly as
   tests/room-writes-room-bound.test.js does — which also pins its shape. */
function facilitatorOf(node, p) {
  const stage = node.rooms.$roomId.stage[".write"];
  const head = "auth != null && ";
  const tail = " && " + closedOf(p);
  assert.ok(stage.startsWith(head) && stage.endsWith(tail),
    "rooms/$roomId/stage is no longer `auth != null && <facilitator> && !closed` — this file " +
    "cuts the facilitator predicate out of it: " + stage);
  return stage.slice(head.length, stage.length - tail.length);
}
const bindingOf = (p, snap) => p + ".child('clientMapping').child(" + snap + ".child('cid').val())";
const ownsCid = (p, snap) => bindingOf(p, snap) + ".val() == auth.uid";
/* The facilitator half: a delete, or an entry under an id that is nobody's or
   the writer's own. */
const facilitatorHalf = (node, p) => "((" + facilitatorOf(node, p) + ") && (!newData.exists() || !" +
  bindingOf(p, "newData") + ".exists() || " + ownsCid(p, "newData") + "))";
const authorHalf = (p) => "((!data.exists() || " + ownsCid(p, "data") + ") && (!newData.exists() || " +
  ownsCid(p, "newData") + "))";
const authorOrFacilitator = (node, p) => "(" + facilitatorHalf(node, p) + " || " + authorHalf(p) + ")";

/* What each node asked before, and still asks. */
const inRoom = (node, p) => "auth != null && " + closedOf(p) + " && " + roomClaim(p);
const inRoomOrFacilitator = (node, p) => "auth != null && " + closedOf(p) +
  " && (" + roomClaim(p) + " || (" + facilitatorOf(node, p) + "))";
const ENTRIES = [
  ["answers/sections/$slot/$entryId", inRoom],
  ["answers/moduleA/$entryId", inRoom],
  ["answers/moduleB/$entryId", inRoom],
  ["answers/moduleBranched/$entryId", inRoom],
  ["sections/$slot/hypotheses/$entryId", inRoom],
  ["moduleA/hypotheses/$entryId", inRoom],
  ["answerReplies/$entryId/$replyId", inRoomOrFacilitator],
];
const at = (node, p) => p.split("/").reduce((a, k) => a && a[k], node.rooms.$roomId);

function bodyOf(src, name) {
  const start = src.indexOf("\nfunction " + name + "(");
  assert.notStrictEqual(start, -1, name + "() not found");
  const end = src.indexOf("\nfunction ", start + 1);
  return src.slice(start, end === -1 ? undefined : end);
}
/* Comments say what the code used to do; only the code may answer. */
const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'])\/\/.*$/gm, "$1");
const count = (s, re) => (s.match(re) || []).length;

test("each entry that carries its author keeps what it asked, and then: the facilitator, or the author", () => {
  for (const [label, node, p] of TREES) {
    for (const [where, had] of ENTRIES) {
      const n = at(node, where);
      assert.ok(n && typeof n[".write"] === "string",
        `${label}/rooms/$roomId/${where}: no write rule — the node would fail closed`);
      assert.strictEqual(n[".write"], had(node, p) + " && " + authorOrFacilitator(node, p),
        `${label}/rooms/$roomId/${where}`);
    }
  }
});

test("the author is the client id on the entry, bound to the writer's account — before the write and after it", () => {
  for (const [label, node, p] of TREES) {
    const clause = authorOrFacilitator(node, p);
    /* Both halves, and joined by AND. With only the `newData` half a peer
       deletes an entry (a delete has no new data); with only the `data` half
       a peer posts one under somebody else's id; with an OR between them
       either half alone lets the other through. */
    assert.ok(clause.endsWith(" || " + authorHalf(p) + ")"), label);
    assert.strictEqual(authorHalf(p), "((!data.exists() || " + ownsCid(p, "data") + ") && (!newData.exists() || " +
      ownsCid(p, "newData") + "))", label);
    /* The binding is the one the room claim rests on: written once, to the
       writer's own uid, by anyone for an id nobody holds yet. If it stops
       being write-once an id can be taken over, and with it every entry. */
    const mapping = node.clientMapping.$clientId;
    assert.match(mapping[".write"], /!data\.exists\(\)/, `${label}: clientMapping is no longer write-once`);
    assert.strictEqual(mapping[".validate"], "newData.isString() && newData.val() == auth.uid",
      `${label}: a client id can be bound to somebody else's account`);
    /* …and it is this session's: an org session reads its own tree. */
    assert.ok(!label.startsWith("orgs") || !clause.includes("root.child('sessions').child($sessionId)"),
      `${label}: reads the default tree's bindings`);
  }
});

test("nothing above an entry grants what its own rule now refuses, and nothing below it needs to", () => {
  /* A `.write` on an ancestor cascades over every rule below it and cannot be
     taken back there. tests/room-writes-room-bound.test.js walks from the root
     down to the room; this takes it from the room to each entry. */
  for (const [label, node] of TREES) {
    const room = node.rooms.$roomId;
    const above = [
      ["rooms", node.rooms], ["rooms/$roomId", room],
      ["answers", room.answers], ["answers/sections", room.answers.sections],
      ["answers/sections/$slot", room.answers.sections.$slot],
      ["answers/moduleA", room.answers.moduleA], ["answers/moduleB", room.answers.moduleB],
      ["answers/moduleBranched", room.answers.moduleBranched],
      ["sections", room.sections], ["sections/$slot", room.sections.$slot],
      ["sections/$slot/hypotheses", room.sections.$slot.hypotheses],
      ["moduleA", room.moduleA], ["moduleA/hypotheses", room.moduleA.hypotheses],
      ["answerReplies", room.answerReplies], ["answerReplies/$entryId", room.answerReplies.$entryId],
      ["votes", room.votes], ["votes/$voteId", room.votes.$voteId],
      ["answersDeleted", room.answersDeleted],
    ];
    for (const [where, n] of above) {
      assert.ok(n && typeof n === "object", `${label}/${where}: not found`);
      assert.strictEqual(n[".write"], undefined,
        `${label}/rooms/$roomId/${where} carries a ".write": it is granted to everything beneath it`);
    }
    /* Below: an entry's children (text, edits, …) carry validators only, so
       the entry's rule is the one that decides a child write — which is how
       an inline edit is its author's and nobody else's. */
    for (const [where] of ENTRIES) {
      (function walk(n, here) {
        for (const k of Object.keys(n)) {
          if (k === ".write") {
            assert.strictEqual(here, where, `${label}/rooms/$roomId/${here} carries a ".write" below the entry's own`);
          } else if (n[k] && typeof n[k] === "object") walk(n[k], here + "/" + k);
        }
      })(at(node, where), where);
    }
  }
});

test("the three legacy answer addresses are still the same rule, so none is the one left open", () => {
  /* tests/rules.test.js compares them whole; said again here because the
     clause was added to four addresses and only one has a client writer. */
  for (const [label, node] of TREES) {
    const a = node.rooms.$roomId.answers;
    for (const mod of ["moduleA", "moduleB", "moduleBranched"]) {
      assert.strictEqual(a[mod].$entryId[".write"], a.sections.$slot.$entryId[".write"], `${label}/answers/${mod}`);
    }
    assert.strictEqual(node.rooms.$roomId.moduleA.hypotheses.$entryId[".write"],
      node.rooms.$roomId.sections.$slot.hypotheses.$entryId[".write"], `${label}/moduleA/hypotheses`);
  }
});

test("a locked-in decision is written once, by a participant of the room", () => {
  for (const [label, node, p] of TREES) {
    const c = node.rooms.$roomId.votes.$voteId.committed;
    assert.strictEqual(c[".write"],
      "auth != null && " + closedOf(p) + " && !data.exists() && " + roomClaim(p), `${label}/votes/$voteId/committed`);
  }
});

test("a facilitator writes under an id that is nobody's or its own — never a participant's — and may always delete", () => {
  for (const [label, node, p] of TREES) {
    /* The three ways through the facilitator half, in this order: a delete;
       an unbound id (a facilitator's tab whose binding did not land — the
       join binds it, best-effort); an id bound to the writer (the
       facilitator's own tab, since its join binds it). An id bound to
       SOMEBODY ELSE is none of the three. */
    assert.strictEqual(facilitatorHalf(node, p),
      "((" + facilitatorOf(node, p) + ") && (!newData.exists() || !" + p +
      ".child('clientMapping').child(newData.child('cid').val()).exists() || " + p +
      ".child('clientMapping').child(newData.child('cid').val()).val() == auth.uid))", label);
    for (const [where] of ENTRIES) {
      const w = at(node, where)[".write"];
      assert.ok(w.includes(" && " + "(" + facilitatorHalf(node, p) + " || "),
        `${label}/rooms/$roomId/${where}: the facilitator half is not the narrow one`);
      /* …and nowhere in the rule does the facilitator's title stand alone
         next to the author half: that was the bare "or the facilitator". */
      assert.ok(!w.includes("(" + facilitatorOf(node, p) + ") || ((!data.exists()"),
        `${label}/rooms/$roomId/${where}: a facilitator may write an entry under any client id`);
    }
  }
});

test("a deleted-answer record names a client id of its writer, or the facilitator's unbound one", () => {
  for (const [label, node, p] of TREES) {
    const e = node.rooms.$roomId.answersDeleted.$pushId;
    const binding = p + ".child('clientMapping').child(newData.val())";
    assert.strictEqual(e.cid[".validate"],
      "newData.isString() && newData.val().length <= 64 && (" + binding + ".val() == auth.uid || ((" +
      facilitatorOf(node, p) + ") && !" + binding + ".exists()))",
      `${label}/answersDeleted/$pushId/cid`);
    /* A validator is enough here, and only here: the record is append-only
       (`!data.exists()`), so there is no delete for a validator to miss. */
    assert.ok(e[".write"].includes("!data.exists()"), `${label}: answersDeleted is no longer append-only`);
  }
});

/* ── the client facts the clause rests on ───────────────────────────────── */

test("every entry is written with the tab's own client id", () => {
  assert.match(code(bodyOf(SCRIPT, "addAnswer")),
    /by: myName, cid: clientId, university: myUniversity \|\| "",\s*text: text, at: serverNow\(\)[\s\S]*refAnswers\[moduleKey\]\.push\(payload\)/,
    "addAnswer() no longer pushes an entry carrying `cid: clientId`");
  assert.match(code(bodyOf(SCRIPT, "initHypotheses")),
    /refHypotheses\.push\(\{\s*by: myName, cid: clientId,/,
    "initHypotheses() no longer pushes a hypothesis carrying `cid: clientId`");
  assert.match(code(bodyOf(SCRIPT, "openCounterBullet")),
    /refAnswerReplies\.child\(entry\.id\)\.push\(\{[\s\S]*?cid:\s+clientId,/,
    "openCounterBullet() no longer pushes a reply carrying `cid: clientId`");
  assert.match(code(bodyOf(SCRIPT, "deleteAnswer")),
    /answersDeleted"\)\)\.push\(\{[\s\S]*?cid: clientId,/,
    "deleteAnswer() no longer archives the withdrawn answer under `cid: clientId`");
});

test("that client id is bound to the account before the participant can reach a room", () => {
  /* The join chain: membership, then the id this tab will use (a different
     name takes a fresh one), then its binding, and only then the pool row —
     from which a room, the room claim and every entry follow. A tab whose id
     is not bound could not have claimed a room either: the claim rule asks
     for the same binding. */
  const join = code(bodyOf(SCRIPT, "_joinParticipantAfterAuth"));
  assert.match(join,
    /claimMembership\("participant"\)[\s\S]*ownClientId\(\)[\s\S]*claimClientMapping\(0, true\)[\s\S]*_joinParticipantWireUp\(\)/,
    "the participant join no longer binds the client id before wiring up the pool");
  assert.match(code(bodyOf(SCRIPT, "claimClientMapping")),
    /db\.ref\(sPath\("clientMapping\/" \+ clientId\)\)[\s\S]*ref\.set\(currentUser\.uid\)/,
    "claimClientMapping() no longer binds clientMapping/<clientId> to the account");
  /* The id changes in two places after load. One is ahead of the binding in
     the chain above; the other is the binding itself, replacing an id it
     found in somebody else's hands and binding the new one at once (the
     facilitator's join — tested by running it, below). Since 2026-12 the
     binding has a second such place, for a participant whose id already has a
     waiting-list row and no binding: it takes a fresh id and binds it at once
     (tests/record-mapping-guard.test.js). And a third, for a participant
     whose id the ops script has LOCKED: on the join path it takes a fresh id
     and binds it at once, the same way. */
  assert.strictEqual(count(code(SCRIPT), /\bclientId = mintClientId\(\)/g), 5,
    "clientId is assigned somewhere new: is it bound before an entry is written under it?");
  assert.match(code(bodyOf(SCRIPT, "claimClientMapping")),
    /clientId = mintClientId\(\);\s*return claimClientMapping\(1\);/,
    "the participant's fresh id must be bound at once");
  assert.match(code(bodyOf(SCRIPT, "claimClientMapping")),
    /if \(!fresh && joining && typeof snap\.val\(\) === "string" && snap\.val\(\)\.length > 128\) \{\s*clientId = mintClientId\(\);\s*return claimClientMapping\(1\);/,
    "a locked id on the join path must be replaced by a fresh one, bound at once");
  assert.match(code(bodyOf(SCRIPT, "ownClientId")), /clientId = mintClientId\(\)/);
  assert.match(code(bodyOf(SCRIPT, "claimClientMapping")),
    /if \(!fresh \|\| snap\.val\(\) === currentUser\.uid\) return;\s*clientId = mintClientId\(\);\s*return again\(\);/,
    "claimClientMapping() no longer binds the id it mints, or mints one without being asked to");
  assert.match(code(bodyOf(SCRIPT, "claimClientMapping")),
    /const again = \(\) => \(fresh \? claimClientMapping\(fresh - 1\) : undefined\);/,
    "claimClientMapping() no longer counts its second looks down: on a closed session it would never stop");
});

test("no facilitator path writes an entry that carries somebody else's client id", () => {
  /* What the narrow facilitator half refuses — an entry written or rewritten
     by a facilitator under a participant's id — is something no client code
     does. The dashboard and the export tools write none of these nodes at
     all; inside a room a facilitator has the participant's own functions,
     which send the tab's id (asserted above) and offer edit and delete on the
     tab's own entries only (asserted below). */
  for (const [name, src] of [["script-admin.js", ADMIN], ["admin-tools.js", read("admin-tools.js")]]) {
    assert.doesNotMatch(code(src), /refAnswers|refHypotheses|refAnswerReplies|answerReplies|answersDeleted|\/hypotheses|answers\//,
      `${name} now reaches an answers, hypotheses or replies node: does it write an entry under a participant's id?`);
  }
  /* Every write to those nodes, in the one file that makes any: three
     creates, the edit's two child writes and the two deletes. */
  const script = code(SCRIPT);
  assert.strictEqual(count(script, /refAnswers\[moduleKey\]\.(push|child)\(/g), 3, "answers: a new writer");
  assert.strictEqual(count(script, /refHypotheses\.(push|child|set|update)\(/g), 2, "hypotheses: a new writer");
  assert.strictEqual(count(script, /refAnswerReplies\.(push|child|set|update)\(/g), 1, "replies: a new writer");
  assert.strictEqual(count(script, /answersDeleted"\)\)\.push\(/g), 1, "the deleted-answers log: a new writer");
});

/* ── the facilitator's id ────────────────────────────────────────────────
 * Until 2026-12-03 the test here was titled "RESIDUAL" and asserted that the
 * facilitator's join touched no binding. It does now; these say how, and the
 * emulator spec says what a participant is refused because of it. */

test("the facilitator's id: every way a tab becomes a facilitator binds its client id, before the dashboard", () => {
  const script = code(SCRIPT);
  const client = script + code(ADMIN);
  /* One helper: membership first (the binding's read rule asks for it), then
     the binding, with the count that replaces an id somebody else holds. Two
     looks after the first is what a lost race needs: the write is refused;
     the id is seen to be somebody's and replaced; the new one is bound. */
  assert.match(code(bodyOf(SCRIPT, "claimFacilitator")),
    /return claimMembership\(roleStr\)\.then\(\(\) => claimClientMapping\(2\)\);/,
    "claimFacilitator() no longer claims membership and then binds the tab's id");
  /* A tab is made a facilitator in two functions, one per role, and in each
     the helper is called after the role is taken and its promise is waited
     for before the dashboard is entered. The dashboard is where the id is
     first shown to anybody: a room claim (openRoomAsAdmin() → enterRoom()),
     then an entry. */
  const MAKERS = [
    ["admin", "joinAdmin",
      /Promise\.all\(\[adminChunks, claimFacilitator\("admin"\)\]\)\.then\(\(\) => \{[\s\S]*?return _enterAdminAppLazy\(restore\);/],
    ["superadmin", "joinSuperAdmin",
      /Promise\.all\(\[[\s\S]*?claimFacilitator\("superadmin"\)\s*\]\)\.then\(\(\) => _enterAdminAppLazy\(\)\);/],
  ];
  for (const [roleName, fn, chain] of MAKERS) {
    const body = code(bodyOf(SCRIPT, fn));
    const taken = body.indexOf('role = "' + roleName + '"');
    assert.ok(taken > -1, `${fn}() no longer takes the ${roleName} role — this test would pass on nothing`);
    assert.strictEqual(count(client, new RegExp('\\brole = "' + roleName + '"', "g")), 1,
      `the ${roleName} role is taken somewhere other than ${fn}(): does that path bind the client id?`);
    assert.match(body.slice(taken), chain,
      `${fn}() enters the dashboard without waiting for the client id to be bound`);
  }
  /* …and nothing else makes one. No third role; no membership claimed as a
     facilitator around the helper; no way into the dashboard, or into a room
     as a facilitator, but through the two functions above. */
  assert.deepStrictEqual(script.match(/\brole = "[a-z]*"/g),
    ['role = "participant"', 'role = "participant"', 'role = "admin"', 'role = "superadmin"'],
    "a role is assigned somewhere new: if it is a facilitator's, it has to bind the client id");
  assert.deepStrictEqual(client.match(/\bclaimMembership\([^)]*\)/g),
    ["claimMembership(roleStr)", "claimMembership(roleStr)", 'claimMembership("participant")'],
    "membership is claimed somewhere new (expected: the definition, claimFacilitator(), the participant join)");
  assert.deepStrictEqual(client.match(/\bclaimFacilitator\([^)]*\)/g),
    ["claimFacilitator(roleStr)", 'claimFacilitator("admin")', 'claimFacilitator("superadmin")']);
  assert.deepStrictEqual(client.match(/\b_enterAdminAppLazy\([^)]*\)/g),
    ["_enterAdminAppLazy(restore)", "_enterAdminAppLazy()", "_enterAdminAppLazy(restore)"],
    "the dashboard is entered from somewhere new: is the client id bound by then?");
  assert.strictEqual(count(script, /\benterAdminApp\(\); startAdmin\(\);/g), 1,
    "the dashboard is started outside _enterAdminAppLazy()");
  assert.match(code(bodyOf(SCRIPT, "_enterAdminAppLazy")), /enterAdminApp\(\); startAdmin\(\);/);
  assert.deepStrictEqual(client.match(/\benterRoom\([^)]*\)/g),
    ["enterRoom(mine.room, false)", "enterRoom(roomName, asAdmin)", "enterRoom(room, false)", "enterRoom(roomName, true)"],
    "a room is entered from somewhere new: as a facilitator?");
  assert.match(code(bodyOf(ADMIN, "openRoomAsAdmin")), /enterRoom\(roomName, true\)/,
    "a room is entered as a facilitator from outside the dashboard");
  /* The password proof is what makes an account a facilitator to the rules;
     it is written in one place, and joinAdmin() is its one caller. */
  assert.strictEqual(count(client, /\bverifyAdminPassword\(/g), 2,
    "the facilitator's password is proved somewhere other than joinAdmin()");
  assert.match(code(bodyOf(SCRIPT, "joinAdmin")), /verifyAdminPassword\(pass\)/);
  /* Inside a room a facilitator still has the participant's own functions,
     which send the tab's id and ask nothing about who is writing. */
  for (const name of ["addAnswer", "initHypotheses", "openCounterBullet"]) {
    const body = code(bodyOf(SCRIPT, name));
    assert.ok(body.length > 200, `${name}() body not captured — the check below would pass on nothing`);
    assert.doesNotMatch(body, /isRoomAdmin/,
      `${name}() now distinguishes a facilitator: look again at whether its node needs the facilitator half`);
  }
});

/* claimClientMapping() itself, run against a stub of the binding node that
   keeps the rule's two properties: written once, and readable. `fresh` is
   what claimFacilitator() passes; a participant's join passes nothing. */
async function runBinding({ bound = {}, fresh, raced, closed } = {}) {
  const store = Object.assign({}, bound);
  const writes = [];
  const minted = [];
  const src = bodyOf(SCRIPT, "claimClientMapping") + "\nreturn { run: claimClientMapping, id: () => clientId };";
  const denied = () => Promise.reject(Object.assign(new Error("denied"), { code: "PERMISSION_DENIED" }));
  const env = {
    db: { ref: (p) => {
      const m = /^sessions\/abc-def\/clientMapping\/([^/]+)$/.exec(p);
      assert.ok(m, "claimClientMapping() addressed something other than this session's binding: " + p);
      const cid = m[1];
      return {
        once: () => Promise.resolve({ exists: () => cid in store, val: () => (cid in store ? store[cid] : null) }),
        set: (v) => {
          writes.push([cid, v]);
          if (closed) return denied();
          /* Somebody else's write landed between the read and this one. */
          if (raced && writes.length === 1) store[cid] = raced;
          if (cid in store) return denied();
          store[cid] = v;
          return Promise.resolve();
        }
      };
    } },
    currentUser: { uid: "uFac" }, sessionNum: "abc-def", clientId: "cTab",
    sPath: (p) => "sessions/abc-def/" + p,
    mintClientId: () => { minted.push("cFresh" + (minted.length + 1)); return minted[minted.length - 1]; },
    console: { warn() {} }
  };
  const names = Object.keys(env);
  const api = new Function(...names, src)(...names.map((n) => env[n]));
  await api.run(fresh);
  return { id: api.id(), store, writes, minted };
}

test("the facilitator's id: nobody's is bound to the facilitator, and its own is left alone", async () => {
  const first = await runBinding({ fresh: 2 });
  assert.deepStrictEqual([first.id, first.store, first.minted], ["cTab", { cTab: "uFac" }, []],
    "an id nobody holds: bound to the facilitator's account, and kept");
  /* A reload, or a facilitator who had joined as a participant in this tab:
     the id is already this account's. No write (it would be refused), no new id. */
  const again = await runBinding({ bound: { cTab: "uFac" }, fresh: 2 });
  assert.deepStrictEqual([again.id, again.writes, again.minted], ["cTab", [], []]);
});

test("the facilitator's id: one somebody else holds is replaced by a fresh one, bound to the facilitator", async () => {
  /* Already taken when the facilitator joins — by a participant who read it
     off an entry, or by another account that used this tab. */
  const taken = await runBinding({ bound: { cTab: "uThief" }, fresh: 2 });
  assert.strictEqual(taken.id, "cFresh1", "the facilitator went on under an id that is somebody else's");
  assert.deepStrictEqual(taken.store, { cTab: "uThief", cFresh1: "uFac" });
  assert.deepStrictEqual(taken.writes, [["cFresh1", "uFac"]], "nothing is written to the id that was taken");
  /* Taken between the read and the write: the write is refused, and the
     facilitator does not stay on the id that was just lost. */
  const raced = await runBinding({ raced: "uThief", fresh: 2 });
  assert.strictEqual(raced.id, "cFresh1");
  assert.deepStrictEqual(raced.store, { cTab: "uThief", cFresh1: "uFac" });
  /* …and it ends. A closed session refuses every binding, of any id: the tab
     keeps the id it has (it may key this person's row in another session),
     the attempts stop, and the join goes on (the promise resolves). */
  const closed = await runBinding({ closed: true, fresh: 2 });
  assert.deepStrictEqual([closed.id, closed.writes.length, closed.minted, closed.store], ["cTab", 3, [], {}]);
});

test("ALLOW leg: a participant's join never changes its id in the binding — that is ownClientId()'s to decide", async () => {
  /* Same function, no flag: the participant's pool row and consent record
     are keyed by the id, so it is not swapped under them. */
  const taken = await runBinding({ bound: { cTab: "uOther" } });
  assert.deepStrictEqual([taken.id, taken.writes, taken.minted], ["cTab", [], []]);
  const raced = await runBinding({ raced: "uOther" });
  assert.deepStrictEqual([raced.id, raced.minted], ["cTab", []]);
  const first = await runBinding();
  assert.deepStrictEqual([first.id, first.store], ["cTab", { cTab: "uFac" }]);
});

test("the client offers edit and delete to the author only — the rule refuses nothing the screen offers", () => {
  /* An answer: edit and delete on the author's own, agree/disagree on anybody
     else's. */
  const li = code(bodyOf(SCRIPT, "buildAnswerLi"));
  assert.match(li,
    /if \(entry\.cid === clientId\) \{[\s\S]*editAnswer\(moduleKey, entry, li\)[\s\S]*deleteAnswer\(moduleKey, entry\.id\)[\s\S]*\} else \{[\s\S]*openCounterBullet\(/,
    "buildAnswerLi() no longer keeps edit/delete for the entry's own author");
  /* …and nothing else calls them: the definition, the button, and for a
     delete the edit that empties the text. */
  const script = code(SCRIPT);
  assert.strictEqual(count(script, /\beditAnswer\(/g), 2, "editAnswer() has a new caller");
  assert.strictEqual(count(script, /\bdeleteAnswer\(/g), 3, "deleteAnswer() has a new caller");
  assert.match(code(bodyOf(SCRIPT, "editAnswer")), /if \(!v\) return deleteAnswer\(moduleKey, entry\.id\);/);
  /* A hypothesis: the × on the author's own. */
  assert.match(code(bodyOf(SCRIPT, "renderHypotheses")),
    /if \(h\.cid === clientId\) \{[\s\S]*deleteHypothesis\(id\)/,
    "renderHypotheses() no longer keeps the delete for the hypothesis's own author");
  assert.strictEqual(count(script, /\bdeleteHypothesis\(/g), 2, "deleteHypothesis() has a new caller");
  /* A reply: written, and never edited or removed by anybody. */
  assert.doesNotMatch(script + code(ADMIN), /refAnswerReplies[^;\n]*\.(set|update|remove|transaction)\(/,
    "a reply is now rewritten or removed by the client: by whom?");
  /* An inline edit is two CHILD writes of the entry — its history, then its
     text — so it is the entry's own rule that lets them through. */
  assert.match(code(bodyOf(SCRIPT, "editAnswer")),
    /ref\.child\("edits"\)\.push\(\{ text: priorText, by: myName, at: serverNow\(\) \}\)\s*\.then\(\(\) => ref\.child\("text"\)\.set\(v\)\)/,
    "editAnswer() no longer appends to `edits` and then overwrites `text`");
});

test("the decision is locked in by one write, which only ever creates it", () => {
  /* commitDecision() is a transaction that writes when the node is empty and
     aborts otherwise — so "written once" refuses nothing the client does.
     Nothing unlocks a decision: there is no other write to the node. */
  assert.match(code(bodyOf(SCRIPT, "commitDecision")),
    /refVotes\.child\(decisionId\)\.child\("committed"\)\.transaction\(cur =>\s*\(cur == null \? \{ choice: best, at: serverNow\(\) \} : undefined\)/,
    "commitDecision() no longer creates `committed` only when it is empty");
  assert.strictEqual(count(code(SCRIPT) + code(ADMIN), /\.child\("committed"\)/g), 1,
    "`committed` has a second writer or reader by path: does it rewrite or remove a locked-in decision?");
});
