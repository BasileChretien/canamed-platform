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
 *
 * One toast for the whole page, so messages take turns (shell v232): a result
 * and the reason of a locked-in vote can be read before the next one comes.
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

/* A session with Ken's case (once, or `times`) and two students in one room, at
   the first one. */
async function kensRoom(page, browser, label, times = 1) {
  await page.goto("/");
  await page.locator("#splash-go-create").click();
  await page.evaluate(() => window.CanamedLoader.ensureCaseContent());
  await expect(page.locator('#splash-section-add option[value="ken-pbl"]')).toHaveCount(1, { timeout: 15_000 });
  await page.evaluate(() => { splashSectionPick.length = 0; renderSectionPick(); });
  for (let i = 0; i < times; i++) {
    await page.selectOption("#splash-section-add", "ken-pbl");
    await page.locator("#splash-section-add-btn").click();
  }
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

const openedIn = async (room, slot = 1) => Object.keys((await dbReadAsOwner(room + "/sections/" + slot + "/revealed")) || {}).sort();
/* The first toast of that kind on this student's page, once it has come. */
async function toastLike(s, what, timeout = 25_000) {
  const find = async () => (await toastsOf(s)).find((t) => what.test(t.text));
  await expect.poll(async () => !!(await find()), { timeout, message: "a toast like " + what }).toBe(true);
  return find();
}
/* Nothing else is shown for `ms` after that toast. */
async function staysUp(s, t, ms, what) {
  await s.waitForFunction((at) => performance.now() > at, t.at + ms);
  expect.soft((await toastsOf(s)).filter((x) => x.at > t.at && x.at < t.at + ms), what).toEqual([]);
}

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
  await one.page.waitForFunction((at) => performance.now() - at > 3_000, first.at);
  await one.page.evaluate(() => window.reveal("labs:2"));
  await expect.poll(async () => !!(await shown(/Blood count/)), { message: "a second result" }).toBe(true);
  const second = await shown(/Blood count/);
  await expect.poll(async () => !!(await shown(TREATMENT_NEWS)), { timeout: 25_000, message: "they are told of the vote too" }).toBe(true);
  await toastLike(one.page, /Opened the investigations/);   // the points too, in either order
  const all = await toastsOf(one.page);
  // On a busy machine the second result can come after the first one's 8 seconds.
  const firstUntil = Math.min(second.at, first.at + 7_500);
  expect.soft(all.filter((t) => t.at > first.at && t.at < firstUntil), "nothing covers the first result").toEqual([]);
  expect.soft(all.filter((t) => t.at > second.at && t.at < second.at + 7_500), "nor the second").toEqual([]);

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

test("a result, then the reason of a locked-in vote, can each be read", async ({ page, browser }) => {
  test.setTimeout(150_000);
  const { one, two, room } = await kensRoom(page, browser, "messages take turns");
  const LOCKED = /locked in/i;
  await one.page.evaluate(() => window.reveal("labs:4"));
  const result = await toastLike(one.page, /Gastroscopy with biopsies/, 5_000);
  await expect.poll(() => openedIn(room), { timeout: 10_000 }).toEqual(["labs:4"]);
  // The teammate locks the vote in while the first student reads the result.
  await voteAndLock([two.page, one.page], room, "dec_ken_test", 0);
  const [forTwo, forOne] = await Promise.all([toastLike(two.page, LOCKED), toastLike(one.page, LOCKED)]);
  await Promise.all([
    staysUp(one.page, result, 7_500, "the result stays readable"),
    staysUp(one.page, forOne, 7_500, "then the reason, for the one who read a result"),
    staysUp(two.page, forTwo, 7_500, "and for the teammate, although a vote has just opened")
  ]);
  for (const s of [one.page, two.page]) await toastLike(s, TREATMENT_NEWS);

  // The end of the session does not cover a result either.
  await one.page.evaluate(() => window.reveal("labs:2"));
  const last = await toastLike(one.page, /Blood count/, 5_000);
  await advance(page);
  await toastLike(one.page, /Great work today/);
  await staysUp(one.page, last, 7_500, "the last result stays readable");
  await one.ctx.close();
  await two.ctx.close();
});

test("a vote that opened while a student looked at another case is announced on return, once", async ({ page, browser }) => {
  test.setTimeout(150_000);
  const { one, two, room } = await kensRoom(page, browser, "two cases", 2);
  await advance(page);   // the second case: Ken again, with votes of its own
  const at = (s, slot) => expect(s.locator(`.dec-opt[data-dec="s${slot}_dec_ken_test"]`).first()).toBeAttached({ timeout: 20_000 });
  await at(one.page, 2);
  await at(two.page, 2);
  await voteAndLock([two.page, one.page], room, "dec_ken_test", 0);
  await expect(one.page.locator("#decisions-A"), "seen locked in, the next one still shut").toContainText("Locked in", { timeout: 10_000 });
  await expect(card(one.page, "dec_ken_treatment")).toHaveCount(0);

  await one.page.locator("#prev-btn").click();
  await at(one.page, 1);
  await two.page.evaluate(() => window.reveal("labs:4"));
  await expect.poll(() => openedIn(room, 2), { timeout: 10_000 }).toEqual(["labs:4"]);
  await toastLike(two.page, TREATMENT_NEWS);
  expect((await toastsOf(one.page)).filter((t) => NEWS.test(t.text)), "not while they look at the first case").toEqual([]);

  const news = async () => (await toastsOf(one.page)).filter((t) => NEWS.test(t.text)).length;
  await one.page.locator("#next-btn").click();
  await at(one.page, 2);
  await expect(card(one.page, "dec_ken_treatment")).toHaveCount(1, { timeout: 10_000 });
  await expect.poll(news, { timeout: 20_000, message: "announced on return" }).toBe(1);
  // There and back again: the vote is no longer new.
  await one.page.locator("#prev-btn").click();
  await at(one.page, 1);
  await one.page.locator("#next-btn").click();
  await at(one.page, 2);
  await expect(one.page.locator("#rcol-tab-decisions")).toBeVisible();
  await one.page.waitForTimeout(2_000);   // the time for a late toast
  expect(await news(), "once").toBe(1);
  await one.ctx.close();
  await two.ctx.close();
});

test("votes locked in the first case are not announced again to a student who goes back to it", async ({ page, browser }) => {
  test.setTimeout(150_000);
  const { code, one, two, room } = await kensRoom(page, browser, "old votes stay quiet", 2);
  const LOCKED = /locked in/i;
  const at = (s, slot) => expect(s.locator(`.dec-opt[data-dec="s${slot}_dec_ken_test"]`).first()).toBeAttached({ timeout: 20_000 });
  await voteAndLock([one.page, two.page], room, "s1_dec_ken_test", 0);
  await advance(page);
  await at(one.page, 2);

  await fillJoinForm(two.page, code, "Two", "Nagoya");
  await at(two.page, 2);
  await two.page.locator("#prev-btn").click();
  await at(two.page, 1);
  await expect(two.page.locator("#decisions-A")).toContainText("Locked in", { timeout: 10_000 });
  // Any ballot in the room, here in the second case, draws the votes again.
  await one.page.locator('.dec-opt[data-dec="s2_dec_ken_test"][data-opt="0"]').evaluate((b) => b.click());
  await two.page.waitForFunction(() => Object.keys((roomVotes.s2_dec_ken_test || {}).ballots || {}).length === 1, null, { timeout: 15_000 });
  await two.page.waitForTimeout(1_000);
  expect((await toastsOf(two.page)).filter((t) => LOCKED.test(t.text)), "an old vote is not news").toEqual([]);

  // A vote locked in now still is.
  await two.page.locator("#next-btn").click();
  await at(two.page, 2);
  await voteAndLock([two.page, one.page], room, "s2_dec_ken_test", 0);
  await toastLike(two.page, LOCKED);
  await one.ctx.close();
  await two.ctx.close();
});
