/* tests-e2e/ken-session.spec.js
 *
 * "Ken's stomach pain" (ken-seed.js), played in a REAL LOCAL-mode room: a
 * facilitator picks Ken's case, then the back-pain case after it; a student
 * joins and works through it. Chromium + the three mobile projects.
 *
 * What a green run proves, in order:
 *   1. the picker offers Ken as one case with one part;
 *   2. the student meets Ken alone, and an answer he gives comes from his facts;
 *   3. the Guidelines panel shows four countries, fits the screen without
 *      sideways scrolling, and the default case's panels are gone;
 *   4. the treatment vote stays shut until a test is chosen AND a result that
 *      shows the infection is read (a normal blood count is not one),
 *      and a country's treatment is accepted as a safe answer;
 *   5. the two answer boxes open once both votes are locked, with no hypothesis
 *      written; they ask about Ken, and a prescription line is saved
 *      under the database key it has always used;
 *   6. moving on to the back-pain case puts its own panels and questions back.
 */
// @ts-check
const { test, expect } = require("./fixtures.js");

async function tap(locator) {
  await locator.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
  await locator.click();
}

async function createSession(page, picks = ["ken-pbl", "chronic-pain-pbl"]) {
  await page.goto("/");
  await page.locator("#splash-go-create").click();
  await page.evaluate(() => window.CanamedLoader.ensureCaseContent());
  await page.waitForFunction(() => {
    const s = document.getElementById("splash-section-add");
    return !!(s && s.options.length > 0);
  });
  const offered = await page.locator("#splash-section-add option")
    .evaluateAll((els) => els.map((e) => e.value).filter((v) => v.startsWith("ken")));
  expect(offered).toEqual(["ken-pbl"]);
  await page.evaluate(() => { splashSectionPick.length = 0; renderSectionPick(); });
  for (const id of picks) {
    await page.selectOption("#splash-section-add", id);
    await page.locator("#splash-section-add-btn").click();
  }
  await expect(page.locator("#splash-section-list .splash-section-row")).toHaveCount(2);
  await page.locator("#splash-create-name").fill("Ken Tutor");
  await page.locator("#splash-create-pass").fill("ken-pw-long-enough");
  await page.locator("#splash-create-submit").click();
  const codeNode = page.locator("#splash-shown-code");
  await expect(codeNode).toHaveText(/^[A-Z0-9]{3}-[A-Z0-9]{3}$/i, { timeout: 10_000 });
  const code = (await codeNode.textContent()).trim();
  await page.locator("#splash-go-admin").click();
  await expect(page.locator("#admin-app")).toBeVisible();
  return code;
}

async function joinAsStudent(context, code) {
  const tab = await context.newPage();
  tab.on("dialog", (d) => { try { d.accept(); } catch (_) {} });
  await tab.addInitScript(() => {
    for (const name of ["CANAMED_FIREBASE", "CANAMED_RECAPTCHA_SITE_KEY"]) {
      Object.defineProperty(window, name, { get: () => null, set: () => {}, configurable: true, enumerable: true });
    }
    try {
      // First load only, so that a reload finds the session again.
      if (!sessionStorage.getItem("ken_loaded")) {
        ["canamed_session", "canamed_resume", "canamed_name"].forEach((k) => localStorage.removeItem(k));
        sessionStorage.setItem("ken_loaded", "1");
      }
      ["canamed_tour_done", "canamed_tour_admin_done", "canamed_tour_student_done", "canamed_tour_student_moda_done"]
        .forEach((k) => localStorage.setItem(k, "v1"));
      localStorage.setItem("canamedModALLMConsent", "1");
    } catch (e) {}
  });
  await tab.goto("/");
  await tab.locator("#splash-code").fill(code);
  await tab.locator("#splash-enter").click();
  await expect(tab.locator("#name-input")).toBeVisible({ timeout: 10_000 });
  await tab.locator("#name-input").fill("Ken Student");
  const uni = await tab.locator("#uni-input option:not([disabled])").first().getAttribute("value");
  await tab.locator("#uni-input").selectOption(uni);
  await tab.locator("#consent-workshop").check();
  await expect(tab.locator("#join-btn")).toBeEnabled({ timeout: 5000 });
  await tab.locator("#join-btn").click();
  await expect(tab.locator("#waiting")).toBeVisible({ timeout: 10_000 });
  return tab;
}

/* Advance room 1 from stage index k, and check that it moved. The dashboard
   redraws its rows whenever a room changes: a click that lands during a redraw
   is lost, and on a busy machine the button never holds still long enough for
   one, so it is pressed in the page. Pressing again is safe: the button carries
   the stage it was drawn at, and a stale one is refused. */
async function advanceFrom(page, k, total) {
  const app = page.locator("#admin-app");
  await expect(app).toContainText("Stage " + (k + 1) + "/" + total, { timeout: 10_000 });
  await expect(async () => {
    const moved = (await app.textContent()).includes("Stage " + (k + 2) + "/" + total);
    if (!moved) await page.getByRole("button", { name: /^Advance\s*→?$/ }).first().evaluate((b) => b.click(), null, { timeout: 5000 });
    await expect(app).toContainText("Stage " + (k + 2) + "/" + total, { timeout: 4000 });
  }).toPass({ timeout: 40_000 });
}

async function ask(student, text) {
  const input = student.locator("#modA-chat-input");
  await input.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
  await input.fill(text);
  await input.press("Enter");
  await expect(input).toHaveValue("", { timeout: 10_000 });
}

const replies = (student) => student.locator("#modA-chat-transcript .moda-chat-bub-assistant");
const card = (student, id) => student.locator(`[data-dec-lock$="${id}"]`);

/* Vote and lock in. The cards are rebuilt after every ballot, so a tap in the
   same instant can be lost: tap until the ballot is counted, then until the
   lock button is gone (it is drawn only while the vote is open). */
async function decide(student, id, option) {
  await expect(async () => {
    const row = student.locator("#decisions-A").getByRole("button", { name: option });
    if (await row.getAttribute("aria-pressed") !== "true") await tap(row);
    await expect(card(student, id)).toBeEnabled({ timeout: 3000 });
  }).toPass({ timeout: 30_000 });
  await expect(async () => {
    if (await card(student, id).count()) await tap(card(student, id));
    await expect(card(student, id)).toHaveCount(0, { timeout: 3000 });
  }).toPass({ timeout: 30_000 });
}

test.describe("Ken's stomach pain — one case, four countries", () => {
  test.beforeEach(async ({ page }) => {
    page.on("dialog", (d) => { try { d.accept(); } catch (_) {} });
    await page.addInitScript(() => {
      try {
        ["canamed_tour_done", "canamed_tour_admin_done", "canamed_tour_student_done", "canamed_tour_student_moda_done"]
          .forEach((k) => localStorage.setItem(k, "v1"));
      } catch (e) {}
      document.addEventListener("DOMContentLoaded", () => setInterval(() => {
        const dlg = document.getElementById("canamed-modal");
        const ok = document.getElementById("canamed-modal-confirm");
        if (dlg && dlg.open && ok) ok.click();
      }, 200));
    });
  });

  test("talk, read four guidelines, test, prescribe; then the next case has its own texts", async ({ page, context }) => {
    test.setTimeout(240_000);
    const code = await createSession(page);
    const student = await joinAsStudent(context, code);
    await expect(page.locator("#prestart-count")).not.toHaveText("0", { timeout: 10_000 });
    await page.locator("#start-session-btn").click();
    await expect(student.locator("#app")).toBeVisible({ timeout: 15_000 });
    const total = (await student.evaluate(() => window.stageFlow())).length;
    await advanceFrom(page, 0, total);
    await expect(student.locator("#modA-chat-panel")).toBeVisible({ timeout: 10_000 });

    // 2. Ken, alone, answering from his own facts.
    await expect(student.locator("#modA-vignette-text")).toContainText("Ken Morel");
    await expect(student.locator("#modA-chat-input")).toHaveAttribute("placeholder", /Ken Morel/);
    await ask(student, "What other medicines do you take every day?");
    await expect(replies(student).last()).toHaveText(/Simvastatin/, { timeout: 15_000 });
    await expect(student.locator("#modA-chat-transcript .moda-chat-score.is-award")).toHaveCount(1);

    // 3. The guidelines: four countries, on this screen, with nothing to scroll sideways.
    await expect(student.locator("#refA-btn-history")).toBeHidden();
    await expect(student.locator("#refA-btn-recap")).toBeHidden();
    await tap(student.locator("#refA-btn-guidelines"));
    const panel = student.locator("#refA-panel-guidelines");
    await expect(panel).toBeVisible();
    await expect(panel.locator(".ref-block h4")).toHaveText(["France", "Japan", "United Kingdom", "United States"]);
    await expect(panel).not.toContainText(/opioid|low-back/i);
    expect(await panel.locator("a").count()).toBe(9);
    // Side by side, the same question starts at the same height in every country.
    const tops = await panel.locator(".ref-block").evaluateAll((els) => els.map((el) => ({
      top: Math.round(el.getBoundingClientRect().top),
      last: Math.round(el.querySelector("dl > div:last-child").getBoundingClientRect().top) })));
    const perRow = tops.filter((t) => t.top === tops[0].top).length;
    expect([1, 2, 4], "no country is left alone on a row beside full ones").toContain(perRow);
    tops.filter((t) => t.top === tops[0].top).forEach((t) => expect(Math.abs(t.last - tops[0].last)).toBeLessThanOrEqual(1));
    const fit = await panel.evaluate((el) => ({ inner: el.scrollWidth - el.clientWidth,
      page: document.documentElement.scrollWidth - document.documentElement.clientWidth }));
    expect(fit.inner, "the panel does not scroll sideways").toBeLessThanOrEqual(1);
    expect(fit.page, "nor does the page").toBeLessThanOrEqual(1);
    await tap(student.locator("#refA-btn-guidelines"));
    await expect(panel).toBeHidden();

    // 5a. No hypothesis: the answers wait for the votes.
    await expect(student.locator("#rcol-tab-answers")).toBeHidden();
    await expect(student.locator("#modA-next-step-text")).not.toContainText(/across cultures/);

    // The session was built from sections: the back-pain case's screening steps are gone.
    expect(await student.evaluate(() => SYNTH_PREREQS)).toEqual([]);

    // 4. Votes. The treatment is shut until a test is chosen and a result read.
    await tap(student.locator("#rcol-tab-decisions"));
    const decisions = student.locator("#decisions-A");
    await expect(card(student, "dec_ken_test")).toHaveCount(1);
    await expect(card(student, "dec_ken_treatment")).toHaveCount(0);
    await decide(student, "dec_ken_test", /^A gastroscopy/);
    await expect(decisions).toContainText("Locked in — a safe answer");
    await expect(card(student, "dec_ken_treatment"), "a chosen test is not yet a result").toHaveCount(0);
    await expect(student.locator("#dec-live-A"), "a screen reader hears what the card shows").toContainText("Locked in — a safe answer");
    const open = (name) => student.evaluate((n) => {
      const id = "labs:" + window.CASE.labs.findIndex((l) => l.q.en.startsWith(n));
      window.reveal(id);
      return id;
    }, name);
    const blood = await open("Blood count");
    await student.waitForFunction((id) => !!revealed[id], blood);
    await expect(card(student, "dec_ken_treatment"), "a normal blood count is not the result").toHaveCount(0);
    await expect(decisions, "and the team is told which result opens the vote").toContainText(/Breath or stool test.*Gastroscopy/);
    await open("Gastroscopy");
    await expect(card(student, "dec_ken_treatment")).toHaveCount(1, { timeout: 10_000 });
    await expect(student.locator("#rcol-tab-answers"), "one vote is still open").toBeHidden();
    await decide(student, "dec_ken_treatment", /^Japan: 7 days/);
    // Firebase tells only the votes' listener; LOCAL mode tells them all, so the vote path is called alone.
    const coach = await student.evaluate(() => {
      document.getElementById("modA-next-step-text").textContent = "old";
      window.renderDecisions();
      return document.getElementById("modA-next-step-text").textContent;
    });
    expect(coach, "the coach line follows the last vote").toContain("Open Debate & answers");
    await expect(decisions.locator(".dec-result.good")).toHaveCount(2);

    // 5b. The answer boxes are Ken's, and a language change does not undo them.
    await tap(student.locator("#rcol-tab-answers"));
    const label = (k) => student.locator(`#stage-1 .answer-bullet[data-bullet-key="${k}"] .answer-bullet-label`);
    await expect(label("diagnosis")).toHaveText("1. What is wrong with Ken?");
    await expect(label("culture")).toHaveText("2. Your team's prescription for Ken");
    await expect(student.locator('#stage-1 a[data-i18n="modA.answers.bullet.culture.who-link"]')).toBeHidden();
    await student.evaluate(() => window.CanamedI18n.applyI18n(document));
    await expect(label("culture")).toHaveText("2. Your team's prescription for Ken");
    await student.locator("#answer-input-moduleA-culture").fill("Vonoprazan 20 mg, twice a day, 7 days");
    await tap(student.locator('.answer-add-btn[data-mod="moduleA"][data-bullet-key="culture"]'));
    await expect(student.locator("#answers-list-moduleA-culture li")).toHaveCount(1);
    const saved = await student.evaluate(() => Object.values(answers.moduleA).map((e) => [e.bulletKey, e.text]));
    expect(saved).toEqual([["culture", "Vonoprazan 20 mg, twice a day, 7 days"]]);

    // 6. The next case: its own panels and questions, none of Ken's.
    await advanceFrom(page, 1, total);
    await expect(student.locator("#modA-vignette-text")).not.toContainText("Ken Morel", { timeout: 10_000 });
    await expect(student.locator("#refA-btn-history")).toBeVisible();
    await expect(student.locator("#refA-btn-recap")).toBeVisible();
    await expect(student.locator("#refA-panel-guidelines")).toContainText("NG59");
    await expect(student.locator("#refA-panel-guidelines .ref-block")).toHaveCount(0);
    await expect(label("culture")).toHaveText("2. Pain across cultures");
    await expect(label("diagnosis")).toHaveText("1. Your working diagnosis");
    await expect(student.locator("#answer-input-moduleA-culture")).toHaveAttribute("placeholder", /opioids/);
  });

  test("a reload does not charge Ken's room for the back-pain case's scans", async ({ page, context }) => {
    test.setTimeout(180_000);
    const code = await createSession(page);
    const student = await joinAsStudent(context, code);
    await expect(page.locator("#prestart-count")).not.toHaveText("0", { timeout: 10_000 });
    await page.locator("#start-session-btn").click();
    await expect(student.locator("#app")).toBeVisible({ timeout: 15_000 });
    await advanceFrom(page, 0, (await student.evaluate(() => window.stageFlow())).length);
    await expect(student.locator("#modA-vignette-text")).toContainText("Ken Morel", { timeout: 10_000 });
    // The blood count, the breath test and the gastroscopy: none costs Ken's room anything.
    await student.evaluate(() => ["labs:2", "labs:3", "labs:4"].forEach((id) => window.reveal(id)));
    await expect.poll(() => student.evaluate(() => Object.keys(roomScore.auto || {}).includes("firstTest")), { timeout: 15_000 }).toBe(true);
    const lost = () => student.evaluate(() => Object.keys(roomScore.penalties || {}));
    expect(await lost()).toEqual([]);

    await student.reload();
    await expect(student.locator("#modA-vignette-text")).toContainText("Ken Morel", { timeout: 30_000 });
    await student.waitForFunction(() => !!revealed["labs:4"] && Object.keys(roomScore.auto || {}).includes("firstTest"));
    // What a wrong charge would need: the time for its write to come back.
    await student.waitForTimeout(1500);
    expect(await student.evaluate(() => Object.keys(roomScore.penalties || {}))).toEqual([]);
    expect(await student.evaluate(() => Object.keys(roomScore.auto || {}).filter((k) => /^redflag/.test(k)))).toEqual([]);
  });

  test("a reload during the next roleplay does not score Ken's answers as the back-pain case's", async ({ page, context }) => {
    test.setTimeout(180_000);
    const code = await createSession(page, ["ken-pbl", "chronic-pain-roleplay"]);
    const student = await joinAsStudent(context, code);
    await expect(page.locator("#prestart-count")).not.toHaveText("0", { timeout: 10_000 });
    await page.locator("#start-session-btn").click();
    await expect(student.locator("#app")).toBeVisible({ timeout: 15_000 });
    const total = (await student.evaluate(() => window.stageFlow())).length;
    await advanceFrom(page, 0, total);
    await expect(student.locator("#modA-vignette-text")).toContainText("Ken Morel", { timeout: 10_000 });
    // "ibuprofen" is a keyword of the back-pain case's "no strong opioids" idea.
    await student.evaluate(() => refAnswers.moduleA.push({ name: myName, cid: clientId, text: "Stop the ibuprofen", at: Date.now() }));
    await student.waitForFunction(() => Object.values(answers.moduleA).some((a) => /ibuprofen/.test(a.text)));
    await advanceFrom(page, 1, total);
    const onRoleplay = () => student.waitForFunction(() => activeSlot === 2 && /^2:/.test(_appliedSectionId || "") &&
      Object.values(answers.moduleA).some((a) => /ibuprofen/.test(a.text)), null, { timeout: 30_000 });
    await onRoleplay();
    const ideas = () => student.evaluate(() => Object.keys(roomScore.auto || {}).filter((k) => /^conceptA_/.test(k)).sort());
    const before = await ideas();
    expect(before).not.toContain("conceptA_noopioid");

    await student.reload();
    await onRoleplay();
    await student.evaluate(() => checkScoreEvents());
    await student.waitForTimeout(1500);
    expect(await ideas()).toEqual(before);
  });

  test.describe("without section-content.js", () => {
    // The service worker would serve its own copy of the file (WebKit).
    test.use({ serviceWorkers: "block" });

    test("a vote is shown and scored even when a room file does not load", async ({ page, context }) => {
      test.setTimeout(180_000);
      await context.route("**/section-content.js*", (route) => route.abort());
      const code = await createSession(page);
      const student = await joinAsStudent(context, code);
      await expect(page.locator("#prestart-count")).not.toHaveText("0", { timeout: 10_000 });
      await page.locator("#start-session-btn").click();
      await expect(student.locator("#app")).toBeVisible({ timeout: 15_000 });
      await advanceFrom(page, 0, (await student.evaluate(() => window.stageFlow())).length);
      await expect(student.locator("#modA-chat-panel")).toBeVisible({ timeout: 10_000 });
      expect(await student.evaluate(() => typeof window.renderPblView), "the file really is missing").toBe("undefined");
      await tap(student.locator("#rcol-tab-decisions"));
      await decide(student, "dec_ken_test", /^A gastroscopy/);
      await expect(student.locator("#decisions-A .dec-result")).toContainText("Locked in — a safe answer");
      await expect.poll(() => student.evaluate(() => Object.keys(roomScore.auto || {}).some((k) => /^decision_.*dec_ken_test$/.test(k))),
        { timeout: 10_000 }).toBe(true);
    });
  });
});
