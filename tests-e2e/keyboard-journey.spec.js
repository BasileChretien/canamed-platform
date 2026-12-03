/* tests-e2e/keyboard-journey.spec.js
 *
 * Keyboard-only journey (WCAG 2.1.1 Keyboard, 2.4.1 Bypass Blocks, 2.4.3
 * Focus Order, 2.4.7 Focus Visible; RGAA 12.x). From the splash, with Tab /
 * Shift+Tab / Enter / Space / Escape and typed text only — no clicks — a
 * participant enters a session code, fills the lobby and joins. Along the way:
 *   - every element that receives focus shows a visible indicator (a
 *     non-zero outline or a box-shadow);
 *   - the main path's controls are reached in their visual order;
 *   - exactly one main landmark is visible on each screen, and the skip link
 *     moves focus into it;
 *   - a dialog takes focus when it opens, keeps it while open, closes on
 *     Escape and gives focus back to the control that opened it — checked on
 *     the facilitator's Start confirmation, on the account dialog and on the
 *     withdrawal confirmation opened from inside it.
 *
 * The facilitator's session is SET UP with ordinary clicks (that is not the
 * journey under test); the participant tab never clicks.
 *
 * Runs on desktop chromium and mobile-android (Pixel 7) — see
 * playwright.config.js; WebKit does not Tab to buttons and links by default.
 */

// @ts-check
const { test, expect } = require("./fixtures.js");
const { participantInit, createAndOpenAdmin } = require("./room-walk.js");

test.use({ serviceWorkers: "block" });

/** What has focus, where it is and whether its focus indicator shows. */
function focusState(page) {
  return page.evaluate(() => {
    const el = /** @type {HTMLElement|null} */ (document.activeElement);
    if (!el || el === document.body || el === document.documentElement) return { none: true };
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    const outline = cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) > 0;
    const shadow = cs.boxShadow && cs.boxShadow !== "none";
    const dialog = el.closest("dialog[open]");
    return {
      none: false,
      id: el.id || "",
      desc: el.id ? "#" + el.id : el.tagName.toLowerCase() + "." + Array.from(el.classList).join("."),
      visibleIndicator: !!(outline || shadow),
      indicator: `outline ${cs.outlineStyle} ${cs.outlineWidth}; box-shadow ${cs.boxShadow}`,
      top: r.top + window.scrollY,
      left: r.left + window.scrollX,
      height: r.height,
      dialogId: dialog ? dialog.id : ""
    };
  });
}

/**
 * Press `key` (Tab by default) until `selector` has focus, at most `max`
 * times. Every element focused on the way must show a focus indicator.
 * Returns the list of elements visited.
 */
async function tabTo(page, selector, max, key) {
  const visited = [];
  for (let i = 0; i < (max || 40); i++) {
    await page.keyboard.press(key || "Tab");
    const f = await focusState(page);
    if (f.none) continue;            // focus left the document (browser chrome)
    visited.push(f.desc);
    expect(f.visibleIndicator, `focus indicator on ${f.desc} (${f.indicator})`).toBe(true);
    if (await page.evaluate((s) => !!document.activeElement && document.activeElement.matches(s), selector)) {
      return { visited, state: f };
    }
  }
  throw new Error(`${selector} never received focus after ${max || 40} x ${key || "Tab"}; visited: ${visited.join(" → ")}`);
}

/** Main landmarks currently rendered (main elements and role="main"). */
function visibleMains(page) {
  return page.evaluate(() => Array.from(document.querySelectorAll("main, [role=main]"))
    .filter((n) => n.getClientRects().length > 0 && getComputedStyle(n).visibility !== "hidden")
    .map((n) => n.id || n.tagName.toLowerCase()));
}

/** Shift+Tab back to the skip link, Enter it, and check focus is in the one main. */
async function useSkipLink(page, screen) {
  const mains = await visibleMains(page);
  expect(mains, `exactly one main landmark visible on the ${screen}`).toHaveLength(1);
  await tabTo(page, "#skip-link", 80, "Shift+Tab");
  await page.keyboard.press("Enter");
  const landed = await page.evaluate(() => document.activeElement && document.activeElement.id);
  expect(landed, `the skip link moves focus to the ${screen}'s main landmark`).toBe(mains[0]);
}

/** Where `a` and `b` are on screen, `b` comes after `a` in reading order. */
function expectVisuallyAfter(a, b) {
  const sameRow = Math.abs(b.top - a.top) < Math.max(8, Math.min(a.height, b.height) / 2);
  expect(sameRow ? b.left > a.left : b.top > a.top,
    `${b.desc} (top ${Math.round(b.top)}, left ${Math.round(b.left)}) comes after ` +
    `${a.desc} (top ${Math.round(a.top)}, left ${Math.round(a.left)}) on screen`).toBe(true);
}

/** Focus is inside dialog `id`, and Tab / Shift+Tab never take it out. */
async function expectFocusTrapped(page, id, presses) {
  for (const key of ["Tab", "Shift+Tab"]) {
    for (let i = 0; i < (presses || 12); i++) {
      await page.keyboard.press(key);
      const f = await focusState(page);
      // Leaving to the browser's own UI (nothing focused in the document) is
      // what a native modal <dialog> does at its edges; reaching any element
      // OUTSIDE the dialog is the failure.
      if (f.none) continue;
      expect(f.dialogId, `${key} #${i + 1} stays inside #${id} (focused ${f.desc})`).toBe(id);
      expect(f.visibleIndicator, `focus indicator on ${f.desc} in #${id} (${f.indicator})`).toBe(true);
    }
  }
}

test.describe("Keyboard-only journey", () => {
  test("splash → code → lobby → join, with visible focus, a working skip link and one main landmark",
    async ({ page, context }) => {
      test.setTimeout(120_000);
      await participantInit(page);
      const code = await createAndOpenAdmin(page, "Keyboard journey");

      const kb = await context.newPage();
      await participantInit(kb);
      await kb.goto("/");
      await expect(kb.getByRole("heading", { name: "CANAMED" })).toBeVisible();

      // The splash puts focus in the code field on load; the skip link is the
      // first stop in the page, so Shift+Tab reaches it. It shows while focused.
      await tabTo(kb, "#skip-link", 30, "Shift+Tab");
      await expect(kb.locator("#skip-link")).toBeInViewport();
      await kb.keyboard.press("Enter");
      expect(await kb.evaluate(() => document.activeElement && document.activeElement.id),
        "the skip link moves focus to the splash's main landmark").toBe("splash");
      expect(await visibleMains(kb), "exactly one main landmark on the splash").toEqual(["splash"]);

      // Code field, then the Enter button just after it.
      const codeField = await tabTo(kb, "#splash-code");
      await kb.keyboard.type(code);
      const enterBtn = await tabTo(kb, "#splash-enter", 3);
      expectVisuallyAfter(codeField.state, enterBtn.state);
      await kb.keyboard.press("Enter");
      await expect(kb.locator("#name-input")).toBeVisible({ timeout: 10_000 });
      await useSkipLink(kb, "lobby");

      // Lobby: name → university → workshop consent → Join, in visual order.
      const name = await tabTo(kb, "#name-input");
      await kb.keyboard.type("Keyboard Student");
      const uni = await tabTo(kb, "#uni-input");
      await kb.keyboard.press("ArrowDown");          // a closed <select> changes value on arrows
      await expect(kb.locator("#uni-input")).not.toHaveValue("");
      const consent = await tabTo(kb, "#consent-workshop");
      await kb.keyboard.press("Space");
      await expect(kb.locator("#consent-workshop")).toBeChecked();
      const join = await tabTo(kb, "#join-btn");
      expectVisuallyAfter(name.state, uni.state);
      expectVisuallyAfter(uni.state, consent.state);
      expectVisuallyAfter(consent.state, join.state);
      await expect(kb.locator("#join-btn")).toBeEnabled();
      await kb.keyboard.press("Enter");
      await expect(kb.locator("#waiting")).toBeVisible({ timeout: 10_000 });
      await useSkipLink(kb, "waiting room");

      // Facilitator: Start's confirmation dialog, by keyboard, from its opener.
      expect(await visibleMains(page), "exactly one main landmark on the dashboard").toEqual(["admin-app"]);
      await expect(page.locator("#prestart-count")).not.toHaveText("0", { timeout: 10_000 });
      await page.locator("#start-session-btn").focus();
      await page.keyboard.press("Enter");
      await expect(page.locator("#canamed-modal")).toBeVisible();
      const inDialog = await focusState(page);
      expect(inDialog.dialogId, "focus moves into the confirmation when it opens").toBe("canamed-modal");
      await expectFocusTrapped(page, "canamed-modal");
      await page.keyboard.press("Escape");
      await expect(page.locator("#canamed-modal")).toBeHidden();
      expect(await page.evaluate(() => document.activeElement && document.activeElement.id),
        "focus returns to Start when its confirmation closes").toBe("start-session-btn");
      await kb.close();
    });

  test("the account dialog and the withdrawal confirmation inside it: trap, Escape, focus returned",
    async ({ page }) => {
      await page.goto("/");
      await page.waitForFunction(() =>
        typeof dbInit === "function" && !!(window.CanamedLoader && window.CanamedLoader.ensureAccountUI));
      // A signed-in participant stood in, as account-dialog.spec.js does
      // (LOCAL mode signs nobody in); the splash then shows its account row.
      await page.evaluate(async () => {
        dbInit();
        currentUser = { uid: "u_local", email: "local@example.test", isAnonymous: false };
        await db.ref("users/u_local/history/res-111").set({ code: "res-111", joinedAt: Date.now() - 1000 });
        paintUserChip();
      });
      await expect(page.locator("#splash-signed-in-account")).toBeVisible();

      await tabTo(page, "#splash-signed-in-account", 60);
      await page.keyboard.press("Enter");
      await expect(page.locator("#account-dialog")).toBeVisible({ timeout: 10_000 });
      await expect.poll(async () => (await focusState(page)).dialogId,
        { message: "focus moves into the account dialog when it opens" }).toBe("account-dialog");
      await expectFocusTrapped(page, "account-dialog", 25);

      // The withdrawal confirmation, opened from a row of the account dialog.
      await expect(page.locator("#account-history .account-history-withdraw")).toBeVisible();
      await tabTo(page, "#account-history .account-history-withdraw", 40);
      await page.keyboard.press("Enter");
      await expect(page.locator("#canamed-modal")).toBeVisible();
      expect((await focusState(page)).dialogId, "focus moves into the confirmation").toBe("canamed-modal");
      await expectFocusTrapped(page, "canamed-modal");
      await page.keyboard.press("Escape");
      await expect(page.locator("#canamed-modal")).toBeHidden();
      await expect(page.locator("#account-dialog"), "Escape closes only the top dialog").toBeVisible();
      expect(await page.evaluate(() =>
        !!document.activeElement && document.activeElement.matches(".account-history-withdraw")),
        "focus returns to the withdraw button").toBe(true);

      await page.keyboard.press("Escape");
      await expect(page.locator("#account-dialog")).toBeHidden();
      expect(await page.evaluate(() => document.activeElement && document.activeElement.id),
        "focus returns to the account button when the dialog closes").toBe("splash-signed-in-account");
    });
});
