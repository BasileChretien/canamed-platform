/* tests-e2e/a11y-reduced-motion.spec.js
 *
 * prefers-reduced-motion (WCAG 2.3.3 Animation from Interactions; RGAA 13.8).
 * With the browser emulating reducedMotion: "reduce", every state below must
 * be still once it has settled:
 *   - no animation in the "running" state (an infinite loop would be one;
 *     the 140 ms still cross-fade style.css keeps for view changes has
 *     finished by the time we look), and
 *   - no element or ::before / ::after with a transition longer than 0.01 s.
 *
 * States: splash, lobby, waiting room, room stages 0 / 1 (Module A chat) /
 * 2 (Module B), wrap-up, the facilitator dashboard before and after Start,
 * and the account dialog.
 *
 * The rules under test: the global block in style.css, the per-sheet blocks
 * in room.css, admin.css and modA-triage.css.
 */

// @ts-check
const { test, expect } = require("./fixtures.js");
const { participantInit, createAndOpenAdmin, joinAsParticipant, clickMaybeConfirm, advanceTo } =
  require("./room-walk.js");

test.use({ reducedMotion: "reduce", serviceWorkers: "block" });

/* The context option alone did not reach the page on every Playwright build
   tried (matchMedia still said "no-preference"), so each page also emulates
   it explicitly — the first test asserts that the page really sees it. */
const REDUCE = { reducedMotion: /** @type {"reduce"} */ ("reduce") };
test.beforeEach(async ({ page, context }) => {
  await page.emulateMedia(REDUCE);
  context.on("page", (p) => { p.emulateMedia(REDUCE).catch(() => {}); });
});

/** Everything that still moves on the page, after `settleMs`. */
async function motionReport(page, settleMs) {
  await page.waitForTimeout(settleMs == null ? 500 : settleMs);
  return page.evaluate(() => {
    const name = (el) => !el ? "?" : el.id ? "#" + el.id
      : el.tagName.toLowerCase() + (el.classList.length ? "." + Array.from(el.classList).join(".") : "");
    const running = document.getAnimations()
      .filter((a) => a.playState === "running")
      .map((a) => {
        const eff = /** @type {any} */ (a.effect);
        const target = eff && eff.target;
        const pseudo = eff && eff.pseudoElement ? eff.pseudoElement : "";
        // @ts-ignore — CSSAnimation / CSSTransition expose these
        const what = a.animationName || (a.transitionProperty ? "transition " + a.transitionProperty : "script");
        return name(target) + pseudo + " — " + what;
      });
    const secs = (v) => v.split(",").map((t) => {
      t = t.trim();
      return t.endsWith("ms") ? parseFloat(t) / 1000 : parseFloat(t) || 0;
    });
    const slow = [];
    for (const el of Array.from(document.querySelectorAll("*"))) {
      for (const pseudo of [null, "::before", "::after"]) {
        const cs = getComputedStyle(el, pseudo);
        if (pseudo && cs.content === "none") continue;
        const longest = Math.max(...secs(cs.transitionDuration));
        if (longest > 0.01) slow.push(name(el) + (pseudo || "") + " — transition " + cs.transitionDuration);
      }
    }
    return { running, slow: slow.slice(0, 20), slowCount: slow.length };
  });
}

async function expectStill(page, label) {
  const r = await motionReport(page);
  expect(r.running, `${label}: animations still running under reduced motion`).toEqual([]);
  expect(r.slow, `${label}: ${r.slowCount} transition(s) longer than 0.01 s under reduced motion`).toEqual([]);
}

test.describe("Reduced motion — nothing moves once a state has settled", () => {
  test("the browser reports reduced motion to the page", async ({ page }) => {
    await page.goto("/");
    expect(await page.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches)).toBe(true);
  });

  test("splash, lobby, waiting room, room stages, wrap-up and the dashboard", async ({ page, context }) => {
    test.setTimeout(180_000);
    await participantInit(page);
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "CANAMED" })).toBeVisible();
    await expectStill(page, "splash");

    const code = await createAndOpenAdmin(page, "Reduced-motion walk");
    await expectStill(page, "facilitator dashboard before Start");

    const tab2 = await context.newPage();
    await tab2.emulateMedia(REDUCE);
    await participantInit(tab2);
    await tab2.goto("/");
    await tab2.locator("#splash-code").fill(code);
    await tab2.locator("#splash-enter").click();
    await expect(tab2.locator("#name-input")).toBeVisible({ timeout: 10_000 });
    await expectStill(tab2, "lobby");
    await tab2.close();

    const student = await joinAsParticipant(context, code);
    await student.emulateMedia(REDUCE);
    expect(await student.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches)).toBe(true);
    await expectStill(student, "waiting room");

    await expect(page.locator("#prestart-count")).not.toHaveText("0", { timeout: 10_000 });
    await clickMaybeConfirm(page, page.locator("#start-session-btn"));
    await expect(student.locator("#app")).toBeVisible({ timeout: 15_000 });
    await expectStill(student, "room stage 0");
    await expectStill(page, "facilitator dashboard after Start");

    await advanceTo(page, student, "stage-1");
    await expect(student.locator("#modA-chat-panel")).toBeVisible({ timeout: 10_000 });
    await student.locator("#modA-chat-input").fill("Any fever or weight loss?");
    await student.locator("#modA-chat-send").dispatchEvent("click");
    await expect(student.locator(".moda-chat-bub-assistant").first()).toBeVisible({ timeout: 10_000 });
    await expectStill(student, "room stage 1 (Module A chat)");

    await advanceTo(page, student, "stage-2");
    await student.locator('#modB-role-picker .role-chip[data-role="physician"]').dispatchEvent("click");
    await expectStill(student, "room stage 2 (Module B)");

    await advanceTo(page, student, "stage-4");
    await expectStill(student, "wrap-up");
    await student.close();
  });

  test("the account dialog", async ({ page }) => {
    await page.goto("/");
    await page.waitForFunction(() =>
      typeof dbInit === "function" && !!(window.CanamedLoader && window.CanamedLoader.ensureAccountUI));
    await page.evaluate(async () => {
      dbInit();
      currentUser = { uid: "u_local", email: "local@example.test", isAnonymous: false };
      await window.CanamedLoader.ensureAccountUI();
      openAccountDialog();
    });
    await expect(page.locator("#account-dialog")).toBeVisible();
    await expectStill(page, "account dialog");
  });
});
