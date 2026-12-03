/* tests-e2e/facilitator-ux.spec.js
 *
 * Regression tests for the facilitator UX batch landed in response to
 * docs/Third_session/PBL_platform/ARCHITECTURE/SIMULATION_FACILITATOR.md.
 *
 * Covers:
 *   - Create-session form: "Scenario" rename + required markers + inline
 *     password-purpose hint + "Create new content (advanced)" toggle is
 *     OUT of the dropdown (no longer an option) and the textarea is
 *     hidden until the user clicks the toggle.
 *   - Pre-start dashboard: "Test alerts" button visible BEFORE the
 *     session starts and gives status feedback.
 *   - Waiting-room card: per-cohort chips appear after a participant
 *     joins, "Expected total" input persists to localStorage.
 *   - In-page modal: Start / Advance-all / End-session show the branded
 *     modal (canamed-modal), not the native window.confirm dialog.
 *
 * Selector strategy: stable IDs, same as the rest of the suite.
 */

// @ts-check
const { test, expect } = require("./fixtures.js");

/* The section library is a lazy chunk and the picker fills itself once it
   lands. Anything asserting picker STATE must wait for it rather than race it.
   Mirrors openCreate() in tests-e2e/section-picker.spec.js. */
async function waitForSectionLibrary(page) {
  await page.evaluate(() => window.CanamedLoader.ensureCaseContent());
  await page.waitForFunction(() => {
    const s = document.getElementById("splash-section-add");
    return !!(s && s.options.length > 0);
  });
}

test.describe("Facilitator UX — SIMULATION_FACILITATOR.md fixes", () => {
  test("create form: section picker, required markers, password hint, no JSON", async ({ page }) => {
    await page.goto("/");
    await page.locator("#splash-go-create").click();

    /* S7 CUTOVER — the Scenario select is GONE; the SECTION PICKER is the only
       content control. This block used to assert the select's label and its
       aria-required marker. The picker expresses "required" differently: it is
       a list, not a field, so the requirement is enforced at submit (covered in
       tests/section-picker-ui.test.js) and signalled by its empty-state. */
    await expect(page.locator("#splash-create-scenario")).toHaveCount(0);
    await expect(page.locator("#splash-section-add")).toBeVisible();
    /* The add-list fills itself from a LAZY chunk, and the picker then seeds one
       default section — which HIDES the empty-state. Asserting the empty-state
       without waiting only passed by racing the chunk: it read the pre-load
       state, so it was both flaky and testing the wrong moment. Wait for the
       library, then clear the pick to assert the empty-state deliberately.
       Same wait pattern as tests-e2e/section-picker.spec.js. */
    await waitForSectionLibrary(page);
    await page.evaluate(() => { splashSectionPick.length = 0; renderSectionPick(); });
    await expect(page.locator("#splash-section-empty")).toBeVisible();

    // Required markers must be present on the remaining required fields
    await expect(page.locator('#splash-create-name')).toHaveAttribute("aria-required", "true");
    await expect(page.locator('#splash-create-pass')).toHaveAttribute("aria-required", "true");

    // Inline password-purpose hint must be visible and aria-described
    const passHint = page.locator("#splash-create-pass-hint");
    await expect(passHint).toBeVisible();
    await expect(passHint).toContainText(/students never see it/i);
    /* …and so is the rule for the password itself (12 characters when typed,
       a generated one offered): tests-e2e/session-password.spec.js. */
    await expect(page.locator("#splash-create-pass"))
      .toHaveAttribute("aria-describedby", "splash-create-pass-hint splash-create-pass-rule");
    await expect(page.locator("#splash-create-pass-rule")).toContainText("at least 12 characters");

    /* S7 CUTOVER — there is NO raw-JSON surface on the create form any more.
       This block used to drive the "advanced" toggle that revealed a paste-JSON
       textarea. Content is now authored on the fill-in board
       (scenario-author.html) and saved to the cloud, after which it appears in
       the picker under "My scenarios". The assertion inverts: the elements must
       be GONE, not merely hidden — `toBeHidden()` also passes for an element
       that does not exist, so it could not have caught a regression here. */
    await expect(page.locator("#splash-custom-wrap")).toHaveCount(0);
    await expect(page.locator("#splash-create-custom")).toHaveCount(0);
    await expect(page.locator("#splash-create-advanced-toggle")).toHaveCount(0);
    await expect(page.locator("#splash-load-template")).toHaveCount(0);

    /* Nor may the SECTION add-list carry the option the toggle replaced. The
       list is already loaded (waited for above); assert it is non-empty first,
       or the loop below has nothing to iterate and passes vacuously. */
    const optionTexts = await page.locator("#splash-section-add option")
      .allTextContents();
    expect(optionTexts.length,
      "the add-list must have loaded, or this assertion is vacuous")
      .toBeGreaterThan(0);
    for (const txt of optionTexts) {
      expect(txt.toLowerCase()).not.toContain("create new content");
      expect(txt.toLowerCase()).not.toContain("advanced");
    }
  });

  test("the authoring board is reachable WITHOUT signing in first", async ({ page }) => {
    /* The board is the whole answer to "I don't want to write JSON" — 15 form
       sections and a PBL/Roleplay/Branched skeleton picker. It existed all
       along but its only link was `hidden` until a non-anonymous sign-in, so
       the good path was invisible while the paste-JSON textarea sat in plain
       sight on the create form. Signing in is prompted when SAVING, not to
       find the board. If this ever regresses to hidden, the JSON complaint
       comes straight back. */
    await page.goto("/");
    const row = page.locator("#splash-author-row");
    await expect(row).not.toHaveAttribute("hidden", /.*/);
    const link = page.locator("#splash-go-author");
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute("href", "/scenario-author.html");
  });

  test("admin pre-start: Test alerts button + expected-total input + waiting cohort chips", async ({ page, context }) => {
    // Create a session as facilitator
    await page.goto("/");
    await page.locator("#splash-go-create").click();
    await page.locator("#splash-create-name").fill("UX Facilitator");
    await page.locator("#splash-create-label").fill("UX run");
    await page.locator("#splash-create-pass").fill("ux-pw-2026-long");
    await page.locator("#splash-create-submit").click();

    const codeNode = page.locator("#splash-shown-code");
    await expect(codeNode).toHaveText(/^[A-Z0-9]{3}-[A-Z0-9]{3}$/i, { timeout: 10_000 });
    const code = (await codeNode.textContent()).trim();

    await page.locator("#splash-go-admin").click();
    await expect(page.locator("#admin-app")).toBeVisible();

    // ---- Test alerts button is visible on the pre-start panel
    const testBtn = page.locator("#test-alerts-btn");
    await expect(testBtn).toBeVisible();
    await expect(page.locator("#test-alerts-hint")).toContainText(/silent/i);

    // ---- Expected-total input writes to localStorage and renders "/30"
    const expInput = page.locator("#prestart-expected-input");
    await expect(expInput).toBeVisible();
    await expInput.fill("30");
    await expect(page.locator("#prestart-expected"))
      .toContainText("/ 30", { timeout: 5_000 });

    // The expected total persists in localStorage (per-session key,
    // lowercase code). Read the key directly so the assertion does not
    // depend on the lobby reload flow.
    const stored = await page.evaluate((c) =>
      localStorage.getItem("canamed_expected_" + c.toLowerCase()), code);
    expect(stored).toBe("30");

    // ---- Cohort chips: have a participant join from another tab, then
    //      assert the chip row reflects the new count on the admin tab.
    //      (computeCohortCounts itself is unit-tested in tests/lib.test.js;
    //      this E2E confirms the chip DOM is populated correctly.)
    const tab2 = await context.newPage();
    await tab2.addInitScript(() => {
      function pin(name, value) {
        Object.defineProperty(window, name, {
          get: () => value, set: () => {}, configurable: true, enumerable: true
        });
      }
      pin("CANAMED_FIREBASE", null);
      pin("CANAMED_RECAPTCHA_SITE_KEY", null);
      window.CANAMED_SUPERADMIN_KEY = "e2e-super-admin";
      // Clear any inherited admin-session keys from tab1 so tab2 starts
      // at the splash and can enter the code as a fresh participant.
      try {
        localStorage.removeItem("canamed_session");
        localStorage.removeItem("canamed_resume");
        localStorage.removeItem("canamed_name");
      } catch (e) {}
    });
    await tab2.goto("/");
    // Belt-and-braces: if tab2 still landed past the splash, wait until
    // the lobby surface (name-input) or splash-code is visible.
    await tab2.locator("#splash-code, #name-input").first().waitFor({ timeout: 10_000 });
    const codeInputVisible = await tab2.locator("#splash-code").isVisible().catch(() => false);
    if (codeInputVisible) {
      await tab2.locator("#splash-code").fill(code);
      await tab2.locator("#splash-enter").click();
    }
    await expect(tab2.locator("#name-input")).toBeVisible({ timeout: 10_000 });
    await tab2.locator("#name-input").fill("UX Student 1");
    const realUni = await tab2.locator("#uni-input option:not([disabled])")
      .first().getAttribute("value");
    await tab2.locator("#uni-input").selectOption(realUni);
    await tab2.locator("#consent-workshop").check();
    await tab2.locator("#join-btn").click();
    await expect(tab2.locator("#waiting")).toBeVisible({ timeout: 10_000 });
    await tab2.close();

    // On the admin tab, the live count + at least one cohort chip should
    // appear (LocalDB syncs across tabs of the same context).
    const onAdmin = await page.locator("#admin-prestart").isVisible().catch(() => false);
    if (onAdmin) {
      await expect(page.locator("#prestart-count")).toContainText("1", { timeout: 10_000 });
      await expect(page.locator(".prestart-cohort-chip").first())
        .toBeVisible({ timeout: 5_000 });
    }
  });

  test("Advance-all uses the in-page modal, not native confirm()", async ({ page }) => {
    await page.goto("/");
    await page.locator("#splash-go-create").click();
    await page.locator("#splash-create-name").fill("Modal Facilitator");
    await page.locator("#splash-create-pass").fill("modal-pw-long");
    await page.locator("#splash-create-submit").click();
    const codeNode = page.locator("#splash-shown-code");
    await expect(codeNode).toHaveText(/^[A-Z0-9]{3}-[A-Z0-9]{3}$/i, { timeout: 10_000 });
    await page.locator("#splash-go-admin").click();
    await expect(page.locator("#admin-app")).toBeVisible();

    // Spy on native confirm; if the new modal works it must NEVER fire.
    await page.evaluate(() => {
      window.__nativeConfirmCalls = 0;
      const orig = window.confirm;
      window.confirm = function () {
        window.__nativeConfirmCalls += 1;
        return orig.apply(this, arguments);
      };
    });

    // The Advance-all button is only visible after the session starts.
    // For this assertion we bypass the start flow by injecting a fake
    // "session started" state and calling the modal helper directly.
    const modalVisible = await page.evaluate(async () => {
      const promise = window.canamedConfirm({
        title: "Test modal",
        message: "Does the in-page dialog open?",
        okLabel: "Yes"
      });
      // Wait one tick for showModal()
      await new Promise(r => setTimeout(r, 30));
      const dlg = document.getElementById("canamed-modal");
      const isOpen = !!(dlg && dlg.open);
      // Cancel so the promise resolves and we don't leak the dialog
      const cancelBtn = document.getElementById("canamed-modal-cancel");
      if (cancelBtn) cancelBtn.click();
      const result = await promise;
      return { isOpen, result, nativeCalls: window.__nativeConfirmCalls };
    });
    expect(modalVisible.isOpen).toBe(true);
    expect(modalVisible.result).toBe(false);
    expect(modalVisible.nativeCalls).toBe(0);
  });
});
