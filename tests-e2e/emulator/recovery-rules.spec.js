/* tests-e2e/emulator/recovery-rules.spec.js
 *
 * D21 (hardened) — FUNCTIONAL rules test against the REAL Firebase emulator.
 *
 * This is the test that actually proves the security boundary the LOCAL-mode
 * suite cannot (LocalDB does not enforce database.rules.json). It exercises
 * the live rules end-to-end:
 *
 *   SETUP   — a facilitator creates a session through the UI. createSession
 *             writes the recovery code to the unreadable /recovery subtree
 *             (before the password hash) and surfaces it once on the created
 *             view. We capture it from #splash-recovery-code.
 *
 *   NEGATIVE — a SECOND, independently-authenticated client (a "participant"
 *              who only knows the session code, not the recovery code):
 *                a) cannot READ the recovery code back (/recovery is .read:false)
 *                b) cannot open a reset with NO code                      → denied
 *                c) cannot open a reset with a WRONG code                 → denied
 *                d) cannot overwrite adminPasswordHash directly            → denied
 *
 *   POSITIVE — the same client, presenting the CORRECT recovery code, CAN
 *              open a reset and then overwrite adminPasswordHash.
 *
 * "Opening a reset" is writing a flag at adminSecrets/<code>/reset/<own uid> —
 * a tree no client can read. Until 2026-10 the flag was written to
 * sessions/<code>/_superadminReset, where every member of the session could
 * read the code off it: tests-e2e/emulator/reset-flag-unreadable.spec.js.
 *
 * The negative writes failing with PERMISSION_DENIED is the whole point: it
 * means a participant who knows the (spoken-aloud) session code still cannot
 * hijack the admin password, because the recovery code is the gate and they
 * cannot read or guess it.
 */

// @ts-check
const { test, expect, useEmulator } = require("./fixtures.js");

async function createSessionUI(page) {
  page.on("dialog", (d) => { try { d.accept(); } catch (_) {} });
  await page.goto("/");
  await page.locator("#splash-go-create").click();
  await page.locator("#splash-create-name").fill("Recovery Emu Fac");
  await page.locator("#splash-create-label").fill("recovery-rules");
  await page.locator("#splash-create-pass").fill("emu-init-pw-long");
  await page.locator("#splash-create-submit").click();
  const codeNode = page.locator("#splash-shown-code");
  await expect(codeNode).toHaveText(/^[A-Z0-9]{3}-[A-Z0-9]{3}$/i, { timeout: 20_000 });
  const code = (await codeNode.textContent()).trim();
  // The recovery code is surfaced once on the created view.
  const recoveryNode = page.locator("#splash-recovery-code");
  await expect(recoveryNode).toBeVisible({ timeout: 10_000 });
  const recovery = (await recoveryNode.textContent()).trim();
  return { code, recovery };
}

// Wait for anonymous sign-in so SDK writes are attempted as an authed user.
async function waitForAuth(page) {
  await page.waitForFunction(() => {
    try {
      return !!(window.firebase && firebase.apps && firebase.apps.length &&
                firebase.auth && firebase.auth().currentUser);
    } catch (_) { return false; }
  }, { timeout: 20_000 });
}

// The session subtree path in the default (caen-nagoya) deployment is
// "sessions/<lowercased code>". The UI shows the code uppercased; the engine
// stores it lowercased (sanitizeCode). Match the engine here.
function sessionPath(code) {
  return "sessions/" + code.toLowerCase();
}

test("rules: a non-creator cannot reset the password without the recovery code, but CAN with it", async ({ page, browser }) => {
  // ---- SETUP: facilitator creates the session (writes recovery + hash) ----
  const { code, recovery } = await createSessionUI(page);
  expect(recovery).toMatch(/^[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}$/);

  // ---- A second, independent client (a participant who knows only the code) ----
  /* A fresh CONTEXT, not context.newPage() — the same reason the racer below
     already uses one, applied to the client this test is actually about.
     Firebase Auth persists the anonymous user PER CONTEXT, so a same-context
     page reuses the CREATOR's uid and the "attacker" is the facilitator. Then
     neither half of this test means what its title says: the denials would be
     denials against the creator, and the positive reset at the end would prove
     only that the CREATOR can recover with the code — never a non-creator,
     which is the whole point of the recovery path (a facilitator who lost the
     password, typically on another device). */
  const attackerCtx = await browser.newContext();
  const attacker = await attackerCtx.newPage();
  await useEmulator(attacker);
  attacker.on("dialog", (d) => { try { d.accept(); } catch (_) {} });
  await attacker.goto("/");
  await waitForAuth(attacker);

  const creatorUid = await page.evaluate(() => firebase.auth().currentUser.uid);
  expect(await attacker.evaluate(() => firebase.auth().currentUser.uid),
    "the attacker must be a DISTINCT anonymous user, or this test is the " +
    "creator testing itself").not.toBe(creatorUid);

  const sPath = sessionPath(code);

  // a) CANNOT read the recovery code back — /recovery is .read:false.
  const readResult = await attacker.evaluate(async (p) => {
    try {
      const snap = await firebase.database().ref(p).once("value");
      return { ok: true, val: snap.val() };
    } catch (e) { return { ok: false, err: (e && (e.code || e.message)) || "DENIED" }; }
  }, "recovery/" + sPath);
  expect(readResult.ok, "reading /recovery must be denied").toBeFalsy();

  // Helper: attempt a write from the attacker tab and report ALLOWED / error.
  const tryWrite = (path, value) => attacker.evaluate(async ({ path, value }) => {
    try {
      await firebase.database().ref(path).set(value);
      return "ALLOWED";
    } catch (e) { return (e && (e.code || e.message)) || "DENIED"; }
  }, { path, value });

  const now = Date.now();
  const attackerUid = await attacker.evaluate(() => firebase.auth().currentUser.uid);
  /* The reset flag: keyed by the writer's own uid, in the unreadable tree. */
  const flagOf = (uid) => "adminSecrets/" + code.toLowerCase() + "/reset/" + uid;

  // b) a reset flag with NO code → denied (validate requires code).
  const noCode = await tryWrite(flagOf(attackerUid), { requestedAt: now });
  expect(noCode, "a reset flag without a code must be denied").not.toBe("ALLOWED");
  expect(String(noCode)).toMatch(/PERMISSION_DENIED|denied/i);

  // c) a reset flag with a WRONG code → denied (write predicate compares
  //    the code to the unreadable /recovery/.../code).
  const wrongCode = await tryWrite(flagOf(attackerUid), { requestedAt: now, code: "wrong-wrong-wrong" });
  expect(wrongCode, "a reset flag with a wrong code must be denied").not.toBe("ALLOWED");
  expect(String(wrongCode)).toMatch(/PERMISSION_DENIED|denied/i);

  // d) Direct adminPasswordHash overwrite (no fresh reset flag) → denied.
  const directHash = await tryWrite(sPath + "/adminPasswordHash",
    "deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef");
  expect(directHash, "direct adminPasswordHash overwrite must be denied").not.toBe("ALLOWED");
  expect(String(directHash)).toMatch(/PERMISSION_DENIED|denied/i);

  // ---- POSITIVE: with the CORRECT recovery code, the chain succeeds ----
  // The reset flag is bound to its initiator's uid (R3 recovery-race fix) —
  // structurally now: it is keyed by that uid.

  // e) CORRECT code but under SOMEBODY ELSE'S uid → denied. A flag is its
  //    writer's own (R3): you can't open a reset on someone else's behalf
  //    even if you know the code.
  const forgedUid = await tryWrite(flagOf(attackerUid + "-forged"),
    { requestedAt: Date.now(), code: recovery });
  expect(forgedUid, "a reset flag under another uid must be denied").not.toBe("ALLOWED");
  expect(String(forgedUid)).toMatch(/permission_denied|denied/i);

  const goodReset = await tryWrite(flagOf(attackerUid), { requestedAt: Date.now(), code: recovery });
  expect(goodReset, "a reset flag with the correct code must be ALLOWED: " + goodReset).toBe("ALLOWED");

  // RACE GUARD (R3): while that reset is fresh, a DIFFERENT uid must NOT be able
  // to overwrite the hash — the write is bound to the reset initiator's uid,
  // closing the recovery-race takeover. Use a fresh isolated context so the
  // racer signs in as a DISTINCT anonymous uid (context.newPage reuses the uid).
  const racerCtx = await browser.newContext();
  const racer = await racerCtx.newPage();
  await useEmulator(racer);
  await racer.goto("/");
  await waitForAuth(racer);
  const racerUid = await racer.evaluate(() => firebase.auth().currentUser.uid);
  expect(racerUid).not.toBe(attackerUid);
  const raceHash = await racer.evaluate(async (p) => {
    try { await firebase.database().ref(p).set("v2$100000$cccccccccccccccc"); return "ALLOWED"; }
    catch (e) { return (e && (e.code || e.message)) || "DENIED"; }
  }, sPath + "/adminPasswordHash");
  expect(raceHash, "a non-initiator uid must NOT write the hash during the reset window").not.toBe("ALLOWED");
  expect(String(raceHash)).toMatch(/permission_denied|denied/i);
  await racerCtx.close();

  // The reset INITIATOR (attacker tab) can complete the hash overwrite.
  // (The real-hash adminSecrets path carries the byte-identical uid-bound rule;
  // its race is covered structurally + by the adminSecrets smoke tests.)
  const goodHash = await tryWrite(sPath + "/adminPasswordHash",
    "v2$100000$abcdef0123456789");
  expect(goodHash, "adminPasswordHash overwrite by the reset initiator must be ALLOWED: " + goodHash).toBe("ALLOWED");

  await attackerCtx.close();
});
