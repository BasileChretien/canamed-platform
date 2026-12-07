"use strict";
/* scripts/lib/restore-consent.js
 *
 * WHERE A RESTORE PUTS THE CONSENT RECORDS. Pure, no I/O.
 *
 * The nightly archive holds each participant's consent record inside their
 * pool row, `pool/<cid>/consent`: backup-sessions.js folds the private record
 * into it (lib/consent-record.js), and a snapshot from before shell v208 has
 * it there anyway. The archive keeps that shape on purpose: every snapshot
 * already taken reads the same way, and the erasure suppression
 * (lib/suppression.js), which removes an erased participant's pool row, takes
 * their consent copy with it.
 *
 * But the pool is read by every member of the session, and since v208 the
 * record lives in its own node, readable by its owner and the session's
 * facilitators only:
 *
 *   consents/<code>/<cid>                default tree
 *   consents/orgs/<slug>/<code>/<cid>    organisation tree
 *
 * A restore that wrote the body back as archived put every record where the
 * whole session could read it again. So the restore, AFTER the suppression has
 * been applied, takes the copy out of every pool row (unfoldConsent) and
 * writes it to the private node (planConsentWrites), in the same multi-path
 * update as the session. assertNoPoolConsent() is the last check before that
 * update: it refuses one that would put a copy back in a pool row.
 *
 * WHICH PARTICIPANTS. Only client ids that have a pool row in the restored
 * session body (after the suppression and the unfold). Nothing is written or
 * created for any other client id: a participant who is not in the snapshot
 * (who joined after it, or belongs to another session that reused the code)
 * is no longer in the session after a restore; a private consent record they
 * already had is left exactly as it is, and a consent copy in their live pool
 * row goes with the session body. The one deletion outside that set: a live
 * record of a client id the suppression list names for this session (a
 * leftover the erasure could not reach).
 *
 * WHAT IS WRITTEN. Readers see a participant's EFFECTIVE live consent,
 * effectiveConsent(livePoolCopy, livePrivateRecord), the one decision lib.js
 * and lib/consent-record.js make (the private record alone when there is no
 * pool copy that is an object); the restore removes the pool copy with the
 * session body.
 *   - Archived copy, no live copy at all: the archived record.
 *   - Archived copy and a live copy: narrowed() between the archived copy and
 *     the effective live consent. A flag is true only if it is the boolean
 *     true in both; a flag either lacks counts as not given (so an older
 *     archived copy, from a notice before a flag existed, turns that flag
 *     false). The version, date and other fields are the effective live
 *     consent's; an optional flag it lacks stays absent.
 *   - No archived copy, a live private record AND a live pool copy (both
 *     objects): the private record narrowed to what readers saw
 *     (privateNarrowed(): a flag it holds stays true only if true in it and
 *     in the effective live consent; its other fields kept); nothing when
 *     that is the record itself. No private record, or no pool copy: nothing
 *     (never a record created from a pool copy alone).
 * So, for participants in the restored session, a record is never wider than
 * the archived copy, and never wider than what readers saw live for one who
 * had a live consent. THE EXCEPTION: a refused participant (below) whose
 * private record is left as it is while their pool copy goes with the body.
 * What readers see widens only when that record is an object holding a flag
 * as true that readers did not see as true; those participants are counted
 * (handCheck) and the restore tells the operator to check them by hand. A
 * refused record that is not an object, or that says no more than readers
 * saw, widens nothing and is not in that count.
 * effectiveConsent() is used, not changed: it is shared with the client.
 *
 * EVERYTHING WRITTEN passes through sanitise(), which keeps only what the
 * consents rule accepts (database.rules.json, `consents/$sessionId/$clientId`,
 * which refuses any other field): see sanitise() for each field. A record the
 * rule would still refuse (no valid version or date) is not written: that
 * participant is refused and counted, like an archived one whose live private
 * record is not an object (fail closed: such a node is left as it is).
 */

const { isDeepStrictEqual } = require("node:util");
const { effectiveConsent } = require("../../docs/Third_session/PBL_platform/lib.js");

const isMap = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

/* A node whose keys are all small integers comes back from .val() (and so
   sits in an archive) as an ARRAY, null in the gaps. Client ids are chosen by
   the client, so a pool or a consents node can be one. Read it as the map it
   is: skipping it would leave a pool copy in place, or miss a live refusal. */
function asKeyed(v) {
  if (Array.isArray(v)) {
    const out = {};
    v.forEach((child, i) => { if (child !== null && child !== undefined) out[String(i)] = child; });
    return out;
  }
  return isMap(v) ? v : null;
}

/**
 * Take the consent copy out of every pool row of one archived session body.
 *
 * @param {object} session an archived session body
 * @returns {{session: object|null, records: Object<string, object>, notRecords: number}}
 *   session     a NEW body with no `pool/<cid>/consent`; a row whose only
 *               child was the copy is removed (the database keeps no empty
 *               node, so it would be gone after the write anyway)
 *   records     cid -> the copy, for each copy that is a record (an object)
 *   notRecords  copies that were not a record: dropped, written nowhere.
 *               effectiveConsent() reads them as absent, so no reader's
 *               answer changes.
 */
function unfoldConsent(session) {
  const out = JSON.parse(JSON.stringify(session === undefined ? null : session));
  const records = {};
  let notRecords = 0;
  if (!isMap(out) || asKeyed(out.pool) === null) return { session: out, records, notRecords };
  out.pool = asKeyed(out.pool);
  for (const cid of Object.keys(out.pool)) {
    const row = out.pool[cid];
    if (!isMap(row) || !hasOwn(row, "consent")) continue;
    if (isMap(row.consent)) records[cid] = row.consent;
    else if (row.consent !== null) notRecords++;
    delete row.consent;
    if (!Object.keys(row).length) delete out.pool[cid];
  }
  return { session: out, records, notRecords };
}

/* The four answers a consent record carries. workshop and research are
   required by the rules on consents/… (hasChildren), the other two optional. */
const FLAGS = ["workshop", "research", "transcript", "verification"];
const REQUIRED_FLAGS = ["workshop", "research"];
/* Every field the consents rule accepts; it refuses any other ($other: false).
   tests/restore-consent.test.js reads the rule and checks this list against it. */
const CONSENT_FIELDS = Object.freeze(FLAGS.concat(["version", "at", "purpose"]));
const VERSION_MAX = 40;

/**
 * The record as the consents rule accepts it, or null when it cannot be one.
 *   workshop, research    the boolean, or false when absent or not a boolean
 *                         (the rule requires both: not given = false)
 *   transcript,
 *   verification          the boolean, or dropped when absent or not a boolean
 *   version               kept if a string of at most 40 characters, else
 *                         dropped -> the record is refused (the rule requires it)
 *   at                    kept if a finite number, else dropped -> refused (the
 *                         rule requires it; its time window binds a client
 *                         writing now, not the Admin SDK restoring a past date)
 *   purpose               kept only as "teaching", in a teaching session, beside
 *                         research false and transcript not true (what the rule
 *                         asks); otherwise dropped
 *   anything else         dropped
 * @param {object} rec
 * @param {string} sessionPurpose the restored session's `purpose` (absent = research)
 */
function sanitise(rec, sessionPurpose) {
  const out = {};
  for (const k of FLAGS) {
    if (typeof rec[k] === "boolean") out[k] = rec[k];
    else if (REQUIRED_FLAGS.includes(k)) out[k] = false;
  }
  if (typeof rec.version === "string" && rec.version.length <= VERSION_MAX) out.version = rec.version;
  if (typeof rec.at === "number" && Number.isFinite(rec.at)) out.at = rec.at;
  if (rec.purpose === "teaching" && sessionPurpose === "teaching"
      && out.research === false && out.transcript !== true) out.purpose = "teaching";
  return out.version !== undefined && out.at !== undefined ? out : null;
}

/**
 * The archived copy narrowed by `seen`, the effective live consent: a flag is
 * true only if it is the boolean true in both; a flag `seen` lacks (or holds as
 * anything but a boolean) is not given. The other fields are `seen`'s.
 * sanitise() then shapes it.
 */
function narrowed(seen, archived) {
  const out = Object.assign({}, seen);
  for (const k of FLAGS) {
    if (typeof seen[k] !== "boolean") { delete out[k]; continue; }
    out[k] = seen[k] === true && archived[k] === true;
  }
  return out;
}

/**
 * A private record narrowed to `seen` (the effective live consent): a flag it
 * holds stays true only if it is the boolean true in the record AND in
 * `seen`; every other field is the record's. Never a true flag the record
 * did not hold. sanitise() then shapes it.
 */
function privateNarrowed(priv, seen) {
  const out = Object.assign({}, priv);
  for (const k of FLAGS) {
    if (hasOwn(priv, k)) out[k] = priv[k] === true && seen[k] === true;
  }
  return out;
}

/* True when `rec` holds a flag as the boolean true that `other` (a record, or
   null for none) does not hold as true. */
function saysYesWhereSeenNot(rec, other) {
  return FLAGS.some((k) => rec[k] === true && !(other && other[k] === true));
}

/* The consent copies in a live pool node: cid -> copy, objects only. A copy
   that is not an object is left out, as every reader leaves it out
   (effectiveConsent() reads it as absent). */
function livePoolCopies(livePool) {
  const pool = asKeyed(livePool) || {};
  const out = {};
  for (const cid of Object.keys(pool)) {
    if (isMap(pool[cid]) && isMap(pool[cid].consent)) out[cid] = pool[cid].consent;
  }
  return out;
}

/**
 * The consent writes for one restored session (see the header for the rule).
 *
 * @param {object} args
 * @param {string} args.consentsPath  the location's consentsPath (session-trees.js)
 * @param {Object<string, object>} args.records  from unfoldConsent()
 * @param {object|null} args.restoredPool  the restored body's pool (unfoldConsent()'s
 *   session.pool): only a client id with a row there gets a record
 * @param {object|null} args.live  what the database holds at consentsPath now
 * @param {object|null} [args.livePool]  what it holds at <session>/pool now
 * @param {string} [args.sessionPurpose]  the restored body's `purpose`
 * @param {Set<string>} [args.erasedClientIds]  client ids the suppression list
 *   names for this session. None gets a record; a live record of theirs (a
 *   leftover the erasure could not reach) is removed in the same update.
 * @returns {{updates: object, written: number, combined: number, withheld: number,
 *            leftoversRemoved: number, refused: number, handCheck: number,
 *            noRow: number, liveNarrowed: number, liveReshaped: number}}
 *   updates   path -> value, to merge into the restore's update. Never the
 *             whole consents node.
 *   written   records written to their private node
 *   combined  of those, ones narrowed against an effective live consent
 *   withheld  archived records of erased participants, not written
 *   refused   participants who would have got a record, but whose live
 *             private record is not an object, or whose record the consents
 *             rule would refuse: nothing written, the node left as it is
 *   handCheck of the refused, those whose remaining private record is an
 *             object holding a flag as true that readers did not see as true:
 *             their pool copy goes with the body, so what readers see widens to
 *             that yes; the operator checks these by hand
 *   liveNarrowed  participants in the restored body with no archived copy,
 *             whose private record is rewritten with a flag it held as true
 *             now not true (readers did not see it as true; the pool copy goes)
 *   liveReshaped  the same participants whose private record is rewritten in
 *             the consents rule's shape only (a field dropped, a flag made a
 *             boolean or added as false), no true flag changed
 *   noRow     archived records whose client id has no pool row in the
 *             restored body (the row held nothing but the copy): not written
 */
function planConsentWrites({ consentsPath, records, restoredPool, live, livePool, sessionPurpose, erasedClientIds }) {
  const erased = erasedClientIds || new Set();
  const current = asKeyed(live) || {};
  const rowsNow = asKeyed(restoredPool) || {};
  const poolCopies = livePoolCopies(livePool);
  const recs = records || {};
  const updates = {};
  const tally = { written: 0, combined: 0, withheld: 0, leftoversRemoved: 0, refused: 0,
                  handCheck: 0, noRow: 0, liveNarrowed: 0, liveReshaped: 0 };
  const has = (o, cid) => hasOwn(o, cid) && o[cid] !== null && o[cid] !== undefined;
  /* A refusal leaves the private record as it is while a live pool copy goes
     with the body. Only when that record holds a yes readers did not see as
     yes does what they see widen: those are counted for a hand check. */
  const refuse = (priv, seen) => {
    tally.refused++;
    if (isMap(priv) && saysYesWhereSeenNot(priv, seen)) tally.handCheck++;
  };
  for (const cid of Object.keys(recs)) {
    if (!has(recs, cid)) continue;
    if (erased.has(cid)) { tally.withheld++; continue; }
    if (!has(rowsNow, cid)) { tally.noRow++; continue; }
    const priv = has(current, cid) ? current[cid] : undefined;
    /* Not an object: readers see no private record at all, nothing can widen. */
    if (priv !== undefined && !isMap(priv)) { refuse(priv, null); continue; }
    /* What readers see today: the same call, argument order and all, that
       lib.js and lib/consent-record.js make. null when neither copy exists. */
    const seen = effectiveConsent(poolCopies[cid], priv);
    const record = sanitise(seen ? narrowed(seen, recs[cid]) : recs[cid], sessionPurpose);
    if (record === null) { refuse(priv, seen); continue; }
    if (seen) tally.combined++;
    updates[consentsPath + "/" + cid] = record;
    tally.written++;
  }
  /* In the restored body with NO archived copy: only a private record AND a
     live pool copy (both objects) lead to a write, the private record
     narrowed to what readers saw. Never a record from a pool copy alone. */
  for (const cid of Object.keys(rowsNow)) {
    if (has(recs, cid) || erased.has(cid) || !has(rowsNow, cid)) continue;
    const priv = has(current, cid) ? current[cid] : undefined;
    if (!isMap(priv) || !poolCopies[cid]) continue;
    const seen = effectiveConsent(poolCopies[cid], priv);
    const record = sanitise(privateNarrowed(priv, seen), sessionPurpose);
    if (record === null) { refuse(priv, seen); continue; }
    if (isDeepStrictEqual(record, priv)) continue;
    updates[consentsPath + "/" + cid] = record;
    /* Narrowed: a yes of the record is no longer yes. Otherwise the record
       was only put in the rule's shape (a field dropped, a flag made boolean). */
    if (saysYesWhereSeenNot(priv, record)) tally.liveNarrowed++;
    else tally.liveReshaped++;
  }
  for (const cid of erased) {
    if (has(current, cid)) {
      updates[consentsPath + "/" + cid] = null;
      tally.leftoversRemoved++;
    }
  }
  return Object.assign({ updates }, tally);
}

const SESSION_ROOT = /^(sessions\/[^/]+|orgs\/[^/]+\/sessions\/[^/]+)$/;

/**
 * Every pool consent path a multi-path update would write: a key that is one,
 * or a value that holds one below its key. Only paths under a session root
 * (sessions/<code>, orgs/<slug>/sessions/<code>) count.
 * @param {object} updates path -> value
 * @returns {string[]}
 */
function poolConsentPaths(updates) {
  const found = [];
  const visit = (p, v) => {
    const segs = p.split("/");
    const n = segs.length;
    if (n >= 3 && segs[n - 3] === "pool" && segs[n - 1] === "consent"
        && SESSION_ROOT.test(segs.slice(0, n - 3).join("/"))) {
      if (v !== null && v !== undefined) found.push(p);
      return;
    }
    const node = asKeyed(v);
    if (node === null) return;
    /* Below a session root only `pool` can lead to a copy: the rest of the
       body (rooms, answers, chat) is not walked. */
    if (SESSION_ROOT.test(p)) { if (hasOwn(node, "pool")) visit(p + "/pool", node.pool); return; }
    for (const k of Object.keys(node)) visit(p + "/" + k, node[k]);
  };
  for (const key of Object.keys(updates || {})) {
    const p = key.split("/").filter(Boolean).join("/");
    /* A key above the session roots (sessions, orgs/<slug>…): walk down. */
    visit(p, updates[key]);
  }
  return found.sort();
}

/** Throw when an update would put a consent copy in a pool row. */
function assertNoPoolConsent(updates) {
  const bad = poolConsentPaths(updates);
  if (bad.length) {
    throw new Error("refusing to write " + bad.length + " consent cop" + (bad.length === 1 ? "y" : "ies") +
      " into a pool row, which every member of the session reads (lib/restore-consent.js)");
  }
}

module.exports = { unfoldConsent, planConsentWrites, poolConsentPaths, assertNoPoolConsent, sanitise, CONSENT_FIELDS, VERSION_MAX };
