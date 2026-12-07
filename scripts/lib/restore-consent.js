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
 * there). Before the restore, readers see the merge of a participant's live
 * private record and any consent copy still in their live pool row; the
 * restore replaces the session body, so that pool copy disappears. Where
 * either live copy exists, the record written is narrowed():
 *   - a flag is true only if it is true in the archived copy AND in every
 *     live copy; a flag a live copy does not hold counts as not given;
 *   - the version, date and other fields are the live record's (the private
 *     one, else the pool copy);
 *   - a flag is written only if a live copy holds it, or the rules require it
 *     (workshop, research: then false when no live copy holds it); an
 *     optional flag no live copy holds stays absent, as readers saw it.
 * So a restore can narrow a participant's consent and never widen it. This is
 * stricter than effectiveConsent() (lib.js), where a copy that alone holds a
 * flag decides it; that function is shared with the client and is not changed.
 * A participant the archive does not hold keeps their private record, narrowed
 * by their live pool copy if they had one. A live private record that is not
 * an object refuses that participant: nothing is written for them, and the
 * node stays as it is (with no pool copy left after the restore, readers read
 * it as no consent).
 */

const { isDeepStrictEqual } = require("node:util");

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
 * The record written where the database already holds something for this
 * participant: the LIVE copies (their private record, and a consent copy
 * still in their live pool row) against the archived one.
 *
 * A flag is true only if it is true in EVERY copy: the archived one and each
 * live one. A flag a live copy does not hold counts as not given. Deliberately
 * NOT effectiveConsent(), which lets a copy that alone holds a flag decide it:
 * an archived transcript:true would then appear under a live record whose
 * notice never asked for it, where readers saw nothing before the restore.
 *
 * Shape: the base live record (the private one, else the pool copy) with its
 * own version, date and anything else it holds; a flag is written only if a
 * live copy holds it, or the rules require it (workshop, research), and then
 * as a boolean. An optional flag no live copy holds stays absent, as it was.
 */
function narrowed(base, liveCopies, archived) {
  const all = archived ? liveCopies.concat([archived]) : liveCopies;
  const out = Object.assign({}, base);
  for (const k of FLAGS) {
    if (!REQUIRED_FLAGS.includes(k) && !liveCopies.some((c) => hasOwn(c, k))) { delete out[k]; continue; }
    out[k] = all.every((c) => c[k] === true);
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
 * The consent writes for one restored session.
 *
 * @param {object} args
 * @param {string} args.consentsPath  the location's consentsPath (session-trees.js)
 * @param {Object<string, object>} args.records  from unfoldConsent()
 * @param {object|null} args.live  what the database holds at consentsPath now
 * @param {object|null} [args.livePool]  what it holds at <session>/pool now.
 *   The restore replaces the session body, so a consent copy there disappears
 *   with it; its refusals are carried into the private record first.
 * @param {Set<string>} [args.erasedClientIds]  client ids the suppression list
 *   names for this session. None gets a record; a live record of theirs (a
 *   leftover the erasure could not reach) is removed in the same update.
 * @returns {{updates: object, written: number, combined: number,
 *            withheld: number, leftoversRemoved: number, refused: number,
 *            liveNarrowed: number}}
 *   updates       path -> value, to merge into the restore's update. Never the
 *                 whole consents node.
 *   written       archived records written to their private node
 *   combined      of those, ones narrowed against a live copy (narrowed())
 *   refused       client ids whose live private record is not an object: no
 *                 write for them, the node left as it is (with the pool copy
 *                 gone, readers read it as no consent). Fail closed: not "no
 *                 record", which would let the archived copy stand alone.
 *   liveNarrowed  live private records the archive does not hold, narrowed by
 *                 the live pool copy that the restore removes
 */
function planConsentWrites({ consentsPath, records, live, livePool, erasedClientIds }) {
  const erased = erasedClientIds || new Set();
  const current = asKeyed(live) || {};
  const poolCopies = livePoolCopies(livePool);
  const recs = records || {};
  const updates = {};
  const tally = { written: 0, combined: 0, withheld: 0, leftoversRemoved: 0, refused: 0, liveNarrowed: 0 };
  const has = (o, cid) => hasOwn(o, cid) && o[cid] !== null && o[cid] !== undefined;
  const cids = new Set(Object.keys(recs).concat(Object.keys(poolCopies)));
  for (const cid of cids) {
    if (erased.has(cid)) { if (has(recs, cid)) tally.withheld++; continue; }
    const priv = has(current, cid) ? current[cid] : undefined;
    if (priv !== undefined && !isMap(priv)) { tally.refused++; continue; }
    const liveCopies = [priv, poolCopies[cid]].filter(isMap);
    if (has(recs, cid)) {
      tally.written++;
      if (!liveCopies.length) { updates[consentsPath + "/" + cid] = recs[cid]; continue; }
      tally.combined++;
      updates[consentsPath + "/" + cid] = narrowed(liveCopies[0], liveCopies, recs[cid]);
    } else if (priv && poolCopies[cid]) {
      /* Not in the archive, but the live pool copy goes with the session body:
         its refusals move into the private record. Without a private record
         there is nothing to keep: the copy goes, and with it any consent. */
      const next = narrowed(priv, liveCopies, null);
      if (!isDeepStrictEqual(next, priv)) { updates[consentsPath + "/" + cid] = next; tally.liveNarrowed++; }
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
