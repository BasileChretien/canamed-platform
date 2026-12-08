#!/usr/bin/env node
/* Erase one participant, on request (GDPR Art. 17 / Art. 7(3), APPI Art. 35(5)).
 *
 * Closes the live-database half of Annex VI G12. Before this, withdrawing
 * consent deleted nothing and there was no route to erase a participant at all
 * — clause 10.1 promised Art. 28(3)(g) deletion the system could not perform.
 *
 * DRY RUN BY DEFAULT. Set ERASE_CONFIRM=1 to write. The first live run on any
 * database is an irreversible deletion of a real person's work, so it is not
 * something a mistyped identifier should be able to do.
 *
 * WHAT IT REACHES
 *   sessions/<code>/...            both trees, via lib/session-trees
 *   orgs/<slug>/sessions/<code>/…
 *   rosters/...                    name, e-mail, university
 *   certIds/...                    and the credentials/<certId> records they name
 *   users/<uid>                    profile + history
 *   erasures/<id>                  the suppression record written for the archive
 *
 *   roomChat/…                     via the roomChatAuthors index (below)
 *
 * ROOMCHAT, WHICH THIS TOOL COULD NOT REACH UNTIL 2026-09-03. Turns carried
 * role/content/at and no author, so one participant's conversation with the
 * simulated patient could not be separated from their roommates'. The schema
 * fix was to record the author in a SEPARATE tree, `roomChatAuthors`, which has
 * no `.read` rule and is therefore readable only by the Admin SDK — putting a
 * `uid` on the turn itself would have told the whole room who said what, since
 * roomChat is room-readable and RTDB `.read` cascades.
 *
 * ⚠️ TURNS WRITTEN BEFORE THAT CHANGE HAVE NO AUTHOR ROW and remain
 * unerasable individually. They are counted and reported on every run: a
 * legacy turn is not a bug to be hidden, it is a fact the requester may need
 * to be told.
 *
 * A SESSION THAT HAS ALREADY BEEN PURGED (2026-10-07). Sessions go 30 days
 * after closing and 90 after creation, so a request that arrives later names a
 * session this tool cannot walk. It used to answer "Nothing to erase", exit 0
 * and write nothing — which left the request open for ever (the monitor closes
 * one only on an erasure record) and left up to 90 nightly snapshots with
 * nothing telling a restore to leave the participant out. Now, for a session
 * the purge left a MARKER for (`purgedSessions/<code>`), it writes the
 * suppression record — the uid alone is enough, the restore re-resolves the
 * rest against each snapshot — and removes that session's row from the
 * participant's history. It needs `--uid`, and it will not write without
 * `--research-copy-checked`: see WHAT IT STILL CANNOT REACH.
 *
 * It writes no record for a session that has NO marker. `erasures/` is never
 * deleted, so it must not fill with records for sessions nothing shows ever
 * existed. Such a request is reported, the run exits 3, and the operator
 * either rebuilds the markers (scripts/backfill-purged-markers.js) or removes
 * the request with `--dismiss`.
 *
 * A LEFTOVER UNDER A CLIENT ID (2026-12-07). `--client-id` resolves only while
 * the session holds `pool/<cid>` or `clientMapping/<cid>`, and an erasure
 * removes both. Something written under the id afterwards — the consent
 * migration (scripts/ops/move-pool-consent.js, PR #512) putting the record back at
 * `consents/<code>/<cid>` in the instant after an erasure, or a browser still
 * open on the erased participant writing `poll/<cid>` — was then found by no
 * run ("No matching participant found"), and had to be deleted by hand. With
 * `--client-id` AND `--session`, a run now removes what is still keyed by that
 * id in that one session (the private consent record, and nodes keyed by it or
 * entries carrying it as `cid` inside the session — never a display name), but
 * ONLY when `erasures/` already holds a record for that session naming that
 * client id among ids RESOLVED INSIDE THE SESSION — a record written for a
 * purged session (`sessionPurged`) does not count: its client ids are the
 * ones typed beside --uid, never checked. That record proves the id was
 * erased, and it is already what makes a restore strip the id, so the
 * cleanup writes no new record and adds the id
 * to nobody's: it only deletes, and names the record that covers it. With no
 * such record the run deletes nothing under the id, says why, and exits 3 —
 * "no pool row and no mapping" is also what a mistyped id matching a stranger's
 * orphan node looks like. Nothing joins such an id to an account any more, so
 * rosters, users/ and chat turns are out of its reach. Without `--session` it
 * is not looked for (a client id is not global): the run says so (see EXIT).
 * A certificate pointer (`certIds/<code>/<cid>`) cannot be left this way —
 * only a browser bound to the id by its mapping may write one — and is not
 * looked for.
 *
 * WHAT IT KEEPS ON PURPOSE:
 *   reports/scenarios/<shareId>/<uid> — the moderation reports the account
 *                filed on shared scenarios (owner's decision, 2026-12-07). A
 *                report is evidence about content that may still be published
 *                and that nobody may have reviewed; the retention job keeps
 *                it for the same reason (lib/anonymous-retention.js). It is
 *                keyed by the account id and may hold a free-text reason, so
 *                every run that acts on an account NAMES each one (a live
 *                session or a purged one): the operator reads it and deletes
 *                by hand what the request covers once it has been dealt with.
 *
 * WHAT IT STILL CANNOT REACH:
 *   the nightly archive — snapshots are not rewritten. A suppression record is
 *                written instead so a restore cannot bring the participant
 *                back, and the snapshots expire on their own cycle. This is the
 *                "put beyond use" position the notice describes at PIS v10.
 *                See scripts/lib/suppression.js for why not (a).
 *   the research copy — the pseudonymised exports already written and the
 *                research dataset built from them are separate copies, outside
 *                this database. For a live session the withdrawal record keeps
 *                the participant out of FUTURE exports; for a purged one there
 *                are none to come, so whether they are in the research copy is
 *                a fact only a person can establish. `--research-copy-checked`
 *                is the operator saying they have. The tool cannot verify it.
 *   a certificate, once the session is purged — `credentials/<certId>` is
 *                public for up to five years, and the only link from a uid to
 *                a certificate id (`certIds/<code>`, `clientMapping`) went with
 *                the session. If the participant supplies the id, delete that
 *                record by hand.
 *
 * USAGE
 *   node scripts/erase-participant.js --uid <uid>
 *   node scripts/erase-participant.js --client-id <cid> --session <locationKey>
 *   node scripts/erase-participant.js --stable-id <sid>
 *   ERASE_CONFIRM=1 node scripts/erase-participant.js --uid <uid>
 *
 *   # a record left under a client id that has no pool row and no mapping any
 *   # more (see A LEFTOVER UNDER A CLIENT ID) — --session is required
 *   ERASE_CONFIRM=1 node scripts/erase-participant.js --client-id <cid> \
 *       --session <locationKey>
 *
 *   # a session that has been purged — always --uid; the dry run names the flag
 *   ERASE_CONFIRM=1 node scripts/erase-participant.js --uid <uid> \
 *       --session <locationKey> --research-copy-checked --reason art17
 *   # add --was-facilitator if the person co-facilitated that purged session:
 *   # the proofs went with it, and a restore otherwise withholds the
 *   # deleted-answer records under their id, which may hold a student's words.
 *   # For a session still in the database the tool reads this itself.
 *   # It is a statement about ONE session: refused when the run would answer
 *   # more than one purged session (name one with --session).
 *
 *   # --reason is one of: erasure-request (default), art17, art7-3, appi35,
 *   # controller. It is stored in a ledger that is never deleted, so it is
 *   # never free text. (For --dismiss it is free text: nothing is stored.)
 *
 *   # a request that names a session nothing shows existed
 *   ERASE_CONFIRM=1 node scripts/erase-participant.js --uid <uid> \
 *       --session <locationKey> --dismiss --reason "<why>"
 *
 * EXIT  0 done (or dry run) · 1 failed · 2 refused, nothing written ·
 *       3 a request was found that this tool could not act on; or a leftover
 *         was found under a --client-id (with --session) that no erasure
 *         record names (not deleted). That is the only exit code this
 *         leftover handling adds: a --client-id that resolves nowhere without
 *         --session prints a NOT CHECKED note and exits as it always did.
 *         With --session it can follow real work: `--uid U --client-id C
 *         --session S` erases U's data in S and still exits 3 when a
 *         leftover under C was refused (before, C was ignored and it was 0).
 */

"use strict";

const { initializeApp, cert, getApps } = require("firebase-admin/app");
const { getDatabase } = require("firebase-admin/database");

const {
  readSessionLocations, withdrawalLocations, purgedMarkers, locationForKey,
  PURGED_MARKERS_BACKFILLED_PATH,
} = require("./lib/session-trees");
const { resolveIdentity, seedAccounts, planSessionErasure, planLeftoverClientId } = require("./lib/erasure");
const { buildRecord, canonicalReason, describeReasons } = require("./lib/suppression");
const { answeredIndex, flattenErasures, requestKey } = require("./lib/data-rights");
const { isOpenRequest } = require("./lib/withdrawal-retention");
const { asKeyed } = require("./lib/keyed");

const DB_URL = process.env.FIREBASE_DATABASE_URL
  || "https://canamed-69785-default-rtdb.europe-west1.firebasedatabase.app";
const CONFIRM = process.env.ERASE_CONFIRM === "1";

const EXIT_OK = 0;
const EXIT_REFUSED = 2;
const EXIT_NOT_ACTED_ON = 3;
const DAY_MS = 86400000;

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

const VALUE_FLAGS = {
  "--uid": "uid", "--client-id": "clientId", "--stable-id": "stableId",
  "--session": "session", "--reason": "reason",
};
const SWITCHES = { "--research-copy-checked": "researchCopyChecked", "--dismiss": "dismiss",
                   "--was-facilitator": "wasFacilitator" };

/* An argument this does not recognise STOPS the run. It used to be skipped —
   so `--sesion <key>` ran as `--uid` alone, which means every session the
   person is in. A flag given without its value is refused for the same reason:
   `--session` at the end of the line is not "no session". */
function parseArgs(argv) {
  const out = {
    uid: null, clientId: null, stableId: null, session: null, reason: null,
    researchCopyChecked: false, dismiss: false, wasFacilitator: false, problems: [],
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (Object.prototype.hasOwnProperty.call(VALUE_FLAGS, a)) {
      const value = argv[++i];
      if (value === undefined || Object.prototype.hasOwnProperty.call(VALUE_FLAGS, value) ||
          Object.prototype.hasOwnProperty.call(SWITCHES, value)) {
        out.problems.push(a + " needs a value");
        i--;
      } else {
        out[VALUE_FLAGS[a]] = value;
      }
    } else if (Object.prototype.hasOwnProperty.call(SWITCHES, a)) {
      out[SWITCHES[a]] = true;
    } else {
      out.problems.push("unknown argument: " + a);
    }
  }
  return out;
}

/* Every identifier here ends up as a segment of a database path. A "/" inside
   one would address a DIFFERENT, deeper node — `--uid abc/profile` deletes
   `users/abc/profile` — and the Admin SDK would do it without complaint. */
const isKey = (v) => typeof v === "string" && v !== "" && !/[/.#$\[\]]/.test(v);
function isSessionKey(v) {
  if (typeof v !== "string" || v === "orgs") return false;
  const parts = v.split("/");
  return (parts.length === 1 || (parts.length === 3 && parts[0] === "orgs")) && parts.every(isKey);
}

function initAdmin() {
  if (getApps().length) return;
  const raw = process.env.GOOGLE_APPLICATION_CREDENTIALS_JSON;
  if (raw) initializeApp({ credential: cert(JSON.parse(raw)), databaseURL: DB_URL });
  else initializeApp({ databaseURL: DB_URL });
}

/**
 * The sessions that are IN the database: what to delete from each, and from
 * the identity-keyed nodes beside them. `live` is null when there is nothing
 * to delete. `refusedLeftovers`: what is left under a --client-id that no
 * erasure record names (see planLeftover) — reported, never deleted.
 */
/* reports/scenarios/<shareId>/<uid>: the moderation reports an account filed.
   Written by any signed-in account (a participant's anonymous one included:
   the Report button is in the create form, behind an ungated link on the entry
   page) with an optional free-text reason. KEPT (see the header): only the
   paths are returned, the reports themselves are not read into the plan. */
async function keptReportsOf(db, uid) {
  const snap = await db.ref("reports/scenarios").get();
  const shares = asKeyed(snap.exists() ? snap.val() : null) || {};
  return Object.keys(shares)
    .filter((shareId) => Object.prototype.hasOwnProperty.call(asKeyed(shares[shareId]) || {}, uid))
    .map((shareId) => `reports/scenarios/${shareId}/${uid}`);
}

function printKeptReports(paths) {
  if (!paths.length) return;
  console.log(`  KEPT — ${paths.length} moderation report(s) this account filed on shared ` +
              "scenarios. They are evidence about content that may still be published, so " +
              "this tool does not delete them. Each is keyed by the account id and may hold " +
              "a free-text reason: read it, and delete it by hand once it has been dealt with.");
  for (const p of paths) console.log(`    ${p}`);
}

async function planLive(db, locations, args) {
  const updates = {};
  const report = [];
  const allAmbiguous = [];
  let identityForRecord = null;
  const suppressed = [];
  /* A leftover is NOT in `suppressed`: it gets no record of its own and adds
     nothing to anyone's. The earlier erasure's record already names the id
     (that is the condition for deleting it at all), and a restore strips it
     through that record. */
  const leftovers = [];
  const refusedLeftovers = [];

  for (const loc of locations) {
    if (args.session && loc.key !== args.session) continue;
    const identity = resolveIdentity(loc.data, args);
    const resolved = !!(identity.uid || identity.clientIds.length || identity.stableIds.length);
    const proofHolders = resolved ? await facilitatorUids(db, loc) : [];
    const plan = resolved
      ? planSessionErasure(loc.data, identity, { facilitatorUids: proofHolders })
      : { deletes: [], ambiguous: [] };
    const found = plan.deletes.length > 0 || plan.ambiguous.length > 0;
    const leftover = await planLeftover(db, loc, args, identity);
    /* Nothing to delete under it (only deleted-answer records, which are
       kept): said with the leftovers not acted on, whatever the ledger holds. */
    if (leftover && (!leftover.coveredBy || !leftover.paths.length)) refusedLeftovers.push(leftover);
    else if (leftover) {
      for (const p of leftover.paths) updates[p] = null;
      leftovers.push(leftover);
    }
    if (!found) continue;

    for (const rel of plan.deletes) updates[`${loc.path}/${rel}`] = null;
    allAmbiguous.push(...plan.ambiguous.map((a) => ({ ...a, session: loc.key })));
    report.push({ session: loc.key, identity, count: plan.deletes.length });
    if (!identityForRecord && identity.uid) identityForRecord = identity;
    /* Carried into the record: a snapshot does not hold the proofs, so a
       restore knows a co-facilitator only from there (buildRecord). */
    suppressed.push({ locationKey: loc.key, identity,
                      facilitator: !!identity.uid && proofHolders.includes(identity.uid) });
  }
  if (!suppressed.length && !leftovers.length) return { live: null, refusedLeftovers };

  /* Identity-keyed nodes outside the session subtrees — only where the
     identity resolved. A leftover alone reaches no account. */
  const uid = suppressed.length ? ((identityForRecord && identityForRecord.uid) || args.uid || null) : null;
  const outside = [];
  const keptReports = [];
  if (uid) {
    for (const loc of locations) {
      if (args.session && loc.key !== args.session) continue;
      outside.push(`${loc.rosterPath}/${uid}`);
    }
    outside.push(`users/${uid}`);
    keptReports.push(...await keptReportsOf(db, uid));
  }
  /* certIds/<session>/<cid> holds the published certificate id, and
     credentials/<certId> is the world-readable record it names. Deleting the
     pointer without the record would leave the record standing and
     unreachable — still public to anyone holding the id, and now impossible to
     find again in order to delete. So read the value before deleting the key. */
  for (const entry of suppressed) {
    const loc = locations.find((l) => l.key === entry.locationKey);
    if (!loc || !loc.certIdsPath) continue;
    for (const cid of entry.identity.clientIds) {
      outside.push(`${loc.certIdsPath}/${cid}`);
      const snap = await db.ref(`${loc.certIdsPath}/${cid}`).get();
      const certId = snap.exists() ? snap.val() : null;
      if (typeof certId === "string" && certId) outside.push(`credentials/${certId}`);
    }
  }
  /* consents/<session>/<cid>: the consent record, out of the pool row since
     shell v208. The pool row (and any older copy in it) goes with the session
     subtree above; this is the other place. (A leftover's record, for an id
     that no longer resolves, is planned by planLeftover() instead.) */
  for (const entry of suppressed) {
    const loc = locations.find((l) => l.key === entry.locationKey);
    if (!loc || !loc.consentsPath) continue;
    for (const cid of entry.identity.clientIds) outside.push(`${loc.consentsPath}/${cid}`);
  }
  for (const p of outside) updates[p] = null;

  /* roomChat, via the author index. Both the turn and its author row go: a
     surviving author row would be a record of who said something that no
     longer exists. */
  let chatTurns = 0;
  let legacyTurns = 0;
  for (const entry of suppressed) {
    const loc = locations.find((l) => l.key === entry.locationKey);
    if (!loc || !loc.roomChatAuthorsPath) continue;
    /* Each level read as a keyed map: a room or turn id that is an integer
       comes back from .val() as an array (lib/keyed.js). */
    const snap = await db.ref(loc.roomChatAuthorsPath).get();
    const rooms = asKeyed(snap.exists() ? snap.val() : null) || {};
    const chatSnap = await db.ref(loc.roomChatPath).get();
    const chatRooms = asKeyed(chatSnap.exists() ? chatSnap.val() : null) || {};
    for (const roomId of Object.keys(chatRooms)) {
      const authors = (hasOwn(rooms, roomId) && asKeyed(rooms[roomId])) || {};
      for (const turnId of Object.keys(asKeyed(chatRooms[roomId]) || {})) {
        const author = hasOwn(authors, turnId) ? authors[turnId] : undefined;
        if (author === undefined || author === null) { legacyTurns++; continue; }
        if (!uid || author !== uid) continue;
        updates[`${loc.roomChatPath}/${roomId}/${turnId}`] = null;
        updates[`${loc.roomChatAuthorsPath}/${roomId}/${turnId}`] = null;
        chatTurns++;
      }
    }
  }

  return {
    live: { updates, report, allAmbiguous, suppressed, outside, keptReports, chatTurns, legacyTurns, leftovers },
    refusedLeftovers,
  };
}

/* The accounts holding a facilitator proof for this session: the co-facilitators
   (the creator is in the session itself). The planner needs them to tell whose
   text a deleted-answer record holds (lib/erasure.js, DELETED_ANSWER_REASON).
   Only the keys are read into the plan; a failed read throws. */
async function facilitatorUids(db, loc) {
  if (!loc.adminSecretPath) return [];
  const snap = await db.ref(`${loc.adminSecretPath}/proof`).get();
  return Object.keys(asKeyed(snap.exists() ? snap.val() : null) || {});
}

/**
 * A LEFTOVER under `--client-id`, in the ONE session `--session` names: what is
 * still keyed by that id there although it has no pool row and no mapping (see
 * planLeftoverClientId in lib/erasure.js). Null when there is nothing, when the
 * id still resolves (the ordinary plan owns it), or without --session — a
 * client id is not global, so it is never looked for across sessions.
 *
 * ONLY UNDER AN ID THAT WAS ERASED. "No pool row and no mapping" is also true
 * of a mistyped id that happens to match an orphan node — a participant who
 * left before mappings existed, or a stranger's write under an unmapped key.
 * So the leftover is deleted only when `erasures/` already holds a record for
 * this location that names this client id: that record is the proof the id
 * was erased, and it is already what makes a restore strip the id. Without
 * one the leftover comes back with `coveredBy: null` and is reported, not
 * deleted. Nothing new is written to the ledger either way.
 *
 * Reads whether the private consent record exists; its content is not used
 * and never printed. A failed read (the consent node, the ledger) throws.
 */
async function planLeftover(db, loc, args, identity) {
  if (!args.clientId || !args.session || loc.key !== args.session) return null;
  if (identity.clientIds.includes(args.clientId) || !loc.consentsPath) return null;
  const consentPath = `${loc.consentsPath}/${args.clientId}`;
  const consentRecord = (await db.ref(consentPath).get()).exists();
  const plan = planLeftoverClientId(loc.data, args.clientId, { consentRecord });
  if (!plan) return null;
  const ledger = await db.ref("erasures").get();
  const coveredBy = erasureNaming(ledger.exists() ? ledger.val() : {}, loc.key, plan.clientId);
  const paths = plan.sessionDeletes.map((rel) => `${loc.path}/${rel}`);
  if (plan.consentRecord) paths.push(consentPath);
  return { session: loc.key, clientId: plan.clientId, paths, consentPath: plan.consentRecord ? consentPath : null,
           sessionNodes: plan.sessionDeletes.length, coveredBy,
           kept: plan.kept.map((rel) => `${loc.path}/${rel}`) };
}

/** The key of the first `erasures/<key>` entry holding a record for this
 *  location (exact key) that names this client id, or null. Keys only: the
 *  caller prints the key, never a record.
 *
 *  ONLY A RECORD WHOSE CLIENT IDS WERE RESOLVED INSIDE A SESSION COUNTS. The
 *  live path's records carry ids resolveIdentity() found in the session's pool
 *  or mapping (so has every version of this tool since it first wrote one).
 *  A purged-session record (`sessionPurged: true`, since 2026-10-08, the only
 *  other kind) carries whatever --client-id the operator typed beside --uid:
 *  nothing checked it, and counting it would let a mistyped id prove itself
 *  on the second run. This tool is the only writer of `erasures/`. */
function erasureNaming(erasures, locationKey, clientId) {
  const isMap = (v) => v !== null && typeof v === "object";
  for (const key of Object.keys(isObj(erasures) ? erasures : {}).sort()) {
    const entry = erasures[key];
    if (!isObj(entry)) continue;
    for (const rec of isMap(entry.records) ? Object.values(entry.records) : []) {
      if (!isObj(rec) || rec.locationKey !== locationKey) continue;
      if (rec.sessionPurged) continue;
      if ((isMap(rec.clientIds) ? Object.values(rec.clientIds) : []).includes(clientId)) return key;
    }
  }
  return null;
}

/**
 * The sessions that are NOT in the database any more.
 *
 * Starts from the request queue (`withdrawals`), not from the sessions: that
 * is the only place a purged session is still named beside this uid. A session
 * given with --session is added even with no record in the queue — a request
 * can reach the operator by e-mail — but only if the purge left a marker for
 * it. Anything already answered is left out; so is a session that is in the
 * database, which planLive() owns.
 *
 * A failed read throws. "Could not read the queue" must never come out as
 * "no requests".
 *
 * @returns {Promise<{closable: object[], noMarker: object[], needsUid: boolean}>}
 */
async function planPurged(db, locations, args) {
  const live = new Set(locations.map((l) => l.key));
  if (!args.uid) {
    return {
      closable: [], noMarker: [], liveRequests: [],
      needsUid: !!args.session && !live.has(args.session),
    };
  }

  const [wSnap, mSnap, eSnap] = await Promise.all([
    db.ref("withdrawals").get(), db.ref("purgedSessions").get(), db.ref("erasures").get(),
  ]);
  const byLocation = withdrawalLocations(wSnap.exists() ? wSnap.val() : {});
  const markers = purgedMarkers(mSnap.exists() ? mSnap.val() : {});
  const answered = answeredIndex(flattenErasures(eSnap.exists() ? eSnap.val() : {}));
  const marked = (key) => Object.prototype.hasOwnProperty.call(markers, key);

  const keys = new Set();
  for (const key of Object.keys(byLocation)) {
    if (isOpenRequest(byLocation[key][args.uid], key, args.uid, answered)) keys.add(key);
  }
  if (args.session && marked(args.session) && !answered.has(requestKey(args.session, args.uid))) {
    keys.add(args.session);
  }

  /* THE MARKER DECIDES, not whether something is in the database. A marker
     means a session with this code was purged and the snapshots still hold
     it; a node under `sessions/<code>` now does not undo that, and anyone can
     put one there — their own membership row is writable under any code, and
     a session can be created under a code that is free. This used to skip every
     key that is in the database, which turned "answer this request" into
     "nothing to erase, dismiss it" for a purged session the moment a stranger
     wrote one row under its code.
       marker                 -> answered here, whatever is in the database now
       no marker, in database -> a live session's request (planLive owns the
                                 erasing; reported if there is nothing to erase)
       no marker, not there   -> nothing shows it existed */
  const closable = [];
  const noMarker = [];
  const liveRequests = [];
  for (const key of [...keys].sort()) {
    if (args.session && key !== args.session) continue;
    const record = byLocation[key] ? byLocation[key][args.uid] : null;
    const requestAt = isObj(record) && typeof record.at === "number" ? record.at : null;
    if (marked(key)) {
      closable.push({
        locationKey: key, purgedAt: markers[key], requestAt,
        inQueue: isObj(record), inDatabaseAgain: live.has(key),
      });
    } else if (live.has(key)) {
      liveRequests.push(key);
    } else {
      noMarker.push({ locationKey: key, requestAt });
    }
  }
  return { closable, noMarker, needsUid: false, liveRequests };
}

/** The `at` of the erasure request this person has open under a session, or 0.
 *  It is what a record is stamped with, so that "answered" is a match on the
 *  request's own date and never a comparison between two clocks. */
async function requestStamp(db, loc, uid) {
  if (!uid) return 0;
  const snap = await db.ref(`${loc.withdrawalsPath}/${uid}`).get();
  const record = snap.exists() ? snap.val() : null;
  return isObj(record) && record.erasure === true && typeof record.at === "number" ? record.at : 0;
}

const day = (ms) => new Date(ms).toISOString().slice(0, 10);
const age = (ms) => (ms === null ? "undated" : `${Math.floor((Date.now() - ms) / DAY_MS)}d ago`);

function printLivePlan(live) {
  console.log("PLAN");
  for (const r of live.report) {
    console.log(`  ${r.session}: ${r.count} path(s) — uid=${r.identity.uid || "-"} ` +
                `cids=[${r.identity.clientIds.join(",")}] sids=[${r.identity.stableIds.join(",")}]`);
  }
  if (live.report.length) {
    console.log(`  outside sessions: ${live.outside.length} path(s) (rosters, certIds, users)`);
    printKeptReports(live.keptReports);
    console.log(`  roomChat: ${live.chatTurns} turn(s) (+ their author rows)`);
  }
  for (const l of live.leftovers) {
    console.log(`  LEFTOVER — ${l.session}: ${l.paths.length} path(s) — a leftover record for client ` +
                `id ${l.clientId}, which has no pool row and no mapping in this session`);
    console.log(`    erased before: erasures/${l.coveredBy} names this client id under this session`);
    printLeftoverPaths(l);
  }
  console.log(`  TOTAL: ${Object.keys(live.updates).length} path(s)`);
  console.log("");
  if (live.leftovers.length) {
    console.log("  A leftover is what was written under the id after it was erased (the " +
                "consent migration, a browser still open). Nothing joins it to an " +
                "account any more, so it reaches no roster, profile or chat turn. No new " +
                "suppression record is written for it: the earlier record named above " +
                "already covers the id, and a restore leaves out what a snapshot holds " +
                "under it.");
    console.log("");
  }

  if (live.allAmbiguous.length) {
    console.log(`AMBIGUOUS — ${live.allAmbiguous.length} entry(ies) NOT deleted:`);
    for (const a of live.allAmbiguous) console.log(`  ${a.session}/${a.path}  (${a.reason})`);
    console.log("  Each line gives its reason: attributed by display name only; a deleted " +
                "answer whose author is not recorded; or a stable id this run could not tie " +
                "to the participant. Deleting them could destroy someone else's work, so " +
                "they are left for a human to decide.");
    console.log("");
  }

  if (live.legacyTurns) {
    console.log(`UNERASABLE — ${live.legacyTurns} chat turn(s) predate the author index:`);
    console.log("  Written before 2026-09-03, when roomChat turns carried no author " +
                "at all. They cannot be attributed to anyone, so they cannot be " +
                "erased individually — deleting them would delete other people's " +
                "messages. They disappear with the session on the ordinary " +
                "retention clock. Tell the requester this rather than implying " +
                "their chat is fully gone.");
    console.log("");
  }
}

function printLeftoverPaths(l) {
  if (l.consentPath) console.log(`    the private consent record: ${l.consentPath}`);
  if (l.sessionNodes) console.log(`    ${l.sessionNodes} node(s) keyed by that id inside the session`);
  if (l.kept && l.kept.length) {
    console.log(`    KEPT — ${l.kept.length} deleted-answer record(s) archived under that id. No account ` +
                "is bound to it, so nothing shows whose text they hold: this tool never deletes them. " +
                (l.coveredBy ? "Read each and delete by hand what is the erased person's:"
                  : "No erasure record that counts names this id here (one written for a purged " +
                    "session does not), so they may be nobody's who was erased. " +
                    "Check the id first, then read each:"));
    for (const p of l.kept) console.log(`      ${p}`);
  }
}

/** Left under a --client-id that no erasure record names: reported, not deleted. */
function printRefusedLeftovers(refused) {
  for (const l of refused) {
    console.log(`NOT ACTED ON — ${l.session}: ${l.paths.length} path(s) under client id ${l.clientId}, ` +
                "which has no pool row and no mapping in this session:");
    printLeftoverPaths(l);
    if (!l.paths.length) { console.log(""); continue; }
    console.log("  No erasure record that counts names this client id under this session; " +
                "this tool does not delete under an id it cannot show was erased. Nothing " +
                "was deleted under it. Only a record whose client ids were resolved inside " +
                "the session counts: a record written for a purged session does not count " +
                "(its client ids were typed, not resolved). If it was erased, check the " +
                "id and the session; if it was not, this is not a leftover of an erasure. " +
                "If only a purged-session record names it, this tool will never delete " +
                "these paths: check them and delete them by hand.");
    console.log("");
  }
}

function printPurgedPlan(closable, wasFacilitator) {
  console.log(`PURGED SESSIONS — ${closable.length} request(s) for a session that has ` +
              "been purged:");
  for (const g of closable) {
    console.log(`  ${g.locationKey}: purged ${day(g.purgedAt)}; ` +
      (g.inQueue ? `requested ${age(g.requestAt)}` : "no request in the queue — recorded on your word") +
      (g.inDatabaseAgain ? "; something is in the database under this code again, " +
        "which does not change what was purged" : ""));
  }
  console.log("  For each: one suppression record (identifiers only), so that a " +
              "restore from the nightly snapshots leaves this participant out, " +
              "and that session's row is removed from their history. Nothing is " +
              "deleted from the session itself — the purge already removed it, " +
              "for everyone.");
  console.log("  If this person CO-FACILITATED a session above, " +
              (closable.length > 1 ? "run again for that session alone (--session <its key>) with " : "add ") +
              "--was-facilitator: " +
              "the facilitator proofs went with the session, and a restore otherwise " +
              "withholds the deleted-answer records under their id, which may hold a " +
              "student's words. " +
              (wasFacilitator ? "Given: the record(s) will say so." : "Not given."));
  console.log("");
  console.log("NOT REACHED BY THIS TOOL — yours to do, and to tell the requester:");
  console.log("  - the research dataset, and the pseudonymised exports already " +
              "written. The nightly export reads only sessions that are in the " +
              "database, so nothing will ever take this participant out of a " +
              "copy made before the purge. --research-copy-checked is you " +
              "stating that you have removed them from it, or established that " +
              "they were never in it. This tool cannot check.");
  console.log("  - their certificate, if one was published. The record is public " +
              "for up to five years and cannot be found from a uid once the " +
              "session is gone. If they give you the certificate id, delete " +
              "credentials/<that id> by hand.");
  console.log("  - the nightly snapshots are not rewritten. They expire within 90 " +
              "days; until then the suppression record is what keeps a restore " +
              "from bringing the participant back. Never delete it.");
  console.log("");
}

function printNotActedOn(gone, liveNothing, backfilled) {
  /* While the marker backfill has not run, --dismiss refuses (see dismiss()).
     Say so here, or this sends the operator to a command that will not run. */
  const notYet = "  --dismiss is refused until the purge markers have been " +
                 "backfilled: run scripts/backfill-purged-markers.js once (dry " +
                 "run first, then BACKFILL_CONFIRM=1), then this again. Until then " +
                 "\"no purge marker\" does not mean the session was never purged.";
  if (gone.needsUid) {
    console.log("NOT ACTED ON — that session is not in the database. A session that " +
                "has been purged can only be addressed with --uid: clientIds and " +
                "stableIds are resolved inside a session, and it is gone.");
    console.log("");
  }
  if (liveNothing.length) {
    console.log(`NOT ACTED ON — ${liveNothing.length} open request(s) name a session that IS ` +
                "in the database, in which this person has nothing to erase:");
    for (const key of liveNothing) console.log(`  ${key}`);
    if (backfilled) {
      console.log("  Already erased and asked again, or never took part. The request " +
                  "stays open, and the monitor keeps counting it, until it is closed " +
                  "with --uid … --session … --dismiss --reason \"…\" (which checks " +
                  "again that nothing of theirs is there).");
    } else {
      console.log("  Already erased and asked again, never took part — or the session " +
                  "they took part in was purged and something else is under its " +
                  "code now. The request stays open, and the monitor keeps counting it.");
      console.log(notYet);
    }
    console.log("");
  }
  if (!gone.noMarker.length) return;
  console.log(`NOT ACTED ON — ${gone.noMarker.length} open request(s) name a session that ` +
              "is not in the database and has no purge marker:");
  for (const g of gone.noMarker) console.log(`  ${g.locationKey}: requested ${age(g.requestAt)}`);
  console.log("  Nothing shows that session ever existed, so no suppression record " +
              "is written for it: `erasures/` is never deleted and must not fill " +
              "with records for sessions that never were. Two ways out —");
  console.log("  - it WAS a session, purged before the purge wrote markers " +
              "(2026-10-07): rebuild the markers from the nightly snapshots with " +
              "scripts/backfill-purged-markers.js, then run this again;");
  if (backfilled) {
    console.log("  - nothing in the snapshots or your own records shows it: remove " +
                "the request with --uid … --session … --dismiss --reason \"…\".");
  } else {
    console.log("  - nothing shows it: it can be removed once the backfill has run.");
    console.log(notYet);
  }
  console.log("");
}

/** Remove ONE request that nothing ties to a real session. Not an erasure. */
async function dismiss(db, locations, args, backfilled) {
  const refuse = (why) => {
    console.error("REFUSED: " + why);
    console.error("Nothing was written.");
    return EXIT_REFUSED;
  };
  if (!args.uid || !args.session) {
    return refuse("--dismiss needs --uid and --session: it removes one request, named exactly.");
  }
  if (!args.reason) {
    return refuse("--dismiss needs --reason. You are setting aside something recorded " +
                  "as a person's request; say why.");
  }
  /* THE MARKER FIRST, whatever is in the database. A session that was purged
     is still in the snapshots, so a request about it is answered with a
     suppression record — never dismissed. This used to be checked only when
     the session was absent; one row written under the code by anyone made it
     "a live session the person has nothing in", and the request was deleted
     with nothing telling a restore to leave the person out. */
  if ((await db.ref(locationForKey(args.session).purgedMarkerPath).get()).exists()) {
    return refuse("the purge left a marker for that session: it existed, and the " +
                  "snapshots may still hold it. Answer the request " +
                  "(--research-copy-checked) rather than dismissing it — whatever " +
                  "is in the database under that code now.");
  }
  /* NOT BEFORE THE BACKFILL. Everything below reads "no purge marker" as "no
     session was purged under this code" — true only once the markers of
     sessions purged before the purge wrote them have been rebuilt. Until
     then a dismissal here can be the deletion of a real, unanswered request
     for a session the snapshots still hold. This was a sentence in the
     operator procedure; it is a check because the mistake is silent. */
  if (!backfilled) {
    return refuse("the purge markers have not been backfilled yet, so --dismiss is " +
                  "refused. Until scripts/backfill-purged-markers.js has been run " +
                  "once with BACKFILL_CONFIRM=1, a session purged before the purge " +
                  "wrote markers has none, and this tool cannot tell it from a code " +
                  "that never was a session — whatever is in the database under " +
                  "that code today. Run the backfill, then this again: a request " +
                  "for a session the snapshots hold will then be answered, not " +
                  "dismissed.");
  }
  const liveLoc = locations.find((l) => l.key === args.session);
  let why;
  if (liveLoc) {
    /* In the database: dismissable only if the person left NOTHING in it —
       then there is nothing to erase, the erasure path writes nothing, and
       until the session is purged (up to 60 days on) nothing else could close
       the request. Any trace at all makes it a real request. */
    if (await hasTraceIn(db, liveLoc, args.uid)) {
      return refuse("that session is in the database and this person has data in it, " +
                    "so the request is real. Run the erasure (without --dismiss).");
    }
    /* "No purge marker", not "never purged": a session purged before the
       purge wrote markers has none until the backfill has run, and what is
       under its code today may be something else. Only the marker is known. */
    why = "The session is in the database, its code carries no purge marker, and " +
          "this person has nothing in it: no entry, no roster row, no chat " +
          "turn. There is nothing to erase.";
  } else {
    why = "The session is not in the database and has no purge marker.";
  }
  const loc = liveLoc || locationForKey(args.session);
  const path = `${loc.withdrawalsPath}/${args.uid}`;
  if (!(await db.ref(path).get()).exists()) {
    return refuse("there is no withdrawal record for that uid under that session.");
  }

  console.log(`DISMISS  the request recorded under ${args.session} — reason: ${args.reason}`);
  console.log("  " + why + " The record is deleted, with the matching row of the " +
              "person's session history; NO suppression record is written, because " +
              "nothing is being erased. This leaves no trace in the database: " +
              "note the decision, and the reason, in your own register.");
  console.log("");
  if (!CONFIRM) {
    console.log("DRY RUN — nothing was written. Re-run with ERASE_CONFIRM=1 to apply.");
    return EXIT_OK;
  }
  /* The history row offered the button that made this request. Left behind it
     invites the same request again — which, for a session with no marker, the
     rules now refuse. One update, so the two cannot come apart. */
  await db.ref().update({
    [path]: null,
    [`users/${args.uid}/history/${loc.code}`]: null,
  });
  console.log("DISMISSED. The request and its history row are deleted.");
  return EXIT_OK;
}

/** Has this person left anything in a session that is in the database? */
async function hasTraceIn(db, loc, uid) {
  const plan = planSessionErasure(loc.data, resolveIdentity(loc.data, { uid }),
    { facilitatorUids: await facilitatorUids(db, loc) });
  if (plan.deletes.length || plan.ambiguous.length) return true;
  if ((await db.ref(`${loc.rosterPath}/${uid}`).get()).exists()) return true;
  const authorsSnap = await db.ref(loc.roomChatAuthorsPath).get();
  const rooms = asKeyed(authorsSnap.exists() ? authorsSnap.val() : null) || {};
  return Object.values(rooms).some(
    (room) => Object.values(asKeyed(room) || {}).some((author) => author === uid));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.problems.length) {
    console.error("FATAL: " + args.problems.join("; ") + ".");
    console.error("Nothing was read or written. A mistyped --session would otherwise " +
                  "run as --uid alone, which means every session the person is in.");
    return EXIT_REFUSED;
  }
  if (!args.uid && !args.clientId && !args.stableId) {
    console.error(
      "FATAL: give at least one of --uid / --client-id / --stable-id.\n" +
      "Refusing to run without an identifier: a run that matches nobody would " +
      "report a clean erasure and do nothing, which is the worst possible " +
      "outcome for a request someone is relying on.");
    return EXIT_REFUSED;
  }
  for (const [flag, value] of [["--uid", args.uid], ["--client-id", args.clientId], ["--stable-id", args.stableId]]) {
    if (value !== null && !isKey(value)) {
      console.error(`FATAL: ${flag} is not a database key (it contains one of / . # $ [ ]). ` +
                    "It would address a different node from the one you mean.");
      return EXIT_REFUSED;
    }
  }
  if (args.session !== null && !isSessionKey(args.session)) {
    console.error("FATAL: --session takes a location key: <code>, or orgs/<slug>/<code>.");
    return EXIT_REFUSED;
  }
  /* The reason is WRITTEN INTO THE LEDGER, which is never deleted and which
     scheduled jobs read on a hosted runner. So it is one of a fixed list, never
     what the operator happens to type — which could be a name. Refused before
     anything is read, in a dry run too, and without echoing the text back.
     (--dismiss stores nothing: its reason is printed and stays free text.) */
  if (!args.dismiss && canonicalReason(args.reason) === null) {
    console.error("FATAL: --reason takes one of a fixed list: " + describeReasons() + ".");
    console.error("It goes into a record that is kept for ever, so it cannot be free " +
                  "text. Keep any note about the request in your own register. " +
                  "Nothing was read or written.");
    return EXIT_REFUSED;
  }

  initAdmin();
  const db = getDatabase();

  console.log(`Database: ${DB_URL}`);
  console.log(`Mode:     ${CONFIRM ? "LIVE — will delete" : "DRY RUN (set ERASE_CONFIRM=1 to write)"}`);
  console.log("");

  const locations = await readSessionLocations(db);
  /* HAS THE MARKER BACKFILL RUN? Until it has, a session purged before the
     purge wrote markers has none, and "no purge marker" says nothing about
     whether a code was ever a session. That decides whether a request may be
     DISMISSED, and what this run tells the operator to do next. A failed read
     throws: nothing is assumed either way. */
  const backfilled = (await db.ref(PURGED_MARKERS_BACKFILLED_PATH).get()).exists();
  if (args.dismiss) return dismiss(db, locations, args, backfilled);

  /* MORE THAN ONE ACCOUNT IN ONE REQUEST. Every identifier given is taken as
     the same person's. If the sessions this run covers bind them to different
     accounts — inside one session, or one identifier here and another there —
     the run would erase them all: refused before anything is planned. */
  const FLAG = { uid: "--uid", clientId: "--client-id", stableId: "--stable-id" };
  const boundIn = [];                       // [session key, flag, account]
  for (const loc of locations) {
    if (args.session && loc.key !== args.session) continue;
    const accounts = seedAccounts(loc.data, args);
    for (const k of Object.keys(FLAG)) if (accounts[k] !== null) boundIn.push([loc.key, FLAG[k], accounts[k]]);
  }
  if (new Set(boundIn.map((b) => b[2])).size > 1) {
    /* One line per account, naming where each flag is bound to it. The
       account ids themselves are never printed. */
    const groups = new Map();
    for (const [key, flag, account] of boundIn) {
      const where = flag === "--uid" ? "--uid" : `${flag} in ${key}`;
      groups.set(account, new Set([...(groups.get(account) || []), where]));
    }
    console.error("REFUSED — the identifiers given are bound to different accounts:");
    let n = 0;
    for (const where of groups.values()) console.error(`  account ${++n}: ${[...where].join(", ")}`);
    console.error("That is two people, or one person's two accounts (a visitor who signed in to an " +
                  "account that already existed can have both). Run once per account, with that account's identifiers only; " +
                  "--session narrows a run to one session. Nothing was written.");
    return EXIT_REFUSED;
  }

  const { live, refusedLeftovers } = await planLive(db, locations, args);
  const gone = await planPurged(db, locations, args);
  /* Requests under a session that is in the database, where the erasure path
     found nothing of this person's to delete. */
  const erasedFrom = new Set(live ? live.report.map((r) => r.session) : []);
  const liveNothing = gone.liveRequests.filter((key) => !erasedFrom.has(key));
  /* A --client-id that resolved in no session in the database, with no
     --session to look for a leftover in. Always said, and never a change of
     exit code: the invocation existed before leftovers were looked for, and
     it exits as it did then. */
  const cidUnchecked = !!args.clientId && !args.session &&
    !(live && live.report.some((r) => r.identity.clientIds.includes(args.clientId)));
  const leftOpen = (gone.noMarker.length || gone.needsUid || liveNothing.length ||
                    refusedLeftovers.length)
    ? EXIT_NOT_ACTED_ON : EXIT_OK;
  const printCidUnchecked = () => {
    if (!cidUnchecked) return;
    console.log("NOT CHECKED — that --client-id has no pool row and no mapping in any " +
                "session in the database. A record left under it after an erasure (a " +
                "consent record written back, say) is looked for only in the session " +
                "you name: a client id is not global. Run again with --session " +
                "<locationKey>.");
    console.log("");
  };

  if (!live && !gone.closable.length) {
    if (refusedLeftovers.length) {
      console.log("No matching participant found, and nothing this tool may delete.");
    } else {
      console.log("No matching participant found in any session. Nothing to erase.");
      console.log("If that is unexpected, check the identifier — this tool never " +
                  "matches on a display name.");
      if (args.clientId && args.session && locations.some((l) => l.key === args.session)) {
        console.log("Nothing is left under that client id in that session either " +
                    "(its consent record, nodes keyed by it).");
      }
    }
    console.log("");
    printRefusedLeftovers(refusedLeftovers);
    printCidUnchecked();
    printNotActedOn(gone, liveNothing, backfilled);
    return leftOpen;
  }

  if (live && !args.session) {
    /* `--uid` alone has always meant "this person, everywhere". Said out loud,
       because the request being answered is usually about ONE session, and
       this also deletes their account record. */
    console.log(`SCOPE — no --session was given, so this run covers EVERY session ` +
                `this person is in: ${live.report.length} in the database` +
                (gone.closable.length ? `, ${gone.closable.length} already purged` : "") +
                ", and it deletes their whole account record (users/<uid>: profile " +
                "and session history). To answer one request only, add " +
                "--session <key>.");
    console.log("");
  }
  if (live) printLivePlan(live);
  if (gone.closable.length) printPurgedPlan(gone.closable, args.wasFacilitator);
  /* A run that only answers a request for a purged session has no live plan
     to carry the reports: named here, so every run that acts on an account
     says which of its reports stay. */
  if (!live && gone.closable.length && args.uid) {
    const kept = await keptReportsOf(db, args.uid);
    printKeptReports(kept);
    if (kept.length) console.log("");
  }
  printRefusedLeftovers(refusedLeftovers);
  printCidUnchecked();
  printNotActedOn(gone, liveNothing, backfilled);

  /* The purged sessions the flag would be written for: not one whose code is
     a session again with this person in it, whose record the live half writes
     with the mark read from the proofs. */
  const liveKeys = new Set((live ? live.suppressed : []).map((s) => s.locationKey));
  const flagged = gone.closable.filter((g) => !liveKeys.has(g.locationKey));
  if (args.wasFacilitator && flagged.length > 1) {
    /* One switch, and it would be written on every record of the run: a
       false mark makes a restore keep the person's own withdrawn answers. */
    console.error(`REFUSED: --was-facilitator was given and this run would answer ${flagged.length} ` +
                  "purged sessions. The mark is a statement about ONE session: run again with " +
                  "--session <locationKey> for each, and give the flag only where it is true.");
    console.error("Nothing was written.");
    return EXIT_REFUSED;
  }
  if (!CONFIRM) {
    console.log("DRY RUN — nothing was written. Re-run with ERASE_CONFIRM=1" +
                (gone.closable.length ? " and --research-copy-checked" : "") + " to apply.");
    return leftOpen;
  }
  if (gone.closable.length && !args.researchCopyChecked) {
    /* Before ANY write, the live half included: one run is one answer, and a
       refused run that had already deleted from a live session would be an
       erasure nobody confirmed. */
    console.error("REFUSED: this run would answer a request for a session that has " +
                  "been purged, and --research-copy-checked was not given. The " +
                  "participant was told they are excluded from the research " +
                  "dataset; for a purged session only you can make that true. " +
                  "See NOT REACHED above.");
    console.error("Nothing was written.");
    return EXIT_REFUSED;
  }

  const at = new Date(Date.now()).toISOString();
  const reason = canonicalReason(args.reason);
  const updates = Object.assign({}, live ? live.updates : {});
  /* Each record is stamped with the request it answers (requestStamp above). */
  const records = [];
  for (const s of (live ? live.suppressed : [])) {
    const loc = locations.find((l) => l.key === s.locationKey);
    records.push(buildRecord({
      locationKey: s.locationKey, identity: s.identity, at, reason,
      requestAt: await requestStamp(db, loc, s.identity.uid),
      facilitator: s.facilitator,
    }));
  }
  const erasedLive = new Set(records.map((r) => r.locationKey));
  /* The uid reaches everything the session's mapping tables join to it. A
     browser that dropped out mid-join left a pool row and no mapping row, and
     nothing here can find that once the session is gone — so an identifier the
     operator supplies alongside --uid is carried into the record, and the
     restore will strip that row too. NOTHING CAN CHECK IT HERE: the session
     is gone. The restore checks it against the snapshot instead, and leaves
     out an id the snapshot binds to another account (lib/suppression.js). */
  const purgedIdentity = {
    uid: args.uid,
    clientIds: args.clientId ? [args.clientId] : [],
    stableIds: args.stableId ? [args.stableId] : [],
  };
  for (const g of gone.closable) {
    /* A purged code that is a real session again, with this person in it: the
       live half has just written the record for this person and this key, and
       it is re-resolved against every snapshot, old and new. One request, one
       record. */
    if (erasedLive.has(g.locationKey)) continue;
    records.push(buildRecord({
      locationKey: g.locationKey, identity: purgedIdentity, at, reason,
      requestAt: g.requestAt === null ? 0 : g.requestAt,
      sessionPurged: true, researchCopyChecked: true,
      /* The proofs went with the session: only the operator can say. */
      facilitator: args.wasFacilitator,
    }));
    /* The history is keyed by the bare code in both trees. Skipped when the
       live half is already deleting users/<uid> whole: a multi-path update may
       not name a node and one of its descendants. */
    if (!Object.prototype.hasOwnProperty.call(updates, `users/${args.uid}`)) {
      updates[`users/${args.uid}/history/${locationForKey(g.locationKey).code}`] = null;
    }
  }

  /* The suppression record is written FIRST and in the same multi-path update
     as the deletions. If it were written afterwards and the process died in
     between, the participant would be gone from the live tree and still
     restorable from 90 nights of archive with nothing recording that they
     should not be — the one ordering that turns a partial failure into a
     silent breach.
     A run that only removes leftovers has no record to write: each leftover
     is under an id an earlier record already names (planLeftover). */
  const recRef = records.length ? db.ref("erasures").push() : null;
  if (recRef) updates[`erasures/${recRef.key}`] = { at, records };

  await db.ref().update(updates);
  console.log(`ERASED. ${Object.keys(updates).length - (recRef ? 1 : 0)} path(s) deleted.`);
  if (recRef) {
    console.log(`Suppression record: erasures/${recRef.key} (${records.length} session(s)).`);
    console.log("The nightly snapshots are NOT rewritten; scripts/restore-sessions.js " +
                "applies this record so a restore cannot bring the participant back.");
  }
  const covering = [...new Set((live ? live.leftovers : []).map((l) => l.coveredBy))];
  if (covering.length) {
    console.log("No new suppression record for the leftover(s): the deletion is covered " +
                `by the earlier record(s) ${covering.map((k) => "erasures/" + k).join(", ")}, ` +
                "which scripts/restore-sessions.js already applies.");
  }
  if (gone.closable.length) {
    /* The sweep skips a code that is in the database again (a record there may
       be what keeps someone out of the export), so the answered request stays
       until whatever is under the code has gone. Said, because "on its next
       run" was printed for those too and was not true. */
    const held = gone.closable.filter((g) => g.inDatabaseAgain).length;
    console.log("The request(s) for purged sessions now count as done in the " +
                "data-rights monitor; the nightly job removes the withdrawal " +
                "record(s) on its next run" +
                (held ? `, except ${held} whose code is in the database again: ` +
                  "that record stays, answered, until what is under the code is gone." : "."));
  }
  return leftOpen;
}

/* Explicit exit on every path: firebase-admin keeps the event loop alive, so
   a main() that only returned would leave the process hanging after a
   successful erasure — which it did, until 2026-10-07. */
main()
  .then((code) => process.exit(code))
  .catch((e) => { console.error("FATAL: " + (e && e.message)); process.exit(1); });
