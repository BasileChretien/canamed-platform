/* tests-e2e/emulator/consent-record-private.spec.js
 *
 * The consent record moved out of the pool row (shell v208, phase 1). Every
 * participant reads the whole pool — the waiting list, room balancing, finding
 * one's own room — so a record kept there told every participant who had
 * refused research use. It now lives at
 *
 *   consents/<code>/<cid>                default tree
 *   consents/orgs/<slug>/<code>/<cid>    organisation tree
 *
 * outside the session cascade (tests/consent-record.test.js has the why).
 *
 * What this file settles on the REAL rules and the REAL client:
 *   1. a peer can read neither another participant's record nor the list of
 *      them; the owner reads their own; the session's creator and a
 *      co-facilitator who proved the password read them all;
 *   2. only the owner writes it, under a client id bound to their account —
 *      never under an id nobody bound, never under somebody else's; the shape
 *      is the pool row's consent shape and nothing else;
 *   3. once the session is closed the owner can still lower `research`, and do
 *      nothing else;
 *   4. a participant whose pool row carries NO consent record still joins, is
 *      listed in the waiting room and is placed in a room — rules first, then
 *      the real join from two browsers, through the start;
 *   5. phase 2 (shell v214): a pool row takes no NEW record — not in a new
 *      row, not on its consent node — while a legacy record (a session from
 *      before v208) can still be kept by its owner's rewrites of the row,
 *      have `research` lowered (on a row whose `at` is old) and be deleted;
 *      the real client joins with the record at its node only, in both trees;
 *      and when the node refuses the record, the participant is told and
 *      nothing lands in the pool row;
 *   6. at the edges: the owner deletes her own record while the session is
 *      open (Leave) and not after; a first record dated outside [now − 24 h,
 *      now + 5 s] is refused, a rewrite keeping the stored date is judged on
 *      its other fields; a "proof" equal to the readable password marker
 *      reads nothing; a signed-in non-member CAN write a record under an id
 *      they bound — documented, and worth nothing (no pool row, purged with
 *      the session).
 *
 * ── A denial here is never left to stand alone ──────────────────────────
 * Every refused read or write has its ALLOW: the same node from an identity
 * entitled to it. A rule that refused everybody would pass a denial-only test.
 *
 * ── A second user is a second CONTEXT ───────────────────────────────────
 * Every participant is a fresh browser context; each test asserts the uids
 * differ.
 *
 * ── The verdict from the rules, the value from the database ─────────────
 * dbReadAsOwner() observes; it never decides a verdict.
 */

// @ts-check
const { test, expect, useEmulator, dbReadAsOwner } = require("./fixtures.js");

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
function tryRead(page, path) {
  return page.evaluate(async (p) => {
    try {
      const snap = await firebase.database().ref(p).once("value");
      return { ok: true, val: snap.val() };
    } catch (e) {
      return { ok: false, err: (e && (e.code || e.message)) || "DENIED" };
    }
  }, path);
}
function expectDenied(result, why) {
  expect(result, why).not.toBe("ALLOWED");
  expect(String(result), why + " (and denied for PERMISSION, not by a transport error)")
    .toMatch(/PERMISSION_DENIED|permission_denied|denied/i);
}
function expectReadDenied(result, why) {
  expect(result.ok, why).toBe(false);
  expect(String(result.err), why + " (and denied for PERMISSION, not by a transport error)")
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
const HEX_A = "a".repeat(64);
const HEX_C = "c".repeat(64);

const TREES = [
  ["sessions/", (id) => "sessions/" + id, (id) => "adminSecrets/" + id, (id) => "consents/" + id],
  ["orgs/<slug>/sessions/", (id) => "orgs/e2e-org/sessions/" + id,
    (id) => "adminSecrets/orgs/e2e-org/" + id, (id) => "consents/orgs/e2e-org/" + id]
];

const record = (o) => Object.assign({ workshop: true, research: true, transcript: false,
  verification: true, version: "PIS-v13-2026-12", at: Date.now() }, o || {});
const row = (name) => ({ name, university: "Caen", year: 3, english: "B2", at: Date.now(), room: null,
  stableId: "s" + name.toLowerCase().padEnd(16, "0") });

/* What the join does, less the consent record: membership, the client id's
   binding, and the pool row. */
async function joins(p, base, cid, name) {
  expect(await tryWrite(p.page, `${base}/members/${p.uid}`, { at: Date.now() }), name + ": membership").toBe("ALLOWED");
  expect(await tryWrite(p.page, `${base}/clientMapping/${cid}`, p.uid), name + ": binding").toBe("ALLOWED");
  expect(await tryWrite(p.page, `${base}/pool/${cid}`, row(name)),
    name + ": a pool row with NO consent record is accepted").toBe("ALLOWED");
}

for (const [tree, baseOf, secretsOf, consentsOf] of TREES) {
  test(`rules: ${tree} — a consent record is read by its owner and the facilitators, never by a peer`, async ({ page, browser }) => {
    test.setTimeout(180_000);
    const id = uniq("consent-");
    const base = baseOf(id), recs = consentsOf(id);
    const creatorUid = await signedInUid(page);
    expect(await tryWrite(page, `${base}/creatorUid`, creatorUid)).toBe("ALLOWED");
    expect(await tryWrite(page, `${base}/adminPasswordHash`, HEX_A)).toBe("ALLOWED");
    expect(await tryWrite(page, `${secretsOf(id)}/hash`, HEX_C)).toBe("ALLOWED");

    const ann = await someone(browser);
    const ben = await someone(browser);
    const cofac = await someone(browser);
    const outsider = await someone(browser);
    expect(new Set([creatorUid, ann.uid, ben.uid, cofac.uid, outsider.uid]).size,
      "five DISTINCT users, or every verdict below is about somebody else").toBe(5);
    expect(await tryWrite(cofac.page, `${secretsOf(id)}/proof/${cofac.uid}`, HEX_C),
      "the co-facilitator proves the password").toBe("ALLOWED");

    const cA = "cann" + ann.uid.slice(0, 12).toLowerCase(), cB = "cben" + ben.uid.slice(0, 12).toLowerCase();
    await joins(ann, base, cA, "Ann");
    await joins(ben, base, cB, "Ben");

    /* ── writes ─────────────────────────────────────────────────────────── */
    const annSaysNo = record({ research: false });
    expect(await tryWrite(ann.page, `${recs}/${cA}`, annSaysNo), "Ann records her own answers").toBe("ALLOWED");
    expect(await tryWrite(ben.page, `${recs}/${cB}`, record()), "Ben records his").toBe("ALLOWED");
    expectDenied(await tryWrite(ben.page, `${recs}/${cA}`, record()), "Ben rewrites Ann's record (to say yes)");
    expectDenied(await tryWrite(ben.page, `${recs}/${cA}`), "Ben deletes Ann's record");
    expectDenied(await tryWrite(ben.page, `${recs}/${cA}/research`, false), "Ben lowers Ann's flag");
    expect(await dbReadAsOwner(`${recs}/${cA}`), "Ann's record is as she wrote it").toEqual(annSaysNo);
    /* An id nobody bound: the pool row's tolerant first-write branch is NOT here. */
    const unbound = "cnobodyboundthis";
    expect(await dbReadAsOwner(`${base}/clientMapping/${unbound}`)).toBeNull();
    expectDenied(await tryWrite(ben.page, `${recs}/${unbound}`, record()), "a record under an id nobody bound");
    expectDenied(await tryWrite(page, `${recs}/${cA}`, record()), "the creator writes a participant's record");
    expectDenied(await tryWrite(cofac.page, `${recs}/${cA}`, record()), "a co-facilitator writes one");

    /* The shape: the pool row's consent shape, and nothing else. */
    const withNoResearch = record(); delete withNoResearch.research;
    for (const [bad, why] of [
      [withNoResearch, "no research answer"],
      [record({ research: "true" }), "research as a string"],
      [record({ email: "ann@example.test" }), "an extra field"],
      [record({ purpose: "teaching", research: false }), "a teaching record in a research session"],
      [record({ at: Date.now() - 3 * 86400000 }), "a date three days old"],
      [record({ version: "x".repeat(41) }), "a version over 40 characters"]
    ]) {
      expectDenied(await tryWrite(ann.page, `${recs}/${cA}`, bad), "Ann writes " + why);
    }
    expect(await dbReadAsOwner(`${recs}/${cA}`), "no invalid record landed").toEqual(annSaysNo);

    /* ── reads ──────────────────────────────────────────────────────────── */
    expectReadDenied(await tryRead(ben.page, `${recs}/${cA}`), "a peer reads Ann's record");
    expectReadDenied(await tryRead(ben.page, recs), "a peer lists the session's records");
    expectReadDenied(await tryRead(ann.page, recs), "a participant lists the session's records");
    expectReadDenied(await tryRead(outsider.page, `${recs}/${cA}`), "a signed-in outsider reads one");
    const own = await tryRead(ann.page, `${recs}/${cA}`);
    expect(own.ok, "Ann reads her own record").toBe(true);
    expect(own.val).toEqual(annSaysNo);
    for (const [who, p] of [["the creator", page], ["the co-facilitator", cofac.page]]) {
      const all = await tryRead(p, recs);
      expect(all.ok, who + " lists the session's records").toBe(true);
      expect(Object.keys(all.val || {}).sort(), who).toEqual([cA, cB].sort());
      expect(all.val[cA].research, who + " sees Ann's answer").toBe(false);
    }

    /* ── the pool: still read by every participant, and it says nothing about consent ── */
    const pool = await tryRead(ben.page, `${base}/pool`);
    expect(pool.ok, "a participant reads the pool (the waiting list needs it)").toBe(true);
    expect(Object.keys(pool.val).sort()).toEqual([cA, cB].sort());
    for (const cid of [cA, cB]) expect(pool.val[cid].consent, "a pool row carries a consent record").toBeUndefined();

    /* ── placed in a room with no consent in the row ─────────────────────── */
    expect(await tryWrite(page, `${base}/pool/${cA}/room`, "Room 1"), "the facilitator assigns Ann a room").toBe("ALLOWED");
    expect(await tryWrite(ben.page, `${base}/pool/${cB}/room`, "Room 1"), "Ben self-assigns (maybeSelfAssign)").toBe("ALLOWED");
    for (const [p, cid] of [[ann, cA], [ben, cB]]) {
      expect(await tryWrite(p.page, `${base}/roomOf/${p.uid}`, { room: "Room 1", cid }),
        "the room claim, as startRoom() makes it").toBe("ALLOWED");
    }
    expect((await dbReadAsOwner(`${base}/roomOf/${ann.uid}`)).room).toBe("Room 1");

    /* ── phase 2: the previous shell's pool row, consent and all, is refused ─ */
    expectDenied(await tryWrite(ben.page, `${base}/pool/${cB}`, Object.assign(row("Ben"), { room: "Room 1", consent: record() })),
      "a pool row carrying a new consent record (a shell from before v208)");
    expect((await dbReadAsOwner(`${base}/pool/${cB}`)).consent, "it did not land").toBeUndefined();

    /* ── after the close: research can be lowered, and nothing else ──────── */
    expect(await tryWrite(page, `${base}/closed`, { by: "Fac", at: Date.now() }), "the creator closes").toBe("ALLOWED");
    expectDenied(await tryWrite(ben.page, `${recs}/${cB}`, record({ transcript: true })),
      "Ben rewrites his record after the close");
    expectDenied(await tryWrite(ben.page, `${recs}/${cB}`), "Ben deletes it after the close");
    expectDenied(await tryWrite(ann.page, `${recs}/${cA}/research`, true), "Ann raises research after the close");
    expectDenied(await tryWrite(ann.page, `${recs}/${cB}/research`, false), "Ann lowers Ben's after the close");
    expect(await tryWrite(ben.page, `${recs}/${cB}/research`, false),
      "Ben withdraws: his record's flag is lowered after the close").toBe("ALLOWED");
    const after = await dbReadAsOwner(`${recs}/${cB}`);
    expect(after.research).toBe(false);
    expect(after.workshop, "only that one answer moved").toBe(true);
    /* The pool flag cannot follow there — the reason withdrawals/ exists. */
    expectDenied(await tryWrite(ben.page, `${base}/pool/${cB}/consent/research`, false),
      "control: the pool row's copy is closed-guarded");

    for (const p of [ann, ben, cofac, outsider]) await p.ctx.close();
  });

  test(`rules: ${tree} — the record at the edges: delete, dates, a forged proof, a non-member`, async ({ page, browser }) => {
    test.setTimeout(180_000);
    const id = uniq("consent-edge-");
    const base = baseOf(id), recs = consentsOf(id);
    const creatorUid = await signedInUid(page);
    expect(await tryWrite(page, `${base}/creatorUid`, creatorUid)).toBe("ALLOWED");
    expect(await tryWrite(page, `${base}/adminPasswordHash`, HEX_A)).toBe("ALLOWED");
    expect(await tryWrite(page, `${secretsOf(id)}/hash`, HEX_C)).toBe("ALLOWED");
    const ann = await someone(browser);
    const outsider = await someone(browser);
    expect(new Set([creatorUid, ann.uid, outsider.uid]).size, "three DISTINCT users").toBe(3);
    const cA = "cann" + ann.uid.slice(0, 12).toLowerCase();
    await joins(ann, base, cA, "Ann");

    /* ── Leave: the owner deletes her own record while the session is open ── */
    expect(await tryWrite(ann.page, `${recs}/${cA}`, record()), "Ann records").toBe("ALLOWED");
    expect(await tryWrite(ann.page, `${recs}/${cA}`), "Ann deletes her own record (Leave)").toBe("ALLOWED");
    expect(await dbReadAsOwner(`${recs}/${cA}`)).toBeNull();

    /* ── dates ─────────────────────────────────────────────────────────────
       A FIRST write is judged on its date: at most 5 s ahead of the server. */
    expectDenied(await tryWrite(ann.page, `${recs}/${cA}`, record({ at: Date.now() + 120_000 })),
      "a first record dated two minutes in the future");
    expectDenied(await tryWrite(ann.page, `${recs}/${cA}`, record({ at: Date.now() - 2 * 86400000 })),
      "a first record dated two days ago");
    expect(await dbReadAsOwner(`${recs}/${cA}`), "neither landed").toBeNull();
    /* A REWRITE that keeps the stored date is judged on its other fields only:
       the date is the time the answer was first recorded, and the client
       re-sends the record it pinned at the join with that same date. So a
       record seeded two days ago (owner bypass: no client can write such a
       date) may be rewritten with that date kept — and not with a new old one. */
    const old = record({ at: Date.now() - 2 * 86400000, transcript: false });
    await seedAsOwner(`${recs}/${cA}`, old);
    expect(await tryWrite(ann.page, `${recs}/${cA}`, Object.assign({}, old, { transcript: true })),
      "a rewrite that keeps the stored date").toBe("ALLOWED");
    expectDenied(await tryWrite(ann.page, `${recs}/${cA}`, Object.assign({}, old, { at: old.at - 1000 })),
      "a rewrite that moves the date to another old one");
    expect((await dbReadAsOwner(`${recs}/${cA}`)).transcript).toBe(true);

    /* ── a proof forged from the READABLE marker reads nothing ─────────────
       adminPasswordHash is readable by any signed-in user (it is the marker,
       not the hash); a "proof" equal to it is not the real hash. */
    expect((await tryRead(outsider.page, `${base}/adminPasswordHash`)).val).toBe(HEX_A);
    /* The proof rule only takes a value equal to the unreadable real hash, so
       the forged proof is not even stored — and the read is refused either way. */
    expectDenied(await tryWrite(outsider.page, `${secretsOf(id)}/proof/${outsider.uid}`, HEX_A),
      "a proof equal to the readable marker");
    expectReadDenied(await tryRead(outsider.page, recs), "an outsider holding a forged proof lists the records");
    expectReadDenied(await tryRead(outsider.page, `${recs}/${cA}`), "…or reads Ann's");

    /* ── a signed-in NON-member writes a record for a client id they bound ──
       ALLOWED: clientMapping lets anyone signed in bind an unbound id, and the
       record's owner is whoever the binding names. What it is worth: nothing.
       It has no pool row, and inclusion needs one (effectiveConsent() is only
       ever asked about a pool row: tests/consent-record.test.js, "a record with
       no pool row invents none" / "no pool row, no participant"); and the
       purge deletes consents/<code> whole with the session
       (tests/purge-tree-coverage.test.js). */
    const cOut = "cout" + outsider.uid.slice(0, 12).toLowerCase();
    expect(await dbReadAsOwner(`${base}/members/${outsider.uid}`), "the outsider never joined").toBeNull();
    expect(await tryWrite(outsider.page, `${base}/clientMapping/${cOut}`, outsider.uid)).toBe("ALLOWED");
    expect(await tryWrite(outsider.page, `${recs}/${cOut}`, record()),
      "a non-member's record under an id they bound (documented, not refused)").toBe("ALLOWED");
    expect(await dbReadAsOwner(`${base}/pool/${cOut}`), "…and it has no pool row").toBeNull();
    expectReadDenied(await tryRead(outsider.page, recs), "the non-member still cannot list the records");

    /* ── after the close: no delete ─────────────────────────────────────── */
    expect(await tryWrite(page, `${base}/closed`, { by: "Fac", at: Date.now() })).toBe("ALLOWED");
    expectDenied(await tryWrite(ann.page, `${recs}/${cA}`), "Ann deletes her record after the close");
    expectDenied(await tryWrite(ann.page, `${recs}/${cA}/research`), "…or its research answer");
    expect(await dbReadAsOwner(`${recs}/${cA}`), "the record stands").not.toBeNull();

    for (const p of [ann, outsider]) await p.ctx.close();
  });
}

/* ── PHASE 2 (shell v214): no new record in a pool row ─────────────────────
   The pool row's `consent` child accepts nothing but what a LEGACY record (a
   session from before v208) needs: kept as it is when its owner rewrites the
   row, `research` lowered to false (withdrawResearchConsent()), deleted. The
   rule strings and every combination are in tests/consent-record.test.js
   (section 7); this runs them on the real rules. The legacy row is seeded with
   the owner bypass (no client can write it any more), with an `at` older than
   the two-minute join window: the withdrawal is a child write, and RTDB
   re-validates the whole row on it (tests-e2e/emulator/pool-stale-at-rules.spec.js). */
for (const [tree, baseOf, , consentsOf] of TREES) {
  test(`rules: ${tree} — PHASE 2: no new consent record in a pool row; a legacy one is kept, lowered or deleted`, async ({ page, browser }) => {
    test.setTimeout(180_000);
    const id = uniq("consent-p2-");
    const base = baseOf(id), recs = consentsOf(id);
    const creatorUid = await signedInUid(page);
    expect(await tryWrite(page, `${base}/creatorUid`, creatorUid)).toBe("ALLOWED");
    expect(await tryWrite(page, `${base}/adminPasswordHash`, HEX_A)).toBe("ALLOWED");
    const ann = await someone(browser);
    const ben = await someone(browser);
    expect(new Set([creatorUid, ann.uid, ben.uid]).size, "three DISTINCT users").toBe(3);
    const cA = "cann" + ann.uid.slice(0, 12).toLowerCase();
    const cB = "cben" + ben.uid.slice(0, 12).toLowerCase();
    for (const [p, cid, name] of [[ann, cA, "Ann"], [ben, cB, "Ben"]]) {
      expect(await tryWrite(p.page, `${base}/members/${p.uid}`, { at: Date.now() }), name + ": membership").toBe("ALLOWED");
      expect(await tryWrite(p.page, `${base}/clientMapping/${cid}`, p.uid), name + ": binding").toBe("ALLOWED");
    }

    /* ── a NEW row carrying a record ───────────────────────────────────── */
    expectDenied(await tryWrite(ann.page, `${base}/pool/${cA}`, Object.assign(row("Ann"), { consent: record() })),
      "a new pool row carrying a consent record");
    expect(await dbReadAsOwner(`${base}/pool/${cA}`), "it did not land").toBeNull();
    expect(await tryWrite(ann.page, `${base}/pool/${cA}`, row("Ann")),
      "ALLOW: the same row, without the record").toBe("ALLOWED");

    /* ── a record written on the row's consent node ────────────────────── */
    expectDenied(await tryWrite(ann.page, `${base}/pool/${cA}/consent`, record()),
      "a record written to pool/<cid>/consent");
    expectDenied(await tryWrite(ann.page, `${base}/pool/${cA}/consent/research`, false),
      "a lone `research` flag where there is no record");
    expect((await dbReadAsOwner(`${base}/pool/${cA}`)).consent, "neither landed").toBeUndefined();
    expect(await tryWrite(ann.page, `${recs}/${cA}`, record()),
      "ALLOW: the same record, at its own node").toBe("ALLOWED");

    /* ── a LEGACY row: a session from before v208 ──────────────────────── */
    const legacy = record({ research: true, transcript: true, at: Date.now() - 3 * 86400000 });
    const oldRow = Object.assign(row("Ben"), { at: Date.now() - 10 * 60_000, consent: legacy });
    await seedAsOwner(`${base}/pool/${cB}`, oldRow);

    expectDenied(await tryWrite(ann.page, `${base}/pool/${cB}/consent/research`, false),
      "a peer lowers Ben's flag");
    /* The withdrawal, on a row whose `at` is ten minutes old. */
    expect(await tryWrite(ben.page, `${base}/pool/${cB}/consent/research`, false),
      "Ben withdraws: his legacy record's flag is lowered").toBe("ALLOWED");
    const lowered = await dbReadAsOwner(`${base}/pool/${cB}/consent`);
    expect(lowered).toEqual(Object.assign({}, legacy, { research: false }));
    expectDenied(await tryWrite(ben.page, `${base}/pool/${cB}/consent/research`, true), "…and raised again");
    expectDenied(await tryWrite(ben.page, `${base}/pool/${cB}/consent/transcript`, false), "another answer changed");
    expectDenied(await tryWrite(ben.page, `${base}/pool/${cB}/consent/version`, "PIS-v14"), "the version changed");
    expectDenied(await tryWrite(ben.page, `${base}/pool/${cB}/consent/note`, "x"), "a child added");
    expectDenied(await tryWrite(ben.page, `${base}/pool/${cB}/consent`, record({ research: false })),
      "the record replaced by another");
    expect(await dbReadAsOwner(`${base}/pool/${cB}/consent`), "none of them landed").toEqual(lowered);

    /* The owner's rewrites of the row that carries it: as it is (an older
       shell's re-write, the old `at` kept), and a heartbeat with a fresh `at`. */
    const asIs = Object.assign({}, oldRow, { consent: lowered });
    expect(await tryWrite(ben.page, `${base}/pool/${cB}`, asIs),
      "Ben rewrites his legacy row as it is").toBe("ALLOWED");
    expect(await tryWrite(ben.page, `${base}/pool/${cB}`, Object.assign({}, asIs, { at: Date.now(), room: "Room 1" })),
      "Ben's heartbeat / room change, the legacy record carried along").toBe("ALLOWED");
    expectDenied(await tryWrite(ben.page, `${base}/pool/${cB}`,
      Object.assign({}, asIs, { at: Date.now(), consent: Object.assign({}, lowered, { research: true }) })),
      "a rewrite of the row that raises the flag again");

    /* Deleted: by the owner, alone; and by the current shell's row, which has none. */
    expect(await tryWrite(ben.page, `${base}/pool/${cB}/consent`), "Ben deletes the legacy record").toBe("ALLOWED");
    expect((await dbReadAsOwner(`${base}/pool/${cB}`)).consent).toBeUndefined();
    expectDenied(await tryWrite(ben.page, `${base}/pool/${cB}/consent`, lowered),
      "once deleted, it cannot be written back");
    await seedAsOwner(`${base}/pool/${cB}/consent`, legacy);
    expect(await tryWrite(ben.page, `${base}/pool/${cB}`, Object.assign(row("Ben"), { room: "Room 1" })),
      "the current shell's row (no record) replaces a legacy one").toBe("ALLOWED");
    expect((await dbReadAsOwner(`${base}/pool/${cB}`)).consent).toBeUndefined();

    for (const p of [ann, ben]) await p.ctx.close();
  });
}

const EMU_DB_REST = "http://127.0.0.1:9000";
const EMU_NS = "canamed-sim-default-rtdb";
/* Owner write, rules bypassed: ONLY to plant a record dated where no client
   can date one, so that a rewrite of it can be tried through the rules. */
async function seedAsOwner(pathNoJson, value) {
  const res = await fetch(EMU_DB_REST + "/" + pathNoJson + ".json?ns=" + EMU_NS, {
    method: "PUT",
    headers: { Authorization: "Bearer owner", "Content-Type": "application/json" },
    body: JSON.stringify(value)
  });
  if (!res.ok) throw new Error("seedAsOwner(" + pathNoJson + ") -> HTTP " + res.status);
}

/* Auto-accept the in-page confirm modal that Start opens. */
async function installModalAutoAccept(page) {
  await page.addInitScript(() => {
    const tryAccept = () => {
      const dlg = document.getElementById("canamed-modal");
      if (dlg && dlg.open) {
        const ok = document.getElementById("canamed-modal-confirm");
        if (ok) ok.click();
      }
    };
    document.addEventListener("DOMContentLoaded", () => {
      const dlg = document.getElementById("canamed-modal");
      if (dlg) new MutationObserver(tryAccept).observe(dlg, { attributes: true, attributeFilter: ["open"] });
      setInterval(tryAccept, 200);
    });
  });
}

/* The organisation tree from the real client: a tenant registered for the
   page only (as tests-e2e/org-session-e2e.spec.js does in LOCAL mode), its
   sessions under orgs/e2e-org/, entered at /o/e2e-org/. orgs.js assigns
   window.CANAMED_ORGS; the accessor adds the tenant to whatever it assigns. */
const TEST_ORG_URL = "/o/e2e-org/";
const TEST_ORG = {
  name: "E2E Org (test tenant)",
  cohorts: [
    { id: "Lyon", label: "Université Claude Bernard Lyon 1 (E2E)", short: "Lyon", country: "France", color: "#7c3aed" },
    { id: "Tokyo", label: "University of Tokyo (E2E)", short: "Tokyo", country: "Japan", color: "#0ea5e9" }
  ],
  primary: "#7c3aed", accent: "#0ea5e9", privacyEmail: "e2e@example.invalid"
};
async function pinTestOrg(page) {
  await page.addInitScript(([slug, cfg]) => {
    let orgs = { [slug]: cfg };
    Object.defineProperty(window, "CANAMED_ORGS", {
      configurable: true, enumerable: true,
      get: () => orgs,
      set: (v) => { orgs = Object.assign({}, v || {}, { [slug]: cfg }); }
    });
  }, ["e2e-org", TEST_ORG]);
}

async function joinThroughLobby(browser, code, name, research, url) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await useEmulator(page);
  if (url && url !== "/") await pinTestOrg(page);
  page.on("dialog", d => { try { d.accept(); } catch (_) {} });
  await page.goto(url || "/");
  await page.locator("#splash-code").fill(code);
  await page.locator("#splash-enter").click();
  await expect(page.locator("#name-input")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("#session-badge")).not.toBeEmpty({ timeout: 15_000 });
  await page.locator("#name-input").fill(name);
  const uni = await page.locator("#uni-input option:not([disabled])").first().getAttribute("value");
  await page.locator("#uni-input").selectOption(uni);
  await page.locator("#consent-workshop").check();
  if (research) await page.locator("#consent-research").check();
  await expect(page.locator("#join-btn")).toBeEnabled({ timeout: 10_000 });
  await page.locator("#join-btn").click();
  await expect(page.locator("#waiting")).toBeVisible({ timeout: 20_000 });
  const uid = await page.evaluate(() => firebase.auth().currentUser.uid);
  // @ts-ignore — script.js binding
  const cid = await page.evaluate(() => clientId);
  return { ctx, page, uid, cid };
}

test("the real join: the record goes to its own node, the waiting list and the rooms work without it", async ({ page, browser }) => {
  test.setTimeout(180_000);
  page.on("dialog", d => { try { d.accept(); } catch (_) {} });
  await installModalAutoAccept(page);
  await page.goto("/");
  await page.locator("#splash-go-create").click();
  await page.locator("#splash-create-name").fill("Emu Fac");
  await page.locator("#splash-create-label").fill("consent-private");
  await page.locator("#splash-create-pass").fill("emu-pw-long-enough-Consent1");
  await page.locator("#splash-create-submit").click();
  const codeNode = page.locator("#splash-shown-code");
  await expect(codeNode).toHaveText(/^[A-Z0-9]{3}-[A-Z0-9]{3}$/i, { timeout: 20_000 });
  const code = (await codeNode.textContent()).trim();
  await page.locator("#splash-go-admin").click();
  await expect(page.locator("#admin-app")).toBeVisible({ timeout: 15_000 });
  // @ts-ignore — script.js bindings
  const base = await page.evaluate(() => sPath(""));
  // @ts-ignore
  const recs = await page.evaluate(() => consentBasePath(sessionNum));
  const facUid = await page.evaluate(() => firebase.auth().currentUser.uid);

  const ann = await joinThroughLobby(browser, code, "Ann Optout", false);
  const ben = await joinThroughLobby(browser, code, "Ben Optin", true);
  expect(new Set([facUid, ann.uid, ben.uid]).size, "three DISTINCT users").toBe(3);

  /* The DB first: rows without a record, records at their node. */
  for (const [p, research] of [[ann, false], [ben, true]]) {
    await expect.poll(() => dbReadAsOwner(`${recs}/${p.cid}`),
      { message: "the join's consent record must land at consents/", timeout: 15_000 }).not.toBeNull();
    const rec = await dbReadAsOwner(`${recs}/${p.cid}`);
    expect(rec).toMatchObject({ workshop: true, research, verification: true });
    const r = await dbReadAsOwner(`${base}/pool/${p.cid}`);
    expect(r.name).toBeTruthy();
    expect(r.consent, "the join put the record in the peer-readable pool row").toBeUndefined();
  }

  /* A peer, through the rules, from the real page. */
  expectReadDenied(await tryRead(ben.page, `${recs}/${ann.cid}`), "Ben reads Ann's record");
  const own = await tryRead(ann.page, `${recs}/${ann.cid}`);
  expect(own.ok && own.val.research, "Ann reads her own").toBe(false);

  /* Listed in the waiting room, both of them, on both pages. */
  for (const p of [ann, ben]) {
    await expect(p.page.locator("#waiting-count")).toHaveText("2", { timeout: 15_000 });
  }
  await expect(page.locator("#prestart-count")).toHaveText(/2/, { timeout: 15_000 });

  /* The dashboard reads the records (admin-only). */
  await expect.poll(() => page.evaluate(() => {
    const m = window._consentByCid;
    return m ? Object.keys(m).length : -1;
  }), { message: "the facilitator's dashboard loads the consent records", timeout: 15_000 }).toBe(2);

  /* Start: both are placed and enter their room. */
  await page.locator("#start-session-btn").click();
  for (const p of [ann, ben]) {
    await expect.poll(async () => ((await dbReadAsOwner(`${base}/pool/${p.cid}`)) || {}).room,
      { message: "a participant with no consent in the row is placed in a room", timeout: 20_000 }).toBeTruthy();
    await expect(p.page.locator("#app")).toBeVisible({ timeout: 20_000 });
  }
  await ann.ctx.close();
  await ben.ctx.close();
});

/* ── Deployed rules that predate consents/ ─────────────────────────────────
   Hosting ships before the rules (firebase-deploy.yml: rules best-effort), so
   a facilitator can run this client against rules with no consents/ node:
   the root `.read: false` refuses everyone, and (before v214) every
   participant's record fell back to the pool row, so the pool rows were the
   whole truth; since v214 the record is refused and the participant told
   (the PHASE 2 refusal test below). The dashboard
   tells that from "this account may not read them" by probing its OWN bound
   client id's record (consentRefused(), script-admin.js): readable (null)
   under the new rules, refused under the old. These tests load the BASE rule
   set — the emulator's own rules less `consents` — for their duration and
   put the full set back in `finally`. The suite runs with one worker, so no
   other test sees the swap. */
const fsNode = require("node:fs");
const pathNode = require("node:path");
const EMU_RULES_FILE = pathNode.join(__dirname, "..", "..", "docs", "Third_session", "PBL_platform", "database.rules.emulator.json");
async function putRules(text) {
  const res = await fetch(EMU_DB_REST + "/.settings/rules.json?ns=" + EMU_NS, {
    method: "PUT", headers: { Authorization: "Bearer owner", "Content-Type": "application/json" }, body: text
  });
  if (!res.ok) throw new Error("putRules -> HTTP " + res.status + " " + (await res.text()));
}
async function withBaseRules(fn) {
  const full = fsNode.readFileSync(EMU_RULES_FILE, "utf8");
  const base = JSON.parse(full);
  expect(base.rules.consents, "fixture: the loaded rules have the node").toBeTruthy();
  delete base.rules.consents;
  await putRules(JSON.stringify(base));
  try { return await fn(); } finally { await putRules(full); }
}

for (const [tree, baseOf, , consentsOf] of TREES) {
  test(`rules: ${tree} — the probe: our own bound id's record is readable under the new rules, refused under the base ones`, async ({ page, browser }) => {
    test.setTimeout(120_000);
    const id = uniq("consent-probe-");
    const base = baseOf(id), recs = consentsOf(id);
    const creatorUid = await signedInUid(page);
    expect(await tryWrite(page, `${base}/creatorUid`, creatorUid)).toBe("ALLOWED");
    const fac = await someone(browser);   // bound, a member, no right to the collection
    expect(fac.uid).not.toBe(creatorUid);
    const cF = "cfac" + fac.uid.slice(0, 12).toLowerCase();
    await joins(fac, base, cF, "Fay");

    /* New rules: the collection is refused, our own (empty) record is not. */
    expectReadDenied(await tryRead(fac.page, recs), "new rules: the collection");
    const own = await tryRead(fac.page, `${recs}/${cF}`);
    expect(own.ok, "new rules: our own bound id's record is readable even when absent").toBe(true);
    expect(own.val).toBeNull();
    /* An id bound to somebody else is refused under the new rules too — which
       is why the client probes only an id it has checked is bound to it. */
    expectReadDenied(await tryRead(fac.page, `${recs}/cnobodyboundthis`), "new rules: an id not ours");

    await withBaseRules(async () => {
      expectReadDenied(await tryRead(fac.page, recs), "base rules: the collection");
      expectReadDenied(await tryRead(fac.page, `${recs}/${cF}`), "base rules: our own id's record");
      expectDenied(await tryWrite(fac.page, `${recs}/${cF}`, record()), "base rules: the record write");
      expectDenied(await tryWrite(fac.page, `${base}/pool/${cF}/consent`, record()),
        "base rules: the pool row takes no record either (phase 2)");
    });
    expect((await tryRead(fac.page, `${recs}/${cF}`)).ok, "the full rules are back").toBe(true);
    await fac.ctx.close();
  });
}

/* The dashboard's export, from a real page, with the file it hands the
   browser and the toasts it shows observed. admin-tools.js keeps its own
   download() inside its closure, so the Blob is caught where it becomes a
   URL, and the anchor's click (the save) is swallowed. admin-tools.js is
   lazy: loaded first. */
async function exportFromDashboard(page) {
  return page.evaluate(async () => {
    await window.CanamedLoader.ensureAdminTools();
    const out = { downloads: [], toasts: [] };
    const blobs = [];
    URL.createObjectURL = (b) => { blobs.push(b); return "blob:observed"; };
    URL.revokeObjectURL = () => {};
    const names = [];
    HTMLAnchorElement.prototype.click = function () { names.push(this.download); };
    // @ts-ignore — script.js global, replaced for observation only
    window.toast = (m) => out.toasts.push(String(m));
    window.generateResearchExport();
    for (let i = 0; i < blobs.length; i++) out.downloads.push({ name: names[i], text: await blobs[i].text() });
    return out;
  });
}

async function createThroughForm(page, label, pass, url) {
  page.on("dialog", d => { try { d.accept(); } catch (_) {} });
  await installModalAutoAccept(page);
  if (url && url !== "/") await pinTestOrg(page);
  await page.goto(url || "/");
  await page.locator("#splash-go-create").click();
  await page.locator("#splash-create-name").fill("Emu Fac");
  await page.locator("#splash-create-label").fill(label);
  await page.locator("#splash-create-pass").fill(pass);
  await page.locator("#splash-create-submit").click();
  const codeNode = page.locator("#splash-shown-code");
  await expect(codeNode).toHaveText(/^[A-Z0-9]{3}-[A-Z0-9]{3}$/i, { timeout: 20_000 });
  return (await codeNode.textContent()).trim();
}

/* ── PHASE 2: when the node refuses the record ─────────────────────────────
   Under rules without consents/ (the stand-in for any refusal of the node)
   the record is refused, and the client has no other place for it since
   v214. The participant is told on the screen they are on, with a retry; the
   join itself goes on (the row lands, the waiting list counts them); nothing
   lands in the pool row; and Try again, once the node takes the record,
   saves it and clears the notice. The DB first, then the DOM. */
test("PHASE 2 — the node refuses the record: the participant is told, the pool row stays without it, and Try again saves it", async ({ page, browser }) => {
  test.setTimeout(180_000);
  let ann, base, recs;
  await withBaseRules(async () => {
    const code = await createThroughForm(page, "consent-refused", "emu-pw-long-enough-Refuse1");
    await page.locator("#splash-go-admin").click();
    await expect(page.locator("#admin-app")).toBeVisible({ timeout: 15_000 });
    // @ts-ignore — script.js bindings
    base = await page.evaluate(() => sPath(""));
    // @ts-ignore
    recs = await page.evaluate(() => consentBasePath(sessionNum));
    const facUid = await page.evaluate(() => firebase.auth().currentUser.uid);

    ann = await joinThroughLobby(browser, code, "Ann Refused", true);
    expect(ann.uid, "a DISTINCT user").not.toBe(facUid);
    const box = ann.page.locator('#waiting .record-blocked[data-kind="consent"]');
    await expect(box, "the participant is told the record was not saved").toBeVisible({ timeout: 15_000 });

    /* The DB: the row landed without the record; nothing at the node. */
    const r = await dbReadAsOwner(`${base}/pool/${ann.cid}`);
    expect(r && r.name, "the join went on: the row landed").toBe("Ann Refused");
    expect(r.consent, "the refused record went into the peer-readable pool row").toBeUndefined();
    expect(await dbReadAsOwner(`${recs}/${ann.cid}`), "the node refused it").toBeNull();

    /* The DOM: an alert with a retry, and the waiting room as usual. */
    await expect(box).toHaveAttribute("role", "alert");
    await expect(box).toContainText(/consent choice could not be saved/i);
    await expect(box.locator("button")).toHaveText(/try again/i);
    await expect(ann.page.locator("#waiting-count")).toHaveText("1", { timeout: 15_000 });
    expect(await ann.page.evaluate(() => {
      // @ts-ignore — telemetry global
      return window.CanamedTelemetry.getErrors().filter((e) => e.kind === "consent-record-refused").length;
    }), "one refusal signal").toBe(1);

    /* The dashboard knows why the collection was refused (its own probe). */
    await expect.poll(() => page.evaluate(() => window._consentRefusal),
      { message: "the probe says: rules behind", timeout: 15_000 }).toBe("rules");
  });

  /* The full rules are back: Try again saves the record and clears the notice. */
  await ann.page.locator('#waiting .record-blocked[data-kind="consent"] button').click();
  await expect.poll(() => dbReadAsOwner(`${recs}/${ann.cid}`),
    { message: "Try again must land the record at its node", timeout: 15_000 }).not.toBeNull();
  expect(await dbReadAsOwner(`${recs}/${ann.cid}`)).toMatchObject({ workshop: true, research: true });
  expect((await dbReadAsOwner(`${base}/pool/${ann.cid}`)).consent, "still nothing in the pool row").toBeUndefined();
  await expect(ann.page.locator("#waiting .record-blocked")).toHaveCount(0);
  await ann.ctx.close();
});

/* Review fix 1 (#512), with the real client and the real rules: the record is
   still refused when the facilitator starts. The waiting screen is hidden in
   the room, so the notice must come with the participant into #app; the
   automatic writes are spent by then (the mapping is this account's here, so
   each refusal was retried, three times), so entering the room writes
   nothing more and the notice is what is left. Try again in the room saves
   it once the node takes it. The no-click recovery (a mapping that lands
   after the refusal) needs a mapping that has not landed, which a real join
   does not leave behind: it is covered in LOCAL mode
   (tests-e2e/record-blocked-notice.spec.js) and by the unit tests. */
test("review fix 1 — refused until the start: the notice is in the room, and Try again there saves the record", async ({ page, browser }) => {
  test.setTimeout(180_000);
  let ann, base, recs;
  await withBaseRules(async () => {
    const code = await createThroughForm(page, "consent-refused-room", "emu-pw-long-enough-Room1");
    await page.locator("#splash-go-admin").click();
    await expect(page.locator("#admin-app")).toBeVisible({ timeout: 15_000 });
    // @ts-ignore — script.js bindings
    base = await page.evaluate(() => sPath(""));
    // @ts-ignore
    recs = await page.evaluate(() => consentBasePath(sessionNum));
    ann = await joinThroughLobby(browser, code, "Ann Inroom", true);
    await expect(ann.page.locator('#waiting > .record-blocked[data-kind="consent"]')).toBeVisible({ timeout: 15_000 });
    expect(await dbReadAsOwner(`${recs}/${ann.cid}`), "the node refused it").toBeNull();
    await expect(page.locator("#prestart-count")).toHaveText(/1/, { timeout: 15_000 });
    await page.locator("#start-session-btn").click();
    await expect.poll(async () => ((await dbReadAsOwner(`${base}/pool/${ann.cid}`)) || {}).room,
      { message: "placed in a room with the record refused", timeout: 20_000 }).toBeTruthy();
    await expect(ann.page.locator("#app")).toBeVisible({ timeout: 20_000 });
    const box = ann.page.locator('#app > .record-blocked[data-kind="consent"]');
    await expect(box, "the notice did not follow the participant into the room").toBeVisible({ timeout: 15_000 });
    await expect(box).toHaveAttribute("role", "alert");
    await expect(ann.page.locator('#waiting .record-blocked[data-kind="consent"]')).toHaveCount(0);
    expect(await dbReadAsOwner(`${recs}/${ann.cid}`)).toBeNull();
    expect(await ann.page.evaluate(() => {
      // @ts-ignore — telemetry global
      return window.CanamedTelemetry.getErrors().filter((e) => e.kind === "consent-record-refused").length;
    }), "one refusal signal for the session, however many writes").toBe(1);
  });

  await ann.page.locator('#app > .record-blocked[data-kind="consent"] button').click();
  await expect.poll(() => dbReadAsOwner(`${recs}/${ann.cid}`),
    { message: "Try again in the room must land the record at its node", timeout: 15_000 }).not.toBeNull();
  expect(await dbReadAsOwner(`${recs}/${ann.cid}`)).toMatchObject({ workshop: true, research: true });
  expect((await dbReadAsOwner(`${base}/pool/${ann.cid}`)).consent, "nothing in the pool row").toBeUndefined();
  await expect(ann.page.locator('.record-blocked[data-kind="consent"]')).toHaveCount(0);
  await ann.ctx.close();
});

/* ── PHASE 2: the real join, both trees ────────────────────────────────────
   The current client joins with the record at its node and nothing in the
   pool row, in the default tree and in an organisation's, with no notice. */
for (const [tree, url, baseRe, recsRe] of [
  ["sessions/", "/", /^sessions\//, /^consents\/[^/]+$/],
  ["orgs/<slug>/sessions/", TEST_ORG_URL, /^orgs\/e2e-org\/sessions\//, /^consents\/orgs\/e2e-org\/[^/]+$/]
]) {
  test(`the real join (${tree}): the record is at its node only, and nothing is said`, async ({ page, browser }) => {
    test.setTimeout(150_000);
    const code = await createThroughForm(page, "consent-p2-join", "emu-pw-long-enough-Phase2", url);
    await page.locator("#splash-go-admin").click();
    await expect(page.locator("#admin-app")).toBeVisible({ timeout: 15_000 });
    // @ts-ignore — script.js bindings
    const base = await page.evaluate(() => sPath(""));
    // @ts-ignore
    const recs = await page.evaluate(() => consentBasePath(sessionNum));
    expect(base, "fixture: the session is in the tree under test").toMatch(baseRe);
    expect(recs).toMatch(recsRe);
    const facUid = await page.evaluate(() => firebase.auth().currentUser.uid);

    const ann = await joinThroughLobby(browser, code, "Ann Phasetwo", true, url);
    expect(ann.uid, "a DISTINCT user").not.toBe(facUid);
    await expect.poll(() => dbReadAsOwner(`${recs}/${ann.cid}`),
      { message: "the join's record must land at its node", timeout: 15_000 }).not.toBeNull();
    expect(await dbReadAsOwner(`${recs}/${ann.cid}`)).toMatchObject({ workshop: true, research: true, verification: true });
    const r = await dbReadAsOwner(`${base}/pool/${ann.cid}`);
    expect(r && r.name).toBe("Ann Phasetwo");
    expect(r.consent, "the join put the record in the pool row").toBeUndefined();
    await expect(ann.page.locator("#waiting-count")).toHaveText("1", { timeout: 15_000 });
    await expect(ann.page.locator("#waiting .record-blocked"), "no notice when the record landed").toHaveCount(0);
    expect(await ann.page.evaluate(() => {
      // @ts-ignore — telemetry global
      return window.CanamedTelemetry.getErrors().filter((e) => e.kind === "consent-record-refused").length;
    })).toBe(0);
    await ann.ctx.close();
  });
}

test("a session from before adminSecrets: a co-facilitator's export is blocked, and told it needs the operator's script", async ({ page, browser }) => {
  test.setTimeout(180_000);
  const pass = "emu-pw-long-enough-Legacy1";
  const code = await createThroughForm(page, "consent-legacy", pass);
  const lower = code.toLowerCase();
  const base = "sessions/" + lower;
  /* Make it a session from before adminSecrets: the verifiable hash sits in
     adminPasswordHash (where legacyVerify() reads it) and no real hash exists,
     so a password login can write no proof. Owner writes: no client can. */
  const real = await dbReadAsOwner(`adminSecrets/${lower}/hash`);
  expect(real, "fixture: the create form wrote a real hash").toBeTruthy();
  await seedAsOwner(`${base}/adminPasswordHash`, real);
  await seedAsOwner(`adminSecrets/${lower}/hash`, null);

  const ann = await joinThroughLobby(browser, code, "Ann Legacy", true);
  await expect.poll(() => dbReadAsOwner(`consents/${lower}/${ann.cid}`), { timeout: 15_000 }).not.toBeNull();

  const dee = await someone(browser);
  await installModalAutoAccept(dee.page);
  await dee.page.goto("/");
  await dee.page.locator("#splash-code").fill(code);
  await dee.page.locator("#splash-enter").click();
  await expect(dee.page.locator("#name-input")).toBeVisible({ timeout: 15_000 });
  await dee.page.locator("#name-input").fill("Dee Cofac");
  await dee.page.locator("#admin-toggle").click();
  await dee.page.locator("#admin-pass-input").fill(pass);
  await dee.page.locator("#join-admin-btn").click();
  await expect(dee.page.locator("#admin-app")).toBeVisible({ timeout: 20_000 });
  expect(await dbReadAsOwner(`adminSecrets/${lower}/proof/${dee.uid}`), "no proof could be written").toBeNull();
  expect(await dbReadAsOwner(`${base}/creatorUid`)).not.toBe(dee.uid);

  await expect.poll(() => dee.page.evaluate(() => window._consentRefusal),
    { message: "the probe says: this account may not read them, legacy session", timeout: 15_000 }).toBe("legacy");
  expect(await dee.page.evaluate(() => window._consentByCid), "still blocked").toBe(false);
  const out = await exportFromDashboard(dee.page);
  expect(out.downloads, "a bundle was built on pool rows alone").toEqual([]);
  expect(out.toasts.join(" | ")).toMatch(/cannot be read from the dashboard: the research export has to be produced by the operator's export script/);
  await ann.ctx.close();
  await dee.ctx.close();
});
