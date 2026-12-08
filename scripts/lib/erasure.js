/* scripts/lib/erasure.js
 *
 * Works out WHAT to erase for one participant. Pure: no Firebase, no I/O, no
 * clock. Callers apply the plan — `scripts/erase-participant.js` against the
 * live database, `scripts/lib/suppression.js` against an archived snapshot.
 *
 * THAT SHARING IS THE POINT. Annex VI G12 asks for erasure that reaches the
 * nightly archive as well as the live tree. If the archive were stripped by its
 * own separate code, the two would drift and the archive would quietly become
 * the copy that still holds the participant. One planner, two consumers, so
 * "the archive is treated like the live tree" is structurally true rather than
 * promised in a comment.
 *
 * IDENTITY. A participant appears under three different keys:
 *   - clientId  a per-browser id; ONE PERSON CAN HAVE SEVERAL in a session
 *   - uid       the Firebase auth uid
 *   - stableId  the cross-session research identifier
 * `sessions/$id/clientMapping/$clientId -> uid` and
 * `sessions/$id/stableIdMapping/$stableId -> uid` are the joins, so from any
 * one of the three the rest are derivable WITHIN a session. They are resolved
 * per session, never carried between sessions: clientIds are not global.
 *
 * WHAT IT DELIBERATELY WILL NOT DO. Some content records its author as a
 * display NAME (`by`) with no id beside it. This planner never matches on a
 * name: two students called "Sato Yuki" in one cohort is not a rare event, and
 * deleting a namesake's work in the name of erasure would be a worse defect
 * than the one being fixed. Name-only matches are reported as AMBIGUOUS for a
 * human to decide. Likewise `roomChat` turns carry no author at all (rules:
 * role/content/at), so a participant's chat cannot be separated from their
 * roommates'; that is reported as UNERASABLE rather than silently skipped.
 */

"use strict";

const { isLockedMapping } = require("./locked-mapping");
const { asKeyed } = require("./keyed");

/* Session-level nodes keyed directly by one of the three identifiers. */
const BY_CLIENT_ID = ["pool", "poll", "clientMapping"];
const BY_UID = ["members", "roomOf"];
const BY_STABLE_ID = ["stableIdMapping"];

/* Patterns below are relative to a room; "*" is any key at that level (a
   section slot, a vote, an entry). */

/* Room-level nodes keyed by clientId. `tests`, `survey` and the roleAssign
   assignments use $cid in the rules; the rest use $clientId. Same identifier,
   two spellings. The last two are LEGACY: the per-prompt reply lists, keyed
   `$promptIdx/$cid`, whose rules were removed on 2026-07-24 (#244); a session
   created before still holds them (scripts/lib/research-inclusion.js names
   them for the same reason). */
const ROOM_BY_CLIENT_ID = [
  "presence", "typing", "observers", "roleChoices", "tests", "survey",
  "moduleB/roleAssign/assignments", "sections/*/roleAssign/assignments",
  "moduleA/promptReplies/*", "moduleB/exchangeReplies/*",
];
const ROOM_BY_UID = ["uidMembers"];

/* votes/$voteId/ballots/<key>. The rules spell the wildcard $clientId, but
   castVote() keys a ballot by ballotKey(): the STABLE id on every current
   shell, the client id only as a fallback, and the rules accept the stable id
   through stableIdMapping. Both are planned. */
const ROOM_BALLOTS = "votes/*/ballots";

/* Room-level collections of authored entries that carry `cid`. Entries without
   one are matched on nothing but a name, so they are only reported.
   answersDeleted is NOT here: its `cid` is the DELETER's, so it has its own
   rule (planDeletedAnswers). */
const ROOM_AUTHORED = [
  "moduleA/hypotheses",
  "sections/*/hypotheses",
  "answers/moduleA",
  "answers/moduleB",
  "answers/moduleBranched",
  "answers/sections/*",
  "answerReplies/*",
  "events",
];

const ROOM_DELETED_ANSWERS = "answersDeleted";

/* Records whose `by` is the presser's CLIENT ID, not a name (the role-assign
   button; lib.js leaves that `by` alone when it pseudonymises names). The
   record stays, the assignments of others with it; the `by` naming the
   participant goes. */
const ROOM_CLIENT_ID_IN_BY = ["moduleB/roleAssign", "sections/*/roleAssign"];

/* Collections whose entries record their author by display name only, and a
   single record that does. Reported as AMBIGUOUS, never deleted. The `edits`
   logs sit inside answer and hypothesis entries and keep the superseded text
   under the editor's NAME. The rules let only the entry's author (its `cid`
   mapped to the writer's account), or a facilitator in the room, write an
   entry and so its log; an edit by the participant's name on another's entry
   is a namesake's, a facilitator's, or the author's under a changed name. An
   edit inside an entry this plan deletes goes with the entry, unreported. */
const ROOM_NAME_ONLY = [
  "moduleA/revealed", "sections/*/revealed", "sections/*/triage",
  "answers/moduleA/*/edits", "answers/moduleB/*/edits", "answers/moduleBranched/*/edits",
  "answers/sections/*/*/edits", "sections/*/hypotheses/*/edits",
];
const ROOM_NAME_ONLY_RECORDS = ["callForHelp"];

const NAME_ONLY_REASON = "attributed by display name only; no cid to confirm identity";
const UNRESOLVED_BALLOT_REASON =
  "ballot under a stable id the participant's pool row declares, which no stableIdMapping " +
  "row binds to anyone; nobody resolvable owns it, so it is not deleted";
const UNRESOLVED_ACCOUNT_REASON =
  "stable id declared by this participant's pool row, bound to an account this run did not " +
  "resolve. The pool row is filled by whoever wrote it, so this is a claim, not proof: " +
  "before running again with --uid, check that the account's own rows are this participant's";
/* answersDeleted. deleteAnswer() (script.js) copies the answer's text there
   with the DELETER's name and client id (`by`, `cid`) and nothing that names
   the author (bulletKey and university are not identities).

   WHOSE TEXT IT IS. The rules let a participant remove only an answer whose
   cid maps to their own account, so an entry under a participant's id holds
   that participant's own words. A facilitator in the room may remove anyone's
   answer (the site offers delete on one's own answer only; a direct write is
   accepted), so an entry under a facilitator's id may hold a student's words.

   WHO IS A FACILITATOR. The session's creator (`creatorUid`), and every
   account the caller names in `opts.facilitatorUids`: a co-facilitator's proof
   is outside the session (adminSecrets/<session>/proof/<uid>), so only a
   caller that reads the database can know one. The restore has only the
   snapshot: it names the erased account when its erasure record carries
   `facilitator: true` (lib/suppression.js), and no other co-facilitator, who
   is read there as a participant.
   NOT the waiting-list row: a participant's Leave removes theirs, and a
   facilitator who first joined as a participant keeps one.

   WHOSE ID IT IS. A client id bound (clientMapping) to an account that is not
   a facilitator's is a participant's. An id bound to nobody is nobody's that
   can be shown: the rules let only a facilitator write one into this log, and
   an erasure unbinds the ids of the person it erases.

   So, for an entry whose `cid` is
   - the erased person's, and they are a participant: DELETED, the text is
     theirs. If the archive was pushed and the removal refused (deleteAnswer
     pushes first), the answer is still live in the room, so no text is lost
     that the room does not still hold;
   - the erased person's, and they are a facilitator: REPORTED, never
     deleted. It may be the only copy of a student's words;
   - the erased person's, and the id is not bound to the account being erased
     (an id seeded with no binding, a leftover, a --client-id typed beside
     another person's --uid): REPORTED, never deleted;
   - someone else's, a participant's id: theirs. Not reported;
   - someone else's, a facilitator's or unbound id, or missing (older
     entries): REPORTED in every room the erased person left a trace in. It
     may hold their words. */
const DELETED_ANSWER_REASON = "deleted answer; its author is not recorded";
const DELETED_BY_FACILITATOR_REASON =
  "deleted answer archived under this id, which is a facilitator's: the text may be " +
  "another participant's, so it is not deleted";
const DELETED_UNBOUND_REASON =
  "deleted answer archived under this id, which is not bound to the account being erased " +
  "(or to any): whose text it is cannot be shown, so it is not deleted";

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

/* EVERY COLLECTION IS READ THROUGH keyed(). A node whose keys are small
   integers comes back from .val(), and sits in a snapshot, as an ARRAY
   (lib/keyed.js), and keys here are chosen by the client: a participant who
   joined as client id "3" has their row in an array pool. Read as "not an
   object, so nothing here", their rows were never planned, so the erasure
   left them and a restore wrote them back. keyed() gives the map either way.
   Lookups go through hasOwn() on that map, never on the array: "length" is an
   own property of an array, and "toString" is on every object's prototype. */
const keyed = (v) => asKeyed(v) || {};
const has = (node, key) => hasOwn(keyed(node), key);

/* The value at a relative path, each level read through keyed(). */
function child(node, path) {
  let cur = node;
  for (const seg of path.split("/")) {
    const map = keyed(cur);
    if (!hasOwn(map, seg)) return undefined;
    cur = map[seg];
  }
  return cur;
}

/* Every node matching `pattern` below `root`, as [relative path, node]. Each
   level is read through keyed(), so an array on the way is walked like a map. */
function nodesAt(root, pattern) {
  let level = [["", root]];
  for (const seg of pattern.split("/")) {
    const next = [];
    for (const [rel, node] of level) {
      const map = keyed(node);
      const keys = seg === "*" ? Object.keys(map) : (hasOwn(map, seg) ? [seg] : []);
      for (const k of keys) next.push([rel ? `${rel}/${k}` : k, map[k]]);
    }
    level = next;
  }
  return level;
}

/**
 * Resolve every identifier the participant holds IN THIS SESSION.
 *
 * @param {object} session one session subtree
 * @param {object} seed at least one of {uid, clientId, stableId}
 * @returns {{uid: string|null, clientIds: string[], stableIds: string[]}}
 */
function resolveIdentity(session, seed) {
  const s = keyed(session);
  const clientMapping = keyed(s.clientMapping);
  const stableMapping = keyed(s.stableIdMapping);

  /* Own keys only: `in` and a bare lookup read the prototype chain, so an id
     such as "toString" would resolve in a session that does not hold it. */
  const own = has;

  let uid = seed.uid || null;
  if (!uid && seed.clientId && own(clientMapping, seed.clientId)) uid = clientMapping[seed.clientId] || null;
  /* A locked client id (scripts/ops/lock-unbound-client-ids.js) is nobody's:
     its reserved value is not an account, and two locked ids are not one
     person. Cleared BEFORE the stable id is read, so a stable id given beside
     it still resolves the account. */
  if (isLockedMapping(uid)) uid = null;
  if (!uid && seed.stableId && own(stableMapping, seed.stableId)) uid = stableMapping[seed.stableId] || null;

  const clientIds = new Set();
  const stableIds = new Set();

  /* A seeded clientId belongs to the participant even when no mapping row
     exists yet — the join chain writes `pool` before `clientMapping`, so a
     participant who dropped out mid-join has the former and not the latter.
     Erasing only what is mapped would leave exactly those rows behind. */
  if (seed.clientId && (own(s.pool, seed.clientId) || own(clientMapping, seed.clientId))) {
    clientIds.add(seed.clientId);
  }
  if (seed.stableId && own(stableMapping, seed.stableId)) {
    stableIds.add(seed.stableId);
  }

  if (uid) {
    for (const cid of Object.keys(clientMapping)) {
      if (clientMapping[cid] === uid) clientIds.add(cid);
    }
    for (const sid of Object.keys(stableMapping)) {
      if (stableMapping[sid] === uid) stableIds.add(sid);
    }
  }

  return {
    uid,
    clientIds: [...clientIds].sort(),
    stableIds: [...stableIds].sort(),
  };
}

/**
 * The account each identifier of a request is bound to in this session, null
 * where the session binds it to nobody. resolveIdentity() takes every seed as
 * the same person's, so a request whose identifiers are bound to DIFFERENT
 * accounts would erase more than one account's data: the caller refuses it.
 *
 * A client id with no clientMapping row is read through the stable id its own
 * pool row declares (`claimed: true`). That row is its writer's claim, not
 * proof. It is used only to HOLD BACK: the erasure tool refuses the run, and
 * the restore leaves the id out of a purged-session record and says so
 * (lib/suppression.js). Neither deletes on it.
 *
 * @returns {{uid: string|null, clientId: string|null, stableId: string|null, claimed: boolean}}
 */
function seedAccounts(session, seed) {
  const s = keyed(session);
  const str = (v) => (typeof v === "string" && v !== "" ? v : null);
  const bound = (node, id) => (id && has(s[node], id) ? str(keyed(s[node])[id]) : null);
  /* A locked client id is bound to nobody (lib/locked-mapping.js). */
  let ofClient = seed.clientId ? accountOfClient(s, seed.clientId) : null;
  let claimed = false;
  if (!ofClient && seed.clientId) {
    const row = child(s, `pool/${seed.clientId}`);
    if (isObj(row)) ofClient = bound("stableIdMapping", str(row.stableId));
    claimed = ofClient !== null;
  }
  return { uid: str(seed.uid), clientId: ofClient, stableId: bound("stableIdMapping", seed.stableId), claimed };
}

/** The seeds bound to different accounts IN THIS SESSION ("uid", "clientId",
 *  "stableId"); empty when they agree. No account id is returned. */
function seedConflict(session, seed) {
  const accounts = seedAccounts(session, seed);
  const named = ["uid", "clientId", "stableId"].filter((k) => accounts[k] !== null);
  return new Set(named.map((k) => accounts[k])).size > 1 ? named : [];
}

/* One room's share of the plan, pushed onto `deletes` and `ambiguous`. */
function planRoom(room, base, who, deletes, ambiguous) {
  const { cids, sids, uid, names, unresolved } = who;
  const keyedBy = (pattern, ids) => {
    for (const [rel, node] of nodesAt(room, pattern)) {
      for (const id of ids) if (has(node, id)) deletes.push(`${base}/${rel}/${id}`);
    }
  };
  for (const pattern of ROOM_BY_CLIENT_ID) keyedBy(pattern, cids);
  if (uid) for (const pattern of ROOM_BY_UID) keyedBy(pattern, [uid]);

  /* Ballots: under every client id AND every stable id of the participant. */
  keyedBy(ROOM_BALLOTS, [...cids, ...sids]);
  for (const [rel, ballots] of nodesAt(room, ROOM_BALLOTS)) {
    for (const [sid, reason] of unresolved) {
      if (has(ballots, sid)) ambiguous.push({ path: `${base}/${rel}/${sid}`, reason });
    }
  }

  for (const pattern of ROOM_AUTHORED) {
    for (const [rel, entries] of nodesAt(room, pattern)) {
      const map = keyed(entries);
      for (const entryId of Object.keys(map)) {
        const e = map[entryId];
        if (!isObj(e)) continue;
        const path = `${base}/${rel}/${entryId}`;
        if (typeof e.cid === "string") {
          if (cids.has(e.cid)) deletes.push(path);
        } else if (typeof e.by === "string" && names.has(e.by)) {
          /* Authored by someone with this display name, with no id to confirm
             it. Never deleted automatically — see the header. */
          ambiguous.push({ path, reason: NAME_ONLY_REASON, by: e.by });
        }
      }
    }
  }

  for (const pattern of ROOM_NAME_ONLY) {
    for (const [rel, entries] of nodesAt(room, pattern)) {
      const map = keyed(entries);
      for (const entryId of Object.keys(map)) {
        const e = map[entryId];
        if (isObj(e) && typeof e.by === "string" && names.has(e.by)) {
          ambiguous.push({ path: `${base}/${rel}/${entryId}`, reason: NAME_ONLY_REASON, by: e.by });
        }
      }
    }
  }
  for (const pattern of ROOM_NAME_ONLY_RECORDS) {
    for (const [rel, rec] of nodesAt(room, pattern)) {
      if (isObj(rec) && typeof rec.by === "string" && names.has(rec.by)) {
        ambiguous.push({ path: `${base}/${rel}`, reason: NAME_ONLY_REASON, by: rec.by });
      }
    }
  }
  for (const pattern of ROOM_CLIENT_ID_IN_BY) {
    for (const [rel, rec] of nodesAt(room, pattern)) {
      if (isObj(rec) && typeof rec.by === "string" && cids.has(rec.by)) deletes.push(`${base}/${rel}/by`);
    }
  }
}

/* The accounts that are facilitators of this session (DELETED_ANSWER_REASON). */
function facilitatorsOf(s, opts) {
  const out = new Set();
  if (typeof s.creatorUid === "string" && s.creatorUid !== "") out.add(s.creatorUid);
  for (const u of (opts && opts.facilitatorUids) || []) if (typeof u === "string" && u !== "") out.add(u);
  return out;
}

/* The account a client id is bound to in this session, null when none: no
   clientMapping row, a value that is not a non-empty string, or the reserved
   value of a LOCKED id (lib/locked-mapping.js), which is nobody's. */
function accountOfClient(s, cid) {
  const account = has(s.clientMapping, cid) ? keyed(s.clientMapping)[cid] : undefined;
  return typeof account === "string" && account !== "" && !isLockedMapping(account) ? account : null;
}

/* One room's answersDeleted (the rule is at DELETED_ANSWER_REASON). Entries
   under the erased person's own ids are planned in every room; the others are
   reported only where `wasHere`. */
function planDeletedAnswers(s, room, base, who, wasHere, deletes, ambiguous) {
  const { cids, names, uid, facilitators } = who;
  const participantId = (cid) => {
    const account = accountOfClient(s, cid);
    return account !== null && !facilitators.has(account);
  };
  const map = keyed(room[ROOM_DELETED_ANSWERS]);
  for (const id of Object.keys(map)) {
    const e = map[id];
    if (!isObj(e)) continue;
    const path = `${base}/${ROOM_DELETED_ANSWERS}/${id}`;
    const cid = typeof e.cid === "string" ? e.cid : null;
    if (cid !== null && cids.has(cid)) {
      /* Decided on the account THIS id is bound to, not on the run's uid
         alone: --uid and --client-id typed together may name two people. */
      const account = accountOfClient(s, cid);
      const bound = account !== null;
      if (bound && facilitators.has(account)) ambiguous.push({ path, reason: DELETED_BY_FACILITATOR_REASON });
      else if (!uid || account !== uid) ambiguous.push({ path, reason: DELETED_UNBOUND_REASON });
      else deletes.push(path);
    } else if (cid === null && typeof e.by === "string" && names.has(e.by)) {
      /* No id at all, and the participant's display name: reported in every
         room, as any name-only entry is. */
      ambiguous.push({ path, reason: NAME_ONLY_REASON, by: e.by });
    } else if (wasHere && !(cid !== null && participantId(cid))) {
      ambiguous.push({ path, reason: DELETED_ANSWER_REASON });
    }
  }
}

/**
 * Build the erasure plan for one session subtree.
 *
 * @param {object} session the session subtree
 * @param {object} identity from resolveIdentity()
 * @param {{facilitatorUids?: string[]}} [opts] accounts holding a facilitator
 *   proof for this session, read by the caller (see DELETED_ANSWER_REASON)
 * @returns {{deletes: string[], ambiguous: object[]}}
 *   `deletes` are paths RELATIVE to the session root, deepest-last is not
 *   guaranteed — callers must not assume ordering.
 */
function planSessionErasure(session, identity, opts) {
  const s = keyed(session);
  const cids = new Set(identity.clientIds || []);
  const sids = new Set(identity.stableIds || []);
  const uid = identity.uid || null;

  const deletes = [];
  const ambiguous = [];

  for (const node of BY_CLIENT_ID) {
    for (const cid of cids) if (has(s[node], cid)) deletes.push(`${node}/${cid}`);
  }
  for (const node of BY_UID) {
    if (uid && has(s[node], uid)) deletes.push(`${node}/${uid}`);
  }
  for (const node of BY_STABLE_ID) {
    for (const sid of sids) if (has(s[node], sid)) deletes.push(`${node}/${sid}`);
  }

  /* The participant's display name, used only to RECOGNISE ambiguous entries —
     never to delete one. And the stable ids their pool rows declare: a ballot
     under one that no mapping row binds is reported, never deleted. */
  const names = new Set();
  const declared = new Set();
  for (const cid of cids) {
    const entry = child(s, `pool/${cid}`);
    if (isObj(entry) && typeof entry.name === "string") names.add(entry.name);
    if (isObj(entry) && typeof entry.stableId === "string") declared.add(entry.stableId);
  }
  /* Declared by a pool row and not resolved: never deleted, reported when
     - bound to NOBODY (no stableIdMapping row): nobody resolvable owns it;
     - bound to an account while this run resolved NONE (seeded by a client id
       with no clientMapping row): it may be theirs, and --uid would say.
     Bound to an account other than the one this run resolved, it is that
     account's: not touched, not named as this participant's. The uid is never
     put in the report. */
  const unresolved = new Map();
  for (const sid of declared) {
    if (sids.has(sid) || cids.has(sid)) continue;
    if (!has(s.stableIdMapping, sid)) unresolved.set(sid, UNRESOLVED_BALLOT_REASON);
    else if (!uid) {
      unresolved.set(sid, UNRESOLVED_ACCOUNT_REASON);
      ambiguous.push({ path: `stableIdMapping/${sid}`, reason: UNRESOLVED_ACCOUNT_REASON });
    }
  }

  const who = { cids, sids, uid, names, unresolved, facilitators: facilitatorsOf(s, opts) };
  const roomOfMine = uid ? child(s, `roomOf/${uid}`) : undefined;
  const rooms = keyed(s.rooms);
  for (const roomId of Object.keys(rooms)) {
    const room = asKeyed(rooms[roomId]);
    if (!room) continue;
    const base = `rooms/${roomId}`;
    const before = deletes.length;
    planRoom(room, base, who, deletes, ambiguous);
    const wasHere = deletes.length > before || (isObj(roomOfMine) && roomOfMine.room === roomId);
    planDeletedAnswers(s, room, base, who, wasHere, deletes, ambiguous);
  }

  /* NB there is no `unerasable` field here on purpose. The one thing that
     genuinely cannot be erased per participant — `roomChat`, whose turns carry
     no author — lives OUTSIDE the session subtree, so this function never sees
     it and could only ever return an empty list. An always-empty `unerasable`
     would read as "nothing is unerasable", which is the opposite of true.
     `scripts/erase-participant.js` reports it, at the level that can see it. */
  /* Nothing is reported from inside a node this plan deletes. */
  const unique = [...new Set(deletes)].sort();
  const underDeleted = (p) => unique.some((d) => p.startsWith(d + "/"));
  return {
    deletes: unique,
    ambiguous: ambiguous.filter((a) => !underDeleted(a.path)),
  };
}

/**
 * What is left under a client id that no longer resolves in this session.
 *
 * resolveIdentity() takes a seeded clientId only while `pool/<cid>` or
 * `clientMapping/<cid>` exists, and an erasure removes both. Something that
 * writes under the id AFTER the erasure — the consent migration putting a
 * record back at `consents/<code>/<cid>`, or a browser still open on the erased
 * participant writing `poll/<cid>` (the rules accept a write under an unmapped
 * id) — leaves a node no ordinary run can find. This plans those, and only
 * those: nodes KEYED BY the id, or entries carrying it as `cid`. Never a name:
 * with no pool row there is no name to recognise, and none is looked for.
 *
 * Nodes keyed by uid or stableId (rosters, users, roomChat authors, members)
 * are out of reach: with no mapping nothing joins the id to them.
 *
 * @param {object} session the session subtree
 * @param {string} clientId a database key (no / . # $ [ ])
 * @param {{consentRecord: boolean}} outside whether `<consentsPath>/<cid>`
 *   exists (the caller reads it; this module does no I/O)
 * @returns {null | {clientId: string, sessionDeletes: string[], consentRecord: boolean, kept: string[]}}
 *   null when the id still resolves (the ordinary plan owns it) or when
 *   nothing is left under it. `sessionDeletes` are relative to the session.
 *   `kept`: deleted-answer records archived under the id, which are never
 *   deleted here (nothing shows whose text they hold) and must be said.
 */
function planLeftoverClientId(session, clientId, outside) {
  if (typeof clientId !== "string" || clientId === "" || /[/.#$\[\]]/.test(clientId)) {
    throw new Error("a client id is a database key: it must not be empty or contain / . # $ [ ]");
  }
  if (resolveIdentity(session, { clientId }).clientIds.length) return null;
  const { deletes, ambiguous } = planSessionErasure(session, { uid: null, clientIds: [clientId], stableIds: [] });
  const kept = ambiguous.filter((a) => a.reason === DELETED_UNBOUND_REASON).map((a) => a.path);
  const consentRecord = !!(outside && outside.consentRecord === true);
  if (!deletes.length && !consentRecord && !kept.length) return null;
  return { clientId, sessionDeletes: deletes, consentRecord, kept };
}

/**
 * Apply a plan to a plain object (an archived session subtree). Returns a NEW
 * object; the input is not mutated, so a caller cannot half-erase a snapshot
 * and then fail.
 */
function applyPlan(session, plan) {
  let out = JSON.parse(JSON.stringify(session === undefined ? null : session));
  for (const p of plan.deletes || []) {
    const segs = p.split("/");
    const last = segs.pop();
    const parentPath = segs.join("/");
    /* Nothing there: nothing changes, not even a container's shape. */
    if (!has(segs.length ? child(out, parentPath) : out, last)) continue;
    /* AN ARRAY ON THE WAY BECOMES THE KEYED MAP IT IS before anything is taken
       out of it: never a splice, which would move every later entry to
       another participant's index, and no null or hole left standing in for
       the entry. The database has no arrays (it stores one as this same map,
       a null child being "absent"), so the restore's write stores the same
       either way; but every reader of the result before that write (the
       consent unfold, the pool-copy check) sees the entry gone, not a slot. */
    if (Array.isArray(out)) out = asKeyed(out);
    let cur = out;
    for (const seg of segs) {
      if (Array.isArray(cur[seg])) cur[seg] = asKeyed(cur[seg]);
      cur = cur[seg];
    }
    delete cur[last];
  }
  return out;
}

module.exports = {
  resolveIdentity,
  seedAccounts,
  seedConflict,
  planSessionErasure,
  planLeftoverClientId,
  applyPlan,
  /* exported for tests and for the runner's reporting */
  BY_CLIENT_ID,
  BY_UID,
  BY_STABLE_ID,
  ROOM_BY_CLIENT_ID,
  ROOM_BY_UID,
  ROOM_BALLOTS,
  ROOM_AUTHORED,
  ROOM_DELETED_ANSWERS,
  ROOM_CLIENT_ID_IN_BY,
  ROOM_NAME_ONLY,
  ROOM_NAME_ONLY_RECORDS,
};
