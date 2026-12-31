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
  for (const s of [one, two]) await expect(s.page.locator("#rcol-tab-decisions"), "the votes can be reached").toBeVisible({ timeout: 10_000 });
  return { code, one, two, room: "sessions/" + code.toLowerCase() + "/rooms/Room 1" };
}

const openedIn = async (room) => Object.keys((await dbReadAsOwner(room + "/sections/1/revealed")) || {}).sort();

const card = (s, id) => s.locator(`[data-dec-lock$="${id}"]`);
/* Both students choose, the first one locks the choice in. */
async function voteAndLock(students, room, id, choice) {
  for (const s of students) {
    await s.locator(`.dec-opt[data-dec$="${id}"][data-opt="${choice}"]`).evaluate((b) => b.click());
    await expect(s.locator(`.dec-opt[data-dec$="${id}"][data-opt="${choice}"]`)).toHaveAttribute("aria-pressed", "true", { timeout: 10_000 });
  }
  await expect(card(students[0], id)).toBeEnabled({ timeout: 10_000 });
  await card(students[0], id).evaluate((b) => b.click());
  await expect.poll(async () => {
    const votes = (await dbReadAsOwner(room + "/votes")) || {};
    const key = Object.keys(votes).find((k) => k.endsWith(id));
    return key && votes[key].committed && votes[key].committed.choice;
  }, { timeout: 10_000 }).toBe(choice);
}

test("Ken's treatment vote opens when the test result is opened", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const { one, two, room } = await kensRoom(page, browser, "vote opens after result");
  const students = [one.page, two.page];

  await voteAndLock(students, room, "dec_ken_test", 0);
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
  /* One toast on the page. The student who opened a result reads it for its 8
     seconds: points and news wait, also when a second result is opened. */
  const shown = async (what) => (await toastsOf(one.page)).find((t) => what.test(t.text));
  const first = await shown(/Gastroscopy with biopsies/);
  expect(first, "the result was shown").toBeTruthy();
  await one.page.waitForFunction((at) => performance.now() - at > 5_000, first.at);
  await one.page.evaluate(() => window.reveal("labs:2"));
  await expect.poll(async () => !!(await shown(/Blood count/)), { message: "a second result" }).toBe(true);
  const second = await shown(/Blood count/);
  await expect.poll(async () => !!(await shown(TREATMENT_NEWS)), { timeout: 25_000, message: "they are told of the vote too" }).toBe(true);
  const all = await toastsOf(one.page);
  expect.soft(all.filter((t) => t.at > first.at && t.at < second.at), "nothing covers the first result").toEqual([]);
  expect.soft(all.filter((t) => t.at > second.at && t.at < second.at + 7_500), "nor the second").toEqual([]);
  expect.soft(all.some((t) => t.at > second.at && /Opened the investigations/.test(t.text)), "the points come after").toBe(true);

  // And the group can go on to its prescription.
  for (const s of students) await expect(s.locator("#rcol-tab-answers"), "one vote is still open").toBeHidden();
  await voteAndLock(students, room, "dec_ken_treatment", 1);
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

test("a student who comes back during Ken's case is told of no new vote", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const { code, one, two, room } = await kensRoom(page, browser, "back during the case");
  await voteAndLock([one.page, two.page], room, "dec_ken_test", 0);
  await one.page.evaluate(() => window.reveal("labs:4"));
  await expect.poll(() => openedIn(room), { timeout: 10_000 }).toEqual(["labs:4"]);

  await fillJoinForm(two.page, code, "Two", "Nagoya");
  await expect(two.page.locator("#modA-vignette-text")).toContainText("Ken Morel", { timeout: 20_000 });
  await expect(card(two.page, "dec_ken_treatment"), "the second vote is open").toHaveCount(1, { timeout: 10_000 });
  await expect(two.page.locator("#decisions-A"), "the first is locked in").toContainText("Locked in");
  await expect(two.page.locator("#rcol-tab-decisions"), "and the votes can be reached").toBeVisible();
  await two.page.waitForTimeout(2_000);   // the time for a late toast
  expect((await toastsOf(two.page)).filter((t) => NEWS.test(t.text))).toEqual([]);
  await one.ctx.close();
  await two.ctx.close();
});
