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
 * and writes its own under its tab's id — which is bound to nobody, because
 * the facilitator's join binds none. It does not write an entry that names a
 * participant's id: with a bare "or the facilitator" anybody who proved the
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
 *   - RESIDUAL — that a FACILITATOR's entry is the facilitator's. Its tab id is
 *     bound to nobody, a binding is claimed by whoever writes it first, and
 *     the id is on every entry the facilitator wrote (and in its room claim,
 *     which the session's members can read). A participant can bind it to
 *     their own account; the rule then takes them for the author of those
 *     entries, lets them post more under that id — and refuses the
 *     facilitator's own next entry under it, since the id is now somebody
 *     else's. Not new with this rule (before it, every entry was every
 *     roommate's), and not closable in the rules: an entry carries no uid, and
 *     the binding's rule sees an id and a claimant, not who has been using the
 *     id. The repair is in the client — the facilitator's join binds its own
 *     id, as the participant's does. The last test of this file pins the
 *     client fact, and fails when that lands; the emulator spec pins what the
 *     rules then let a participant do, and says which lines to flip.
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
       an unbound id (the facilitator's own tab, whose join binds none); an id
       bound to the writer (a facilitator who had joined as a participant in
       the same tab). An id bound to SOMEBODY ELSE is none of the three. */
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
    /claimMembership\("participant"\)[\s\S]*ownClientId\(\)[\s\S]*claimClientMapping\(\)[\s\S]*_joinParticipantWireUp\(\)/,
    "the participant join no longer binds the client id before wiring up the pool");
  assert.match(code(bodyOf(SCRIPT, "claimClientMapping")),
    /db\.ref\(sPath\("clientMapping\/" \+ clientId\)\)[\s\S]*ref\.set\(currentUser\.uid\)/,
    "claimClientMapping() no longer binds clientMapping/<clientId> to the account");
  /* The id changes in one place after load, and that place is ahead of the
     binding in the chain above. */
  assert.strictEqual(count(code(SCRIPT), /\bclientId = mintClientId\(\)/g), 2,
    "clientId is assigned somewhere new: is it bound before an entry is written under it?");
  assert.match(code(bodyOf(SCRIPT, "ownClientId")), /clientId = mintClientId\(\)/);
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

test("RESIDUAL: a facilitator's client id is never bound — so the clause has a facilitator half, and the id can be taken", () => {
  /* The facilitator's join claims membership and nothing else; inside the
     first room it opens it holds a claim (the claim rule's facilitator
     branch) and is shown the room's own controls. An answer it writes there
     carries an id with no binding. Without the facilitator half that write —
     allowed before the author clause existed — would be refused.

     THE RESIDUAL (see the header). An id with no binding can be bound by
     anybody, so a participant can take the facilitator's and be its
     "author". The repair is here, in the client: bind the id in the
     facilitator's join. WHEN THAT LANDS THIS ASSERTION FAILS, and it is
     meant to: then flip the lines marked RESIDUAL in
     tests-e2e/emulator/room-entries-author-bound.spec.js (the participant's
     binding write becomes a refusal, and with it everything after it), and
     keep the facilitator half — "an unbound id" stops being the usual way
     through it and "the writer's own" takes over, and a facilitator must
     still be able to remove an entry. */
  const client = code(SCRIPT) + code(ADMIN);
  assert.strictEqual(count(client, /\bclaimClientMapping\(\)/g), 2,
    "claimClientMapping() is called somewhere new (expected: its definition, and the participant join). " +
    "If the facilitator's join now binds its client id, the residual is closed in the client: " +
    "flip the RESIDUAL lines in tests-e2e/emulator/room-entries-author-bound.spec.js");
  assert.match(code(bodyOf(SCRIPT, "joinAdmin")), /claimMembership\("admin"\)/,
    "joinAdmin() body not captured — the check below would pass on nothing");
  assert.doesNotMatch(code(bodyOf(SCRIPT, "joinAdmin")), /claimClientMapping|clientMapping/,
    "the facilitator's join now touches clientMapping: see the message above");
  for (const name of ["addAnswer", "initHypotheses", "openCounterBullet"]) {
    const body = code(bodyOf(SCRIPT, name));
    assert.ok(body.length > 200, `${name}() body not captured — the check below would pass on nothing`);
    assert.doesNotMatch(body, /isRoomAdmin/,
      `${name}() now distinguishes a facilitator: look again at whether its node needs the facilitator half`);
  }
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
