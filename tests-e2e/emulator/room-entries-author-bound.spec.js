/* tests-e2e/emulator/room-entries-author-bound.spec.js
 *
 * What a participant of a room could do to a ROOMMATE's work, and now cannot.
 *
 * room-writes-room-bound.spec.js bound a room's writes to the room. Inside the
 * room nothing asked whose entry a write touched. Read from the rules by an
 * audit, and each of these was accepted, in both rule trees, from any
 * participant of the room:
 *
 *   - an answer, a working hypothesis or a reply posted under a roommate's
 *     client id (`cid` — the id the research export attributes work by);
 *   - a roommate's answer rewritten, its edit history appended to, or deleted;
 *     the same for a hypothesis and for a reply;
 *   - the room's locked-in decision (`votes/<id>/committed`) changed to another
 *     option, or deleted so that the vote reopens;
 *   - a record in the deleted-answers log naming a roommate as the one who
 *     withdrew the answer.
 *
 * THE RULES NOW (tests/room-entries-author-bound.test.js pins the text, and
 * the client facts each one rests on):
 *
 *   - an entry that carries its author — the four answer addresses, the two
 *     hypothesis addresses, replies — is written, changed and deleted by its
 *     author. The author is the client id on the entry, bound to the writer's
 *     account by `clientMapping`: on the entry as it stands AND on the entry
 *     as written. The session's facilitator may delete any entry, and writes
 *     its own under its own client id (its join binds the tab's id to its
 *     account) or one that is nobody's (a join whose binding did not land) —
 *     never under a participant's. Nothing the rule asked before is taken away: the room, the open session, the
 *     validators;
 *   - a locked-in decision is written once;
 *   - a deleted-answer record names a client id of its writer.
 *
 * TWO THINGS THE AUDIT NAMED ARE NOT CHANGED, and the last two tests say what
 * the rules do there today, hole included:
 *
 *   - a participant placing themselves in a room is the product
 *     (maybeSelfAssign()); moving SOMEBODY ELSE was already refused wherever
 *     the other's client id is bound, which the join does before anything
 *     else. A row whose id was never bound is open to anybody — pinned below;
 *   - the auto-score. An earned event cannot be raised or removed, nothing
 *     above the rule's ceiling is accepted, and only the room's participants
 *     write it. An INVENTED event at the ceiling is accepted: what a scenario
 *     awards is known to the browser and not to the rules. Pinned below.
 *
 * WHAT THIS DOES NOT DO. `by` is a display name and stays one: anybody may
 * sign an entry "Ana". The entry's client id is not Ana's unless the writer is
 * Ana's account. And an account is not a person: two tabs of one browser are
 * one account.
 *
 * A FACILITATOR'S ENTRIES have three tests of their own, the last in this
 * file. Until 2026-12-03 they were a residual: the facilitator's join bound no
 * client id, and a binding belongs to whoever writes it first — so a
 * participant could bind the facilitator's id to their own account and was
 * from then on the "author" of everything written under it. The repair is in
 * the client: every way into the dashboard binds the tab's id first, and an id
 * somebody else already holds is replaced by a fresh one. Those tests run the
 * real facilitator join. What the rules still allow on an id NOBODY bound is
 * pinned at the end of the first of them.
 *
 * ── A denial here is never left to stand alone ──────────────────────────
 * Every refused write has its ALLOW: the same payload on the same path by the
 * one who may, or the same writer with the one field changed that the rule is
 * about. A rule that refused everybody would pass a denial-only test.
 *
 * ── A second user is a second CONTEXT ───────────────────────────────────
 * A second page in a context is the first user again. Every identity below is
 * its own browser context, and each test asserts the uids differ.
 *
 * ── The verdict from the rules, the value from the database ─────────────
 * dbReadAsOwner() observes; it never decides a verdict.
 */

// @ts-check
const { test, expect, useEmulator, claimRoom, dbReadAsOwner } = require("./fixtures.js");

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

/* One write through the rules. `value === undefined` is a delete. */
function tryWrite(page, path, value) {
  return page.evaluate(async ([p, v, del]) => {
    try {
      const ref = firebase.database().ref(p);
      if (del) await ref.remove(); else await ref.set(v);
      return "ALLOWED";
    } catch (e) {
      return (e && (e.code || e.message)) || "DENIED";
    }
  }, [path, value === undefined ? null : value, value === undefined]);
}
const tryDelete = (page, path) => tryWrite(page, path, undefined);

/* A denial must be a PERMISSION denial: tryWrite() reports any error, so a bare
   .not.toBe("ALLOWED") also passes on a transport or config failure. */
function expectDenied(result, why) {
  expect(result, why).not.toBe("ALLOWED");
  expect(String(result), why + " (and denied for PERMISSION, not by a transport error)")
    .toMatch(/PERMISSION_DENIED|permission_denied|denied/i);
}

/* Its own browser context, hence its own anonymous user. */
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

/* The session's creator, with a password: a facilitator as the rules know one. */
async function facilitated(page, base, secrets) {
  const uid = await signedInUid(page);
  expect(await tryWrite(page, `${base}/creatorUid`, uid)).toBe("ALLOWED");
  expect(await tryWrite(page, `${base}/adminPasswordHash`, HEX_A)).toBe("ALLOWED");
  expect(await tryWrite(page, `${secrets}/hash`, HEX_C)).toBe("ALLOWED");
  return uid;
}

/* A client id nobody has bound, and a facilitator's tab id whose binding did
   not land. The join binds it (tests/room-entries-author-bound.test.js), but
   best-effort, so the rules keep a "nobody's" branch for a facilitator — which
   is what FACILITATOR_CID exercises below. The real join, and an id it bound,
   are the last tests of this file. */
const NOBODYS_CID = "cnobodysclientid";
const FACILITATOR_CID = "cfacilitatorstab";

/* The seven nodes whose entries carry their author. One payload SHAPE per
   node, valid for its validator, built when it is written: every one of them
   accepts a date no older than thirty minutes, and a refusal must be the
   author clause, never the validator. `history`: the node the client edits in
   place (editAnswer(): append to `edits`, then overwrite `text`). `anyRoom`:
   the one node a facilitator writes with no claim on the room. */
const answer = (cid, text) => ({ text, by: "Ana", cid, at: Date.now(), university: "Caen", bulletKey: "diagnosis" });
const hypothesis = (cid, text) => ({ text, by: "Ana", cid, at: Date.now(), university: "Caen" });
const ENTRIES = [
  { name: "answers/sections/<slot>/<entry>", at: (k) => "answers/sections/1/" + k, make: answer, history: true },
  { name: "answers/moduleA/<entry>", at: (k) => "answers/moduleA/" + k, make: answer, history: true },
  { name: "answers/moduleB/<entry>", at: (k) => "answers/moduleB/" + k, make: answer, history: true },
  { name: "answers/moduleBranched/<entry>", at: (k) => "answers/moduleBranched/" + k, make: answer, history: true },
  { name: "sections/<slot>/hypotheses/<entry>", at: (k) => "sections/1/hypotheses/" + k, make: hypothesis },
  { name: "moduleA/hypotheses/<entry>", at: (k) => "moduleA/hypotheses/" + k, make: hypothesis },
  { name: "answerReplies/<entry>/<reply>", at: (k) => "answerReplies/e1/" + k, anyRoom: true,
    make: (cid, text) => ({ text, by: "Ana", cid, at: Date.now(), stance: "disagree" }) }
];

for (const [tree, baseOf, secretsOf] of TREES) {
  test(`rules: ${tree} — an answer, a hypothesis and a reply are their author's: a roommate cannot forge, rewrite or delete one`, async ({ page, browser }) => {
    test.setTimeout(240_000);
    const id = uniq("author-");
    const base = baseOf(id);
    const room = `${base}/rooms/Room 1`;

    const creatorUid = await facilitated(page, base, secretsOf(id));
    const author = await someone(browser);       // Room 1
    const mate = await someone(browser);         // Room 1 too: the roommate
    const cofac = await someone(browser);        // proves the password; holds no room
    expect(new Set([creatorUid, author.uid, mate.uid, cofac.uid]).size,
      "four DISTINCT users, or every verdict below is about somebody else").toBe(4);

    const authorCid = await claimRoom(author.page, base, "Room 1", author.uid);
    const mateCid = await claimRoom(mate.page, base, "Room 1", mate.uid);
    expect(mateCid).not.toBe(authorCid);
    expect(await tryWrite(cofac.page, `${secretsOf(id)}/proof/${cofac.uid}`, HEX_C),
      "the co-facilitator proves the password").toBe("ALLOWED");
    /* The creator opens Room 1: the claim rule's facilitator branch, with a
       tab id that — here — nothing has bound. */
    expect(await tryWrite(page, `${base}/roomOf/${creatorUid}`, { room: "Room 1", cid: FACILITATOR_CID }),
      "a facilitator opening a room claims it, as startRoom() does").toBe("ALLOWED");

    /* Who holds what — read, not assumed. */
    expect(await dbReadAsOwner(`${base}/clientMapping/${authorCid}`)).toBe(author.uid);
    expect(await dbReadAsOwner(`${base}/clientMapping/${mateCid}`)).toBe(mate.uid);
    for (const cid of [NOBODYS_CID, FACILITATOR_CID]) {
      expect(await dbReadAsOwner(`${base}/clientMapping/${cid}`), `${cid} is bound to nobody`).toBeNull();
    }
    expect((await dbReadAsOwner(`${base}/roomOf/${mate.uid}`)).room, "the roommate IS a participant of this room").toBe("Room 1");
    expect(await dbReadAsOwner(`${base}/roomOf/${cofac.uid}`), "the co-facilitator holds no room claim").toBeNull();

    for (const n of ENTRIES) {
      const own = `${room}/${n.at("own")}`;
      const posted = `${room}/${n.at("posted")}`;

      /* ── a new entry: under whose id ───────────────────────────────────── */
      expectDenied(await tryWrite(mate.page, posted, n.make(authorCid, "posted by the roommate")),
        `${n.name}: posted by a roommate under the author's client id`);
      expectDenied(await tryWrite(mate.page, posted, n.make(NOBODYS_CID, "posted by the roommate")),
        `${n.name}: posted under a client id nobody holds`);
      expect(await dbReadAsOwner(posted), `${n.name}: neither forged entry landed`).toBeNull();
      /* THE ALLOW LEG: the same writer, the same path, the same words — their
         own client id. */
      const mine = n.make(mateCid, "posted by the roommate");
      expect(await tryWrite(mate.page, posted, mine),
        `${n.name}: a participant must be able to post under their own client id`).toBe("ALLOWED");
      expect(await dbReadAsOwner(posted)).toEqual(mine);

      /* ── the author's entry, and the roommate against it ───────────────── */
      const first = n.make(authorCid, "the author's point");
      expect(await tryWrite(author.page, own, first), `${n.name}: written by its author`).toBe("ALLOWED");

      expectDenied(await tryWrite(mate.page, own, n.make(mateCid, "taken over")),
        `${n.name}: rewritten by a roommate, under the roommate's id`);
      expectDenied(await tryWrite(mate.page, own, n.make(authorCid, "words the author never wrote")),
        `${n.name}: rewritten by a roommate, still under the author's id`);
      expectDenied(await tryWrite(mate.page, `${own}/text`, "one field rewritten"),
        `${n.name}: its text overwritten by a roommate`);
      if (n.history) {
        expectDenied(await tryWrite(mate.page, `${own}/edits/x1`, { text: "an edit that never happened", by: "Ana", at: Date.now() }),
          `${n.name}: its edit history appended to by a roommate`);
      }
      /* A delete is a write too, and no validator runs on one. */
      expectDenied(await tryDelete(mate.page, own), `${n.name}: deleted by a roommate`);
      expect(await dbReadAsOwner(own), `${n.name}: the author's entry is as the author wrote it`).toEqual(first);

      /* Nor is it the author's to hand to somebody else. */
      expectDenied(await tryWrite(author.page, `${own}/cid`, mateCid),
        `${n.name}: re-attributed to the roommate, by its author`);
      expect((await dbReadAsOwner(own)).cid).toBe(authorCid);

      /* ── THE ALLOW LEGS: what the author's own client does ─────────────── */
      if (n.history) {
        /* editAnswer(): the superseded text into `edits`, then `text` alone —
           two CHILD writes, so it is the entry's rule that lets them through.
           The same two writes the roommate was just refused. */
        expect(await tryWrite(author.page, `${own}/edits/ed1`, { text: first.text, by: "Ana", at: Date.now() }),
          `${n.name}: the author's edit records the superseded text`).toBe("ALLOWED");
        expect(await tryWrite(author.page, `${own}/text`, "the author's point, reworded"),
          `${n.name}: …and overwrites the text`).toBe("ALLOWED");
        expect((await dbReadAsOwner(own)).text).toBe("the author's point, reworded");
      }
      expect(await tryDelete(author.page, own), `${n.name}: deleted by its author`).toBe("ALLOWED");
      expect(await dbReadAsOwner(own)).toBeNull();

      /* ── the facilitator ───────────────────────────────────────────────── */
      const again = n.make(authorCid, "the author's second point");
      expect(await tryWrite(author.page, own, again)).toBe("ALLOWED");
      const fac = n.anyRoom ? cofac.page : page;
      if (!n.anyRoom) {
        /* The facilitator half adds no reach. These six asked for a claim on
           the room before, from everybody, and still do: a facilitator with
           none is refused, as on the rules as they were. */
        expectDenied(await tryDelete(cofac.page, own), `${n.name}: deleted by a facilitator with no claim on the room`);
        expect(await dbReadAsOwner(own)).toEqual(again);
      }
      /* An entry under a facilitator's tab id that is bound to nobody: allowed
         before the author clause, and the reason the clause has two halves. */
      const fromFac = n.make(FACILITATOR_CID, "from the facilitator");
      expect(await tryWrite(fac, `${room}/${n.at("fac")}`, fromFac),
        `${n.name}: a facilitator writes one under its own, unbound, client id`).toBe("ALLOWED");
      expect(await dbReadAsOwner(`${room}/${n.at("fac")}`)).toEqual(fromFac);
      /* …the same payload from the roommate is refused — WHILE THAT ID IS
         BOUND TO NOBODY. Nothing in the rules stops the roommate binding it
         first, which is why the facilitator's join binds it: the last tests in
         this file. */
      expectDenied(await tryWrite(mate.page, `${room}/${n.at("fac2")}`, fromFac),
        `${n.name}: the facilitator's payload, from a participant who has not bound the facilitator's id`);

      /* A facilitator does not write as a participant. Under the author's id —
         which is bound, and not to the facilitator — a new entry, the author's
         text, and the facilitator's own entry handed over are all refused: the
         export would say the author wrote them. (The allow legs: the entry
         just above, under an id that is nobody's; and the delete below.) */
      expectDenied(await tryWrite(fac, `${room}/${n.at("fac2")}`, n.make(authorCid, "posted by the facilitator")),
        `${n.name}: posted by the facilitator under a participant's client id`);
      expectDenied(await tryWrite(fac, `${own}/text`, "the author's entry, reworded by the facilitator"),
        `${n.name}: a participant's entry rewritten by the facilitator, the participant's id left on it`);
      expectDenied(await tryWrite(fac, `${room}/${n.at("fac")}/cid`, authorCid),
        `${n.name}: the facilitator's own entry re-attributed to a participant`);
      expect(await dbReadAsOwner(`${room}/${n.at("fac2")}`)).toBeNull();
      expect(await dbReadAsOwner(own), `${n.name}: the author's entry is still the author's words`).toEqual(again);
      expect((await dbReadAsOwner(`${room}/${n.at("fac")}`)).cid).toBe(FACILITATOR_CID);
      /* Removing an entry is still the facilitator's to do — anybody's. */
      expect(await tryDelete(fac, own), `${n.name}: a participant's entry removed by the facilitator`).toBe("ALLOWED");
      expect(await dbReadAsOwner(own)).toBeNull();
    }

    /* ── the deleted-answers log: who withdrew it ──────────────────────────
       Append-only, so there is nothing to rewrite; what was open is the name
       on a new record. deleteAnswer() sends the tab's own client id. */
    const log = `${room}/answersDeleted`;
    const record = (cid) => ({ text: "a withdrawn point", by: "Ana", module: "moduleA", at: Date.now(),
                               cid, bulletKey: "diagnosis", university: "Caen" });
    expectDenied(await tryWrite(mate.page, `${log}/d1`, record(authorCid)), "answersDeleted: a record naming the author, from a roommate");
    expectDenied(await tryWrite(mate.page, `${log}/d1`, record(NOBODYS_CID)), "answersDeleted: a record naming nobody's client id");
    expect(await dbReadAsOwner(`${log}/d1`)).toBeNull();
    const withdrawn = record(mateCid);
    expect(await tryWrite(mate.page, `${log}/d1`, withdrawn),
      "answersDeleted: the same record under the writer's own client id").toBe("ALLOWED");
    expect(await dbReadAsOwner(`${log}/d1`)).toEqual(withdrawn);
    expect(await tryWrite(page, `${log}/d2`, record(FACILITATOR_CID)),
      "answersDeleted: a facilitator withdrawing its own answer, under its unbound client id").toBe("ALLOWED");
    expectDenied(await tryWrite(page, `${log}/d3`, record(authorCid)),
      "answersDeleted: a record naming a participant, from the facilitator");
    expect(await dbReadAsOwner(`${log}/d3`)).toBeNull();

    /* ── a closed session takes none of it ─────────────────────────────────
       Unchanged; asserted because the clause sits in the same expression. The
       allow legs are above: same writers, same shapes, session open. */
    expect(await tryWrite(page, `${base}/closed`, { by: "Emu Fac", at: Date.now() }),
      "the creator closes the session").toBe("ALLOWED");
    expectDenied(await tryWrite(author.page, `${room}/${ENTRIES[0].at("late")}`, answer(authorCid, "after the close")),
      "an answer by its author, session closed");
    expectDenied(await tryDelete(mate.page, `${room}/${ENTRIES[0].at("posted")}`),
      "an entry deleted by its author, session closed");
    expectDenied(await tryDelete(page, `${room}/${ENTRIES[0].at("fac")}`), "…or by the facilitator");

    for (const u of [author, mate, cofac]) await u.ctx.close();
  });

  test(`rules: ${tree} — the room's locked-in decision is written once: nobody changes it, nobody reopens the vote`, async ({ page, browser }) => {
    test.setTimeout(120_000);
    const id = uniq("lockin-");
    const base = baseOf(id);
    const votes = `${base}/rooms/Room 1/votes`;

    const creatorUid = await facilitated(page, base, secretsOf(id));
    const ana = await someone(browser);
    const ben = await someone(browser);
    expect(new Set([creatorUid, ana.uid, ben.uid]).size, "three DISTINCT users").toBe(3);
    for (const u of [ana, ben]) {
      /* A session member, as after a real join: the transaction below reads. */
      expect(await tryWrite(u.page, `${base}/members/${u.uid}`, { at: Date.now() })).toBe("ALLOWED");
      await claimRoom(u.page, base, "Room 1", u.uid);
    }
    expect(await tryWrite(page, `${base}/roomOf/${creatorUid}`, { room: "Room 1", cid: FACILITATOR_CID })).toBe("ALLOWED");

    const lockIn = (choice) => ({ choice, at: Date.now() });
    const locked = lockIn(1);
    expect(await tryWrite(ana.page, `${votes}/dec1/committed`, locked),
      "a participant of the room locks the decision in").toBe("ALLOWED");

    const other = lockIn(0);
    expectDenied(await tryWrite(ben.page, `${votes}/dec1/committed`, other), "changed to another option by a roommate");
    expectDenied(await tryDelete(ben.page, `${votes}/dec1/committed`), "deleted by a roommate, which would reopen the vote");
    /* Written once, for everybody: the client only ever creates it
       (commitDecision()), so nobody is refused something the product does. */
    expectDenied(await tryWrite(ana.page, `${votes}/dec1/committed`, other), "changed by the participant who locked it in");
    expectDenied(await tryDelete(ana.page, `${votes}/dec1/committed`), "deleted by the participant who locked it in");
    expectDenied(await tryWrite(page, `${votes}/dec1/committed`, other), "changed by the facilitator, from inside the room");
    expectDenied(await tryDelete(page, `${votes}/dec1/committed`), "deleted by the facilitator, from inside the room");
    expect(await dbReadAsOwner(`${votes}/dec1/committed`), "the decision is the one that was locked in").toEqual(locked);
    /* THE ALLOW LEG: the payload the roommate was refused, from the roommate,
       on a decision nobody has locked in. */
    expect(await tryWrite(ben.page, `${votes}/dec2/committed`, other),
      "the same payload, the same writer, a decision not yet locked").toBe("ALLOWED");

    /* ── the client's own write is a TRANSACTION ───────────────────────────
       commitDecision(): create it when empty, abort otherwise — under a live
       listener on the room's votes, held here on the node. On a locked
       decision it aborts and leaves it; on a fresh one it commits. */
    const lockInByTransaction = (p, path, value) => p.evaluate(async ([at, v]) => {
      const ref = firebase.database().ref(at);
      const hold = ref.on("value", () => {});
      try {
        await ref.once("value");
        const res = await ref.transaction((cur) => (cur == null ? v : undefined));
        return { committed: res.committed, value: res.snapshot.val() };
      } catch (e) {
        return { error: String((e && (e.code || e.message)) || e) };
      } finally {
        ref.off("value", hold);
      }
    }, [path, value]);
    expect(await lockInByTransaction(ben.page, `${votes}/dec1/committed`, lockIn(2)),
      "a second lock-in, as the client makes it: aborted, the decision kept")
      .toEqual({ committed: false, value: locked });
    expect(await dbReadAsOwner(`${votes}/dec1/committed`)).toEqual(locked);
    const third = lockIn(2);
    expect(await lockInByTransaction(ben.page, `${votes}/dec3/committed`, third),
      "a first lock-in, as the client makes it: committed")
      .toEqual({ committed: true, value: third });
    expect(await dbReadAsOwner(`${votes}/dec3/committed`)).toEqual(third);

    for (const u of [ana, ben]) await u.ctx.close();
  });

  test(`rules: ${tree} — a participant places themselves in a room, and nobody else's row is theirs to move (pinned)`, async ({ page, browser }) => {
    test.setTimeout(120_000);
    const id = uniq("place-");
    const base = baseOf(id);

    const creatorUid = await facilitated(page, base, secretsOf(id));
    const ana = await someone(browser);
    const ben = await someone(browser);
    expect(new Set([creatorUid, ana.uid, ben.uid]).size, "three DISTINCT users").toBe(3);
    const row = (name) => ({ name, university: "Caen", year: 4, english: "B2", at: Date.now() });

    /* A join: the client id bound to the account, then the waiting-list row —
       in that order, as _joinParticipantAfterAuth() does. No room yet. */
    expect(await tryWrite(ana.page, `${base}/clientMapping/cana`, ana.uid)).toBe("ALLOWED");
    expect(await tryWrite(ana.page, `${base}/pool/cana`, row("Ana"))).toBe("ALLOWED");
    expect(await tryWrite(ben.page, `${base}/clientMapping/cben`, ben.uid)).toBe("ALLOWED");
    expect(await tryWrite(ben.page, `${base}/pool/cben`, row("Ben"))).toBe("ALLOWED");

    /* BY DESIGN: once the session has started, a participant without a room
       picks one (maybeSelfAssign()). The room CLAIM is what binds them
       afterwards — written once, and only for the room their row names. */
    expect(await tryWrite(ana.page, `${base}/pool/cana/room`, "Room 2"),
      "a participant places themselves").toBe("ALLOWED");

    /* Moving somebody else: refused, four ways. */
    expectDenied(await tryWrite(ben.page, `${base}/pool/cana/room`, "Room 1"), "another participant moved to a different room");
    expectDenied(await tryDelete(ben.page, `${base}/pool/cana/room`), "another participant taken out of their room");
    expectDenied(await tryWrite(ben.page, `${base}/pool/cana`, Object.assign(row("Ana"), { room: "Room 1" })),
      "another participant's whole row rewritten");
    expectDenied(await tryDelete(ben.page, `${base}/pool/cana`), "another participant's row deleted");
    expect((await dbReadAsOwner(`${base}/pool/cana`)).room, "Ana is where Ana put herself").toBe("Room 2");
    /* THE ALLOW LEG: the same write, on the writer's own row. */
    expect(await tryWrite(ben.page, `${base}/pool/cben/room`, "Room 1")).toBe("ALLOWED");
    /* …and the facilitator's, on anybody's: startSession() places the room. */
    expect(await tryWrite(page, `${base}/pool/cana/room`, "Room 1"),
      "the facilitator places a participant").toBe("ALLOWED");

    /* WHAT WAS OPEN, and is closed since 2026-12 (the binding has become a
       condition of the row, as this comment asked to be told). A row whose
       client id was never bound (a join whose binding did not land) used to
       be accepted and movable by anybody. Now a pool row is writable only
       under its writer's own mapping, and a mapping only while the cid has
       no row (tests/pool-mapping-bound.test.js), because an unbound row's cid
       was claimable by any member, who could then read that participant's
       test and survey. The degraded join no longer writes a row: the client
       checks its binding and says so on the waiting screen (#507,
       writeOwnPoolRow, tests/record-mapping-guard.test.js) instead of
       re-asserting a refused row. */
    expectDenied(await tryWrite(ana.page, `${base}/pool/cunbound`, row("Unbound")),
      "a row under a client id nobody bound");
    /* A legacy unbound row (an older shell wrote it), seeded as the owner: no
       participant moves it; the facilitator still places it. */
    await fetch(`http://127.0.0.1:9000/${base}/pool/cunbound.json?ns=canamed-sim-default-rtdb`, {
      method: "PUT", headers: { Authorization: "Bearer owner", "Content-Type": "application/json" },
      body: JSON.stringify(row("Unbound"))
    });
    expectDenied(await tryWrite(ben.page, `${base}/pool/cunbound/room`, "Room 9"), "a legacy unbound row moved by a participant");
    expect(await tryWrite(page, `${base}/pool/cunbound/room`, "Room 1"), "…and placed by the facilitator").toBe("ALLOWED");
    expect((await dbReadAsOwner(`${base}/pool/cunbound`)).room).toBe("Room 1");

    for (const u of [ana, ben]) await u.ctx.close();
  });

  test(`rules: ${tree} — the auto-score: an earned event cannot be raised, and an invented one still can be written (rules unchanged; pinned)`, async ({ page, browser }) => {
    test.setTimeout(120_000);
    const id = uniq("score-");
    const base = baseOf(id);
    const auto = `${base}/rooms/Room 1/score/auto`;

    const creatorUid = await facilitated(page, base, secretsOf(id));
    const member = await someone(browser);       // Room 1
    const neighbour = await someone(browser);    // Room 2
    expect(new Set([creatorUid, member.uid, neighbour.uid]).size, "three DISTINCT users").toBe(3);
    await claimRoom(member.page, base, "Room 1", member.uid);
    await claimRoom(neighbour.page, base, "Room 2", neighbour.uid);

    /* What checkScoreEvents() writes: { points, at }, once per event. */
    const earned = { points: 5, at: Date.now() };
    expectDenied(await tryWrite(neighbour.page, `${auto}/firstAsk`, earned), "an event written from another room");
    expectDenied(await tryWrite(page, `${auto}/firstAsk`, earned), "…or by a facilitator with no claim on the room");
    expect(await tryWrite(member.page, `${auto}/firstAsk`, earned), "the room's own participant").toBe("ALLOWED");

    /* An event already earned is not raised, and not removed. */
    expectDenied(await tryWrite(member.page, `${auto}/firstAsk`, { points: 100, at: Date.now() }), "an earned event raised to 100");
    expectDenied(await tryDelete(member.page, `${auto}/firstAsk`), "an earned event removed");
    expect(await dbReadAsOwner(`${auto}/firstAsk`)).toEqual(earned);
    /* Nothing above the ceiling, nothing below zero. */
    expectDenied(await tryWrite(member.page, `${auto}/invented`, { points: 101, at: Date.now() }), "101 points");
    expectDenied(await tryWrite(member.page, `${auto}/invented`, { points: -1, at: Date.now() }), "a negative award");
    expect(await dbReadAsOwner(`${auto}/invented`)).toBeNull();

    /* WHAT IS STILL OPEN, pinned: the allow leg of the two refusals above is
       the hole. An event no scenario defines, at the ceiling, from a
       participant of the room — accepted, and counted by scoreTotal(). The
       rules cannot tell it from an earned one: which events a scenario has and
       what each is worth is content the browser holds (an authored scenario
       sets its own numbers), and the ids are open-ended (`decision_<id>`,
       `concept<A|B>_<id>`, the chat's per-slot ids). Closing it needs the
       session's point table where a rule can read it. If this now denies,
       that has happened: update it, do not delete it. */
    const invented = { points: 100, at: Date.now() };
    expect(await tryWrite(member.page, `${auto}/invented`, invented),
      "an invented event at the rule's ceiling — the residual").toBe("ALLOWED");
    expect(await dbReadAsOwner(`${auto}/invented`)).toEqual(invented);

    for (const u of [member, neighbour]) await u.ctx.close();
  });
}

/* ── the facilitator's own entries ──────────────────────────────────────────
 * Everything above rests on one binding: a client id belongs to the account
 * `clientMapping` names. A participant's join writes that binding before
 * anything else. Until 2026-12-03 a FACILITATOR's join did not, so the id on a
 * facilitator's entries was bound to nobody — and a binding nobody holds is
 * given to the first account that writes it. The id is no secret: it is on
 * every entry the facilitator wrote. A participant bound it to their own
 * account, and the rules then read them as the author of the facilitator's
 * entries (rewrite, delete, post more under the id) and refused the
 * facilitator's own next entry under it. The test here was titled "RESIDUAL"
 * and asserted all of that.
 *
 * It could not be closed in the rules: an entry carries no uid, and the rule
 * on a binding sees an id and a claimant — not who has been using the id. It
 * is closed in the client. Every way into the dashboard (joinAdmin(), the
 * password; joinSuperAdmin(), a password set or reset) claims membership and
 * then binds the tab's id, before the dashboard is shown — so before a room
 * claim or an entry can show the id to anybody. An id that somebody else
 * already holds is replaced by a fresh one, bound in its place. The rules are
 * unchanged: an id bound to the writer was always the facilitator half's
 * other way through.
 *
 * Three tests, each through the REAL join: the id is bound and cannot be
 * taken; an id taken before the join; the other way into the dashboard.
 */

/* A session created through the form. The creator is left on the "created"
   view: signed in, the session's creator, not yet in the dashboard. */
async function createByForm(page) {
  page.on("dialog", d => { try { d.accept(); } catch (_) {} });
  await page.goto("/");
  await page.locator("#splash-go-create").click();
  await page.locator("#splash-create-name").fill("Emu Fac");
  await page.locator("#splash-create-label").fill("author-bound");
  await page.locator("#splash-create-pass").fill("emu-room-password");
  await page.locator("#splash-create-submit").click();
  const codeNode = page.locator("#splash-shown-code");
  await expect(codeNode).toHaveText(/^[A-Z0-9]{3}-[A-Z0-9]{3}$/i, { timeout: 20_000 });
  const code = (await codeNode.textContent()).trim();
  const recoveryNode = page.locator("#splash-recovery-code");
  await expect(recoveryNode).toBeVisible({ timeout: 10_000 });
  const recovery = (await recoveryNode.textContent()).trim();
  const base = await page.evaluate((c) => oPath(sanitizeCode(c)), code);
  const uid = await page.evaluate(() => firebase.auth().currentUser.uid);
  expect(await dbReadAsOwner(`${base}/creatorUid`), "the one who filled the form is the session's creator").toBe(uid);
  return { code, recovery, base, uid };
}
const tabId = (page) => page.evaluate(() => clientId);
const CID = /^c[0-9a-f]{16}$/;
const reply = (cid, text) => ({ text, by: "Emu Fac", cid, at: Date.now(), stance: "support" });

test("a facilitator's client id is the facilitator's: the join binds it, and a participant cannot take it — nor rewrite, delete or sign the facilitator's entries", async ({ page, browser }) => {
  test.setTimeout(180_000);

  /* The real facilitator: a session created and joined through the form. */
  const { base, uid: facUid } = await createByForm(page);
  await page.locator("#splash-go-admin").click();
  await expect(page.locator("#admin-app")).toBeVisible({ timeout: 15_000 });
  const facCid = await tabId(page);
  expect(facCid, "the facilitator's tab has a client id").toMatch(CID);

  /* (1) THE CLIENT FACT. The dashboard is on screen, and the tab's id is
     already the facilitator's: read once, not polled, because the join waits
     for the binding before it shows the dashboard. Null here is the residual
     back — the join no longer binds, or no longer waits. */
  expect(await dbReadAsOwner(`${base}/clientMapping/${facCid}`),
    "(1) the facilitator's join binds its client id to its account, before the dashboard").toBe(facUid);

  const mate = await someone(browser);
  expect(mate.uid).not.toBe(facUid);
  const mateCid = await claimRoom(mate.page, base, "Room 1", mate.uid);
  expect(mateCid).not.toBe(facCid);

  const replies = `${base}/rooms/Room 1/answerReplies/e1`;
  const fromFac = reply(facCid, "from the facilitator");
  expect(await tryWrite(page, `${replies}/fromFac`, fromFac),
    "the facilitator replies under its own tab id, as openCounterBullet() does").toBe("ALLOWED");

  /* What a participant of the room is refused, twice: before and after
     trying to take the id. The second time is the one that used to pass. */
  const refusedAll = async (when) => {
    expectDenied(await tryWrite(mate.page, `${replies}/fromFac/text`, "rewritten by a participant"),
      `the facilitator's reply rewritten by a participant, ${when}`);
    expectDenied(await tryDelete(mate.page, `${replies}/fromFac`), `…or deleted, ${when}`);
    expectDenied(await tryWrite(mate.page, `${replies}/forged`, reply(facCid, "posted as the facilitator")),
      `…or a new one posted under the facilitator's id, ${when}`);
    expect(await dbReadAsOwner(`${replies}/fromFac`), `the facilitator's reply is as it was written, ${when}`).toEqual(fromFac);
    expect(await dbReadAsOwner(`${replies}/forged`), `nothing was posted as the facilitator, ${when}`).toBeNull();
  };
  await refusedAll("before trying to take the id");

  /* THE WRITE THAT USED TO BE ALLOWED: the facilitator's id, bound to the
     participant's own account. Refused — the id is somebody's now. */
  expectDenied(await tryWrite(mate.page, `${base}/clientMapping/${facCid}`, mate.uid),
    "a participant binding the facilitator's client id to their own account");
  expect(await dbReadAsOwner(`${base}/clientMapping/${facCid}`), "the id is still the facilitator's").toBe(facUid);
  /* THE ALLOW LEG: the same writer, the same value, an id nobody holds — the
     refusal is about whose id it is, not about a second binding. */
  expect(await tryWrite(mate.page, `${base}/clientMapping/cmatesecondtab`, mate.uid),
    "the same participant binds an id nobody holds").toBe("ALLOWED");
  await refusedAll("after trying to take the id");

  /* …and the facilitator is not shut out of its own id. */
  const second = reply(facCid, "the facilitator's second reply");
  expect(await tryWrite(page, `${replies}/second`, second),
    "the facilitator's next reply under its own id").toBe("ALLOWED");
  expect(await dbReadAsOwner(`${replies}/second`)).toEqual(second);
  /* THE ALLOW LEGS of the three refusals: the participant's own reply, under
     the participant's own id — posted, and removed. */
  const fromMate = reply(mateCid, "from the participant");
  expect(await tryWrite(mate.page, `${replies}/fromMate`, fromMate),
    "a participant replies under their own id").toBe("ALLOWED");
  expect(await tryDelete(mate.page, `${replies}/fromMate`), "…and removes that reply").toBe("ALLOWED");
  expect(await tryDelete(page, `${replies}/second`), "the facilitator removes its own reply").toBe("ALLOWED");

  /* ── WHAT IS STILL OPEN, pinned ──────────────────────────────────────────
     The rules did not change, so an id NOBODY bound is still the first
     claimant's. A facilitator writes under one when its binding did not land
     (the binding is best-effort: a failed write is logged and the join goes
     on), and every facilitator did before 2026-12-03 — entries of that time,
     in a session still open, can be taken exactly as below. Closing it in the
     rules means refusing a facilitator's entry under an unbound id, which
     refuses the degraded join outright. If these now deny, that has
     happened: update them, do not delete them. */
  const unbound = "cfacunboundtab";
  expect(await dbReadAsOwner(`${base}/clientMapping/${unbound}`)).toBeNull();
  expect(await tryWrite(page, `${replies}/old`, reply(unbound, "under an id nobody bound")),
    "a facilitator's reply under an id nobody bound: the rule's other branch").toBe("ALLOWED");
  expect(await tryWrite(mate.page, `${base}/clientMapping/${unbound}`, mate.uid),
    "…which a participant can still bind to their own account — the residual").toBe("ALLOWED");
  expect(await tryWrite(mate.page, `${replies}/old/text`, "rewritten by a participant"),
    "…and is then the author of what was written under it — the residual").toBe("ALLOWED");
  expectDenied(await tryWrite(page, `${replies}/old2`, reply(unbound, "the facilitator, again")),
    "…while the facilitator's next entry under it is refused: the id is a participant's now");

  await mate.ctx.close();
});

test("a facilitator whose client id somebody else already holds joins under a fresh one, bound to its account — and can post", async ({ page, browser }) => {
  test.setTimeout(180_000);

  /* The session exists and its creator has not joined yet. The tab's id is
     already what the join would bind: taken here by another account before
     the join — a participant who read it off an entry of an earlier visit, or
     somebody who used this tab under another account. */
  const { base, uid: facUid } = await createByForm(page);
  const takenCid = await tabId(page);
  expect(takenCid).toMatch(CID);
  const thief = await someone(browser);
  expect(thief.uid).not.toBe(facUid);
  expect(await tryWrite(thief.page, `${base}/clientMapping/${takenCid}`, thief.uid),
    "set-up: the id is bound to another account before the facilitator joins").toBe("ALLOWED");

  await page.locator("#splash-go-admin").click();
  await expect(page.locator("#admin-app")).toBeVisible({ timeout: 15_000 });

  /* DB first: the facilitator holds a NEW id, and the old one is where it was. */
  const facCid = await tabId(page);
  expect(facCid, "the facilitator's tab has a client id").toMatch(CID);
  expect(facCid, "the facilitator went on under the id somebody else holds").not.toBe(takenCid);
  expect(await dbReadAsOwner(`${base}/clientMapping/${facCid}`),
    "the fresh id is bound to the facilitator's account, before the dashboard").toBe(facUid);
  expect(await dbReadAsOwner(`${base}/clientMapping/${takenCid}`), "the taken id was not touched").toBe(thief.uid);
  /* The tab keeps it: a reload must not come back with the taken id. */
  expect(await page.evaluate(() => sessionStorage.getItem("canamed_client"))).toBe(facCid);

  /* The facilitator can write — under the fresh id… */
  const replies = `${base}/rooms/Room 1/answerReplies/e1`;
  const fromFac = reply(facCid, "from the facilitator");
  expect(await tryWrite(page, `${replies}/fromFac`, fromFac),
    "the facilitator replies under its fresh id").toBe("ALLOWED");
  expect(await dbReadAsOwner(`${replies}/fromFac`)).toEqual(fromFac);
  /* …and would not have been able to under the taken one: the id is a
     participant's, and a facilitator does not write under a participant's.
     This is what the fresh id is for. */
  expectDenied(await tryWrite(page, `${replies}/underTaken`, reply(takenCid, "from the facilitator")),
    "the facilitator's reply under the id somebody else holds");

  /* The one who took the old id has nothing of the facilitator's by it. */
  const thiefCid = await claimRoom(thief.page, base, "Room 1", thief.uid);
  expect(thiefCid).not.toBe(facCid);
  expectDenied(await tryWrite(thief.page, `${base}/clientMapping/${facCid}`, thief.uid), "the fresh id taken as well");
  expectDenied(await tryWrite(thief.page, `${replies}/fromFac/text`, "rewritten"), "the facilitator's reply rewritten");
  expectDenied(await tryDelete(thief.page, `${replies}/fromFac`), "…or deleted");
  expectDenied(await tryWrite(thief.page, `${replies}/forged`, reply(facCid, "posted as the facilitator")),
    "…or a new one posted under the facilitator's fresh id");
  expect(await dbReadAsOwner(`${replies}/fromFac`)).toEqual(fromFac);
  /* THE ALLOW LEG: the same reply under the id they did take. It is theirs,
     and it is on nothing the facilitator wrote. */
  expect(await tryWrite(thief.page, `${replies}/underTaken`, reply(takenCid, "under the id that was taken")),
    "the one who took the old id writes under it").toBe("ALLOWED");

  await thief.ctx.close();
});

test("the other way into the dashboard — a password reset with the recovery code — binds the facilitator's client id too", async ({ page, browser }) => {
  test.setTimeout(180_000);

  const { code, recovery, base, uid: creatorUid } = await createByForm(page);

  /* The facilitator on another device, password forgotten: the real panel,
     which ends in joinSuperAdmin(). */
  const fac = await someone(browser);
  expect(fac.uid).not.toBe(creatorUid);
  await fac.page.locator("#splash-code").fill(code.toLowerCase());
  await fac.page.locator("#splash-enter").click();
  await expect(fac.page.locator("#name-input")).toBeVisible({ timeout: 15_000 });
  await fac.page.locator("#admin-toggle").click();
  await fac.page.locator("#forgot-pass-link").click();
  await expect(fac.page.locator("#superadmin-panel")).toBeVisible();
  await fac.page.locator("#name-input").fill("Emu Fac Two");
  await fac.page.locator("#new-pass-input").fill("emu-reset-password");
  await fac.page.locator("#new-pass-confirm-input").fill("emu-reset-password");
  await fac.page.locator("#recovery-code-input").fill(recovery);
  await fac.page.locator("#set-pass-btn").click();
  await expect(fac.page.locator("#admin-app")).toBeVisible({ timeout: 20_000 });

  const facCid = await tabId(fac.page);
  expect(facCid).toMatch(CID);
  expect(await dbReadAsOwner(`${base}/clientMapping/${facCid}`),
    "joinSuperAdmin() binds the tab's client id to its account, before the dashboard").toBe(fac.uid);

  /* …so it cannot be taken. The allow leg: an id nobody holds. */
  const other = await someone(browser);
  expect(new Set([creatorUid, fac.uid, other.uid]).size, "three DISTINCT users").toBe(3);
  expectDenied(await tryWrite(other.page, `${base}/clientMapping/${facCid}`, other.uid),
    "somebody else binding that facilitator's client id");
  expect(await tryWrite(other.page, `${base}/clientMapping/cotherstab`, other.uid),
    "the same writer binds an id nobody holds").toBe("ALLOWED");
  expect(await dbReadAsOwner(`${base}/clientMapping/${facCid}`)).toBe(fac.uid);

  await fac.ctx.close();
  await other.ctx.close();
});
