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
 * A RECORD ALREADY IN THE DATABASE (a restore over a session that is partly
 * there) is combined with the archived one through effectiveConsent(), the
 * one decision every reader uses (lib.js): a flag is true only if neither copy
 * says otherwise, so a restore can narrow a participant's consent and never
 * widen it. The live record is passed as the record and the archived copy as
 * the fallback, so the version and date kept are the live ones.
 */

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

/**
 * The consent writes for one restored session.
 *
 * @param {object} args
 * @param {string} args.consentsPath  the location's consentsPath (session-trees.js)
 * @param {Object<string, object>} args.records  from unfoldConsent()
 * @param {object|null} args.live  what the database holds at consentsPath now
 * @param {Set<string>} [args.erasedClientIds]  client ids the suppression list
 *   names for this session. None gets a record; a live record of theirs (a
 *   leftover the erasure could not reach) is removed in the same update.
 * @returns {{updates: object, written: number, combined: number,
 *            withheld: number, leftoversRemoved: number}}
 *   updates  path -> value, to merge into the restore's update. Never the
 *            whole consents node: a live record the archive does not hold is
 *            left as it is.
 */
function planConsentWrites({ consentsPath, records, live, erasedClientIds }) {
  const erased = erasedClientIds || new Set();
  const current = asKeyed(live) || {};
  const updates = {};
  const tally = { written: 0, combined: 0, withheld: 0, leftoversRemoved: 0 };
  for (const cid of Object.keys(records || {})) {
    if (erased.has(cid)) { tally.withheld++; continue; }
    const there = hasOwn(current, cid) ? current[cid] : undefined;
    if (isMap(there)) tally.combined++;
    updates[consentsPath + "/" + cid] = isMap(there) ? effectiveConsent(records[cid], there) : records[cid];
    tally.written++;
  }
  for (const cid of erased) {
    if (hasOwn(current, cid) && current[cid] !== null) {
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
