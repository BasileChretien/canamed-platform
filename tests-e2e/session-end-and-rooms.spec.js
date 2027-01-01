/* tests-e2e/session-end-and-rooms.spec.js
 *
 * What a rehearsal with two small groups showed (shell v233), on the screens:
 *   - research consent could be withdrawn in the waiting room only;
 *   - a test whose last answer was given, but not "See your results", had no
 *     score and no end;
 *   - the study booklet held the back-pain case whatever had been played, and
 *     0 points;
 *   - no facilitator could move a student to another room.
 * LOCAL mode (no sign-in): what the database accepts is in
 * tests-e2e/emulator/move-student.spec.js, the functions themselves in
 * tests/session-end-and-rooms.test.js. Runs on every device project.
 */

// @ts-check
const { test, expect } = require("./fixtures");

async function pinLocal(p) {
  await p.addInitScript(() => {
    for (const name of ["CANAMED_FIREBASE", "CANAMED_RECAPTCHA_SITE_KEY"]) {
      Object.defineProperty(window, name, { get: () => null, set: () => {}, configurable: true, enumerable: true });
    }
    try {
      ["canamed_tour_done", "canamed_tour_admin_done", "canamed_tour_student_done",
        "canamed_tour_student_moda_done"].forEach((k) => localStorage.setItem(k, "v1"));
      ["canamed_session", "canamed_resume", "canamed_name"].forEach((k) => localStorage.removeItem(k));
    } catch (e) {}
    window.confirm = () => true;
    setInterval(() => {
      const dlg = /** @type {any} */ (document.getElementById("canamed-modal"));
      if (dlg && dlg.open) document.getElementById("canamed-modal-confirm").click();
    }, 150);
  });
}

async function createSession(page, picks) {
  await pinLocal(page);
  await page.goto("/");
  await page.locator("#splash-go-create").click();
  await page.locator("#splash-create-name").fill("E2E Facilitator");
  await page.locator("#splash-create-label").fill("End of session");
  await page.evaluate(() => window.CanamedLoader.ensureCaseContent());
  await page.waitForFunction(() => {
    const s = /** @type {any} */ (document.getElementById("splash-section-add"));
    return !!(s && s.options.length > 0);
  });
  await page.evaluate((ids) => {
    // @ts-ignore — splash globals
    splashSectionPick.length = 0;
    // @ts-ignore
    ids.forEach((i) => splashSectionPick.push(i));
    // @ts-ignore
    renderSectionPick();
  }, picks);
  await page.locator("#splash-create-pass").fill("e2e-pass-2026");
  await page.locator("#splash-create-submit").click();
  const codeNode = page.locator("#splash-shown-code");
  await expect(codeNode).toHaveText(/[A-Z0-9]{3}-?[A-Z0-9]{3}/i, { timeout: 15_000 });
  return (await codeNode.textContent()).trim();
}

async function joinStudent(context, code) {
  const stu = await context.newPage();
  await pinLocal(stu);
  await stu.goto("/");
  await stu.locator("#splash-code").fill(code);
  await stu.locator("#splash-enter").click();
  await expect(stu.locator("#session-badge")).toBeVisible({ timeout: 15_000 });
  await stu.locator("#name-input").fill("E2E Student");
  await stu.locator("#uni-input").selectOption("Caen");
  await stu.locator("#consent-workshop").check();
  await stu.locator("#consent-research").check();
  await expect(stu.locator("#join-btn")).toBeEnabled({ timeout: 5_000 });
  await stu.locator("#join-btn").click();
  await expect(stu.locator("#waiting")).toBeVisible({ timeout: 15_000 });
  return stu;
}

async function startSession(page, stu, rooms) {
  await page.locator("#splash-go-admin").click();
  await expect(page.locator("#admin-app")).toBeVisible({ timeout: 15_000 });
  await page.locator("#roomcount-input").selectOption(String(rooms));
  await page.locator("#start-session-btn").click();
  await expect(stu.locator("#app")).toBeVisible({ timeout: 20_000 });
}

/* Visible, big enough to tap, and the page no wider than the screen. */
async function expectTappable(tab, locator) {
  await expect(locator).toBeVisible();
  const box = await locator.boundingBox();
  expect(box.width).toBeGreaterThan(40);
  expect(box.height).toBeGreaterThan(20);
  expect(await tab.evaluate(() =>
    document.documentElement.scrollWidth - document.documentElement.clientWidth),
    "the page is wider than the screen").toBeLessThanOrEqual(2);
}

const roomData = (tab) => tab.evaluate(() =>
  // @ts-ignore — page globals
  window.db.ref(window.sPath("rooms/" + window.myRoom)).once("value").then((s) => s.val() || {}));

test("a student can withdraw from any page, the test ends at its last answer, and the PDFs describe what was played", async ({ page, context }) => {
  test.setTimeout(480_000);   // a WebKit click can take seconds on a busy machine
  const code = await createSession(page, ["ken-pbl", "mayumi-1-pbl"]);

  const stu = await joinStudent(context, code);
  await startSession(page, stu, 2);

  // ---- withdrawal, in the room ----
  await stu.locator("#global-settings-btn").click();
  const inRoom = stu.locator("#settings-withdraw .js-withdraw");
  await expectTappable(stu, inRoom);
  await inRoom.click();
  // No sign-in in LOCAL mode: it says so, in the panel, which stays open.
  await expect(stu.locator("#settings-withdraw [role=status]")).toContainText(/sign-in/i);
  await expect(inRoom).toBeVisible();
  await stu.locator("#global-settings-close").click();

  // ---- the pre-test: every question answered, "See your results" not pressed ----
  await expect(stu.locator("#pretest-start-btn")).toBeEnabled({ timeout: 15_000 });
  await stu.locator("#pretest-start-btn").click();
  const total = await stu.evaluate(() => /** @type {any} */ (window).PRETEST.length);
  expect(total).toBeGreaterThan(1);
  const body = stu.locator("#pretest-body");
  const cid = await stu.evaluate(() => /** @type {any} */ (window).eval("clientId"));
  const pre = async () => (((await roomData(stu)).tests || {})[cid] || {}).pre || {};
  for (let i = 0; i < total; i++) {
    await body.locator(".test-option").first().click();
    await body.getByRole("button", { name: /^Submit/i }).click();
    await expect(body.locator(".test-feedback")).toBeVisible({ timeout: 20_000 });
    if (i < total - 1) {
      expect((await pre()).completedAt, "not complete before the last answer").toBeUndefined();
      await body.locator(".test-controls .teams-btn").click();
    }
  }
  await expect.poll(async () => typeof (await pre()).completedAt, { timeout: 10_000 }).toBe("number");
  const record = await pre();
  expect(Object.keys(record.answers)).toHaveLength(total);
  // Pressing it afterwards changes nothing.
  await body.locator(".test-controls .teams-btn").click();
  await expect(body.locator(".score")).toBeVisible();
  expect(await pre()).toEqual(record);

  // ---- to the wrap-up ----
  for (let i = 2; i <= 4; i++) {
    await page.locator("#advance-all-btn").click();
    await expect(stu.locator("#stage-indicator")).toContainText("Stage " + i, { timeout: 20_000 });
  }
  await expectTappable(stu, stu.locator("#stage-4 .js-withdraw"));

  // ---- what the two PDFs say ----
  const points = await stu.evaluate(async () => {
    const w = /** @type {any} */ (window);
    await w.db.ref(w.sPath("rooms/" + w.myRoom + "/score/auto/synthesis")).set({ points: 40, at: Date.now() });
    await w.CanamedLoader.ensureStudentPdf();
    w.__pdf = {};
    w.CanamedPdf.booklet = async (d) => { w.__pdf.booklet = JSON.stringify(w.CanamedPdf.buildBookletDocDefinition(d).content); };
    const room = (await w.db.ref(w.sPath("rooms/" + w.myRoom)).once("value")).val();
    return w.scoreTotal(room);
  });
  expect(points).toBeGreaterThanOrEqual(40);
  await expect(stu.locator("#team-recap .recap-total")).toContainText(points + " points");
  await stu.locator("#wrapup-booklet-btn").click();
  await stu.waitForFunction(() => /** @type {any} */ (window).__pdf.booklet, null, { timeout: 30_000 });
  // The certificate's button needs the database that issues its number (LOCAL
  // has none): emulator/move-student.spec.js presses it.
  const pdf = await stu.evaluate(() => {
    const w = /** @type {any} */ (window);
    return { booklet: w.__pdf.booklet,
      cert: JSON.stringify(w.CanamedPdf.buildCertificateDocDefinition({ name: "x", parts: w._sessionParts() }).content) };
  });

  expect(pdf.booklet, "Ken's guidelines are in it").toMatch(/clarithromycin/i);
  expect(pdf.booklet, "with the answers, not the questions alone").toMatch(/vonoprazan/i);
  expect(pdf.booklet).toContain("Section 1");
  expect(pdf.booklet).toContain("Section 2");
  expect(pdf.booklet).toContain(points + " points earned today");
  expect(pdf.booklet).not.toMatch(/SPIKES|opioid|laudanum|lombalgie|low back pain/i);
  expect(pdf.cert).toContain("structured clinical reasoning");
  expect(pdf.cert).not.toMatch(/SPIKES|bad.news|roleplay/i);

  // ---- after the facilitator ends the session ----
  await page.evaluate(() => {
    const w = /** @type {any} */ (window);
    return w.db.ref(w.sPath("closed")).set({ by: "E2E Facilitator", at: Date.now() });
  });
  await expect(stu.locator("#session-ended")).toBeVisible({ timeout: 15_000 });
  const ended = stu.locator("#session-ended .js-withdraw");
  await expectTappable(stu, ended);
  await ended.click();
  await expect(stu.locator("#session-ended [role=status]")).toContainText(/sign-in/i);
});

test("the settings panel offers no withdrawal to someone who has not joined, nor to the facilitator", async ({ page, context }) => {
  test.setTimeout(120_000);
  const code = await createSession(page, ["ken-pbl"]);
  await page.locator("#splash-go-admin").click();
  await expect(page.locator("#admin-app")).toBeVisible({ timeout: 15_000 });
  await page.locator("#global-settings-btn").click();
  await expect(page.locator("#global-settings-panel")).toBeVisible();
  await expect(page.locator("#settings-withdraw")).toBeHidden();

  const visitor = await context.newPage();
  await pinLocal(visitor);
  await visitor.goto("/");
  await visitor.locator("#splash-code").fill(code);
  await visitor.locator("#splash-enter").click();
  await expect(visitor.locator("#session-badge")).toBeVisible({ timeout: 15_000 });
  await visitor.locator("#global-settings-btn").click();
  await expect(visitor.locator("#global-settings-panel")).toBeVisible();
  await expect(visitor.locator("#settings-withdraw")).toBeHidden();
});

test("the facilitator moves a student, and the student's page follows", async ({ page, context }) => {
  test.setTimeout(300_000);
  const code = await createSession(page, ["ken-pbl"]);
  const stu = await joinStudent(context, code);
  await startSession(page, stu, 2);
  await expect(stu.locator("#room-name")).toHaveText("Room 1");

  const rooms = page.locator("#dashboard .dash-room");
  await expect(rooms).toHaveCount(2);
  await rooms.nth(0).locator(".move-btn").click();
  const panel = page.locator(".dash-move-panel");
  const who = panel.getByRole("button", { name: "E2E Student" });
  await expectTappable(page, who);
  /* A change in any room redraws the dashboard. One that comes while the button
     is held down must wait: it would replace the button, and lose the press. */
  await who.hover();
  await page.mouse.down();
  await page.evaluate("renderDashboard()");
  await page.mouse.up();
  await expect(panel.getByRole("button", { name: "E2E Student" })).toHaveAttribute("aria-pressed", "true", { timeout: 15_000 });
  /* Held, and let go elsewhere: the redraw it put off still comes. */
  await page.evaluate(() => { const d = document.querySelector("#dashboard .dash-room"); if (d) d.setAttribute("data-old", "1"); });
  await panel.locator(".hint").first().hover();
  await page.mouse.down();
  await page.evaluate("renderDashboard()");
  await expect(page.locator("#dashboard [data-old]")).toHaveCount(1);
  await page.mouse.move(2, 2);
  await page.mouse.up();
  await expect(page.locator("#dashboard [data-old]")).toHaveCount(0, { timeout: 15_000 });
  const to = panel.getByRole("button", { name: "Room 2 (0)" });
  await expectTappable(page, to);
  await to.click();

  await expect(stu.locator("#room-name")).toHaveText("Room 2", { timeout: 15_000 });
  await expect(stu.locator("#app")).toBeVisible();
  await expect(rooms.nth(1).locator(".dash-people")).toContainText("E2E Student", { timeout: 15_000 });
  await expect(rooms.nth(0).locator(".dash-people")).toHaveText("empty");
  await expect(panel).toHaveCount(0);
});
