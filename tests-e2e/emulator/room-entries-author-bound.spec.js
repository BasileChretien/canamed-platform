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
 *     its own under a client id that is nobody's (a facilitator's tab id is
 *     bound to nobody) or its own — never under a participant's. Nothing the
 *     rule asked before is taken away: the room, the open session, the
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
 * AND ONE RESIDUAL WITH A TEST OF ITS OWN, the last in this file: a
 * FACILITATOR's entries. The facilitator's tab id is bound to nobody, and a
 * binding belongs to whoever writes it first — so a participant can bind the
 * facilitator's id to their own account and is from then on the "author" of
 * everything written under it. The repair is in the client (the facilitator's
 * join binds its own id); that test runs the real facilitator join, and fails
 * on the day it does.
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

/* A client id nobody has bound, and the one a facilitator's tab carries: the
   facilitator's join binds none (tests/room-entries-author-bound.test.js). */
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
    /* The creator opens Room 1: the claim rule's facilitator branch, with the
       tab's own client id — which nothing has bound. */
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
      /* An entry under the facilitator's own tab id, which is bound to nobody:
         allowed before this change, and the reason the clause has two halves. */
      const fromFac = n.make(FACILITATOR_CID, "from the facilitator");
      expect(await tryWrite(fac, `${room}/${n.at("fac")}`, fromFac),
        `${n.name}: a facilitator writes one under its own, unbound, client id`).toBe("ALLOWED");
      expect(await dbReadAsOwner(`${room}/${n.at("fac")}`)).toEqual(fromFac);
      /* …the same payload from the roommate is refused — WHILE THAT ID IS
         BOUND TO NOBODY. Nothing stops the roommate binding it first; the last
         test in this file makes that one write and pins what follows. */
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

  test(`rules: ${tree} — a participant places themselves in a room, and nobody else's row is theirs to move (rules unchanged; pinned)`, async ({ page, browser }) => {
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

    /* WHAT IS STILL OPEN, pinned. A row whose client id was never bound — a
       join whose binding did not land; claimClientMapping() logs that and
       carries on — belongs to nobody the rules can name, so anybody may move
       or delete it. Refusing such a row in the rules alone would refuse the
       join the client still makes, and re-make (the "re-assert my row" safety
       net in _joinParticipantWireUp()); and it is a row that can never claim a
       room. If these now deny, the binding has become a condition of the row:
       update them, do not delete them. */
    expect(await tryWrite(ana.page, `${base}/pool/cunbound`, row("Unbound")),
      "a row under a client id nobody bound: accepted, as the degraded join needs").toBe("ALLOWED");
    expect(await tryWrite(ben.page, `${base}/pool/cunbound/room`, "Room 9"),
      "…and movable by anybody — the residual").toBe("ALLOWED");
    expect((await dbReadAsOwner(`${base}/pool/cunbound`)).room).toBe("Room 9");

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

/* ── RESIDUAL: the facilitator's own entries ────────────────────────────────
 * Everything above rests on one binding: a client id belongs to the account
 * `clientMapping` names. A participant's join writes that binding before
 * anything else. A FACILITATOR's join does not (joinAdmin() claims membership
 * and nothing more), so the id on a facilitator's entries is bound to nobody —
 * and a binding nobody holds is given to the first account that writes it.
 * The id is no secret: it is on every entry the facilitator wrote.
 *
 * So a participant binds the facilitator's id to their own account, and the
 * rules then read them as the author of the facilitator's entries: they may
 * rewrite them, delete them, and post new ones under that id. And the
 * facilitator's own next entry under its id is REFUSED, because the id is now
 * somebody else's and a facilitator does not write under a participant's.
 *
 * Not new: before the author clause every entry was every roommate's. And not
 * closable in the rules: an entry carries no uid, and the rule on a binding
 * sees an id and a claimant — not who has been using the id. THE REPAIR IS IN
 * THE CLIENT: the facilitator's join binds its own id, as the participant's
 * does (claimClientMapping() in joinAdmin(), script.js). The second half of
 * this test shows the rules already hold for an id bound that way.
 *
 * THIS TEST FAILS WHEN THAT LANDS — at the line marked (1), which reads the
 * REAL facilitator join's binding and expects none. Then: the lines marked
 * RESIDUAL below become refusals (the participant's binding write first, and
 * so each write after it), and the facilitator's second reply is allowed.
 * Flip them; do not delete them.
 */
test("RESIDUAL: a facilitator's client id is bound to nobody, so a participant can take it — and is then the author of the facilitator's entries", async ({ page, browser }) => {
  test.setTimeout(180_000);
  page.on("dialog", d => { try { d.accept(); } catch (_) {} });

  /* The real facilitator: a session created and joined through the form. */
  await page.goto("/");
  await page.locator("#splash-go-create").click();
  await page.locator("#splash-create-name").fill("Emu Fac");
  await page.locator("#splash-create-label").fill("author-bound");
  await page.locator("#splash-create-pass").fill("emu-room-password");
  await page.locator("#splash-create-submit").click();
  const codeNode = page.locator("#splash-shown-code");
  await expect(codeNode).toHaveText(/^[A-Z0-9]{3}-[A-Z0-9]{3}$/i, { timeout: 20_000 });
  const code = (await codeNode.textContent()).trim();
  const base = await page.evaluate((c) => oPath(sanitizeCode(c)), code);
  await page.locator("#splash-go-admin").click();
  await expect(page.locator("#admin-app")).toBeVisible({ timeout: 15_000 });
  const facUid = await page.evaluate(() => firebase.auth().currentUser.uid);
  const facCid = await page.evaluate(() => clientId);
  expect(facCid, "the facilitator's tab has a client id").toMatch(/^c[0-9a-f]{16}$/);
  expect(await dbReadAsOwner(`${base}/creatorUid`), "the facilitator is the session's creator").toBe(facUid);

  /* (1) THE CLIENT FACT. The facilitator has joined, and its id is bound to
     nobody. If this is no longer null, the facilitator's join binds its id:
     the residual is repaired — flip the RESIDUAL lines below. */
  expect(await dbReadAsOwner(`${base}/clientMapping/${facCid}`),
    "RESIDUAL (1): the facilitator's join binds no client id").toBeNull();

  const mate = await someone(browser);
  expect(mate.uid).not.toBe(facUid);
  const mateCid = await claimRoom(mate.page, base, "Room 1", mate.uid);
  expect(mateCid).not.toBe(facCid);

  const replies = `${base}/rooms/Room 1/answerReplies/e1`;
  const reply = (cid, text) => ({ text, by: "Emu Fac", cid, at: Date.now(), stance: "support" });
  const fromFac = reply(facCid, "from the facilitator");
  expect(await tryWrite(page, `${replies}/fromFac`, fromFac),
    "the facilitator replies under its own tab id, as openCounterBullet() does").toBe("ALLOWED");

  /* While the id is nobody's, the rule holds. */
  expectDenied(await tryWrite(mate.page, `${replies}/fromFac/text`, "rewritten by a participant"),
    "the facilitator's reply rewritten by a participant, before the id is taken");
  expectDenied(await tryDelete(mate.page, `${replies}/fromFac`), "…or deleted");
  expectDenied(await tryWrite(mate.page, `${replies}/forged`, reply(facCid, "posted as the facilitator")),
    "…or a new one posted under the facilitator's id");
  expect(await dbReadAsOwner(`${replies}/fromFac`)).toEqual(fromFac);

  /* RESIDUAL: the one write the rules cannot refuse. */
  expect(await tryWrite(mate.page, `${base}/clientMapping/${facCid}`, mate.uid),
    "RESIDUAL: a participant binds the facilitator's client id to their own account").toBe("ALLOWED");
  expect(await dbReadAsOwner(`${base}/clientMapping/${facCid}`)).toBe(mate.uid);

  /* RESIDUAL: …and what it buys. */
  expect(await tryWrite(mate.page, `${replies}/fromFac/text`, "rewritten by a participant"),
    "RESIDUAL: the facilitator's reply rewritten by the participant who took its id").toBe("ALLOWED");
  expect((await dbReadAsOwner(`${replies}/fromFac`)).text).toBe("rewritten by a participant");
  expect(await tryWrite(mate.page, `${replies}/forged`, reply(facCid, "posted as the facilitator")),
    "RESIDUAL: a new reply posted under the facilitator's id").toBe("ALLOWED");
  /* RESIDUAL: the facilitator's own id is now a participant's, and a
     facilitator does not write under a participant's id. */
  expectDenied(await tryWrite(page, `${replies}/second`, reply(facCid, "the facilitator's second reply")),
    "RESIDUAL: the facilitator's next reply under its own id, once a participant holds the id");
  expect(await dbReadAsOwner(`${replies}/second`)).toBeNull();
  /* Not part of the residual: a facilitator still removes any entry… */
  expect(await tryDelete(page, `${replies}/forged`), "the facilitator removes the forged reply").toBe("ALLOWED");
  /* RESIDUAL: …and so does the participant, of the facilitator's. */
  expect(await tryDelete(mate.page, `${replies}/fromFac`),
    "RESIDUAL: the facilitator's reply deleted by the participant who took its id").toBe("ALLOWED");

  /* ── THE REPAIRED STATE, on an id the facilitator bound first ────────────
     What the client repair amounts to, written by hand: the binding, then the
     entry. The same participant, the same three writes, and the binding
     itself — all refused. The rules need no change for it. */
  const boundCid = "cfacboundfirst";
  expect(await tryWrite(page, `${base}/clientMapping/${boundCid}`, facUid),
    "the facilitator binds an id to its own account").toBe("ALLOWED");
  const safe = reply(boundCid, "from the facilitator, under a bound id");
  expect(await tryWrite(page, `${replies}/safe`, safe),
    "…and replies under it: an id bound to the writer").toBe("ALLOWED");
  expectDenied(await tryWrite(mate.page, `${base}/clientMapping/${boundCid}`, mate.uid),
    "a participant binding an id that is already the facilitator's");
  expectDenied(await tryWrite(mate.page, `${replies}/safe/text`, "rewritten by a participant"),
    "the facilitator's reply rewritten by a participant");
  expectDenied(await tryDelete(mate.page, `${replies}/safe`), "…or deleted");
  expectDenied(await tryWrite(mate.page, `${replies}/forged2`, reply(boundCid, "posted as the facilitator")),
    "…or a new one posted under the facilitator's bound id");
  expect(await dbReadAsOwner(`${replies}/safe`)).toEqual(safe);
  expect(await dbReadAsOwner(`${base}/clientMapping/${boundCid}`)).toBe(facUid);

  await mate.ctx.close();
});
