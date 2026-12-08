/* scripts/lib/suppression.js
 *
 * The bridge between an erasure and the nightly archive.
 *
 * WHY THIS EXISTS AT ALL. Deleting a participant from the live database does
 * not reach the up-to 90 nightly snapshots that already hold them
 * (`scripts/ops/pii-bucket-lifecycle.json`, DPA clause 2.8(b), Annex VI G12).
 * There are two defensible answers to that, and only one is affordable:
 *
 *   (a) rewrite every archived object on each erasure. Downloads and re-uploads
 *       up to 90 objects, and CREATES 90 fresh copies of everything else in the
 *       process — new writes of other people's data as the price of erasing one
 *       person's.
 *   (b) leave the snapshots to expire on their ordinary cycle, and guarantee
 *       the erased data can never come back out of them. This is the "put
 *       beyond use" position, and it is what the notice now describes to
 *       participants (PIS v10).
 *
 * (b) is chosen — but it is only worth anything if RESTORING is the one thing
 * that could bring the data back, and restoring honours the list. Before this
 * module there was no restore path at all, so "never selectively restored" was
 * a promise with no mechanism behind it and nothing to attach one to. That is
 * why `scripts/restore-sessions.js` exists in the same change, and why it
 * refuses to run when the list cannot be read.
 *
 * The suppression list is NOT a second copy of the person's data. A record
 * holds identifiers and the session it applies to — never a name, an e-mail or
 * any content. Keeping the erased values in order to know what to suppress
 * would defeat the erasure.
 */

"use strict";

const { resolveIdentity, seedAccounts, planSessionErasure, applyPlan } = require("./erasure");
const { asKeyed } = require("./keyed");

/* A record's list of ids, as an array or a keyed object (lib/keyed.js);
   absent or null is no ids. ANYTHING ELSE THROWS: a record whose list is a
   string or a number names somebody, and which participant cannot be told,
   so the restore stops rather than restoring them. The message names the
   field, never its value (an identifier). */
function idList(v, field) {
  if (v === undefined || v === null) return [];
  if (!isList(v)) {
    throw new Error(`a suppression record's ${field} is neither a list nor a map: refusing to guess whom it names`);
  }
  return Object.values(asKeyed(v) || {});
}

/* An array or a plain object: the two shapes .val() gives a list. */
function isList(v) {
  return Array.isArray(v) || (v !== null && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype);
}

/* WHY A RECORD WAS WRITTEN — a closed list, code -> the text that is stored.
 *
 * The header says a record holds identifiers only. `reason` was the exception
 * nobody had looked at: the tool stored whatever followed --reason, and an
 * operator answering a request by e-mail could as easily type "J. Dupont
 * asked on the phone" as "Art. 17 request". The ledger is never deleted or
 * rewritten, and two scheduled jobs read all of it every day on a hosted
 * runner; the participant notice describes what they read as the session's
 * identifier, the person's technical identifiers, a date and what was asked.
 * A free-text field cannot be promised to be only that. A fixed list can.
 *
 * To add a reason, add it here: it is then accepted by the tool, written by
 * buildRecord(), and recognised by the monitor's count of older free text. */
const ERASURE_REASONS = Object.freeze({
  "erasure-request": "erasure request",
  "art17": "Art. 17 request",
  "art7-3": "Art. 7(3) withdrawal",
  "appi35": "APPI Art. 35(5) request",
  "controller": "controller instruction",
});
const DEFAULT_REASON = ERASURE_REASONS["erasure-request"];

/**
 * The stored text for a reason given as a code ("art17") or as that text
 * itself ("Art. 17 request"), case-insensitively. Nothing given -> the default.
 * Anything else -> null: the caller refuses, it does not guess.
 */
function canonicalReason(given) {
  if (given === undefined || given === null) return DEFAULT_REASON;
  if (typeof given !== "string") return null;
  const wanted = given.trim().toLowerCase();
  for (const code of Object.keys(ERASURE_REASONS)) {
    if (wanted === code || wanted === ERASURE_REASONS[code].toLowerCase()) return ERASURE_REASONS[code];
  }
  return null;
}

/** Is this stored text one of the listed reasons? (For counting what is not.) */
function isListedReason(text) {
  return Object.values(ERASURE_REASONS).includes(text);
}

/** "code (text), code (text), …" — for a refusal that has to say what is accepted. */
function describeReasons() {
  return Object.keys(ERASURE_REASONS).map((code) => `${code} ("${ERASURE_REASONS[code]}")`).join(", ");
}

/**
 * Build a suppression record. Identifiers only — see the header.
 *
 * @param {object} args
 * @param {string} args.locationKey the session location this applies to
 * @param {object} args.identity from resolveIdentity()
 * @param {string} args.at ISO timestamp, passed in (this module has no clock,
 *   so a caller cannot get a different plan by running it at a different time)
 * @param {string} [args.reason] a code or text from ERASURE_REASONS; anything
 *   else throws
 * @param {number} [args.requestAt] the `at` of the request this answers; 0 or
 *   omitted when there was none in the queue
 * @param {boolean} [args.sessionPurged] the session was no longer in the
 *   database when this was written. Nothing was deleted from the live tree —
 *   the purge had already done that for everyone — and the record carries the
 *   uid alone: clientIds are resolved inside a session, and there was none to
 *   resolve them in. That is enough: applySuppression() re-resolves them
 *   against each snapshot it is applied to.
 * @param {boolean} [args.researchCopyChecked] with `sessionPurged`: the
 *   operator stated that the participant is not in the research copy. The
 *   record cannot show that it is true, only that it was said.
 * @param {boolean} [args.facilitator] the erased account held a facilitator
 *   proof for this session when the record was written (read from the
 *   database for a live session; the operator's word, --was-facilitator, for
 *   a purged one). A snapshot holds the session's creator and nothing about a
 *   co-facilitator, so without this a restore reads a co-facilitator as a
 *   participant and withholds the deleted-answer records under their id,
 *   which may hold a student's words (lib/erasure.js, DELETED_ANSWER_REASON).
 *   A yes or nothing, about the account the record already names: no new
 *   identifier.
 */
function buildRecord({ locationKey, identity, at, reason, requestAt, sessionPurged, researchCopyChecked,
                       facilitator }) {
  if (!locationKey) throw new Error("suppression record needs a locationKey");
  if (!at) throw new Error("suppression record needs an explicit `at`");
  /* WHICH REQUEST THIS ANSWERS: the `at` of the withdrawal record it was
     written for, copied — not compared. `at` above is the operator's clock;
     a request's `at` is the participant's device, which the rules let run up
     to a day behind the server. Deciding "answered" by comparing the two
     called a second request answered whenever its device was slow enough,
     and the purge then deleted it. 0 = written with no request in the queue.
     ALWAYS present, so a record that is matched by this stamp can be told
     from an older one that can only be compared by date.

     ANY FINITE NUMBER IS A VALID STAMP. It is whatever the request carries,
     and the rules ask that only to be a number in a window — not a whole one,
     and before the window existed, not a positive one. This used to demand a
     non-negative integer; one visitor write of `at: Date.now() + 0.5` then
     made a request the tool died on, and so could neither answer nor
     dismiss. The stamp is matched for equality and nothing else, so its
     shape does not matter. What is still refused is what a request's `at`
     cannot be (the tool reads it only when it is a number) or what the
     database cannot hold — a caller's mistake, not a visitor's. */
  const stamp = requestAt === undefined || requestAt === null ? 0 : requestAt;
  if (typeof stamp !== "number" || !Number.isFinite(stamp)) {
    throw new Error("a suppression record's requestAt is the `at` of the request " +
      "it answers (a number, as stored), or 0 when there is none");
  }
  const ids = identity || {};
  if (!ids.uid && !(ids.clientIds || []).length && !(ids.stableIds || []).length) {
    throw new Error(
      "suppression record needs at least one identifier — a record that " +
      "identifies nobody would silently suppress nothing on restore");
  }
  if (sessionPurged && !ids.uid) {
    throw new Error(
      "a suppression record for a purged session needs the uid — there is no " +
      "session to resolve a clientId against, and the request it answers is " +
      "keyed by uid");
  }
  const why = canonicalReason(reason);
  if (why === null) {
    throw new Error("a suppression record's reason comes from a fixed list — " +
      describeReasons() + " — and never from free text: the ledger is kept " +
      "for ever and read by scheduled jobs");
  }
  const record = {
    locationKey,
    uid: ids.uid || null,
    clientIds: [...(ids.clientIds || [])].sort(),
    stableIds: [...(ids.stableIds || [])].sort(),
    at,
    reason: why,
    requestAt: stamp,
  };
  /* Added only when true, so an ordinary record keeps exactly the shape it
     has always had. */
  if (sessionPurged) {
    record.sessionPurged = true;
    if (researchCopyChecked) record.researchCopyChecked = true;
  }
  if (facilitator === true && record.uid) record.facilitator = true;
  return record;
}

/**
 * Apply every suppression record to a backup payload.
 *
 * The payload shape is the one `scripts/backup-sessions.js` writes:
 *   { backupTakenAt, databaseUrl, sessionCount, orgSessionCount, sessions: {} }
 * keyed by LOCATION KEY, not by session code — two orgs may use the same code.
 *
 * @returns {{payload: object, applied: object[], skipped: object[]}}
 *   `applied` records what each suppression actually removed, so a restore can
 *   report it rather than assert it. Its `notUsed` lists the ids of a
 *   purged-session record that this snapshot binds to another account, or
 *   that the operator said are not the erased person's. Its `undecided` lists
 *   the ids of such a record that this snapshot binds to NOBODY and that hold
 *   data here, with the paths: nothing can check whose they are, so they are
 *   left out until `opts.typedIds` says (the restore refuses to write before
 *   that); `answered` lists those used because it said theirs. `skipped` are records whose session is not
 *   in this snapshot — expected and harmless (a snapshot predating the session,
 *   or a different location), reported so a run that suppressed NOTHING is
 *   visibly different from one that had nothing to suppress.
 * @param {{typedIds?: {theirs?: string[], notTheirs?: string[]}}} [opts] the
 *   operator's word on typed ids of purged-session records that the snapshot
 *   binds to nobody: `theirs` are used, `notTheirs` are left out.
 */
function applySuppression(payload, records, opts) {
  const typed = (opts && opts.typedIds) || {};
  const saidTheirs = new Set(typed.theirs || []);
  const saidNotTheirs = new Set(typed.notTheirs || []);
  const src = payload && typeof payload === "object" ? payload : {};
  const out = JSON.parse(JSON.stringify(src));
  const sessions = out.sessions && typeof out.sessions === "object" ? out.sessions : {};
  const applied = [];
  const skipped = [];

  for (const rec of records || []) {
    const key = rec && rec.locationKey;
    if (!key || !Object.prototype.hasOwnProperty.call(sessions, key)) {
      skipped.push({ record: rec, why: "session not present in this snapshot" });
      continue;
    }
    /* Re-resolve against the SNAPSHOT, not against the record alone. A snapshot
       can hold clientIds the participant had at the time and that the record
       never saw — for instance one created after the erasure record was written
       but before the snapshot, or one whose mapping row had not yet landed when
       the erasure ran. Seeding from the record and re-resolving catches those;
       trusting the record's list alone would leave them in the restored tree. */
    /* The ledger is read with .val(): a list of ids may come back as an array
       or, as #515's erasureNaming() already allows, a keyed object; any other
       value throws (idList). */
    const typedClientIds = idList(rec.clientIds, "clientIds");
    const typedStableIds = idList(rec.stableIds, "stableIds");
    /* A RECORD FOR A PURGED SESSION CARRIES IDS NOBODY CHECKED. The session was
       gone when it was written, so the client and stable ids in it are what
       the operator typed beside --uid. This snapshot is the first place they
       can be read against: an id it binds to a DIFFERENT account (any account,
       for a record with no uid) is someone else's, and seeding from it would
       strip that person from the restored copy. It is left out and reported
       (`notUsed`). `claimed`: the only sign is the stable id the id's own
       waiting-list row declares, which is its writer's word; the row is then
       restored and said, as an ambiguous entry is kept and said by a live
       erasure, and it may be the erased person's.
       AN ID THE SNAPSHOT BINDS TO NOBODY is the case typed ids exist for (a
       row left by a join that never got its binding), and it is also what a
       mistyped or mis-pasted id landing on someone else's such row looks
       like. Nothing in the snapshot tells the two apart, so a person does:
       while the id holds data here and `opts.typedIds` does not name it, it
       is left out and listed with its paths (`undecided`), and the restore
       refuses to write. Said theirs, it is used; said not theirs, it is left
       out (`notUsed`, `decided`). An id that holds nothing here needs no
       word. Ids in any other record were resolved inside the session when it
       was written, and are used as they are. */
    const notUsed = [];
    const undecided = [];
    /* Ids used on the operator's word (`theirs`), so the caller can see in
       how many sessions one answer was applied. */
    const answered = [];
    const mine = (flag, id) => {
      if (rec.sessionPurged !== true) return true;
      const accounts = seedAccounts(sessions[key], { [flag]: id });
      const account = accounts[flag];
      if (account !== null && account === rec.uid) return true;
      if (account === null) {
        const alone = { uid: null, clientIds: flag === "clientId" ? [id] : [],
                        stableIds: flag === "stableId" ? [id] : [] };
        const paths = planSessionErasure(sessions[key], alone).deletes;
        if (!paths.length) return true;
        if (saidTheirs.has(id)) { answered.push({ kind: flag, id }); return true; }
        if (saidNotTheirs.has(id)) notUsed.push({ kind: flag, id, claimed: false, decided: true });
        else undecided.push({ kind: flag, id, paths });
        return false;
      }
      const entry = { kind: flag, id, claimed: flag === "clientId" && accounts.claimed };
      /* No uid in the record: nothing says the bound account is NOT the
         erased person's. Said differently by the restore. */
      if (!rec.uid) entry.noUid = true;
      notUsed.push(entry);
      return false;
    };
    const recClientIds = typedClientIds.filter((id) => mine("clientId", id));
    const recStableIds = typedStableIds.filter((id) => mine("stableId", id));
    const seeds = [
      rec.uid ? { uid: rec.uid } : null,
      ...recClientIds.map((clientId) => ({ clientId })),
      ...recStableIds.map((stableId) => ({ stableId })),
    ].filter(Boolean);

    const merged = { uid: rec.uid || null, clientIds: new Set(recClientIds),
                     stableIds: new Set(recStableIds) };
    for (const seed of seeds) {
      const found = resolveIdentity(sessions[key], seed);
      if (found.uid && !merged.uid) merged.uid = found.uid;
      found.clientIds.forEach((c) => merged.clientIds.add(c));
      found.stableIds.forEach((s) => merged.stableIds.add(s));
    }

    const identity = {
      uid: merged.uid,
      clientIds: [...merged.clientIds].sort(),
      stableIds: [...merged.stableIds].sort(),
    };
    /* A co-facilitator is known only from the record (buildRecord). */
    const plan = planSessionErasure(sessions[key], identity,
      { facilitatorUids: rec.facilitator === true && identity.uid ? [identity.uid] : [] });
    sessions[key] = applyPlan(sessions[key], plan);
    applied.push({
      locationKey: key,
      identity,
      removed: plan.deletes.length,
      paths: plan.deletes,
      ambiguous: plan.ambiguous,
      notUsed,
      undecided,
      answered,
    });
  }

  out.sessions = sessions;
  return { payload: out, applied, skipped };
}

module.exports = {
  buildRecord, applySuppression, isList,
  ERASURE_REASONS, canonicalReason, isListedReason, describeReasons,
};
