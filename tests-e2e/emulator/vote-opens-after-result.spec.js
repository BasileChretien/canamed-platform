/* tests-e2e/emulator/vote-opens-after-result.spec.js
 *
 * A vote that waits for a RESULT opens when the result is opened, for the
 * student who opened it and for a teammate. Until shell v231 the listener on
 * the opened results did not redraw the votes: the treatment vote of "Ken's
 * stomach pain" stayed locked until something else happened in the room, and
 * the answer boxes, which open once both votes are locked in, stayed shut too.
 *
 * It needs the real SDK: LOCAL mode calls every listener at each change, so it
 * draws the vote anyway (tests-e2e/ken-session.spec.js was green on the fault).
 * The database is asserted before the screen.
 */

// @ts-check
const { test, expect, useEmulator, dbReadAsOwner } = require("./fixtures.js");

async function confirmIfAsked(page) {
  const ok = page.locator("#canamed-modal[open] #canamed-modal-confirm");
  if (await ok.waitFor({ state: "visible", timeout: 3_000 }).then(() => true, () => false)) await ok.click();
}

async function joinWaitingRoom(browser, code, name, university) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await useEmulator(page);
  await page.goto("/");
  await page.locator("#splash-code").fill(code);
  await page.locator("#splash-enter").click();
  await expect(page.locator("#name-input")).toBeVisible({ timeout: 15_000 });
  await page.locator("#name-input").fill(name);
  await page.locator("#consent-workshop").check();
  await page.locator("#uni-input").selectOption(university);
  await expect(page.locator("#join-btn")).toBeEnabled({ timeout: 10_000 });
  await page.locator("#join-btn").click();
  await expect(page.locator("#waiting")).toBeVisible({ timeout: 15_000 });
  return { ctx, page, uid: await page.evaluate(() => firebase.auth().currentUser.uid) };
}

test("Ken's treatment vote opens when the test result is opened", async ({ page, browser }) => {
  test.setTimeout(120_000);
  await page.goto("/");
  await page.locator("#splash-go-create").click();
  await page.evaluate(() => window.CanamedLoader.ensureCaseContent());
  await expect(page.locator('#splash-section-add option[value="ken-pbl"]')).toHaveCount(1, { timeout: 15_000 });
  await page.evaluate(() => { splashSectionPick.length = 0; renderSectionPick(); });
  await page.selectOption("#splash-section-add", "ken-pbl");
  await page.locator("#splash-section-add-btn").click();
  await page.locator("#splash-create-name").fill("Emu Fac");
  await page.locator("#splash-create-label").fill("vote opens after result");
  await page.locator("#splash-create-pass").fill("emu-pw-long-enough");
  await page.locator("#splash-create-submit").click();
  const codeNode = page.locator("#splash-shown-code");
  await expect(codeNode).toHaveText(/^[A-Z0-9]{3}-[A-Z0-9]{3}$/i, { timeout: 20_000 });
  const code = ((await codeNode.textContent()) || "").trim();
  await page.locator("#splash-go-admin").click();
  await expect(page.locator("#admin-prestart")).toBeVisible({ timeout: 15_000 });

  const one = await joinWaitingRoom(browser, code, "One", "Caen");
  const two = await joinWaitingRoom(browser, code, "Two", "Nagoya");
  expect(one.uid, "two participants, two accounts").not.toBe(two.uid);
  await expect(page.locator("#prestart-count")).toContainText("2", { timeout: 15_000 });
  await page.locator("#roomcount-input").selectOption("1");
  await page.locator("#start-session-btn").click();
  await confirmIfAsked(page);
  const students = [one.page, two.page];
  for (const s of students) await expect(s.locator("#app")).toBeVisible({ timeout: 20_000 });
  await page.locator("#advance-all-btn").click();
  await confirmIfAsked(page);
  for (const s of students) await expect(s.locator("#modA-vignette-text")).toContainText("Ken Morel", { timeout: 20_000 });

  const room = "sessions/" + code.toLowerCase() + "/rooms/Room 1";
  const card = (s, id) => s.locator(`[data-dec-lock$="${id}"]`);
  const voteAndLock = async (id, choice) => {
    for (const s of students) {
      await s.locator(`.dec-opt[data-dec$="${id}"][data-opt="${choice}"]`).evaluate((b) => b.click());
      await expect(s.locator(`.dec-opt[data-dec$="${id}"][data-opt="${choice}"]`)).toHaveAttribute("aria-pressed", "true", { timeout: 10_000 });
    }
    await expect(card(one.page, id)).toBeEnabled({ timeout: 10_000 });
    await card(one.page, id).evaluate((b) => b.click());
    await expect.poll(async () => {
      const votes = (await dbReadAsOwner(room + "/votes")) || {};
      const key = Object.keys(votes).find((k) => k.endsWith(id));
      return key && votes[key].committed && votes[key].committed.choice;
    }, { timeout: 10_000 }).toBe(choice);
  };

  await voteAndLock("dec_ken_test", 0);
  for (const s of students) {
    await expect(s.locator("#decisions-A")).toContainText("Locked in", { timeout: 10_000 });
    await expect(card(s, "dec_ken_treatment"), "a chosen test is not yet a result").toHaveCount(0);
  }

  await one.page.evaluate(() => window.reveal("labs:4"));
  await expect.poll(async () => Object.keys((await dbReadAsOwner(room + "/sections/1/revealed")) || {}), { timeout: 10_000 }).toEqual(["labs:4"]);
  // Nothing else happens in the room from here on.
  await expect(card(one.page, "dec_ken_treatment"), "open for the student who opened the result").toHaveCount(1, { timeout: 10_000 });
  await expect(card(two.page, "dec_ken_treatment"), "open for a teammate").toHaveCount(1, { timeout: 10_000 });

  // And the group can go on to its prescription.
  for (const s of students) await expect(s.locator("#rcol-tab-answers"), "one vote is still open").toBeHidden();
  await voteAndLock("dec_ken_treatment", 1);
  for (const s of students) await expect(s.locator("#rcol-tab-answers")).toBeVisible({ timeout: 10_000 });
  await one.ctx.close();
  await two.ctx.close();
});
