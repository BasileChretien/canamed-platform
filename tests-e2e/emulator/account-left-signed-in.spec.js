/* tests-e2e/emulator/account-left-signed-in.spec.js
 *
 * A student signs in on a shared computer and walks away. An account's lasting
 * identifier is its uid, so the next student's votes, answers and waiting-list
 * row were written as the account's. Join now asks "Is this you?" when the name
 * is not the account's, and "No" signs it out before anything is written.
 *
 * Why this needs the emulator: signing out, and the anonymous sign-in after it,
 * are the SDK's. The LOCAL spec (is-this-you.spec.js) can only stub them.
 *
 * Conventions (CLAUDE.md): the DATABASE is read with dbReadAsOwner() before the
 * page; the refusal (nobody joined) sits beside the join that goes through.
 */

// @ts-check
const { test, expect, dbReadAsOwner } = require("./fixtures.js");

const uidOf = (page) => page.evaluate(() => (firebase.auth().currentUser || {}).uid || null);

async function signUp(page, stamp) {
  await page.goto("/");
  await expect.poll(() => uidOf(page), { timeout: 20_000 }).not.toBeNull();
  await page.evaluate((s) =>
    firebase.auth().createUserWithEmailAndPassword("left-" + s + "@example.test", "Emu-" + s + "-Aa1!"), stamp);
  await expect(page.locator("#splash-view-profile-setup")).toBeVisible({ timeout: 20_000 });
  await page.locator("#splash-prof-name").fill("Zebulon Owner");
  await page.locator("#splash-prof-uni").selectOption("Caen");
  await page.locator("#splash-prof-year").selectOption("3");
  await page.locator("#splash-prof-english").selectOption("C1");
  await page.locator("#splash-profile-setup-submit").click();
  await expect(page.locator("#splash-view-enter")).toBeVisible({ timeout: 20_000 });
  return /** @type {string} */ (await uidOf(page));
}

const rowsOf = async (code) => Object.values((await dbReadAsOwner(`sessions/${code}/pool`)) || {});

test("an account left signed in: the next student is not joined under it", async ({ page }) => {
  const stamp = Date.now().toString(36) + Math.floor(Math.random() * 1e4);
  const code = "left-" + stamp;
  const said = [];
  let signOut = false;
  page.on("dialog", (d) => { said.push(d.message()); (signOut ? d.accept() : d.dismiss()).catch(() => {}); });

  const owner = await signUp(page, stamp);
  await page.evaluate((c) => db.ref("sessions/" + c + "/created").set({ at: firebase.database.ServerValue.TIMESTAMP, by: "E2E" }), code);
  await page.locator("#splash-code").fill(code);
  await page.locator("#splash-enter").click();
  await expect(page.locator("#name-input")).toHaveValue("Zebulon Owner", { timeout: 20_000 });
  await expect(page.locator("#english-input"), "the premise: the profile fills the form").toHaveValue("C1");

  const asked = page.locator("#canamed-modal[open]");
  const pressJoin = async () => {
    await page.locator("#join-btn").click();
    await expect(asked).toBeVisible({ timeout: 15_000 });
    await expect(page.locator("#canamed-modal-message")).toContainText("Zebulon Owner");
    await page.locator("#canamed-modal-cancel").click();
  };
  await page.locator("#name-input").fill("Beatrix");
  await page.locator("#consent-workshop").check();

  // "No", but the account is kept signed in: nobody joins.
  await pressJoin();
  await expect.poll(() => said.length).toBe(1);
  await expect(asked).toHaveCount(0);
  expect(await rowsOf(code)).toEqual([]);
  expect(await uidOf(page)).toBe(owner);

  // "No", and it is signed out. That empties what its profile had filled in, but
  // Beatrix joins with what was on her screen when she pressed Join.
  signOut = true;
  await pressJoin();
  await expect.poll(() => uidOf(page), { timeout: 20_000 }).not.toBe(owner);
  await expect(page.locator("#waiting")).toBeVisible({ timeout: 20_000 });

  await expect.poll(async () => (await rowsOf(code)).length, { timeout: 20_000 }).toBe(1);
  const [row] = await rowsOf(code);
  const uid = await uidOf(page);
  expect(uid).not.toBe(owner);
  expect(row).toMatchObject({ name: "Beatrix", university: "Caen", year: 3, english: "C1" });
  expect(row.stableId, "an identifier of their own").toMatch(/^s[0-9a-f]{16}$/);
  expect(await dbReadAsOwner(`sessions/${code}/stableIdMapping/${row.stableId}`), "held by their own sign-in").toBe(uid);
  expect(await dbReadAsOwner(`sessions/${code}/members/${owner}`), "the account is not in the session").toBeNull();
  expect(await dbReadAsOwner(`users/${owner}/history/${code}`), "nor the session in its history").toBeNull();
  expect(await page.evaluate(() => [localStorage.getItem("canamed_stable_id"), stableId])).toEqual([row.stableId, row.stableId]);
});
