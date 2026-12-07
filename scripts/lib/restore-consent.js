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
 * WHAT IS ALREADY IN THE DATABASE (a restore over a session that is partly
 * there). Readers see a participant's EFFECTIVE live consent:
 * effectiveConsent(livePoolCopy, livePrivateRecord), the one decision lib.js
 * and lib/consent-record.js make (the private record alone when there is no
 * pool copy that is an object). The restore replaces the session body, so a
 * live pool copy disappears with it. Hence, per participant:
 *   - IN THE ARCHIVE, no live copy at all: the archived record, unchanged.
 *   - IN THE ARCHIVE, with a live copy: narrowed() between the archived copy
 *     and the effective live consent. A flag is true only if it is true in
 *     both; a flag the effective live consent lacks counts as not given, and
 *     so does one the archived copy lacks (an older archived copy, from a
 *     notice before a flag existed, turns that flag false). The version, date
 *     and other fields are the effective live consent's. A flag is written
 *     only if the effective live consent holds it, or the rules require it
 *     (workshop, research: then false); an optional flag it lacks stays absent.
 *   - NOT IN THE ARCHIVE, with a live pool copy: the effective live consent is
 *     written to the private node, so what readers see does not change when
 *     the pool copy goes; nothing is written when it equals the private record.
 *   - NOT IN THE ARCHIVE, no live pool copy: nothing changes.
 * So a restored consent is never wider than what readers saw live, and for an
 * archived participant never wider than the archive. effectiveConsent() is
 * used, not changed: it is shared with the client.
 * A live private record that is not an object blocks any write for that
 * participant (counted as `refused` when the restore would otherwise have
 * written or rewritten their record): the node stays as it is, and with no
 * pool copy left after the restore readers read it as no consent.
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

/**
 * The record written for an archived participant who has a live consent:
 * `seen` (the effective live consent) narrowed by the archived copy. A flag is
 * true only if it is true (the boolean) in both; a flag `seen` lacks counts as
 * not given. Shape: `seen` with its own version, date and other fields; a flag
 * is written only if `seen` holds it or the rules require it, and then as a
 * boolean. Never wider than `seen`, never wider than `archived`.
 */
function narrowed(seen, archived) {
  const out = Object.assign({}, seen);
  for (const k of FLAGS) {
    if (!REQUIRED_FLAGS.includes(k) && !hasOwn(seen, k)) { delete out[k]; continue; }
    out[k] = seen[k] === true && archived[k] === true;
  }
  return out;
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
 * @param {object|null} args.live  what the database holds at consentsPath now
 * @param {object|null} [args.livePool]  what it holds at <session>/pool now
 * @param {Set<string>} [args.erasedClientIds]  client ids the suppression list
 *   names for this session. None gets a record; a live record of theirs (a
 *   leftover the erasure could not reach) is removed in the same update.
 * @returns {{updates: object, written: number, combined: number,
 *            withheld: number, leftoversRemoved: number, refused: number,
 *            liveCarried: number}}
 *   updates      path -> value, to merge into the restore's update. Never the
 *                whole consents node.
 *   written      archived records written to their private node
 *   combined     of those, ones narrowed against an effective live consent
 *   withheld     archived records of erased participants, not written
 *   refused      participants whose record the restore would have written or
 *                rewritten, but whose live private record is not an object:
 *                nothing written, the node left as it is (fail closed)
 *   liveCarried  participants not in the archive whose effective live consent
 *                is written to the private node because their pool copy goes
 */
function planConsentWrites({ consentsPath, records, live, livePool, erasedClientIds }) {
  const erased = erasedClientIds || new Set();
  const current = asKeyed(live) || {};
  const poolCopies = livePoolCopies(livePool);
  const recs = records || {};
  const updates = {};
  const tally = { written: 0, combined: 0, withheld: 0, leftoversRemoved: 0, refused: 0, liveCarried: 0 };
  const has = (o, cid) => hasOwn(o, cid) && o[cid] !== null && o[cid] !== undefined;
  const cids = new Set(Object.keys(recs).concat(Object.keys(poolCopies)));
  for (const cid of cids) {
    if (erased.has(cid)) { if (has(recs, cid)) tally.withheld++; continue; }
    const priv = has(current, cid) ? current[cid] : undefined;
    const poolCopy = poolCopies[cid];
    const archived = has(recs, cid);
    /* Every cid here would be written or rewritten (an archived record, or a
       pool copy to carry over), so a malformed private record blocks a write. */
    if (priv !== undefined && !isMap(priv)) { tally.refused++; continue; }
    /* What readers see today: the same call, argument order and all, that
       lib.js and lib/consent-record.js make. null when neither copy exists. */
    const seen = effectiveConsent(poolCopy, priv);
    if (archived) {
      tally.written++;
      if (!seen) { updates[consentsPath + "/" + cid] = recs[cid]; continue; }
      tally.combined++;
      updates[consentsPath + "/" + cid] = narrowed(seen, recs[cid]);
    } else if (!(priv && isDeepStrictEqual(seen, priv))) {
      updates[consentsPath + "/" + cid] = seen;
      tally.liveCarried++;
    }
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

module.exports = { unfoldConsent, planConsentWrites, poolConsentPaths, assertNoPoolConsent };
