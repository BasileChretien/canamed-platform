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
 *   5. phase 1: a pool row that DOES carry a record (a browser on the previous
 *      shell) is still accepted.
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

    /* ── phase 1: the previous shell's pool row, consent and all ─────────── */
    expect(await tryWrite(ben.page, `${base}/pool/${cB}`, Object.assign(row("Ben"), { room: "Room 1", consent: record() })),
      "a pool row carrying a consent record is still accepted (older shells)").toBe("ALLOWED");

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

async function joinThroughLobby(browser, code, name, research) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await useEmulator(page);
  page.on("dialog", d => { try { d.accept(); } catch (_) {} });
  await page.goto("/");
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
