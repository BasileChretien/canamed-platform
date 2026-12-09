/* tests-e2e/emulator/session-purpose-rules.spec.js
 *
 * A session has a PURPOSE, fixed when it is created: "research" (the platform
 * as it has always been, and what every session without the field is) or
 * "teaching" (a course activity: the join screen asks for no consent, less is
 * collected, nothing is exported for research). The client decides what to show
 * and what to collect from that one field, so the field has to be the
 * creator's, and nobody's afterwards. The rule, in both trees:
 *
 *   "purpose": {
 *     ".read":     "auth != null",
 *     ".write":    "auth != null && !data.exists()
 *                   && <session>/creatorUid == auth.uid
 *                   && !<session>/adminPasswordHash.exists()",
 *     ".validate": "newData.val() == 'research' || newData.val() == 'teaching'"
 *   }
 *
 * What this file settles on the real rules, which a unit test cannot:
 *   1. only the session's creator can set it; only at creation (before the
 *      password, which createSession() writes last); only to one of the two
 *      values; and never again — not changed, not deleted, by anybody;
 *   2. a signed-in visitor who is NOT a member can read it (the lobby has to
 *      know it before the participant joins), and can read nothing a
 *      participant wrote;
 *   3. a participant's row in a TEACHING session may go without year of study
 *      and English level, and a research session's may not; a consent record
 *      (at consents/<code>/<cid>) marked `purpose: "teaching"` is accepted in a
 *      teaching session only, and never with research consent in it;
 *   4. the product's own writes get through: the real create form with "Course
 *      activity" chosen, and a real join with nothing ticked;
 *   5. what a browser still on a shell from before v208 writes into a teaching
 *      session: its e-mail roster entry is refused; and since phase 2 of the
 *      consent move (v214) its pool row is refused too, because it carries the
 *      consent answers (see the header of section 8 in tests/teaching-mode.test.js);
 *   6. the probe that lets a client tell rules that predate the purpose from a
 *      read that really failed is readable by anybody and writable by nobody.
 *
 * ── A denial here is never left to stand alone ──────────────────────────
 * Every refused write or read has its ALLOW: the same payload on the same node
 * from an identity entitled to it, on the same session where there is one. A
 * rule that refused everybody would pass a denial-only test.
 *
 * ── A second user is a second CONTEXT ───────────────────────────────────
 * A second page in the creator's context is the creator again (same anonymous
 * session). Every stranger and every participant below is a fresh browser
 * context, and each test asserts the uids differ.
 *
 * ── The DB value, then the DOM ──────────────────────────────────────────
 * dbReadAsOwner() observes what a rules-gated write did; it never settles an
 * allow/deny verdict.
 */

// @ts-check
/* Where the join writes the consent record since shell v208: its own node,
   out of the session cascade (tests/consent-record.test.js). */
function consentPathOf(base, cid) {
  const org = /^orgs\/([^/]+)\/sessions\/(.+)$/.exec(base);
  return (org ? "consents/orgs/" + org[1] + "/" + org[2] : "consents/" + base.replace(/^sessions\//, "")) + "/" + cid;
}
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

function tryWrite(page, path, value) {
  return page.evaluate(async ([p, v]) => {
    try {
      await firebase.database().ref(p).set(v);
      return "ALLOWED";
    } catch (e) {
      return (e && (e.code || e.message)) || "DENIED";
    }
  }, [path, value]);
}

/* Attempt a read through the REAL rules; resolves the value or the
   PERMISSION_DENIED code/message. */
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

/* A denial must be a PERMISSION denial: tryWrite() reports any error, so a bare
   .not.toBe("ALLOWED") also passes on a transport or config failure. */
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

/* A stranger: its own browser context, hence its own anonymous user. */
async function stranger(browser) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await useEmulator(page);
  page.on("dialog", d => { try { d.accept(); } catch (_) {} });
  const uid = await signedInUid(page);
  return { ctx, page, uid };
}

const uniq = (prefix) => prefix + Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36);
const HEX = "c".repeat(64);          // a well-formed adminPasswordHash

const EMU_DB_REST = "http://127.0.0.1:9000";
const EMU_NS = "canamed-sim-default-rtdb";

/* Owner write, rules bypassed. Used ONLY to put a roster entry where no client
   can any longer write one (a teaching session), so that its DELETION can be
   tried through the rules. Every write under test goes through the rules. */
async function seedAsOwner(pathNoJson, value) {
  const res = await fetch(EMU_DB_REST + "/" + pathNoJson + ".json?ns=" + EMU_NS, {
    method: "PUT",
    headers: { Authorization: "Bearer owner", "Content-Type": "application/json" },
    body: JSON.stringify(value)
  });
  if (!res.ok) throw new Error("seedAsOwner(" + pathNoJson + ") -> HTTP " + res.status);
}

/* What the PREVIOUS shell writes for a participant who ticked every box it
   showed them: no purpose on the record, research and transcript consent. */
const oldShellConsent = () => ({ workshop: true, research: true, transcript: true,
  verification: true, version: "PIS-v12-2026-10", at: Date.now() });
const rosterEntry = () => ({ email: "student@example.test", name: "Emu Student",
  university: "Caen", at: Date.now() });

const TREES = [
  ["sessions/", (id) => "sessions/" + id],
  ["orgs/<slug>/sessions/", (id) => "orgs/e2e-org/sessions/" + id]
];

/* A participant's row and consent record, as the client writes them: the row
   carries no record since shell v208, and may not since v214 (phase 2); the
   record goes to consents/<code>/<cid>. A row is built WITH a record only to
   show that the rules refuse it. */
const researchConsent = () => ({ workshop: true, research: false, transcript: false,
  verification: true, version: "PIS-v12-2026-10", at: Date.now() });
const teachingConsent = () => ({ purpose: "teaching", workshop: false, research: false,
  transcript: false, verification: true, version: "TEACH-v3-2026-12", at: Date.now() });
const researchRow = (consent) => Object.assign({ name: "Emu Student", university: "Caen", year: 3, english: "B2",
  at: Date.now(), room: null, stableId: "s".repeat(20) }, consent ? { consent } : {});
const teachingRow = (consent) => Object.assign({ name: "Emu Student", university: "Caen",
  at: Date.now(), room: null }, consent ? { consent } : {});

for (const [tree, baseOf] of TREES) {
  test(`rules: ${tree} — the purpose is the creator's to set: once, at creation, to one of two values`, async ({ page, browser }) => {
    const creatorUid = await signedInUid(page);
    const s = await stranger(browser);
    expect(s.uid, "the stranger must be a DISTINCT user, or every denial below is vacuous")
      .not.toBe(creatorUid);

    /* ── X: a session being created (a creator, no password yet) ─────────── */
    const x = baseOf(uniq("purp-x-"));
    expect(await tryWrite(page, x + "/creatorUid", creatorUid),
      "the creator claims the session").toBe("ALLOWED");

    expectDenied(await tryWrite(s.page, x + "/purpose", "teaching"),
      "a stranger who knows the code sets the purpose first");
    expect(await dbReadAsOwner(x + "/purpose"), "the refused write must not have landed").toBeNull();

    /* Only the two values — refused by the validator, for the creator too. */
    for (const bad of ["course", "Teaching", "TEACHING", "research ", "", 1, true, { v: "teaching" }]) {
      expectDenied(await tryWrite(page, x + "/purpose", bad),
        "the creator writes " + JSON.stringify(bad) + " as the purpose");
    }
    expect(await dbReadAsOwner(x + "/purpose"), "no invalid purpose landed").toBeNull();

    /* THE ALLOW LEG — same path, the same user who was just refused bad values. */
    expect(await tryWrite(page, x + "/purpose", "teaching"),
      "the creator sets the purpose at creation").toBe("ALLOWED");
    expect(await dbReadAsOwner(x + "/purpose")).toBe("teaching");

    /* Immutable from here: not changed, not rewritten, not deleted — by anybody. */
    expectDenied(await tryWrite(page, x + "/purpose", "research"), "changed by its creator");
    expectDenied(await tryWrite(page, x + "/purpose", "teaching"), "written twice by its creator");
    expectDenied(await tryWrite(page, x + "/purpose", null), "deleted by its creator, to write it again");
    expectDenied(await tryWrite(s.page, x + "/purpose", "research"), "changed by a stranger");
    expectDenied(await tryWrite(s.page, x + "/purpose", null), "deleted by a stranger");
    expect(await dbReadAsOwner(x + "/purpose"), "the first value stands").toBe("teaching");

    /* The other value is just as valid, and just as final. */
    const r = baseOf(uniq("purp-r-"));
    expect(await tryWrite(page, r + "/creatorUid", creatorUid)).toBe("ALLOWED");
    expect(await tryWrite(page, r + "/purpose", "research"),
      "\"research\" may be written explicitly").toBe("ALLOWED");
    expectDenied(await tryWrite(page, r + "/purpose", "teaching"),
      "a session declared research is turned into a teaching one");
    expect(await dbReadAsOwner(r + "/purpose")).toBe("research");

    /* ── Y: once the session has its password, creation is over ────────────
       This is what makes a session that was created WITHOUT a purpose — every
       research session, and every session from before the field — impossible
       to turn into a teaching one later. Session X is the allow leg: same
       user, same payload, no password yet. */
    const y = baseOf(uniq("purp-y-"));
    expect(await tryWrite(page, y + "/creatorUid", creatorUid)).toBe("ALLOWED");
    expect(await tryWrite(page, y + "/adminPasswordHash", HEX),
      "the creator sets the password — creation is complete").toBe("ALLOWED");
    for (const value of ["teaching", "research"]) {
      expectDenied(await tryWrite(page, y + "/purpose", value),
        `"${value}" added by the creator AFTER the session has a password`);
      expectDenied(await tryWrite(s.page, y + "/purpose", value),
        `"${value}" added by a stranger after the session has a password`);
    }
    expect(await dbReadAsOwner(y + "/purpose"), "nothing was added").toBeNull();

    /* ── NO creator: nobody's to seed ──────────────────────────────────────
       A stranger cannot leave a purpose on a code nobody has drawn yet and have
       a facilitator's creation complete around it. */
    const bare = baseOf(uniq("purp-bare-"));
    expectDenied(await tryWrite(s.page, bare + "/purpose", "teaching"),
      "seeded on a code that has no creator");
    expectDenied(await tryWrite(page, bare + "/purpose", "teaching"),
      "seeded on a code that has no creator, by another visitor");
    expect(await dbReadAsOwner(bare), "nothing was left on the unclaimed code").toBeNull();
    /* THE ALLOW LEG: the same user, the same payload, as the session's creator. */
    expect(await tryWrite(s.page, bare + "/creatorUid", s.uid)).toBe("ALLOWED");
    expect(await tryWrite(s.page, bare + "/purpose", "teaching"),
      "the same user, now the creator").toBe("ALLOWED");
    expectDenied(await tryWrite(page, bare + "/purpose", "research"),
      "and here the FIRST user is the stranger: the binding follows the claim, not the browser");

    await s.ctx.close();
  });

  test(`rules: ${tree} — a signed-in visitor who is not a member reads the purpose, and nothing a participant wrote`, async ({ page, browser }) => {
    const creatorUid = await signedInUid(page);
    const s = await stranger(browser);
    expect(s.uid).not.toBe(creatorUid);

    /* A teaching session with one participant in it (the creator's own
       browser plays the participant: what matters here is who READS). */
    const x = baseOf(uniq("purp-read-"));
    const cid = "c" + creatorUid.replace(/[^A-Za-z0-9]/g, "").slice(0, 24);
    expect(await tryWrite(page, x + "/creatorUid", creatorUid)).toBe("ALLOWED");
    expect(await tryWrite(page, x + "/purpose", "teaching")).toBe("ALLOWED");
    expect(await tryWrite(page, x + "/created", { by: "Emu Fac", at: Date.now() })).toBe("ALLOWED");
    expect(await tryWrite(page, x + "/adminPasswordHash", HEX)).toBe("ALLOWED");
    expect(await tryWrite(page, x + "/members/" + creatorUid, { at: Date.now(), role: "participant" }),
      "the participant claims membership").toBe("ALLOWED");
    expect(await tryWrite(page, x + "/clientMapping/" + cid, creatorUid)).toBe("ALLOWED");
    expect(await tryWrite(page, x + "/pool/" + cid, teachingRow()),
      "a teaching session's row, with no year and no English level").toBe("ALLOWED");

    /* The purpose: readable before joining. */
    const purpose = await tryRead(s.page, x + "/purpose");
    expect(purpose, "a signed-in non-member must be able to read the purpose: " +
      JSON.stringify(purpose)).toEqual({ ok: true, val: "teaching" });
    /* …and a session with none reads as null (research), not as a denial. */
    const none = baseOf(uniq("purp-none-"));
    expect(await tryWrite(page, none + "/creatorUid", creatorUid)).toBe("ALLOWED");
    expect(await tryRead(s.page, none + "/purpose")).toEqual({ ok: true, val: null });

    /* Nothing else that says who is in the session, or what they wrote. */
    for (const at of ["", "/pool", "/pool/" + cid, "/pool/" + cid + "/name", "/pool/" + cid + "/consent",
      "/members", "/clientMapping/" + cid, "/rooms", "/roomOf/" + creatorUid]) {
      expectReadDenied(await tryRead(s.page, x + at),
        `a non-member reads ${at || "the whole session"}`);
    }
    /* THE ALLOW LEG: the same nodes, read by the member. */
    const row = await tryRead(page, x + "/pool/" + cid);
    expect(row.ok, "the member reads their own row: " + JSON.stringify(row)).toBe(true);
    expect(row.val.name).toBe("Emu Student");
    expect((await tryRead(page, x + "/pool")).ok, "the member reads the pool").toBe(true);

    /* Reading the purpose does not make the reader a member of anything. */
    expect(await dbReadAsOwner(x + "/members/" + s.uid)).toBeNull();

    await s.ctx.close();
  });

  test(`rules: ${tree} — a row without year and English level, and a record marked "teaching", belong to a teaching session only`, async ({ page }) => {
    const uid = await signedInUid(page);
    const cid = "c" + uid.replace(/[^A-Za-z0-9]/g, "").slice(0, 24);

    const teaching = baseOf(uniq("purp-t-"));
    expect(await tryWrite(page, teaching + "/creatorUid", uid)).toBe("ALLOWED");
    expect(await tryWrite(page, teaching + "/purpose", "teaching")).toBe("ALLOWED");
    expect(await tryWrite(page, teaching + "/clientMapping/" + cid, uid)).toBe("ALLOWED");

    const research = baseOf(uniq("purp-n-"));            // no purpose: a research session
    expect(await tryWrite(page, research + "/creatorUid", uid)).toBe("ALLOWED");
    expect(await tryWrite(page, research + "/clientMapping/" + cid, uid)).toBe("ALLOWED");

    /* ── year + English level ──────────────────────────────────────────── */
    expectDenied(await tryWrite(page, research + "/pool/" + cid, teachingRow()),
      "a research session's row with no year and no English level");
    expect(await dbReadAsOwner(research + "/pool/" + cid)).toBeNull();
    /* THE ALLOW LEG, twice: the same row in a teaching session, and the full
       row in the research one. */
    expect(await tryWrite(page, teaching + "/pool/" + cid, teachingRow()),
      "the same shape in a teaching session").toBe("ALLOWED");
    const kept = await dbReadAsOwner(teaching + "/pool/" + cid);
    expect(Object.keys(kept).sort(), "and it holds nothing but what was sent")
      .toEqual(["at", "name", "university"]);
    expect(await tryWrite(page, research + "/pool/" + cid, researchRow()),
      "a research session's full row, as before").toBe("ALLOWED");

    /* Both or neither: half a pair is no shape any client writes. */
    const half = Object.assign(teachingRow(), { year: 3 });
    expectDenied(await tryWrite(page, teaching + "/pool/" + cid, half),
      "a teaching session's row with a year and no English level");
    /* A full row is still accepted in a teaching session — a shell cached from
       before the field writes one, and its participant must not be locked out
       of a course activity. The research exports leave the whole session out. */
    expect(await tryWrite(page, teaching + "/pool/" + cid, researchRow()),
      "a full row in a teaching session (a stale shell)").toBe("ALLOWED");
    /* THE PREVIOUS SHELL'S ROW, WITH ITS CONSENT ANSWERS — REFUSED SINCE v214.
       A shell from before v208 sends name, university, year, English level,
       stableId and the consent record in ONE set(), and every participant
       reads the pool, so the record told the room who had refused research.
       Phase 2 of the consent move refuses any new record in a pool row
       (tests/consent-record.test.js), and so this whole row: such a browser
       joins on its next load, which runs the current shell. The full row
       WITHOUT the record, just above, is the allow leg. */
    expectDenied(await tryWrite(page, teaching + "/pool/" + cid, researchRow(oldShellConsent())),
      "a shell from before v208: its row, research and transcript consent included");
    expect((await dbReadAsOwner(teaching + "/pool/" + cid)).consent, "the refused record did not land").toBeUndefined();
    expect(await tryWrite(page, teaching + "/pool/" + cid, teachingRow()),
      "and the minimal row again").toBe("ALLOWED");
    const replaced = await dbReadAsOwner(teaching + "/pool/" + cid);
    expect(Object.keys(replaced).sort()).toEqual(["at", "name", "university"]);

    /* ── the consent record, at its own node ────────────────────────────── */
    const tRec = consentPathOf(teaching, cid), rRec = consentPathOf(research, cid);
    expectDenied(await tryWrite(page, rRec, teachingConsent()),
      "a record marked purpose: \"teaching\" in a session that is not one");
    expectDenied(await tryWrite(page, tRec, Object.assign(teachingConsent(), { research: true })),
      "a teaching record that carries research consent");
    expectDenied(await tryWrite(page, tRec, Object.assign(teachingConsent(), { transcript: true })),
      "a teaching record that carries transcript consent");
    expectDenied(await tryWrite(page, tRec, Object.assign(teachingConsent(), { purpose: "research" })),
      "a record whose purpose is anything but \"teaching\"");
    /* …and none of them, nor a good one, in a pool row any more. */
    expectDenied(await tryWrite(page, teaching + "/pool/" + cid, teachingRow(teachingConsent())),
      "the teaching record inside a pool row");
    expectDenied(await tryWrite(page, research + "/pool/" + cid + "/consent", researchConsent()),
      "the research record, on a pool row's consent node alone");
    /* THE ALLOW LEGS: the teaching record in the teaching session, and the
       research record — no purpose — in the research one. */
    expect(await tryWrite(page, tRec, teachingConsent()),
      "the teaching record, in a teaching session").toBe("ALLOWED");
    expect((await dbReadAsOwner(tRec)).purpose).toBe("teaching");
    expect(await tryWrite(page, rRec, researchConsent()),
      "the research record, in a research session").toBe("ALLOWED");
    expect((await dbReadAsOwner(rRec)).purpose).toBeUndefined();
  });
}

for (const [tree, baseOf] of TREES) {
  test(`rules: ${tree} — no e-mail roster entry can be written for a teaching session, by anybody`, async ({ page, browser }) => {
    const creatorUid = await signedInUid(page);
    const s = await stranger(browser);           // here: a signed-in participant
    expect(s.uid).not.toBe(creatorUid);

    const teaching = baseOf(uniq("purp-rt-"));
    expect(await tryWrite(page, teaching + "/creatorUid", creatorUid)).toBe("ALLOWED");
    expect(await tryWrite(page, teaching + "/purpose", "teaching")).toBe("ALLOWED");
    const research = baseOf(uniq("purp-rr-"));   // no purpose: a research session
    expect(await tryWrite(page, research + "/creatorUid", creatorUid)).toBe("ALLOWED");

    /* The previous shell's writeRoster(), from a participant who ticked the
       research box it showed them — and the session's creator, who may write
       any entry of a research session's roster. */
    expectDenied(await tryWrite(s.page, "rosters/" + teaching + "/" + s.uid, rosterEntry()),
      "a participant writes their own roster entry in a teaching session");
    expectDenied(await tryWrite(s.page, "rosters/" + teaching + "/" + s.uid + "/email", "student@example.test"),
      "the same, one field at a time");
    expectDenied(await tryWrite(page, "rosters/" + teaching + "/" + s.uid, rosterEntry()),
      "the session's creator writes a roster entry in a teaching session");
    expectDenied(await tryWrite(page, "rosters/" + teaching + "/" + creatorUid, rosterEntry()),
      "the session's creator writes their own");
    expect(await dbReadAsOwner("rosters/" + teaching), "no e-mail address was stored").toBeNull();

    /* THE ALLOW LEG: the same payloads, the same two users, a research session. */
    expect(await tryWrite(s.page, "rosters/" + research + "/" + s.uid, rosterEntry()),
      "the same entry in a research session").toBe("ALLOWED");
    expect(await tryWrite(page, "rosters/" + research + "/" + creatorUid, rosterEntry()),
      "and the creator's").toBe("ALLOWED");
    expect((await dbReadAsOwner("rosters/" + research + "/" + s.uid)).email).toBe("student@example.test");

    /* An entry that is there all the same (written before the rule, or by an
       operator) can still be REMOVED by its owner: the rule refuses new
       entries, not deletions. */
    await seedAsOwner("rosters/" + teaching + "/" + s.uid, rosterEntry());
    expect(await tryWrite(s.page, "rosters/" + teaching + "/" + s.uid, null),
      "its owner deletes a roster entry of a teaching session").toBe("ALLOWED");
    expect(await dbReadAsOwner("rosters/" + teaching + "/" + s.uid)).toBeNull();

    await s.ctx.close();
  });
}

test("rules: the purpose probe is readable by anybody and holds nothing a client could put there", async ({ page, browser }) => {
  /* readSessionPurpose() reads this node when a read of a session's purpose
     is refused: under these rules it answers (so the refusal is a real
     failure, retried and then reported); under rules from before the purpose
     it is refused as well (so the session is a research session). */
  await signedInUid(page);
  const s = await stranger(browser);
  for (const who of [page, s.page]) {
    expect(await tryRead(who, "purposeProbe")).toEqual({ ok: true, val: null });
    expectDenied(await tryWrite(who, "purposeProbe", true), "a client writes the probe");
    expectDenied(await tryWrite(who, "purposeProbe/x", "y"), "a client writes under the probe");
  }
  expect(await dbReadAsOwner("purposeProbe")).toBeNull();
  /* The read it stands beside is still closed to a visitor: nothing else at
     the root became readable with it. */
  expectReadDenied(await tryRead(s.page, "sessions"), "a visitor reads the sessions tree");
  expectReadDenied(await tryRead(s.page, "rosters"), "a visitor reads the rosters tree");
  /* And the product's own read of a purpose it IS allowed to read resolves
     to the stored value, without touching the probe's fallback. */
  const code = uniq("purp-probe-");
  const uid = await page.evaluate(() => firebase.auth().currentUser.uid);
  expect(await tryWrite(page, "sessions/" + code + "/creatorUid", uid)).toBe("ALLOWED");
  expect(await tryWrite(page, "sessions/" + code + "/purpose", "teaching")).toBe("ALLOWED");
  expect(await s.page.evaluate((c) => { dbInit(); return readSessionPurpose(c, 2); }, code)).toBe("teaching");
  expect(await s.page.evaluate((c) => { dbInit(); return readSessionPurpose(c, 2); }, uniq("purp-none-"))).toBeNull();
  await s.ctx.close();
});

/* ── The product's own writes: run, not modelled ───────────────────────────
   If the rules were wrong for what the client really sends — the purpose
   chained after the batch, the row with three fields fewer — this is where it
   would show: no facilitator could create a course activity, or no student
   could join one. */
async function createThroughTheForm(page, purpose) {
  await page.goto("/");
  await page.locator("#splash-go-create").click();
  await page.locator("#splash-create-name").fill("Emu Purpose Fac");
  await page.locator("#splash-create-label").fill("purpose " + purpose);
  await page.locator("#splash-create-pass").fill("emu-purpose-pw-long");
  if (purpose === "teaching") await page.locator("#splash-create-purpose").selectOption("teaching");
  await page.locator("#splash-create-submit").click();
  const codeNode = page.locator("#splash-shown-code");
  await expect(codeNode, "the session must be created — a refused write stops here, with " +
    "\"Could not create the session\"").toHaveText(/^[A-Z0-9]{3}-[A-Z0-9]{3}$/i, { timeout: 20_000 });
  const code = (await codeNode.textContent()).trim();
  const base = await page.evaluate((c) => oPath(sanitizeCode(c)), code);
  return { code, base };
}

test("the REAL create form: \"Course activity\" writes the purpose, and a research workshop writes none", async ({ page }) => {
  page.on("dialog", d => { try { d.accept(); } catch (_) {} });
  const teaching = await createThroughTheForm(page, "teaching");
  const creatorUid = await page.evaluate(() => firebase.auth().currentUser.uid);
  const node = await dbReadAsOwner(teaching.base);
  expect(node.creatorUid, "the creator claim").toBe(creatorUid);
  expect(node.purpose, "the purpose the facilitator chose").toBe("teaching");
  expect(typeof node.adminPasswordHash, "creation ran to its last write").toBe("string");
  /* Created, so closed: the creator cannot change it afterwards. */
  expectDenied(await tryWrite(page, teaching.base + "/purpose", "research"),
    "the creator changes the purpose of the session they have just created");
  expectDenied(await tryWrite(page, teaching.base + "/purpose", null),
    "the creator deletes the purpose of the session they have just created");
  expect(await dbReadAsOwner(teaching.base + "/purpose")).toBe("teaching");

  /* The default is a research workshop, and it is the session it always was:
     no `purpose` at all. */
  const research = await createThroughTheForm(page, "research");
  const rnode = await dbReadAsOwner(research.base);
  expect(typeof rnode.adminPasswordHash).toBe("string");
  expect(rnode.purpose, "a research workshop writes no purpose").toBeUndefined();
  expectDenied(await tryWrite(page, research.base + "/purpose", "teaching"),
    "a research session is turned into a teaching one after it was created");
  expect(await dbReadAsOwner(research.base + "/purpose")).toBeNull();
});

test("a REAL join of a teaching session, with nothing ticked: the row has no year, no English level and no linkage id", async ({ page, browser }) => {
  page.on("dialog", d => { try { d.accept(); } catch (_) {} });
  const { code, base } = await createThroughTheForm(page, "teaching");
  const creatorUid = await page.evaluate(() => firebase.auth().currentUser.uid);

  /* A fresh CONTEXT: a second page in the facilitator's would be the
     facilitator again (CLAUDE.md, "a second PAGE is not a second USER"). */
  const ctx = await browser.newContext();
  const tab = await ctx.newPage();
  await useEmulator(tab);
  tab.on("dialog", d => { try { d.accept(); } catch (_) {} });
  await tab.goto("/");
  await tab.locator("#splash-code").fill(code);
  await tab.locator("#splash-enter").click();
  await expect(tab.locator("#name-input")).toBeVisible({ timeout: 15_000 });

  /* The lobby knows the purpose before anybody has joined: this is the
     non-member read, made by the product. */
  await expect(tab.locator("#teaching-notice")).toBeVisible({ timeout: 15_000 });
  await expect(tab.locator("#consent-workshop")).toBeHidden();
  await expect(tab.locator("#consent-research")).toBeHidden();
  await expect(tab.locator("#consent-transcript")).toBeHidden();
  expect(await tab.evaluate(() => sessionPurpose)).toBe("teaching");

  await tab.locator("#name-input").fill("Emu Course Student");
  const uni = await tab.locator("#uni-input option:not([disabled])").first().getAttribute("value");
  await tab.locator("#uni-input").selectOption(uni);
  const joinBtn = tab.locator("#join-btn");
  await expect(joinBtn, "Join is enabled with nothing ticked").toBeEnabled({ timeout: 10_000 });
  await joinBtn.click();
  await expect(tab.locator("#waiting")).toBeVisible({ timeout: 15_000 });

  const uidParticipant = await tab.evaluate(() => firebase.auth().currentUser.uid);
  expect(uidParticipant, "the participant must be a DISTINCT anonymous user").not.toBe(creatorUid);

  /* The DB value first: the row landed (so the rules accept what the client
     writes for a teaching session), and it is the minimal one. */
  await expect.poll(async () => Object.keys((await dbReadAsOwner(base + "/pool")) || {}).length,
    { message: "the participant's row must land under the real rules", timeout: 15_000 }).toBe(1);
  const pool = await dbReadAsOwner(base + "/pool");
  const row = pool[Object.keys(pool)[0]];
  expect(row.name).toBe("Emu Course Student");
  expect(row.university).toBe(uni);
  for (const field of ["year", "english", "stableId"]) {
    expect(row[field], field + " was written to a teaching session's row").toBeUndefined();
  }
  expect(row.consent, "the consent record is not in the peer-readable pool row").toBeUndefined();
  const cid = Object.keys(pool)[0];
  await expect.poll(() => dbReadAsOwner(consentPathOf(base, cid)),
    { message: "the teaching record must land at its own node", timeout: 15_000 }).not.toBeNull();
  const record = await dbReadAsOwner(consentPathOf(base, cid));
  expect(record).toMatchObject({
    purpose: "teaching", workshop: false, research: false, transcript: false, verification: true
  });
  expect(record.version).toBe(await tab.evaluate(() => TEACHING_NOTICE_VERSION));
  /* No e-mail roster entry, for anybody. */
  expect(await dbReadAsOwner("rosters/" + base)).toBeNull();

  await ctx.close();
});
