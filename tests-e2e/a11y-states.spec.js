/* tests-e2e/a11y-states.spec.js
 *
 * axe-core (WCAG 2.1 A + AA) on the states a11y.spec.js does not reach.
 * Same threshold: serious and critical findings fail; moderate and minor
 * ones are attached to the report as annotations. No axe rule is disabled.
 *
 * States covered here:
 *   - a whole room, walked for real by a facilitator and a participant in one
 *     browser context (LocalDB syncs across its tabs): the facilitator's
 *     Start confirmation <dialog>, the facilitator dashboard after Start, the
 *     Module A chat with a question asked and answered (stub patient), Module
 *     B (role picked, then the exchange phase), the wrap-up with the
 *     post-test and survey cards, a post-test question, and the survey form;
 *   - the room view (stages 0 to 2) in the dark theme;
 *   - the account dialog, and the withdrawal and deletion confirmations
 *     opened from it (each scanned with the dialog open);
 *   - the teaching-session lobby (information notice instead of consent
 *     boxes) and its "could not load this session's settings" state;
 *   - the standalone pages: compliance.html, verify.html, revisit.html,
 *     healthcheck.html, scenario-author.html.
 *
 * Known issues are excluded node by node (never rule by rule) with a reason
 * and a follow-up link; each one is listed in
 * docs/Third_session/PBL_platform/ARCHITECTURE/ACCESSIBILITY_AUDIT.md.
 */

// @ts-check
const { test, expect } = require("./fixtures.js");
const { scan } = require("./a11y-helpers.js");
const { participantInit, createAndOpenAdmin, joinAsParticipant, clickMaybeConfirm, advanceBtn, advanceTo } = require("./room-walk.js");

test.use({ serviceWorkers: "block" });

test.describe("Accessibility (axe-core) — in-room states and dialogs", () => {
  test("a whole room: Start dialog, dashboard, Module A chat, Module B, wrap-up, post-test, survey",
    async ({ page, context }, testInfo) => {
      test.setTimeout(180_000);
      await participantInit(page);
      const code = await createAndOpenAdmin(page, "A11y whole-room walk");
      const tab2 = await joinAsParticipant(context, code);

      await expect(page.locator("#admin-prestart")).toBeVisible({ timeout: 10_000 });
      await expect(page.locator("#prestart-count")).not.toHaveText("0", { timeout: 10_000 });
      // One participant makes an unbalanced room, so Start always asks first:
      // the in-page <dialog> is scanned open.
      expect(await clickMaybeConfirm(page, page.locator("#start-session-btn"),
        () => scan(page, testInfo, "Start confirmation dialog")), "Start opened its confirmation").toBe(true);
      await expect(tab2.locator("#app")).toBeVisible({ timeout: 15_000 });

      // Facilitator dashboard after Start (room rows, Advance controls).
      await expect(advanceBtn(page)).toBeVisible({ timeout: 10_000 });
      await scan(page, testInfo, "facilitator dashboard after Start");

      // Module A — ask the stub patient one question, scan with the answer shown.
      await advanceTo(page, tab2, "stage-1");
      await expect(tab2.locator("#modA-chat-panel")).toBeVisible({ timeout: 10_000 });
      await tab2.locator("#modA-chat-input").fill("Any fever or weight loss?");
      await tab2.locator("#modA-chat-send").dispatchEvent("click");
      await expect(tab2.locator(".moda-chat-bub-user").first()).toBeVisible({ timeout: 10_000 });
      await expect(tab2.locator(".moda-chat-bub-assistant").first()).toBeVisible({ timeout: 10_000 });
      await scan(tab2, testInfo, "Module A chat, after one exchange");

      // Module B — a role picked (setup phase), then the exchange phase.
      await advanceTo(page, tab2, "stage-2");
      await tab2.locator('#modB-role-picker .role-chip[data-role="physician"]').dispatchEvent("click");
      await expect(tab2.locator('#modB-role-picker .role-chip[data-role="physician"]'))
        .toHaveAttribute("aria-checked", "true");
      await scan(tab2, testInfo, "Module B, setup phase with a role picked");
      await tab2.evaluate(() => window.setModBPhase && window.setModBPhase(2));
      await expect(tab2.locator("#stage-2 .answers-card-modB-exchange")).toBeVisible();
      await scan(tab2, testInfo, "Module B, exchange phase");

      // Wrap-up with the post-test and survey cards, then each one opened.
      await advanceTo(page, tab2, "stage-4");
      await expect(tab2.locator("#posttest-start-btn")).toBeVisible({ timeout: 15_000 });
      await expect(tab2.locator("#survey-start-btn")).toBeVisible({ timeout: 15_000 });
      await scan(tab2, testInfo, "wrap-up with post-test and survey cards");
      await tab2.locator("#posttest-start-btn").dispatchEvent("click");
      await expect(tab2.locator("#posttest-body .test-option").first()).toBeVisible();
      await scan(tab2, testInfo, "post-test, first question");
      await tab2.locator("#survey-start-btn").dispatchEvent("click");
      await expect(tab2.locator("#survey-body .survey-section").first()).toBeVisible();
      await scan(tab2, testInfo, "feedback survey form");

      // Facilitator dashboard at the last stage.
      await scan(page, testInfo, "facilitator dashboard at the wrap-up");
      await tab2.close();
    });

  test("the room view (stages 0 to 2) in the dark theme", async ({ page, context }, testInfo) => {
    test.setTimeout(120_000);
    await participantInit(page);
    const code = await createAndOpenAdmin(page, "A11y dark room");
    const tab2 = await joinAsParticipant(context, code, "dark");
    await expect(page.locator("#prestart-count")).not.toHaveText("0", { timeout: 10_000 });
    await clickMaybeConfirm(page, page.locator("#start-session-btn"));
    await expect(tab2.locator("#app")).toBeVisible({ timeout: 15_000 });
    await expect(tab2.locator("html")).toHaveAttribute("data-theme", "dark");
    await scan(tab2, testInfo, "room stage 0, dark theme");
    await advanceTo(page, tab2, "stage-1");
    await expect(tab2.locator("#modA-chat-panel")).toBeVisible({ timeout: 10_000 });
    await scan(tab2, testInfo, "room stage 1 (Module A), dark theme");
    await advanceTo(page, tab2, "stage-2");
    await scan(tab2, testInfo, "room stage 2 (Module B), dark theme");
    await tab2.close();
  });

  /* The account dialog with a signed-in participant stood in, as
     account-dialog.spec.js and teaching-mode.spec.js do (LOCAL mode signs
     nobody in; the dialog reads only uid and email). */
  test("account dialog, and the withdrawal and deletion confirmations", async ({ page }, testInfo) => {
    await page.goto("/");
    await page.waitForFunction(() =>
      typeof dbInit === "function" && !!(window.CanamedLoader && window.CanamedLoader.ensureAccountUI));
    await page.evaluate(async () => {
      dbInit();
      currentUser = { uid: "u_local", email: "local@example.test", isAnonymous: false };
      const now = Date.now();
      await db.ref("users/u_local/history/res-111").set({ code: "res-111", joinedAt: now - 2000 });
      await db.ref("users/u_local/history/tea-222").set({ code: "tea-222", joinedAt: now - 1000, teaching: true });
      await window.CanamedLoader.ensureAccountUI();
      openAccountDialog();
    });
    await expect(page.locator("#account-dialog")).toBeVisible();
    await expect(page.locator("#account-history .account-history-row")).toHaveCount(2);
    await scan(page, testInfo, "account dialog");

    const rows = page.locator("#account-history .account-history-row");
    await rows.filter({ hasText: "RES-111" }).locator(".account-history-withdraw").dispatchEvent("click");
    await expect(page.locator("#canamed-modal-title")).toHaveText("Withdraw research consent?");
    await scan(page, testInfo, "withdrawal confirmation dialog");
    await page.locator("#canamed-modal-cancel").dispatchEvent("click");
    await expect(page.locator("#canamed-modal")).toBeHidden();

    await rows.filter({ hasText: "TEA-222" }).locator(".account-history-withdraw").dispatchEvent("click");
    await expect(page.locator("#canamed-modal-title")).toHaveText("Request deletion of your data?");
    await scan(page, testInfo, "deletion request dialog");
    await page.locator("#canamed-modal-cancel").dispatchEvent("click");
  });
});

/* ---- Teaching sessions (helpers as in teaching-mode.spec.js) ---- */

/* firebase-config.js ships the deployed LTI gateway, which a test must never
   call: pin it to null before any page script runs. */
async function pinGatewayOff(page) {
  await page.addInitScript(() => {
    Object.defineProperty(window, "CANAMED_LTI_GATEWAY", { get: () => null, set: () => {}, configurable: true });
  });
}

async function createSession(page, purpose) {
  await page.goto("/");
  await page.locator("#splash-go-create").dispatchEvent("click");
  await page.locator("#splash-create-name").fill("A11y Teaching Fac");
  await page.locator("#splash-create-label").fill("a11y purpose " + purpose);
  await page.locator("#splash-create-pass").fill("a11y-teaching-pw-long");
  if (purpose === "teaching") await page.locator("#splash-create-purpose").selectOption("teaching");
  await page.locator("#splash-create-submit").dispatchEvent("click");
  const codeNode = page.locator("#splash-shown-code");
  await expect(codeNode).toHaveText(/^[A-Z0-9]{3}-[A-Z0-9]{3}$/i, { timeout: 15_000 });
  return (await codeNode.textContent()).trim().toLowerCase();
}

async function openLobby(page, code) {
  await page.goto("/?s=" + encodeURIComponent(code));
  await expect(page.locator("#splash")).toBeHidden({ timeout: 15_000 });
  await expect(page.locator("#name-input")).toBeVisible();
}

/* Refuse every later read of a session's purpose, the way the database
   refuses one (a rejected once()) — LocalDB has no rules. */
async function refusePurposeReads(page) {
  await page.addInitScript(() => {
    let cls;
    Object.defineProperty(window, "LocalRef", {
      configurable: true,
      get: () => cls,
      set: (v) => {
        cls = v;
        const once = v.prototype.once;
        v.prototype.once = function () {
          return /\/purpose$/.test(this._path)
            ? Promise.reject(Object.assign(new Error("permission_denied"), { code: "PERMISSION_DENIED" }))
            : once.apply(this, arguments);
        };
      }
    });
  });
}

test.describe("Accessibility (axe-core) — teaching-session lobby", () => {
  test.describe.configure({ timeout: 90_000 });

  test("the lobby of a teaching session (information notice, no consent boxes)", async ({ page }, testInfo) => {
    await pinGatewayOff(page);
    const code = await createSession(page, "teaching");
    await openLobby(page, code);
    await expect(page.locator("#teaching-notice")).toBeVisible();
    await scan(page, testInfo, "teaching-session lobby");
  });

  test("the lobby when the session's settings could not be loaded", async ({ page }, testInfo) => {
    await pinGatewayOff(page);
    const code = await createSession(page, "teaching");
    await refusePurposeReads(page);
    await openLobby(page, code);
    await expect(page.locator("#purpose-unknown")).toBeVisible({ timeout: 15_000 });
    await scan(page, testInfo, "lobby, settings could not load");
  });
});

/* ---- Standalone pages ---- */

test.describe("Accessibility (axe-core) — standalone pages", () => {
  test("compliance.html", async ({ page }, testInfo) => {
    await page.goto("/compliance.html");
    await expect(page.locator("h1").first()).toBeVisible();
    await scan(page, testInfo, "compliance.html");
  });

  test("verify.html — empty form, then a result", async ({ page }, testInfo) => {
    await page.goto("/verify.html");
    await page.waitForFunction(() =>
      typeof window.credentialNameHash === "function" && !!document.getElementById("verify-form"));
    await scan(page, testInfo, "verify.html, empty");
    await page.fill("#verify-id", "CNM-T582B-V53WX");
    await page.fill("#verify-name", "Someone");
    await page.locator("#verify-submit").dispatchEvent("click");
    await expect(page.locator("#verify-result")).not.toBeEmpty({ timeout: 10_000 });
    await scan(page, testInfo, "verify.html, with a result");
  });

  test("revisit.html — a question, then answered", async ({ page }, testInfo) => {
    await page.goto("/revisit.html?s=chronic-pain-opioids&lang=en");
    const firstCard = page.locator("#revisit-app .q-card").first();
    await expect(firstCard.locator(".q-opt").first()).toBeVisible({ timeout: 10_000 });
    await scan(page, testInfo, "revisit.html, first question");
    await firstCard.locator(".q-opt").first().dispatchEvent("click");
    await expect(firstCard.locator(".q-exp")).toBeVisible();
    await scan(page, testInfo, "revisit.html, answered");
  });

  test("healthcheck.html", async ({ page }, testInfo) => {
    await page.goto("/healthcheck.html");
    await expect(page.locator("#hc-list")).toBeVisible();
    // Let the checks settle from "…" to their verdicts before scanning.
    await page.waitForTimeout(1500);
    await scan(page, testInfo, "healthcheck.html");
  });

  test("healthcheck.html in the dark theme", async ({ page }, testInfo) => {
    await page.addInitScript(() => { try { localStorage.setItem("canamed_theme", "dark"); } catch (e) {} });
    await page.goto("/healthcheck.html");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(page.locator("#hc-list")).toBeVisible();
    await page.waitForTimeout(1500);
    await scan(page, testInfo, "healthcheck.html, dark theme");
  });

  test("scenario-author.html", async ({ page }, testInfo) => {
    await page.goto("/scenario-author.html");
    await expect(page.locator("h1").first()).toBeVisible();
    await page.waitForLoadState("networkidle");
    await scan(page, testInfo, "scenario-author.html");
  });
});
