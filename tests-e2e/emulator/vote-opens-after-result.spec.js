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
 *
 * And the two things that redraw could spoil: the student who opened the result
 * can read it before the news of the vote covers it, and a student who enters a
 * room where results are already open is told of no "new" vote.
 */

// @ts-check
const { test, expect, useEmulator, dbReadAsOwner } = require("./fixtures.js");

async function confirmIfAsked(page) {
  const ok = page.locator("#canamed-modal[open] #canamed-modal-confirm");
  if (await ok.waitFor({ state: "visible", timeout: 3_000 }).then(() => true, () => false)) await ok.click();
}

/* Every text the toast shows, and when, from the page load on. */
async function recordToasts(page) {
  await page.addInitScript(() => {
    /** @type {any} */ (window).__toasts = [];
    document.addEventListener("DOMContentLoaded", () => new MutationObserver(() => {
      const t = document.getElementById("toast");
      const all = /** @type {any} */ (window).__toasts;
      if (t && t.textContent && (all[all.length - 1] || {}).text !== t.textContent) all.push({ text: t.textContent, at: performance.now() });
    }).observe(document.body, { childList: true, subtree: true, characterData: true }));
  });
}
const toastsOf = (page) => page.evaluate(() => /** @type {any} */ (window).__toasts);
const NEWS = /new team decision/i;
const TREATMENT_NEWS = /new team decision.*first treatment/i;

async function fillJoinForm(page, code, name, university) {
  await page.goto("/");
  await page.locator("#splash-code").fill(code);
  await page.locator("#splash-enter").click();
  await expect(page.locator("#name-input")).toBeVisible({ timeout: 15_000 });
  await page.locator("#name-input").fill(name);
  await page.locator("#consent-workshop").check();
  await page.locator("#uni-input").selectOption(university);
  await expect(page.locator("#join-btn")).toBeEnabled({ timeout: 10_000 });
  await page.locator("#join-btn").click();
}

async function student(browser, code, name, university) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await useEmulator(page);
  await recordToasts(page);
  await fillJoinForm(page, code, name, university);
  await expect(page.locator("#waiting")).toBeVisible({ timeout: 15_000 });
  return { ctx, page, uid: await page.evaluate(() => firebase.auth().currentUser.uid) };
}

async function advance(page) {
  await page.locator("#advance-all-btn").click();
  await confirmIfAsked(page);
}

/* A session with Ken's case alone and two students in one room, at his case. */
async function kensRoom(page, browser, label) {
  await page.goto("/");
  await page.locator("#splash-go-create").click();
  await page.evaluate(() => window.CanamedLoader.ensureCaseContent());
  await expect(page.locator('#splash-section-add option[value="ken-pbl"]')).toHaveCount(1, { timeout: 15_000 });
  await page.evaluate(() => { splashSectionPick.length = 0; renderSectionPick(); });
  await page.selectOption("#splash-section-add", "ken-pbl");
  await page.locator("#splash-section-add-btn").click();
  await page.locator("#splash-create-name").fill("Emu Fac");
  await page.locator("#splash-create-label").fill(label);
  await page.locator("#splash-create-pass").fill("emu-pw-long-enough");
  await page.locator("#splash-create-submit").click();
  const codeNode = page.locator("#splash-shown-code");
  await expect(codeNode).toHaveText(/^[A-Z0-9]{3}-[A-Z0-9]{3}$/i, { timeout: 20_000 });
  const code = ((await codeNode.textContent()) || "").trim();
  await page.locator("#splash-go-admin").click();
  await expect(page.locator("#admin-prestart")).toBeVisible({ timeout: 15_000 });
  const one = await student(browser, code, "One", "Caen");
  const two = await student(browser, code, "Two", "Nagoya");
  expect(one.uid, "two participants, two accounts").not.toBe(two.uid);
  await expect(page.locator("#prestart-count")).toContainText("2", { timeout: 15_000 });
  await page.locator("#roomcount-input").selectOption("1");
  await page.locator("#start-session-btn").click();
  await confirmIfAsked(page);
  for (const s of [one, two]) await expect(s.page.locator("#app")).toBeVisible({ timeout: 20_000 });
  await advance(page);
  for (const s of [one, two]) await expect(s.page.locator("#modA-vignette-text")).toContainText("Ken Morel", { timeout: 20_000 });
  return { code, one, two, room: "sessions/" + code.toLowerCase() + "/rooms/Room 1" };
}

const openedIn = async (room) => Object.keys((await dbReadAsOwner(room + "/sections/1/revealed")) || {}).sort();

test("Ken's treatment vote opens when the test result is opened", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const { one, two, room } = await kensRoom(page, browser, "vote opens after result");
  const students = [one.page, two.page];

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
  await expect.poll(() => openedIn(room), { timeout: 10_000 }).toEqual(["labs:4"]);
  // Nothing else happens in the room from here on.
  await expect(card(one.page, "dec_ken_treatment"), "open for the student who opened the result").toHaveCount(1, { timeout: 10_000 });
  await expect(card(two.page, "dec_ken_treatment"), "open for a teammate").toHaveCount(1, { timeout: 10_000 });
  await expect.poll(async () => (await toastsOf(two.page)).some((t) => TREATMENT_NEWS.test(t.text)), { message: "the teammate is told" }).toBe(true);
  // One toast on the page: the student who opened the result reads it first.
  const news = async () => (await toastsOf(one.page)).find((t) => TREATMENT_NEWS.test(t.text));
  await expect.poll(async () => !!(await news()), { timeout: 15_000, message: "and so is the student who opened it" }).toBe(true);
  const result = (await toastsOf(one.page)).find((t) => t.text.includes("Gastroscopy with biopsies"));
  expect(result, "the result was shown").toBeTruthy();
  expect((await news()).at - result.at, "for its 8 seconds").toBeGreaterThan(7_500);

  // And the group can go on to its prescription.
  for (const s of students) await expect(s.locator("#rcol-tab-answers"), "one vote is still open").toBeHidden();
  await voteAndLock("dec_ken_treatment", 1);
  for (const s of students) await expect(s.locator("#rcol-tab-answers")).toBeVisible({ timeout: 10_000 });
  await one.ctx.close();
  await two.ctx.close();
});

test("a student who enters a room with open results is told of no new vote", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const { code, one, two, room } = await kensRoom(page, browser, "no old vote announced");
  // What the default case's management vote waits for, met by Ken's room.
  await one.page.evaluate(() => { window.reveal("history:0"); window.reveal("exam:0"); });
  await expect.poll(() => openedIn(room), { timeout: 10_000 }).toEqual(["exam:0", "history:0"]);
  await one.page.evaluate(() => refHypotheses.push({ text: "gastritis", by: myName, cid: clientId, at: Date.now() }));
  await expect.poll(async () => Object.keys((await dbReadAsOwner(room + "/sections/1/hypotheses")) || {}).length, { timeout: 10_000 }).toBe(1);
  await advance(page);   // the wrap-up: no picked section applies there
  await expect.poll(() => dbReadAsOwner(room + "/stage"), { timeout: 10_000 }).toBeGreaterThan(1);

  await fillJoinForm(two.page, code, "Two", "Nagoya");
  await expect(two.page.locator("#app")).toBeVisible({ timeout: 20_000 });
  await two.page.waitForFunction(() => Object.keys(revealed).length === 2 || Object.keys(slotState(1).revealed || {}).length === 2, null, { timeout: 15_000 });
  await two.page.waitForTimeout(2_000);   // the time for a late toast
  expect((await toastsOf(two.page)).filter((t) => NEWS.test(t.text))).toEqual([]);
  await one.ctx.close();
  await two.ctx.close();
});
