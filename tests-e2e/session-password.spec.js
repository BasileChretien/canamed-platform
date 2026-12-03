/* tests-e2e/session-password.spec.js
 *
 * The facilitator's session password can be guessed online without limit (the
 * rules cannot count the attempts of clients that sign in anonymously at
 * will), so its strength is the defence. At the moment a password is SET:
 *
 *   - the create form offers a random one, filled in when the form opens and
 *     shown in clear so that it can be copied; "Generate another" draws again;
 *   - a typed one is masked, and needs 12 characters;
 *   - the same rule in the lobby's "set or recover the admin password" panel.
 *
 * ENTERING a password is not touched: a session that was created with a short
 * one before this rule still opens with it.
 *
 * Routed to desktop + iPhone + iPad + Android by playwright.config.js. The pure
 * parts (the generator, the rule, where it is applied) are in
 * tests/session-password.test.js.
 */

// @ts-check
const { test, expect } = require("./fixtures.js");

// The create flow stands up real sessions; the WebKit-family projects are
// occasionally slow on the first LocalDB write under suite load (see
// lazy-locale-consent.spec.js, which retries for the same reason).
test.describe.configure({ retries: 2 });

const GENERATED = /^[abcdefghjkmnpqrstuvwxyz23456789]{4}(-[abcdefghjkmnpqrstuvwxyz23456789]{4}){3}$/;
const CODE = /^[A-Z0-9]{3}-[A-Z0-9]{3}$/i;

/* Open the create form and wait until it can create: the picker chunk is in
   (it is also what fills the password) and a section is picked. */
async function openCreateForm(page) {
  page.on("dialog", (d) => { try { d.accept(); } catch (_) {} });
  await page.goto("/");
  await page.locator("#splash-go-create").click();
  await page.evaluate(() => window.CanamedLoader.ensureCaseContent());
  await page.waitForFunction(() =>
    typeof sectionPickCsv === "function" && !!sectionPickCsv(), null, { timeout: 20_000 });
}

/* A returning facilitator: the lobby of `code`, facilitator section open. */
async function openFacilitatorLobby(page, code, name) {
  await page.goto("/");
  await page.locator("#splash-code").fill(code);
  await page.locator("#splash-enter").click();
  await expect(page.locator("#name-input")).toBeVisible({ timeout: 20_000 });
  await page.locator("#name-input").fill(name);
  await page.locator("#admin-toggle").click();
}

test.describe("Session password — strong when it is set", () => {
  test("the create form offers a generated password, shown in clear, and it opens the dashboard", async ({ page }) => {
    await openCreateForm(page);
    const pass = page.locator("#splash-create-pass");
    const again = page.locator("#splash-create-pass-gen");

    // Offered by default: nothing was typed, and the field holds a password.
    await expect(pass).toHaveValue(GENERATED);
    await expect(pass).toHaveAttribute("type", "text");
    await expect(page.locator("#splash-create-pass-rule")).toBeVisible();
    await expect(again).toBeVisible();
    const first = await pass.inputValue();

    // "Generate another" draws a different one, still shown.
    await again.dispatchEvent("click");
    await expect(pass).not.toHaveValue(first);
    await expect(pass).toHaveValue(GENERATED);
    await expect(pass).toHaveAttribute("type", "text");
    const generated = await pass.inputValue();

    // Leaving the form and coming back does not replace what is there.
    await page.locator("#splash-back-from-create").click();
    await page.locator("#splash-go-create").click();
    await expect(pass).toHaveValue(generated);

    await page.locator("#splash-create-name").fill("E2E Generated Fac");
    await page.locator("#splash-create-submit").click();
    const codeNode = page.locator("#splash-shown-code");
    await expect(codeNode).toHaveText(CODE, { timeout: 20_000 });
    const code = (await codeNode.textContent()).trim();

    // The value that was shown IS the password: it opens the dashboard later.
    await openFacilitatorLobby(page, code, "E2E Generated Fac");
    await page.locator("#admin-pass-input").fill(generated);
    await page.locator("#join-admin-btn").click();
    await expect(page.locator("#admin-app")).toBeVisible({ timeout: 20_000 });
  });

  test("a typed password is masked, refused when short, repetitive or padded with a clear message, accepted at 12", async ({ page }) => {
    await openCreateForm(page);
    const pass = page.locator("#splash-create-pass");
    const hint = page.locator("#splash-create-hint");
    await expect(pass).toHaveValue(GENERATED);

    await page.locator("#splash-create-name").fill("E2E Typed Fac");
    await pass.fill("elevenchars");                       // 11
    await expect(pass).toHaveAttribute("type", "password");   // what is typed is not shown
    await page.locator("#splash-create-submit").click();
    await expect(hint).toContainText(/at least 12 characters/i);
    await expect(hint).toHaveClass(/err/);
    await expect(page.locator("#splash-view-created")).toBeHidden();
    await expect(page.locator("#splash-view-create")).toBeVisible();
    await expect(pass).toHaveValue("elevenchars");        // nothing was thrown away

    /* Long is not enough. Twelve of one character, or twelve spaces, are among
       the first guesses made; and a space at either end is refused rather
       than trimmed, because the entry form hashes what is typed as it is. */
    await pass.fill("aaaaaaaaaaaa");
    await page.locator("#splash-create-submit").click();
    await expect(hint).toContainText(/at least 5 different characters/i);
    await pass.fill("            ");
    await page.locator("#splash-create-submit").click();
    await expect(hint).toContainText(/cannot start or end with a space/i);
    await pass.fill(" correct-horse-battery");
    await page.locator("#splash-create-submit").click();
    await expect(hint).toContainText(/cannot start or end with a space/i);
    await expect(page.locator("#splash-view-created")).toBeHidden();

    await pass.fill("twelve-chars");                      // 12
    await page.locator("#splash-create-submit").click();
    await expect(page.locator("#splash-shown-code")).toHaveText(CODE, { timeout: 20_000 });
    await expect(page.locator("#splash-view-created")).toBeVisible();

    // "Create another": the emptied field is offered a fresh password again.
    await page.locator("#splash-go-admin").waitFor();
    await page.evaluate(() => splashShowView("create"));
    await expect(pass).toHaveValue(GENERATED);
    await expect(pass).toHaveAttribute("type", "text");
  });

  test("the lobby's set / recover panel refuses a short new password, and takes a long one", async ({ page }) => {
    await openCreateForm(page);
    await page.locator("#splash-create-name").fill("E2E Reset Fac");
    await page.locator("#splash-create-pass").fill("first-password-2026");
    await page.locator("#splash-create-submit").click();
    const codeNode = page.locator("#splash-shown-code");
    await expect(codeNode).toHaveText(CODE, { timeout: 20_000 });
    const code = (await codeNode.textContent()).trim();
    const recovery = (await page.locator("#splash-recovery-code").textContent()).trim();

    await openFacilitatorLobby(page, code, "E2E Reset Fac");
    await page.locator("#forgot-pass-link").click();
    await expect(page.locator("#superadmin-panel")).toBeVisible();
    // LOCAL mode's documented super-admin key (see recovery-code.spec.js).
    await page.locator("#superadmin-key-input").fill("test");
    await page.locator("#recovery-code-input").fill(recovery);

    await page.locator("#new-pass-input").fill("short-pw");
    await page.locator("#new-pass-confirm-input").fill("short-pw");
    await page.locator("#set-pass-btn").click();
    await expect(page.locator("#admin-hint")).toContainText(/at least 12 characters/i);
    await expect(page.locator("#admin-app")).toBeHidden();

    // Same panel, same recovery code, a password of the required length.
    await page.locator("#new-pass-input").fill("second-password-2026");
    await page.locator("#new-pass-confirm-input").fill("second-password-2026");
    await page.locator("#set-pass-btn").click();
    await expect(page.locator("#admin-app")).toBeVisible({ timeout: 20_000 });
  });

  test("a session created with a short password before the rule still opens with it", async ({ page }) => {
    await openCreateForm(page);
    /* Such a session cannot be made through the form any more, so it is
       written the way the form used to: by createSession() itself, which
       stores whatever it is given. */
    const code = await page.evaluate(async () => {
      const made = await createSession("E2E Old Fac", "before the rule", "old1",
        null, null, null, null, sectionPickCsv(), sectionPickBodies().bodies, "E2E University");
      return made.code;
    });
    expect(code).toMatch(CODE);

    await openFacilitatorLobby(page, code, "E2E Old Fac");
    await page.locator("#admin-pass-input").fill("old1");
    await page.locator("#join-admin-btn").click();
    await expect(page.locator("#admin-app")).toBeVisible({ timeout: 20_000 });
  });
});
