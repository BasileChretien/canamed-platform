"use strict";
/* scripts/lib/consent-record.js
 *
 * WHERE A PARTICIPANT'S CONSENT RECORD IS, for the node scripts. Pure, no I/O.
 *
 * Until shell v208 the record (workshop / research / transcript / verification
 * flags, notice version, time) sat in the pool row, `pool/<cid>/consent`, and
 * every participant reads the whole pool: the waiting-room list, room
 * balancing and finding one's own room all need it. RTDB cannot hide one field
 * of a child, so every participant could read who had refused research use.
 * The record now has its own node, outside the session cascade:
 *
 *   consents/<code>/<cid>                default tree
 *   consents/orgs/<slug>/<code>/<cid>    organisation tree
 *
 * readable by its owner (clientMapping/<cid> == auth.uid) and the session's
 * facilitators only (database.rules.json).
 *
 * PHASE 1 AND 2. Sessions from before v208 hold the record in the pool row.
 * Since v214 (phase 2) the client has no pool-row fallback, the rules refuse a
 * new record there, and scripts/ops/move-pool-consent.js moves the old ones
 * (run by hand). Until it has run, and until a later change drops the
 * fallback, both places are read, through ONE decision: effectiveConsent() in the platform's lib.js — the
 * same function the facilitator's dashboard uses, so the browser and the
 * scripts cannot disagree about who is in. The new node is read first and the
 * pool row is the fallback. When both hold a record, a flag is false if either
 * copy says false (or holds anything but a boolean), the other copy decides a
 * flag one of them lacks, and it is true only if a copy says true and none
 * says otherwise. A withdrawal or a refusal recorded in either place excludes,
 * and research never becomes true unless a copy says so.
 *
 * HOW THE SCRIPTS USE IT. applyConsentRecords() folds the records into the
 * pool rows, in memory, before anything else looks at consent — the same move
 * applyWithdrawals() makes (scripts/lib/pseudonymise.js). Everything
 * downstream (research-inclusion.js, pseudonymise.js, the archive) keeps
 * reading `pool/<cid>/consent` and needs to know nothing about the new node.
 * The fold is in memory only, never written back to the database: the one
 * script that writes an archive back, restore-sessions.js, takes every copy
 * out of the pool rows again and writes it to the new node
 * (lib/restore-consent.js).
 *
 * A RECORD WITH NO POOL ROW IS NOT FOLDED. Inclusion needs a pool row (the
 * name, the room, the stableId the filter works from); inventing one from a
 * consent record would include a participant nothing else in the session
 * names. Such records are counted (`orphaned`) and otherwise ignored.
 */

const { effectiveConsent } = require("../../docs/Third_session/PBL_platform/lib.js");

const isMap = (v) => v !== null && typeof v === "object";
const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

/**
 * Fold a session's consent records into its pool rows.
 *
 * @param {object} session  the raw session subtree
 * @param {object} records  `consents/<code>` — { cid: record } (an array, if
 *                          the keys are integers, is read as a map)
 * @param {object} [report] counters to add to:
 *   records   consent records in the node
 *   folded    pool rows that now carry the effective record
 *   disagreed of those, rows whose own record and the new one both state a
 *             flag and differ on it (the stricter value was kept)
 *   orphaned  records with no pool row (ignored)
 * @returns {object} a NEW session; the input is not mutated
 */
function applyConsentRecords(session, records, report) {
  const out = JSON.parse(JSON.stringify(session === undefined ? null : session));
  const tally = report || {};
  for (const k of ["records", "folded", "disagreed", "orphaned"]) tally[k] = tally[k] || 0;
  if (!isMap(out)) return out;
  const recs = isMap(records) ? records : {};
  const pool = isMap(out.pool) ? out.pool : {};
  for (const cid of Object.keys(recs)) {
    if (!isMap(recs[cid])) continue;
    tally.records++;
    const row = hasOwn(pool, cid) ? pool[cid] : undefined;
    if (!isMap(row)) { tally.orphaned++; continue; }
    const merged = effectiveConsent(row.consent, recs[cid]);
    if (isMap(row.consent) && ["workshop", "research", "transcript", "verification"]
      .some((f) => hasOwn(recs[cid], f) && hasOwn(row.consent, f) && row.consent[f] !== recs[cid][f])) tally.disagreed++;
    row.consent = merged;
    tally.folded++;
  }
  return out;
}

module.exports = { applyConsentRecords, effectiveConsent };
