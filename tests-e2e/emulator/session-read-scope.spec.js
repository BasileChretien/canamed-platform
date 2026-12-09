/* tests-e2e/emulator/session-read-scope.spec.js
 *
 * Who can READ what inside a session, through the real rules.
 *
 * Until this change `sessions/<code>` (and its org twin) granted .read to every
 * member, and an RTDB .read cascades: a member could read every room's
 * `tests/<cid>` (pre/post quiz answers) and `survey/<cid>` (feedback survey),
 * whoever wrote them. The session-level read now belongs to the session's
 * facilitators (creator, or a holder of the password proof); members read the
 * children the client reads, child by child; `tests/<cid>` and `survey/<cid>`
 * are their owner's (clientMapping/<cid> == auth.uid). The rule text and the
 * read decision for every child are pinned by tests/session-read-scope.test.js.
 *
 * What this spec proves, in both trees:
 *   - a peer is refused another participant's tests and survey, in another
 *     room and in the same room; the owner reads their own; the creator and a
 *     co-facilitator holding the password proof read both;
 *   - the LTI completion gateway's five reads (lti/src/complete.mjs
 *     readPostTest(): roomOf/<uid>, clientMapping/<cid>, `started`,
 *     rooms/<room>/stage, rooms/<room>/tests/<cid>/post), made over REST with
 *     the participant's own ID token, are all allowed. `started` is the one a
 *     narrowing could silently lose: the gateway reads a refusal as "not
 *     complete", so nothing would error, the grade would just never be sent;
 *   - a participant still reads another room's `score` and `teamName`, which
 *     is what the live leaderboard reads (watchLeaderboard(), script.js);
 *   - the reads a v207 shell made are now refused: the whole `rooms` tree
 *     (the old leaderboard and "My data" export) and a whole room (the old
 *     take-away download). That is the EXPECTED break for a browser still on a
 *     cached v207 shell, and why the client change (fix/participant-reads-
 *     narrow) must be live before these rules are deployed;
 *   - a member who is not a facilitator cannot read the session whole, and a
 *     signed-in stranger reads nothing of it.
 *
 * Every refusal has its allow leg (the same path by the one who may), and every
 * identity is its own browser context with distinct uids asserted.
 * dbReadAsOwner() observes; it never decides a verdict.
 */

// @ts-check
const { test, expect, useEmulator, claimRoom, dbReadAsOwner } = require("./fixtures.js");

const EMU = "http://127.0.0.1:9000";
const NS = "canamed-sim-default-rtdb";

async function signedInUid(page) {
  await page.goto("/");
  await page.waitForFunction(() => {
    try {
      return !!(window.firebase && firebase.apps && firebase.apps.length &&
                firebase.auth && firebase.auth().currentUser);
    } catch (_) { return false; }
  }, { timeout: 20_000 });
  return page.evaluate(() => firebase.auth().currentUser.uid);
}

function tryWrite(page, path, value) {
  return page.evaluate(async ([p, v]) => {
    try { await firebase.database().ref(p).set(v); return "ALLOWED"; }
    catch (e) { return (e && (e.code || e.message)) || "DENIED"; }
  }, [path, value]);
}

/* One read through the SDK: { verdict, value }. */
function tryRead(page, path) {
  return page.evaluate(async (p) => {
    try {
      const snap = await firebase.database().ref(p).once("value");
      return { verdict: "ALLOWED", value: snap.val() };
    } catch (e) {
      return { verdict: (e && (e.code || e.message)) || "DENIED", value: null };
    }
  }, path);
}

/* One read over REST with the page user's ID token, the way the LTI gateway
   reads (dbGet(): every segment encodeURIComponent'd, `?auth=<idToken>`). */
function restRead(page, path) {
  return page.evaluate(async ({ emu, ns, p }) => {
    const token = await firebase.auth().currentUser.getIdToken();
    const url = emu + "/" + p.split("/").map(encodeURIComponent).join("/") +
      ".json?ns=" + ns + "&auth=" + encodeURIComponent(token);
    const res = await fetch(url);
    return { status: res.status, value: res.ok ? await res.json() : null };
  }, { emu: EMU, ns: NS, p: path });
}

function expectDenied(r, why) {
  expect(r.verdict, why).not.toBe("ALLOWED");
  expect(String(r.verdict), why + " (and denied for PERMISSION, not by a transport error)")
    .toMatch(/PERMISSION_DENIED|permission_denied|denied/i);
}

async function someone(browser) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await useEmulator(page);
  page.on("dialog", d => { try { d.accept(); } catch (_) {} });
  const uid = await signedInUid(page);
  return { ctx, page, uid };
}

const uniq = (prefix) => prefix + Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36);
const HEX_A = "a".repeat(64);          // the readable marker
const HEX_C = "c".repeat(64);          // the real hash, where no client can read it

const TREES = [
  ["sessions/", (id) => "sessions/" + id, (id) => "adminSecrets/" + id],
  ["orgs/<slug>/sessions/", (id) => "orgs/e2e-org/sessions/" + id, (id) => "adminSecrets/orgs/e2e-org/" + id]
];

const join = (page, base, uid) => tryWrite(page, `${base}/members/${uid}`, { at: Date.now() });
const quiz = () => ({ startedAt: Date.now() - 1000, completedAt: Date.now(), score: 80,
  answers: { q1: { choice: 2, at: Date.now() } } });
const survey = () => ({ startedAt: Date.now() - 1000, completedAt: Date.now(),
  responses: { q1: { v: 4, at: Date.now() } } });

for (const [tree, baseOf, secretsOf] of TREES) {
  test(`rules: ${tree} — tests and survey are their owner's and the facilitators'; the rest of the room stays readable child by child`, async ({ page, browser }) => {
    test.setTimeout(240_000);
    const id = uniq("readscope-");
    const base = baseOf(id);
    const secrets = secretsOf(id);
    const R1 = `${base}/rooms/Room 1`;

    /* The creator, with a password: a facilitator as the rules know one. */
    const creatorUid = await signedInUid(page);
    expect(await tryWrite(page, `${base}/creatorUid`, creatorUid)).toBe("ALLOWED");
    expect(await tryWrite(page, `${base}/adminPasswordHash`, HEX_A)).toBe("ALLOWED");
    expect(await tryWrite(page, `${secrets}/hash`, HEX_C)).toBe("ALLOWED");
    expect(await join(page, base, creatorUid)).toBe("ALLOWED");

    const owner = await someone(browser);     // Room 1, writes the quiz and survey
    const mate = await someone(browser);      // Room 1 too
    const other = await someone(browser);     // Room 2
    const cofac = await someone(browser);     // proves the password; holds no room
    const stranger = await someone(browser);  // signed in, never joined
    expect(new Set([creatorUid, owner.uid, mate.uid, other.uid, cofac.uid, stranger.uid]).size,
      "six DISTINCT users, or every verdict below is about somebody else").toBe(6);

    for (const p of [owner, mate, other, cofac]) expect(await join(p.page, base, p.uid)).toBe("ALLOWED");
    const ownerCid = await claimRoom(owner.page, base, "Room 1", owner.uid);
    await claimRoom(mate.page, base, "Room 1", mate.uid);
    await claimRoom(other.page, base, "Room 2", other.uid);
    expect(await tryWrite(cofac.page, `${secrets}/proof/${cofac.uid}`, HEX_C),
      "the co-facilitator proves the password").toBe("ALLOWED");

    /* What the participant and the facilitator write, as the client does. */
    const pre = quiz(), post = quiz(), surv = survey();
    expect(await tryWrite(owner.page, `${R1}/tests/${ownerCid}/pre`, pre)).toBe("ALLOWED");
    expect(await tryWrite(owner.page, `${R1}/tests/${ownerCid}/post`, post)).toBe("ALLOWED");
    expect(await tryWrite(owner.page, `${R1}/survey/${ownerCid}`, surv)).toBe("ALLOWED");
    expect(await tryWrite(owner.page, `${R1}/teamName`, "The Owls")).toBe("ALLOWED");
    expect(await tryWrite(owner.page, `${R1}/score/auto/ev1`, { points: 10, at: Date.now() })).toBe("ALLOWED");
    expect(await tryWrite(page, `${base}/started`, true)).toBe("ALLOWED");
    expect(await tryWrite(page, `${R1}/stage`, 3)).toBe("ALLOWED");
    expect(await dbReadAsOwner(`${R1}/tests/${ownerCid}/post/score`)).toBe(80);

    const myTests = `${R1}/tests/${ownerCid}`;
    const mySurvey = `${R1}/survey/${ownerCid}`;

    /* ── peers: refused, in the same room and in another ─────────────────── */
    for (const [who, p] of [["a roommate", mate.page], ["a participant of another room", other.page]]) {
      expectDenied(await tryRead(p, myTests), `${who} reads another participant's tests`);
      expectDenied(await tryRead(p, `${myTests}/post`), `${who} reads another participant's post-test`);
      expectDenied(await tryRead(p, mySurvey), `${who} reads another participant's survey`);
      expectDenied(await tryRead(p, `${R1}/tests`), `${who} reads the room's tests whole`);
      expectDenied(await tryRead(p, `${R1}/survey`), `${who} reads the room's surveys whole`);
    }

    /* ── the owner: allowed, and gets what was written ───────────────────── */
    const own = await tryRead(owner.page, myTests);
    expect(own.verdict, "the owner reads their own tests").toBe("ALLOWED");
    expect(own.value.post.score).toBe(80);
    const ownS = await tryRead(owner.page, mySurvey);
    expect(ownS.verdict, "the owner reads their own survey").toBe("ALLOWED");
    expect(ownS.value.responses.q1.v).toBe(4);

    /* ── the facilitators: the creator and a password holder ─────────────── */
    for (const [who, p] of [["the creator", page], ["a co-facilitator with the password proof", cofac.page]]) {
      const t = await tryRead(p, myTests);
      expect(t.verdict, `${who} reads a participant's tests`).toBe("ALLOWED");
      expect(t.value.pre.score).toBe(80);
      expect((await tryRead(p, mySurvey)).verdict, `${who} reads a participant's survey`).toBe("ALLOWED");
      const whole = await tryRead(p, base);
      expect(whole.verdict, `${who} reads the session whole (dashboard, exports)`).toBe("ALLOWED");
      expect(whole.value.rooms["Room 1"].tests[ownerCid].post.score).toBe(80);
      expect((await tryRead(p, `${base}/rooms`)).verdict, `${who} reads every room (refRooms)`).toBe("ALLOWED");
    }

    /* ── the LTI completion gateway: five reads with the participant's token ── */
    const g = [
      [`${base}/roomOf/${owner.uid}`, (v) => expect(v.room).toBe("Room 1")],
      [`${base}/clientMapping/${ownerCid}`, (v) => expect(v).toBe(owner.uid)],
      [`${base}/started`, (v) => expect(v).toBe(true)],
      [`${R1}/stage`, (v) => expect(v).toBe(3)],
      [`${myTests}/post`, (v) => expect(v.score).toBe(80)]
    ];
    for (const [p, check] of g) {
      const r = await restRead(owner.page, p);
      expect(r.status, `gateway read ${p.slice(base.length)} with the participant's own token`).toBe(200);
      check(r.value);
    }
    /* ...and the same post-test read with a peer's token is refused: the
       gateway reads the CALLER's record only. */
    expect((await restRead(mate.page, `${myTests}/post`)).status).toBe(401);

    /* ── the leaderboard: another room's score and team name ─────────────── */
    for (const f of ["score", "teamName"]) {
      const r = await tryRead(other.page, `${R1}/${f}`);
      expect(r.verdict, `a participant of Room 2 reads Room 1's ${f} (the leaderboard)`).toBe("ALLOWED");
    }
    expect((await tryRead(other.page, `${R1}/teamName`)).value).toBe("The Owls");
    /* And every other child of a room the client reads, read by a member. */
    for (const f of ["stage", "stageAt", "presence", "typing", "callForHelp", "votes", "answers",
                     "sections", "moduleA", "moduleB", "roleChoices", "observers", "answerReplies",
                     "roleplayRound", "events", "answersDeleted"]) {
      expect((await tryRead(mate.page, `${R1}/${f}`)).verdict, `a member reads rooms/<room>/${f}`).toBe("ALLOWED");
    }
    for (const f of ["started", "roomCount", "teamsLink", "questionnaireLink", "preQuestionnaireLink",
                     "_adminPresence", "pool", "closed", "created", "purpose"]) {
      expect((await tryRead(mate.page, `${base}/${f}`)).verdict, `a member reads ${f}`).toBe("ALLOWED");
    }

    /* ── the v207 shell's reads: refused now (the expected stale-shell break) ── */
    expectDenied(await tryRead(other.page, `${base}/rooms`),
      "a participant reads every room whole (v207 leaderboard / My data export)");
    expectDenied(await tryRead(owner.page, R1),
      "a participant reads their own room whole (v207 take-away download)");

    /* ── a member who is not a facilitator, and a stranger ───────────────── */
    expectDenied(await tryRead(mate.page, base), "a participant reads the session whole");
    expectDenied(await tryRead(stranger.page, `${R1}/score`), "a stranger reads a room's score");
    expectDenied(await tryRead(stranger.page, `${base}/pool`), "a stranger reads the pool");
    expect((await tryRead(stranger.page, `${base}/closed`)).verdict,
      "the public session metadata stays public").toBe("ALLOWED");

    for (const p of [owner, mate, other, cofac, stranger]) await p.ctx.close();
  });
}

/* One transaction through the rules: COMMITTED, ABORTED, or the error code. */
function tryTx(page, path) {
  return page.evaluate(async (p) => {
    try {
      const r = await firebase.database().ref(p).transaction((cur) => (cur == null ? Date.now() : undefined));
      return r.committed ? "COMMITTED" : "ABORTED";
    } catch (e) {
      return (e && (e.code || e.message)) || "DENIED";
    }
  }, path);
}

/* Review of #508, finding 1, pinned. The owner read on tests/<cid> and
   survey/<cid> rests on clientMapping/<cid> == auth.uid. Until the review of
   the merged head the write rules still accepted a write when no mapping
   existed, so a participant whose best-effort mapping write never landed
   could WRITE but not READ, and any member who saw that id in presence could
   then claim it and read the answers. The write now needs the writer's own
   mapping as well: with none, nothing is written and nothing can be claimed
   into. Once the mapping is written, the write and the client's startedAt
   transaction (_saveTestStart, _saveSurveyStart) go through. The client checks the mapping before offering a
   test or survey and says so when it cannot (ensureOwnMapping / recordBlocked,
   tests/record-mapping-guard.test.js, tests-e2e/record-blocked-notice.spec.js). */
for (const [tree, baseOf] of TREES) {
  test(`rules: ${tree} — with no clientMapping nothing is written under tests or survey; with it, the write and the startedAt transaction go through`, async ({ browser }) => {
    test.setTimeout(120_000);
    const id = uniq("nomap-");
    const base = baseOf(id);
    const R1 = `${base}/rooms/Room 1`;
    const p = await someone(browser);
    const cid = "cnomapping" + Date.now().toString(36);

    /* Joined, but the mapping never landed. (Since round 2 of the review a
       pool row cannot be written without the mapping either; see the next
       test.) */
    expect(await join(p.page, base, p.uid)).toBe("ALLOWED");
    expect(await tryWrite(p.page, `${base}/pool/${cid}`, {
      name: "No Mapping", university: "Caen", year: 4, english: "B2", at: Date.now(), room: "Room 1"
    }), "no pool row without a mapping").not.toBe("ALLOWED");
    expect(await dbReadAsOwner(`${base}/clientMapping/${cid}`), "set-up: no mapping").toBeNull();

    /* With no mapping nothing is written: survey, pre-test or post-test. */
    expect(await tryWrite(p.page, `${R1}/survey/${cid}`, { startedAt: Date.now() }),
      "a survey write with no mapping").not.toBe("ALLOWED");
    expect(await tryWrite(p.page, `${R1}/tests/${cid}/pre`, { startedAt: Date.now() }),
      "a pre-test write with no mapping").not.toBe("ALLOWED");
    expect(await tryWrite(p.page, `${R1}/tests/${cid}/post`, { startedAt: Date.now() }),
      "a post-test write with no mapping").not.toBe("ALLOWED");
    expect(await dbReadAsOwner(`${R1}/survey/${cid}`), "nothing landed").toBeNull();
    expectDenied(await tryRead(p.page, `${R1}/survey/${cid}`), "nor can the participant read there");
    /* So there is nothing for another member to claim into: one who binds
       that id to their own account finds no answers under it. */
    const other = await someone(browser);
    expect(await join(other.page, base, other.uid)).toBe("ALLOWED");
    const spare = "cnomapspare" + Date.now().toString(36);
    expect(await tryWrite(p.page, `${R1}/tests/${spare}/pre`, { startedAt: Date.now() }),
      "the same under a second unmapped id").not.toBe("ALLOWED");
    expect(await tryWrite(other.page, `${base}/clientMapping/${spare}`, other.uid),
      "another member may bind an id nobody holds").toBe("ALLOWED");
    const claimed = await tryRead(other.page, `${R1}/tests/${spare}`);
    expect(claimed.verdict, "the claimer may look under the id").toBe("ALLOWED");
    expect(claimed.value, "and finds nothing: no answers were ever stored there").toBeNull();
    await other.ctx.close();
    const refused = await tryTx(p.page, `${R1}/tests/${cid}/pre/startedAt`);
    expect(refused, "the startedAt transaction is refused without a mapping").not.toBe("COMMITTED");
    expect(String(refused)).toMatch(/permission_denied|denied/i);
    expect(await dbReadAsOwner(`${R1}/tests/${cid}`), "and nothing landed").toBeNull();

    /* THE ALLOW LEG: the mapping written, the same transaction commits. */
    expect(await tryWrite(p.page, `${base}/clientMapping/${cid}`, p.uid)).toBe("ALLOWED");
    expect(await tryTx(p.page, `${R1}/tests/${cid}/pre/startedAt`)).toBe("COMMITTED");
    expect(typeof (await dbReadAsOwner(`${R1}/tests/${cid}/pre/startedAt`))).toBe("number");
    expect(await tryWrite(p.page, `${R1}/survey/${cid}`, { startedAt: Date.now() }),
      "with the mapping the survey write is accepted").toBe("ALLOWED");
    expect((await tryRead(p.page, `${R1}/survey/${cid}`)).verdict, "and the survey reads back").toBe("ALLOWED");

    await p.ctx.close();
  });
}

async function ownerPut(path, value) {
  const r = await fetch(`${EMU}/${path.split("/").map(encodeURIComponent).join("/")}.json?ns=${NS}`, {
    method: "PUT", headers: { Authorization: "Bearer owner", "Content-Type": "application/json" },
    body: JSON.stringify(value)
  });
  if (!r.ok) throw new Error(`owner PUT ${path} -> HTTP ${r.status}`);
}

/* Review of #508, round 2, finding 6. The owner read trusts clientMapping/<cid>,
   and an EMPTY mapping used to be claimable by any member, for any cid the
   pool lists. Now a mapping is claimable only while the cid has no pool row,
   and a pool row is writable only under its writer's own mapping
   (tests/pool-mapping-bound.test.js). The unmapped row below is seeded as the
   emulator owner: the only way one can exist now is a row an older shell
   wrote after its mapping write failed. Every refusal has its allow leg. */
for (const [tree, baseOf, secretsOf] of TREES) {
  test(`rules: ${tree} — nobody can claim the mapping of a cid that has a pool row; the real join paths still work`, async ({ page, browser }) => {
    test.setTimeout(180_000);
    const id = uniq("claim-");
    const base = baseOf(id);
    const secrets = secretsOf(id);
    const R1 = `${base}/rooms/Room 1`;

    const creatorUid = await signedInUid(page);
    expect(await tryWrite(page, `${base}/creatorUid`, creatorUid)).toBe("ALLOWED");
    expect(await tryWrite(page, `${base}/adminPasswordHash`, HEX_A)).toBe("ALLOWED");
    expect(await tryWrite(page, `${secrets}/hash`, HEX_C)).toBe("ALLOWED");
    expect(await join(page, base, creatorUid)).toBe("ALLOWED");

    const owner = await someone(browser);
    const mate = await someone(browser);
    expect(new Set([creatorUid, owner.uid, mate.uid]).size).toBe(3);
    for (const p of [owner, mate]) expect(await join(p.page, base, p.uid)).toBe("ALLOWED");

    /* ── the attack on a legacy unmapped row ───────────────────────────── */
    const victim = "clegacyunmapped" + Date.now().toString(36);
    await ownerPut(`${base}/pool/${victim}`, { name: "Legacy", university: "Caen", year: 4, english: "B2", at: Date.now(), room: "Room 1" });
    await ownerPut(`${R1}/survey/${victim}`, { startedAt: Date.now(), responses: { q1: { v: 4, at: Date.now() } } });
    expect(await tryWrite(mate.page, `${base}/clientMapping/${victim}`, mate.uid),
      "a member claims the mapping of a cid the pool lists").not.toBe("ALLOWED");
    expect(await tryWrite(mate.page, `${base}/pool/${victim}`, null),
      "…nor can they delete the row to make room for the claim").not.toBe("ALLOWED");
    expect(await tryWrite(mate.page, `${base}/clientMapping/${victim}`, mate.uid)).not.toBe("ALLOWED");
    expectDenied(await tryRead(mate.page, `${R1}/survey/${victim}`), "the member reads that participant's survey");
    expect(await dbReadAsOwner(`${base}/clientMapping/${victim}`), "no mapping landed").toBeNull();

    /* ── a mapped cid: write-once, as before ──────────────────────────── */
    const ownerCid = await claimRoom(owner.page, base, "Room 1", owner.uid);    // mapping, THEN pool row, then roomOf
    expect(await tryWrite(mate.page, `${base}/clientMapping/${ownerCid}`, mate.uid)).not.toBe("ALLOWED");
    expect(await tryWrite(mate.page, `${base}/pool/${ownerCid}`, null), "a peer deletes a mapped row").not.toBe("ALLOWED");

    /* ── THE ALLOW LEGS: the paths the client really takes ────────────── */
    // fresh join: claimRoom above wrote the mapping first, then the row
    expect(await dbReadAsOwner(`${base}/clientMapping/${ownerCid}`)).toBe(owner.uid);
    expect((await dbReadAsOwner(`${base}/pool/${ownerCid}`)).name).toBe("Emu Member");
    // rejoin with the same cid: Leave removes the row, the return writes it again under the same mapping
    expect(await tryWrite(owner.page, `${base}/pool/${ownerCid}`, null), "Leave").toBe("ALLOWED");
    expect(await tryWrite(owner.page, `${base}/pool/${ownerCid}`, {
      name: "Emu Member", university: "Caen", year: 4, english: "B2", at: Date.now(), room: "Room 1"
    }), "the same cid rejoins").toBe("ALLOWED");
    // the owner's own survey round-trip
    expect(await tryWrite(owner.page, `${R1}/survey/${ownerCid}`, { startedAt: Date.now() })).toBe("ALLOWED");
    expect((await tryRead(owner.page, `${R1}/survey/${ownerCid}`)).verdict).toBe("ALLOWED");
    // a facilitator binds its tab id (#500): a cid with no pool row
    expect(await tryWrite(page, `${base}/clientMapping/cfacilitatortab01`, creatorUid)).toBe("ALLOWED");
    // the facilitator places a participant (pool/<cid>/room keeps its own rule)
    expect(await tryWrite(page, `${base}/pool/${ownerCid}/room`, "Room 2")).toBe("ALLOWED");
    // a pool row with no mapping at all is refused; with the mapping first it is accepted
    const late = "cmapfirst" + Date.now().toString(36);
    const row = { name: "Late", university: "Nagoya", year: 2, english: "B1", at: Date.now(), room: null };
    expect(await tryWrite(mate.page, `${base}/pool/${late}`, row)).not.toBe("ALLOWED");
    expect(await tryWrite(mate.page, `${base}/clientMapping/${late}`, mate.uid)).toBe("ALLOWED");
    expect(await tryWrite(mate.page, `${base}/pool/${late}`, row)).toBe("ALLOWED");

    for (const p of [owner, mate]) await p.ctx.close();
  });
}

const { LOCKED_CLIENT_MAPPING } = require("../../scripts/lib/locked-mapping.js");

/* Review of #508, round 3, finding 7: the facilitator's "Remove from the
   waiting list" deletes a pool row. Delete-only, and only for a row whose cid
   has a mapping: the mapping stays, so the removed cid cannot then be claimed
   by somebody else. Finding 8: the reserved value scripts/ops/lock-unbound-client-ids.js
   writes into clientMapping/<cid> counts as "exists" (no claim) and equals no
   uid (no owner read), while facilitators keep reading through the session
   grant. */
for (const [tree, baseOf, secretsOf] of TREES) {
  test(`rules: ${tree} — a facilitator may delete a pool row, not write one; a locked client id is nobody's`, async ({ page, browser }) => {
    test.setTimeout(180_000);
    const id = uniq("remove-");
    const base = baseOf(id);
    const secrets = secretsOf(id);
    const R1 = `${base}/rooms/Room 1`;

    const creatorUid = await signedInUid(page);
    expect(await tryWrite(page, `${base}/creatorUid`, creatorUid)).toBe("ALLOWED");
    expect(await tryWrite(page, `${base}/adminPasswordHash`, HEX_A)).toBe("ALLOWED");
    expect(await tryWrite(page, `${secrets}/hash`, HEX_C)).toBe("ALLOWED");
    expect(await join(page, base, creatorUid)).toBe("ALLOWED");
    const owner = await someone(browser);
    const mate = await someone(browser);
    expect(new Set([creatorUid, owner.uid, mate.uid]).size).toBe(3);
    for (const p of [owner, mate]) expect(await join(p.page, base, p.uid)).toBe("ALLOWED");
    const ownerCid = await claimRoom(owner.page, base, "Room 1", owner.uid);
    const mateCid = await claimRoom(mate.page, base, "Room 1", mate.uid);
    const row = (name) => ({ name, university: "Caen", year: 4, english: "B2", at: Date.now() });

    /* ── finding 7: delete-only for facilitators ─────────────────────────── */
    expect(await tryWrite(mate.page, `${base}/pool/${ownerCid}`, null), "a member deletes another's row").not.toBe("ALLOWED");
    expect(await tryWrite(page, `${base}/pool/${ownerCid}`, Object.assign(row("Edited"), { room: "Room 1" })),
      "a facilitator edits a row").not.toBe("ALLOWED");
    expect(await tryWrite(page, `${base}/pool/cfacmade${Date.now().toString(36)}`, row("Invented")),
      "a facilitator creates a row").not.toBe("ALLOWED");
    expect(await tryWrite(page, `${base}/pool/${ownerCid}`, null), "the facilitator removes a participant").toBe("ALLOWED");
    expect(await dbReadAsOwner(`${base}/pool/${ownerCid}`)).toBeNull();
    expect(await dbReadAsOwner(`${base}/clientMapping/${ownerCid}`), "the removed row's mapping stays").toBe(owner.uid);
    expect(await tryWrite(mate.page, `${base}/clientMapping/${ownerCid}`, mate.uid),
      "…so nobody can claim the removed cid").not.toBe("ALLOWED");
    expect(await tryWrite(mate.page, `${base}/pool/${ownerCid}`, row("Taken over")),
      "…nor write a row under it").not.toBe("ALLOWED");
    expect(await tryWrite(owner.page, `${base}/pool/${ownerCid}`, row("Emu Member")),
      "the owner can come back under it").toBe("ALLOWED");
    expect(await tryWrite(mate.page, `${base}/pool/${mateCid}`, null), "a participant still removes their own row (Leave)").toBe("ALLOWED");

    /* ── finding 8: a locked client id ───────────────────────────────────── */
    const locked = "clockedlegacy" + Date.now().toString(36);
    await ownerPut(`${base}/clientMapping/${locked}`, LOCKED_CLIENT_MAPPING);
    await ownerPut(`${R1}/survey/${locked}`, { startedAt: Date.now(), responses: { q1: { v: 2, at: Date.now() } } });
    await ownerPut(`${R1}/tests/${locked}/pre`, { startedAt: Date.now(), score: 40 });
    expect(await tryWrite(mate.page, `${base}/clientMapping/${locked}`, mate.uid), "a locked id cannot be claimed").not.toBe("ALLOWED");
    expect(await tryWrite(mate.page, `${base}/pool/${locked}`, row("Locked")), "nor given a row").not.toBe("ALLOWED");
    for (const p of [mate.page, owner.page]) {
      expectDenied(await tryRead(p, `${R1}/survey/${locked}`), "nobody is the owner of a locked id (survey)");
      expectDenied(await tryRead(p, `${R1}/tests/${locked}`), "nobody is the owner of a locked id (tests)");
    }
    expect((await tryRead(page, `${R1}/survey/${locked}`)).verdict, "the facilitator still reads it").toBe("ALLOWED");
    expect(await dbReadAsOwner(`${base}/clientMapping/${locked}`)).toBe(LOCKED_CLIENT_MAPPING);

    /* ── review of the final head: an UNMAPPED leftover row ──────────────────
       An older shell's join whose binding failed: a pool row and records, no
       mapping. If the facilitator could delete that row, the cid would become
       claimable and its survey readable by the claimer. The delete is refused
       until the cid has a mapping; the ops script's lock is one. */
    const left = "cleftover" + Date.now().toString(36);
    await ownerPut(`${base}/pool/${left}`, row("Old Shell"));
    await ownerPut(`${R1}/survey/${left}`, { startedAt: Date.now(), responses: { q1: { v: 3, at: Date.now() } } });
    expect(await dbReadAsOwner(`${base}/clientMapping/${left}`), "set-up: no mapping").toBeNull();
    expect(await tryWrite(mate.page, `${base}/clientMapping/${left}`, mate.uid), "the row blocks a claim").not.toBe("ALLOWED");
    expect(await tryWrite(page, `${base}/pool/${left}`, null), "the facilitator cannot remove an unmapped row").not.toBe("ALLOWED");
    expect((await dbReadAsOwner(`${base}/pool/${left}`)).name, "the row is still there").toBe("Old Shell");
    expectDenied(await tryRead(mate.page, `${R1}/survey/${left}`), "nobody reads the leftover survey");
    await ownerPut(`${base}/clientMapping/${left}`, LOCKED_CLIENT_MAPPING);
    expect(await tryWrite(page, `${base}/pool/${left}`, null), "once locked, the facilitator removes it").toBe("ALLOWED");
    expect(await tryWrite(mate.page, `${base}/clientMapping/${left}`, mate.uid), "and the cid still cannot be claimed").not.toBe("ALLOWED");
    expectDenied(await tryRead(mate.page, `${R1}/survey/${left}`), "nor its survey read");

    for (const p of [owner, mate]) await p.ctx.close();
  });
}

/* Review of #508, round 3, finding 6 (client side in #507): a participant
   whose tab id already has a waiting-list row with no binding (an older
   shell's join whose binding failed) can never bind that id now. The real
   join takes a fresh id and goes on: same browser tab, same name, joined. */
test("the real client: a tab whose id has an unbound legacy row joins under a fresh id", async ({ page, browser }) => {
  test.setTimeout(180_000);
  page.on("dialog", (d) => { try { d.accept(); } catch (_) {} });
  await page.goto("/");
  await page.locator("#splash-go-create").click();
  await page.locator("#splash-create-name").fill("Emu Fac");
  await page.locator("#splash-create-label").fill("legacy-row");
  await page.locator("#splash-create-pass").fill("emu-pw-long-enough");
  await page.locator("#splash-create-submit").click();
  const codeNode = page.locator("#splash-shown-code");
  await expect(codeNode).toHaveText(/^[A-Z0-9]{3}-[A-Z0-9]{3}$/i, { timeout: 20_000 });
  const code = (await codeNode.textContent()).trim();
  const base = "sessions/" + code.toLowerCase();

  const legacy = "clegacytab" + Date.now().toString(36);
  await ownerPut(`${base}/pool/${legacy}`, { name: "Aiko Legacy", university: "Caen", year: 4, english: "B2", at: Date.now() });

  const ctx = await browser.newContext();
  const tab = await ctx.newPage();
  await useEmulator(tab);
  await tab.addInitScript((cid) => { try { sessionStorage.setItem("canamed_client", cid); } catch (_) {} }, legacy);
  tab.on("dialog", (d) => { try { d.accept(); } catch (_) {} });
  await tab.goto("/");
  await tab.locator("#splash-code").fill(code);
  await tab.locator("#splash-enter").click();
  await expect(tab.locator("#name-input")).toBeVisible({ timeout: 15_000 });
  await tab.locator("#name-input").fill("Aiko Legacy");
  const uni = await tab.locator("#uni-input option:not([disabled])").first().getAttribute("value");
  await tab.locator("#uni-input").selectOption(uni);
  await tab.locator("#consent-workshop").check();
  await expect(tab.locator("#join-btn")).toBeEnabled({ timeout: 10_000 });
  await tab.locator("#join-btn").click();
  await expect(tab.locator("#waiting")).toBeVisible({ timeout: 15_000 });

  const uid = await tab.evaluate(() => firebase.auth().currentUser.uid);
  const cid = await tab.evaluate(() => sessionStorage.getItem("canamed_client"));
  expect(cid, "the tab took a fresh id").not.toBe(legacy);
  await expect.poll(() => dbReadAsOwner(`${base}/clientMapping/${cid}`), "the fresh id is bound to the participant").toBe(uid);
  await expect.poll(async () => ((await dbReadAsOwner(`${base}/pool/${cid}`)) || {}).name, "and has the waiting-list row").toBe("Aiko Legacy");
  expect(await dbReadAsOwner(`${base}/clientMapping/${legacy}`), "the legacy id stays unbound").toBeNull();
  /* The trade-off, pinned (round 4, finding 2): the legacy row stays, so the
     waiting list shows this student twice until the facilitator removes the
     old row (allowed once the ops script has locked its id, test above). Records under the old id stay
     with it; unbound, they were never in the research export. */
  const pool = (await dbReadAsOwner(`${base}/pool`)) || {};
  expect(Object.keys(pool).sort(), "two rows: the legacy one and the new one").toEqual([cid, legacy].sort());
  expect(Object.values(pool).map((r) => r.name)).toEqual(["Aiko Legacy", "Aiko Legacy"]);
  await expect(tab.locator("#waiting .record-blocked"), "no refusal notice").toHaveCount(0);
  await ctx.close();
});

/* Review of #508 after the merge with main. Once the ops script has LOCKED
   that legacy id, its mapping exists with a value no account can equal. The
   join used to keep the id (a mapping that is not mine), the waiting-list
   write was refused, and the participant was told the page is linked to
   another sign-in. Now the join takes a fresh id here too. */
test("the real client: a tab whose id has been LOCKED joins under a fresh id, with no refusal notice", async ({ page, browser }) => {
  test.setTimeout(180_000);
  page.on("dialog", (d) => { try { d.accept(); } catch (_) {} });
  await page.goto("/");
  await page.locator("#splash-go-create").click();
  await page.locator("#splash-create-name").fill("Emu Fac");
  await page.locator("#splash-create-label").fill("locked-row");
  await page.locator("#splash-create-pass").fill("emu-pw-long-enough");
  await page.locator("#splash-create-submit").click();
  const codeNode = page.locator("#splash-shown-code");
  await expect(codeNode).toHaveText(/^[A-Z0-9]{3}-[A-Z0-9]{3}$/i, { timeout: 20_000 });
  const code = (await codeNode.textContent()).trim();
  const base = "sessions/" + code.toLowerCase();

  const legacy = "clockedtab" + Date.now().toString(36);
  await ownerPut(`${base}/pool/${legacy}`, { name: "Aiko Locked", university: "Caen", year: 4, english: "B2", at: Date.now() });
  await ownerPut(`${base}/clientMapping/${legacy}`, LOCKED_CLIENT_MAPPING);

  const ctx = await browser.newContext();
  const tab = await ctx.newPage();
  await useEmulator(tab);
  await tab.addInitScript((cid) => { try { sessionStorage.setItem("canamed_client", cid); } catch (_) {} }, legacy);
  tab.on("dialog", (d) => { try { d.accept(); } catch (_) {} });
  await tab.goto("/");
  await tab.locator("#splash-code").fill(code);
  await tab.locator("#splash-enter").click();
  await expect(tab.locator("#name-input")).toBeVisible({ timeout: 15_000 });
  await tab.locator("#name-input").fill("Aiko Locked");          // the same name: ownClientId() keeps the id
  const uni = await tab.locator("#uni-input option:not([disabled])").first().getAttribute("value");
  await tab.locator("#uni-input").selectOption(uni);
  await tab.locator("#consent-workshop").check();
  await expect(tab.locator("#join-btn")).toBeEnabled({ timeout: 10_000 });
  await tab.locator("#join-btn").click();
  await expect(tab.locator("#waiting")).toBeVisible({ timeout: 15_000 });

  const uid = await tab.evaluate(() => firebase.auth().currentUser.uid);
  await expect.poll(() => tab.evaluate(() => sessionStorage.getItem("canamed_client")), "the tab took a fresh id").not.toBe(legacy);
  const cid = await tab.evaluate(() => sessionStorage.getItem("canamed_client"));
  await expect.poll(() => dbReadAsOwner(`${base}/clientMapping/${cid}`), "the fresh id is bound to the participant").toBe(uid);
  await expect.poll(async () => ((await dbReadAsOwner(`${base}/pool/${cid}`)) || {}).name, "and has the waiting-list row").toBe("Aiko Locked");
  expect(await dbReadAsOwner(`${base}/clientMapping/${legacy}`), "the lock is untouched").toBe(LOCKED_CLIENT_MAPPING);
  await expect(tab.locator("#waiting .record-blocked"), "no refusal notice").toHaveCount(0);
  await ctx.close();
});
