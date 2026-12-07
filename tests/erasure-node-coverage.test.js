/* tests/erasure-node-coverage.test.js
 *
 * `scripts/lib/erasure.js` knows the participant-keyed nodes by name. That list
 * is a hand-written copy of something the DATABASE RULES already state, and a
 * hand-written copy of a moving target goes stale — silently, and in the
 * direction that matters: add a node keyed by `$clientId` to the rules, forget
 * the planner, and every erasure from then on reports success while leaving the
 * new node behind. Nobody would notice, least of all the person who asked to be
 * erased.
 *
 * So the list is DERIVED here from `database.rules.json` and compared. Anything
 * the rules key by a participant identifier must either be handled by the
 * planner or appear in ACKNOWLEDGED below with a reason — a decision, in the
 * repository, rather than an omission.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const RULES = path.join(__dirname, "..", "docs", "Third_session", "PBL_platform",
                        "database.rules.json");
const rules = JSON.parse(fs.readFileSync(RULES, "utf8")).rules;

const {
  BY_CLIENT_ID, BY_UID, BY_STABLE_ID, ROOM_BY_CLIENT_ID, ROOM_BY_UID,
} = require("../scripts/lib/erasure");

/* The wildcard names the rules use for each identifier. `tests` and `survey`
   spell clientId as `$cid`; same identifier, different spelling. */
const CLIENT_KEYS = new Set(["$clientId", "$cid"]);
const UID_KEYS = new Set(["$uid"]);
const STABLE_KEYS = new Set(["$stableId"]);

/** Direct children of `node` whose only wildcard child is a participant key. */
function keyedChildren(node, keyset) {
  const out = [];
  for (const name of Object.keys(node || {})) {
    if (name.startsWith(".") || name.startsWith("$")) continue;
    const kid = node[name];
    if (!kid || typeof kid !== "object") continue;
    for (const wild of Object.keys(kid)) {
      if (keyset.has(wild)) out.push(name);
    }
  }
  return out.sort();
}

const session = rules.sessions.$sessionId;
const room = session.rooms.$roomId;

/* Nodes the planner deliberately does not key-delete, each with the reason.
   Adding to this list is a decision that shows up in review; leaving a node out
   of BOTH lists fails the test. */
const ACKNOWLEDGED = {
  /* Empty on purpose, and that is the honest state: as of 2026-09-03 every
     participant-keyed node the rules declare is handled by the planner, so
     there is nothing to excuse. The first draft of this file carried a
     "session:votes" entry, which the derivation never produces — an exception
     for a node that was never found reads as a considered decision and is
     really just dead config. The test below stops that recurring. */
};

function assertCovered(found, handled, scope) {
  const missing = found.filter(
    (n) => !handled.includes(n) && !(`${scope}:${n}` in ACKNOWLEDGED));
  assert.deepStrictEqual(missing, [],
    `these ${scope} nodes are keyed by a participant identifier in ` +
    `database.rules.json but scripts/lib/erasure.js does not handle them. An ` +
    `erasure would report success and leave them standing. Add each to the ` +
    `planner, or to ACKNOWLEDGED in this file with the reason.`);
}

test("every session node keyed by clientId is handled by the planner", () => {
  const found = keyedChildren(session, CLIENT_KEYS);
  assert.ok(found.length >= 3, "derivation found almost nothing — it broke");
  assertCovered(found, BY_CLIENT_ID, "session");
});

test("every session node keyed by uid is handled by the planner", () => {
  const found = keyedChildren(session, UID_KEYS);
  assert.ok(found.length >= 2, "derivation found almost nothing — it broke");
  assertCovered(found, BY_UID, "session");
});

test("every session node keyed by stableId is handled by the planner", () => {
  const found = keyedChildren(session, STABLE_KEYS);
  assert.ok(found.length >= 1, "derivation found almost nothing — it broke");
  assertCovered(found, BY_STABLE_ID, "session");
});

test("every room node keyed by clientId is handled by the planner", () => {
  const found = keyedChildren(room, CLIENT_KEYS);
  assert.ok(found.length >= 5, "derivation found almost nothing — it broke");
  assertCovered(found, ROOM_BY_CLIENT_ID, "room");
});

test("every room node keyed by uid is handled by the planner", () => {
  /* There are NONE as of 2026-09-03, and that is correct rather than a broken
     derivation: `uidMembers` was the only one and it was removed with the B1
     fix — vestigial, gating nothing, and self-assertable. So this test cannot
     use the "found at least one" anti-vacuity floor the others use. Instead it
     asserts the derivation still WORKS by checking it finds the session-level
     uid nodes, which do exist, and then covers whatever it finds at room level.
     The planner keeps ROOM_BY_UID populated on purpose — LEGACY sessions still
     contain uidMembers data that an erasure must reach. */
  assert.ok(keyedChildren(session, UID_KEYS).length >= 2,
    "the derivation itself is broken — it finds no uid-keyed session nodes " +
    "either, so a room-level result of zero proves nothing");
  const found = keyedChildren(room, UID_KEYS);
  assertCovered(found, ROOM_BY_UID, "room");
  assert.ok(ROOM_BY_UID.includes("uidMembers"),
    "the planner stopped handling uidMembers. The RULE is gone, but sessions " +
    "created before 2026-09-03 still hold the data, and erasure must still " +
    "reach it — a rule being deleted does not delete what it guarded.");
});

test("the org tree keys participants the same way as the default tree", () => {
  /* The planner runs on a session subtree and never sees which tree it came
     from, which is only safe while the two are shaped alike. They have drifted
     before — the `rosters` org branch was mis-nested for weeks. */
  const orgSession = rules.orgs.$orgSlug.sessions.$sessionId;
  for (const [keyset, label] of [[CLIENT_KEYS, "clientId"], [UID_KEYS, "uid"],
                                 [STABLE_KEYS, "stableId"]]) {
    const a = keyedChildren(session, keyset);
    const b = keyedChildren(orgSession, keyset);
    assert.deepStrictEqual(b.filter((n) => !a.includes(n)), [],
      `the org tree has ${label}-keyed session nodes the default tree does ` +
      `not, so the planner has never been told about them`);
  }
});

test("roomChat turns still carry no author — the ROOM must not learn who spoke", () => {
  /* Rewritten 2026-09-03. This used to assert the same thing for the opposite
     reason: that the absence of an author is why the chat is unerasable, and
     that gaining one would make the "unerasable" notice stale. The chat IS
     erasable now — but the fix deliberately did NOT put a uid on the turn.
     roomChat is readable by the whole room, RTDB .read cascades and cannot be
     revoked on a child, and any session member can map a uid to a name via
     clientMapping and pool. Attributing turns in place would have told every
     roommate who typed what. So the absence is now a PRIVACY invariant rather
     than a limitation, and it is still worth pinning. */
  const turn = rules.roomChat.$sessionId.$roomId.$turnId;
  const v = String(turn[".validate"] || "");
  assert.ok(!/child\('(uid|cid|clientId|by)'\)/.test(v),
    "roomChat turns now record an author IN THE TURN. That makes authorship " +
    "readable by every member of the room. If it was intended, the privacy " +
    "notice and the DPA need to say so; erasure does not require it — see " +
    "the roomChatAuthors tree.");
});

test("the roomChatAuthors index exists, in both trees, and NO CLIENT CAN READ IT", () => {
  /* The other half of the same design. The index is what makes a
     participant's chat erasable; its unreadability is what stops that
     costing the room's anonymity. A `.read` appearing here would silently
     undo the reason the index was put in a separate tree at all. */
  for (const [label, node] of [
    ["default", rules.roomChatAuthors && rules.roomChatAuthors.$sessionId],
    ["orgs", rules.roomChatAuthors && rules.roomChatAuthors.orgs
      && rules.roomChatAuthors.orgs.$orgSlug && rules.roomChatAuthors.orgs.$orgSlug.$sessionId],
  ]) {
    assert.ok(node, `${label}: roomChatAuthors branch is missing`);
    const leaf = node.$roomId.$turnId;
    assert.ok(leaf, `${label}: no $turnId leaf`);
    assert.match(leaf[".write"], /newData\.val\(\) === auth\.uid/,
      `${label}: the author is not pinned to the writer, so a participant ` +
      `could attribute a turn to someone else`);
    assert.match(leaf[".write"], /!data\.exists\(\)/,
      `${label}: the author row is not write-once`);
  }
  assert.ok(!/"\.read"/.test(JSON.stringify(rules.roomChatAuthors)),
    "roomChatAuthors declares a .read. The whole point of a separate tree is " +
    "that no client can read it — with a .read, recording the author tells " +
    "the room who spoke, which is exactly what putting a uid on the turn " +
    "would have done.");
});

test("ACKNOWLEDGED carries no exception for a node the rules do not have", () => {
  /* A stale exception is worse than none: it silently excuses a node name that
     no longer exists, and if that name ever comes BACK it arrives pre-excused
     and the coverage test stays green on a genuine gap. */
  const real = new Set([
    ...keyedChildren(session, CLIENT_KEYS).map((n) => `session:${n}`),
    ...keyedChildren(session, UID_KEYS).map((n) => `session:${n}`),
    ...keyedChildren(session, STABLE_KEYS).map((n) => `session:${n}`),
    ...keyedChildren(room, CLIENT_KEYS).map((n) => `room:${n}`),
    ...keyedChildren(room, UID_KEYS).map((n) => `room:${n}`),
  ]);
  const stale = Object.keys(ACKNOWLEDGED).filter((k) => !real.has(k));
  assert.deepStrictEqual(stale, [],
    "these exceptions name nodes the rules do not key by a participant " +
    "identifier. Remove them — an exception nobody needs is indistinguishable " +
    "from one that is load-bearing.");
});

/* ============================================================== DEEP DERIVATION
 *
 * WHY THE TESTS ABOVE MISSED NODES. They look at the DIRECT children of the
 * session and of a room whose wildcard is a participant key. Three kinds of
 * per-participant node are not that:
 *   - a node keyed by a participant id DEEPER down
 *     (moduleB/roleAssign/assignments/$cid, sections/$slot/roleAssign/…);
 *   - an ENTRY that carries its author as a `cid` field inside a collection
 *     (answers/sections/$slot/$entryId, sections/$slot/hypotheses/$entryId,
 *     answersDeleted/$pushId, answerReplies/$entryId/$replyId — the planner
 *     looked for `cid` one level above the reply);
 *   - a key whose wildcard is named $clientId but which holds a STABLE id too
 *     (votes/$voteId/ballots: castVote() keys it by ballotKey()).
 * The walk below derives the first two from the rules, at any depth, in both
 * trees. What it CANNOT derive, and the tests in
 * tests/erasure-ballots-authored.test.js pin instead: which identifier a
 * wildcard really holds (ballots), and whether a `by` field is a display name
 * or a client id (roleAssign's `by` is a client id; every other is a name).
 * Nor can it see a node the rules do not declare ($other: false refuses one).
 */

const {
  ROOM_AUTHORED: ROOM_AUTHORED_BY_CID, ROOM_DELETED_ANSWERS,
  ROOM_BALLOTS, ROOM_CLIENT_ID_IN_BY, ROOM_NAME_ONLY, ROOM_NAME_ONLY_RECORDS,
} = require("../scripts/lib/erasure");
/* Every collection the planner reads entry by entry for a `cid`. The log of
   deleted answers has a rule of its own (its `cid` is the deleter's). */
const ROOM_AUTHORED = [...ROOM_AUTHORED_BY_CID, ROOM_DELETED_ANSWERS];

const PARTICIPANT_KEYS = new Set([...CLIENT_KEYS, ...UID_KEYS, ...STABLE_KEYS]);

/* Does this rule node describe a record holding `field`: as a declared child,
   or named in its .validate (child('cid'), hasChildren([... 'by' ...])). */
function mentions(node, field) {
  if (!node || typeof node !== "object") return false;
  if (Object.prototype.hasOwnProperty.call(node, field)) return true;
  const v = String(node[".validate"] || "");
  return v.includes(`child('${field}')`) || new RegExp(`\\[[^\\]]*'${field}'[^\\]]*\\]`).test(v) ||
    v.includes(`hasChild('${field}')`);
}

/* Patterns relative to `root` (a non-participant wildcard is "*"):
     keyed    {pattern, key}  a participant-keyed node below `pattern`
     cidColl  pattern         a collection of entries that carry `cid`
     nameColl pattern         a collection of entries that carry `by`, no `cid`
     byRecord pattern         a fixed record that carries `by` (its children are
                              still walked: roleAssign holds keyed assignments) */
function derive(root, skip) {
  const out = { keyed: [], cidColl: [], nameColl: [], byRecord: [] };
  (function walk(node, rel) {
    for (const k of Object.keys(node)) {
      if (k.startsWith(".") || k === "$other" || (skip && !rel && skip.includes(k))) continue;
      const kid = node[k];
      if (!kid || typeof kid !== "object") continue;
      const isWild = k.startsWith("$");
      const here = rel ? `${rel}/${isWild ? "*" : k}` : (isWild ? "*" : k);
      if (PARTICIPANT_KEYS.has(k)) { out.keyed.push({ pattern: rel, key: k }); continue; }
      /* Entries are walked into too: a name-only record can sit inside an
         author-bound entry (the `edits` log of a shared group answer). */
      if (isWild && mentions(kid, "cid")) out.cidColl.push(rel);
      else if (isWild && mentions(kid, "by")) out.nameColl.push(rel);
      else if (!isWild && mentions(kid, "by")) out.byRecord.push(here);
      walk(kid, here);
    }
  })(root, "");
  for (const k of Object.keys(out)) {
    out[k] = k === "keyed" ? out[k] : [...new Set(out[k])].sort();
  }
  return out;
}

const orgRoom = rules.orgs.$orgSlug.sessions.$sessionId.rooms.$roomId;
const orgSession = rules.orgs.$orgSlug.sessions.$sessionId;
const TREES = [["default", room], ["orgs", orgRoom]];
const SESSION_TREES = [["default", session], ["orgs", orgSession]];

/* EVERY EXCEPTION LIST BELOW IS CHECKED FOR STALE ENTRIES, by the rule of the
   ACKNOWLEDGED test above: an exception for a node that is not there excuses
   that node in advance if it ever comes back. */

/* Name-only records that are not a participant's: written by the facilitator. */
const ACKNOWLEDGED_NAME_ONLY = {
  "score/manual": "manual score adjustments: written by the facilitator, `by` is the facilitator's name",
};
/* Session-level name-only collections that are not a participant's. */
const SESSION_ACK = { audit: "the facilitator's audit trail: `by` is the facilitator" };
/* Patterns the planner lists that the rules NO LONGER declare: sessions
   created before the rule went still hold the data. */
const LEGACY = {
  uidMembers: "rule removed 2026-09-03; sessions created before still hold it",
  "moduleA/promptReplies/*": "rule removed 2026-07-24 (#244); sessions created before still hold it",
  "moduleB/exchangeReplies/*": "rule removed 2026-07-24 (#244); sessions created before still hold it",
};

const plannerPatterns = () => [...ROOM_BY_CLIENT_ID, ...ROOM_BY_UID, ROOM_BALLOTS, ...ROOM_AUTHORED,
  ...ROOM_NAME_ONLY, ...ROOM_NAME_ONLY_RECORDS, ...ROOM_CLIENT_ID_IN_BY];
function rulePatterns(r) {
  const d = derive(r);
  return new Set([...d.keyed.map((k) => k.pattern), ...d.cidColl, ...d.nameColl, ...d.byRecord]);
}

test("DEEP: every room node keyed by a participant id, at any depth, both trees, is planned", () => {
  for (const [label, r] of TREES) {
    const { keyed } = derive(r);
    assert.ok(keyed.length >= 9, `${label}: derivation found almost nothing — it broke`);
    for (const { pattern, key } of keyed) {
      const handled = CLIENT_KEYS.has(key)
        ? ROOM_BY_CLIENT_ID.includes(pattern) || pattern === ROOM_BALLOTS
        : UID_KEYS.has(key) ? ROOM_BY_UID.includes(pattern) : false;
      assert.ok(handled, `${label}: rooms/$roomId/${pattern}/${key} is keyed by a participant id and ` +
        "scripts/lib/erasure.js does not plan it");
    }
  }
});

test("DEEP: every collection of entries carrying `cid`, at any depth, both trees, is an authored collection", () => {
  for (const [label, r] of TREES) {
    const { cidColl } = derive(r);
    assert.ok(cidColl.length >= 7, `${label}: derivation found almost nothing — it broke`);
    assert.deepStrictEqual(cidColl.filter((c) => !ROOM_AUTHORED.includes(c)), [],
      `${label}: entries here carry their author's client id and the planner never looks at them`);
  }
});

test("DEEP: every name-only collection or record is reported (AMBIGUOUS), handled as a client id, or acknowledged", () => {
  for (const [label, r] of TREES) {
    const { nameColl, byRecord } = derive(r);
    assert.ok(nameColl.length >= 3 && byRecord.length >= 2, `${label}: derivation found almost nothing`);
    assert.deepStrictEqual(nameColl.filter((c) => !ROOM_AUTHORED.includes(c) && !ROOM_NAME_ONLY.includes(c) &&
      !(c in ACKNOWLEDGED_NAME_ONLY)), [], `${label}: name-only entries the planner neither reports nor excuses`);
    assert.deepStrictEqual(byRecord.filter((c) => !ROOM_NAME_ONLY_RECORDS.includes(c) &&
      !ROOM_CLIENT_ID_IN_BY.includes(c)), [], `${label}: records with a \`by\` the planner does not look at`);
    assert.deepStrictEqual(Object.keys(ACKNOWLEDGED_NAME_ONLY).filter((k) => !nameColl.includes(k)), [],
      `${label}: ACKNOWLEDGED_NAME_ONLY excuses a collection the rules do not have`);
  }
});

test("DEEP: every pattern the planner lists names a node the rules have, in BOTH trees (or a legacy one, said so)", () => {
  for (const [label, r] of TREES) {
    const real = rulePatterns(r);
    for (const p of plannerPatterns()) {
      assert.ok(real.has(p) || p in LEGACY, `${label}: the planner lists ${p}, which the rules do not have`);
    }
    /* LEGACY stale check: an entry the rules declare again is not legacy, and
       one the planner no longer lists excuses nothing. */
    for (const p of Object.keys(LEGACY)) {
      assert.ok(!real.has(p), `${label}: LEGACY lists ${p}, which the rules declare: it is not legacy`);
      assert.ok(plannerPatterns().includes(p), `LEGACY lists ${p}, which the planner does not: remove it`);
    }
  }
});

test("DEEP: session-level records with an author field are planned or acknowledged, both trees", () => {
  for (const [label, sess] of SESSION_TREES) {
    const d = derive(sess, ["rooms"]);
    assert.deepStrictEqual(d.cidColl, [], `${label}: a session-level collection carries \`cid\`: plan it`);
    assert.deepStrictEqual(d.nameColl.filter((c) => !(c in SESSION_ACK)), [], `${label}: a session-level name-only collection`);
    assert.deepStrictEqual(Object.keys(SESSION_ACK).filter((k) => !d.nameColl.includes(k)), [],
      `${label}: SESSION_ACK excuses a collection the rules do not have`);
  }
});

/* OUTSIDE THE SESSIONS. Every position the rules key by a participant
   identifier outside the session subtrees (both trees: `orgs/<slug>/…` other
   than its sessions is walked too) is either REACHED — the REAL
   erase-participant, run on a fixture holding the participant in a default
   and an organisation session, sends a deletion matching that rules path — or
   acknowledged with the reason. */
const OUTSIDE_ID = /^\$(uid|clientId|cid|stableId|reporterUid)$/;
const OUTSIDE_REACHED = ["users", "rosters", "certIds", "consents"];
const OUTSIDE_ACK = {
  withdrawals: "the request itself: kept so the monitor can see it answered; the nightly sweep removes it",
  rateLimits: "LLM proxy counters by uid: swept by scripts/lib/rate-limit-retention.js",
  adminSecrets: "facilitator recovery proof by uid, not participant data",
  reports: "moderation reports by reporter uid: KEPT as evidence (owner's decision 2026-12-07); the run names each one",
  facilitatorGate: "facilitator allow-list",
  moderators: "moderator allow-list",
};
/* An acknowledgement that covers ONE position, not its whole tree: any other
   participant-keyed node that appears under the tree fails the test. */
const OUTSIDE_ACK_ONLY = { reports: ["reports/scenarios/$/$"] };
const shapeOf = (segs) => segs.map((s) => (s.startsWith("$") ? "$" : s)).join("/");
function outsidePatterns() {
  const out = [];
  (function walk(node, segs) {
    for (const k of Object.keys(node)) {
      if (k.startsWith(".")) continue;
      const kid = node[k];
      if (!kid || typeof kid !== "object") continue;
      const s = [...segs, k];
      if (s[0] === "sessions" || (s[0] === "orgs" && s[2] === "sessions")) continue;
      if (OUTSIDE_ID.test(k)) { out.push(s); continue; }
      walk(kid, s);
    }
  })(rules, []);
  return out;
}
const treeOf = (segs) => (segs[0] === "orgs" ? `orgs/${segs[2]}` : segs[0]);
const matches = (segs, p) => {
  const q = p.split("/");
  return q.length === segs.length && segs.every((s, i) => s.startsWith("$") || s === q[i]);
};

function outsideFixture() {
  const sess = () => ({
    created: { at: NOW - 5 * 86400000 },
    clientMapping: { cA: "uA", cB: "uB" }, members: { uA: true, uB: true },
    pool: { cA: { name: "Ann" }, cB: { name: "Ben" } },
  });
  return {
    sessions: { "LIVE-1": sess() },
    orgs: { o1: { sessions: { "ORG-1": sess() } } },
    users: { uA: { name: "Ann" }, uB: { name: "Ben" } },
    rosters: { sessions: { "LIVE-1": { uA: { name: "Ann" } } }, orgs: { o1: { sessions: { "ORG-1": { uA: { name: "Ann" } } } } } },
    certIds: { "LIVE-1": { cA: "cert-a" }, orgs: { o1: { "ORG-1": { cA: "cert-oa" } } } },
    consents: { "LIVE-1": { cA: { research: true } }, orgs: { o1: { "ORG-1": { cA: { research: true } } } } },
    reports: { scenarios: { sh1: { uA: { at: 1 }, uB: { at: 2 } } } },
  };
}
const NOW = Date.UTC(2026, 11, 7, 12);

test("OUTSIDE: every rules position keyed by a participant id outside the sessions is reached by the REAL script, or acknowledged", () => {
  const { runOpsScript } = require("./fixtures/run-ops-script");
  const patterns = outsidePatterns();
  const trees = new Set(patterns.map(treeOf));
  assert.ok(trees.size >= 8, "derivation found almost nothing: " + [...trees]);
  const r = runOpsScript("erase-participant.js", { tree: outsideFixture(), now: NOW,
    args: ["--uid", "uA"], env: { ERASE_CONFIRM: "1" } });
  assert.strictEqual(r.code, 0, r.out);
  const written = r.writes.flatMap((w) => w.paths);
  for (const segs of patterns) {
    const t = treeOf(segs);
    if (t in OUTSIDE_ACK) {
      if (t in OUTSIDE_ACK_ONLY) {
        assert.ok(OUTSIDE_ACK_ONLY[t].includes(shapeOf(segs)), `${segs.join("/")} is keyed by a participant ` +
          `identifier; the acknowledgement for ${t} covers only ${OUTSIDE_ACK_ONLY[t].join(", ")}`);
      }
      continue;
    }
    assert.ok(OUTSIDE_REACHED.includes(t), `${segs.join("/")} is keyed by a participant identifier and nothing ` +
      "erases it or says why");
    assert.ok(written.some((p) => matches(segs, p)), `${segs.join("/")}: the real erase-participant sent no ` +
      "deletion there for a participant who has a node there:\n" + written.join("\n"));
  }
  /* Stale checks. */
  assert.deepStrictEqual(OUTSIDE_REACHED.filter((t) => !trees.has(t)), [], "OUTSIDE_REACHED names a tree the rules do not key by a participant id");
  assert.deepStrictEqual(Object.keys(OUTSIDE_ACK).filter((t) => !trees.has(t)), [], "OUTSIDE_ACK names a tree the rules do not key by a participant id");
  const shapes = new Set(patterns.map(shapeOf));
  for (const t of Object.keys(OUTSIDE_ACK_ONLY)) {
    assert.ok(t in OUTSIDE_ACK, `OUTSIDE_ACK_ONLY narrows ${t}, which is not acknowledged`);
    assert.deepStrictEqual(OUTSIDE_ACK_ONLY[t].filter((s) => !shapes.has(s)), [], "OUTSIDE_ACK_ONLY names a position the rules do not have");
  }
  /* roomChat is keyed by turn, reached through the author index. */
  const src = fs.readFileSync(path.join(__dirname, "..", "scripts", "erase-participant.js"), "utf8");
  assert.ok(src.includes("roomChatAuthorsPath"), "roomChat turns are reached through roomChatAuthors");
  assert.ok(!written.includes("reports/scenarios/sh1/uB") && !written.includes("users/uB"), "another account's node was deleted");
});

/* A SECOND SOURCE: the research export's inclusion filter
   (scripts/lib/research-inclusion.js) keeps its own list of the places a
   participant's records sit, and it names nodes the rules NO LONGER declare
   (the per-prompt reply lists, keyed `$promptIdx/$cid`, whose rules #244
   removed on 2026-07-24: a session created before still holds them). The rules
   walk above cannot see those. What the export filters as one participant's,
   the erasure must reach. */
test("CROSS-CHECK: every place the research export filters by participant, the planner reaches", () => {
  const inc = require("../scripts/lib/research-inclusion");
  const er = require("../scripts/lib/erasure");
  const strip = (p) => p.replace(/\/\*$/, "");
  const missing = [];
  const need = (ok, what) => { if (!ok) missing.push(what); };
  for (const p of inc.ROOT_KEYED_BY_CLIENT_ID) need(er.BY_CLIENT_ID.includes(p), `session ${p}/$cid`);
  for (const p of inc.ROOM_KEYED_BY_CLIENT_ID) need(er.ROOM_BY_CLIENT_ID.includes(p), `room ${p}/$cid`);
  for (const p of inc.ROOM_KEYED_BY_CLIENT_ID_UNDER_INDEX) {
    need(er.ROOM_BY_CLIENT_ID.includes(`${p}/*`), `room ${p}/*/$cid (legacy)`);
  }
  for (const p of inc.ROOM_RECORDS_BY_CID) need(ROOM_AUTHORED.includes(strip(p)), `room ${p} (cid)`);
  for (const p of inc.ROOM_RECORDS_BY_CLIENT_ID_IN_BY) need(er.ROOM_CLIENT_ID_IN_BY.includes(p), `room ${p} (by = cid)`);
  for (const p of inc.ROOM_RECORDS_BY_NAME) {
    const q = strip(p);
    need(q === p ? er.ROOM_NAME_ONLY_RECORDS.includes(q) : ROOM_AUTHORED.includes(q) || er.ROOM_NAME_ONLY.includes(q),
      `room ${p} (by name: reported)`);
  }
  assert.deepStrictEqual(missing, [], "the export filters these as a participant's and the erasure never looks at them");
});
