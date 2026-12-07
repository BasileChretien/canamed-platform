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

const { asKeyed } = require("./keyed");

/* Session-level nodes keyed directly by one of the three identifiers. */
const BY_CLIENT_ID = ["pool", "poll", "clientMapping"];
const BY_UID = ["members", "roomOf"];
const BY_STABLE_ID = ["stableIdMapping"];

/* Room-level nodes keyed by clientId. `tests` and `survey` use $cid in the
   rules; the rest use $clientId. Same identifier, two spellings. */
const ROOM_BY_CLIENT_ID = [
  "presence", "typing", "observers", "roleChoices", "tests", "survey",
];
const ROOM_BY_UID = ["uidMembers"];

/* Room-level collections of authored entries that carry `cid`. */
const ROOM_AUTHORED = [
  "moduleA/hypotheses",
  "answers/moduleA",
  "answers/moduleB",
  "answers/moduleBranched",
  "answerReplies",
  "events",
];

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
 * Build the erasure plan for one session subtree.
 *
 * @param {object} session the session subtree
 * @param {object} identity from resolveIdentity()
 * @returns {{deletes: string[], ambiguous: object[]}}
 *   `deletes` are paths RELATIVE to the session root, deepest-last is not
 *   guaranteed — callers must not assume ordering.
 */
function planSessionErasure(session, identity) {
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
     never to delete one. */
  const names = new Set();
  for (const cid of cids) {
    const entry = child(s, `pool/${cid}`);
    if (isObj(entry) && typeof entry.name === "string") names.add(entry.name);
  }

  const rooms = keyed(s.rooms);
  for (const roomId of Object.keys(rooms)) {
    const room = asKeyed(rooms[roomId]);
    if (!room) continue;
    const base = `rooms/${roomId}`;

    for (const node of ROOM_BY_CLIENT_ID) {
      for (const cid of cids) if (has(room[node], cid)) deletes.push(`${base}/${node}/${cid}`);
    }
    for (const node of ROOM_BY_UID) {
      if (uid && has(room[node], uid)) deletes.push(`${base}/${node}/${uid}`);
    }

    /* votes/$voteId/ballots/$clientId */
    const votes = keyed(room.votes);
    for (const voteId of Object.keys(votes)) {
      const ballots = child(votes[voteId], "ballots");
      for (const cid of cids) {
        if (has(ballots, cid)) deletes.push(`${base}/votes/${voteId}/ballots/${cid}`);
      }
    }

    for (const coll of ROOM_AUTHORED) {
      const entries = keyed(child(room, coll));
      for (const entryId of Object.keys(entries)) {
        const e = entries[entryId];
        if (!isObj(e)) continue;
        const path = `${base}/${coll}/${entryId}`;
        if (typeof e.cid === "string" && cids.has(e.cid)) {
          deletes.push(path);
        } else if (typeof e.by === "string" && names.has(e.by) &&
                   typeof e.cid !== "string") {
          /* Authored by someone with this display name, with no id to confirm
             it. Never deleted automatically — see the header. */
          ambiguous.push({
            path,
            reason: "attributed by display name only; no cid to confirm identity",
            by: e.by,
          });
        }
      }
    }
  }

  /* NB there is no `unerasable` field here on purpose. The one thing that
     genuinely cannot be erased per participant — `roomChat`, whose turns carry
     no author — lives OUTSIDE the session subtree, so this function never sees
     it and could only ever return an empty list. An always-empty `unerasable`
     would read as "nothing is unerasable", which is the opposite of true.
     `scripts/erase-participant.js` reports it, at the level that can see it. */
  return {
    deletes: deletes.sort(),
    ambiguous,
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
 * @returns {null | {clientId: string, sessionDeletes: string[], consentRecord: boolean}}
 *   null when the id still resolves (the ordinary plan owns it) or when
 *   nothing is left under it. `sessionDeletes` are relative to the session.
 */
function planLeftoverClientId(session, clientId, outside) {
  if (typeof clientId !== "string" || clientId === "" || /[/.#$\[\]]/.test(clientId)) {
    throw new Error("a client id is a database key: it must not be empty or contain / . # $ [ ]");
  }
  if (resolveIdentity(session, { clientId }).clientIds.length) return null;
  const { deletes } = planSessionErasure(session, { uid: null, clientIds: [clientId], stableIds: [] });
  const consentRecord = !!(outside && outside.consentRecord === true);
  if (!deletes.length && !consentRecord) return null;
  return { clientId, sessionDeletes: deletes, consentRecord };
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
  planSessionErasure,
  planLeftoverClientId,
  applyPlan,
  /* exported for tests and for the runner's reporting */
  BY_CLIENT_ID,
  BY_UID,
  BY_STABLE_ID,
  ROOM_BY_CLIENT_ID,
  ROOM_BY_UID,
  ROOM_AUTHORED,
};
