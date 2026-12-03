/* tests-e2e/room-walk.js
 *
 * Walk a real room in LOCAL mode, shared by the a11y project specs
 * (a11y-states, a11y-reduced-motion) and keyboard-journey.spec.js. Not a
 * spec. A facilitator page and a participant tab live in ONE browser context
 * because LocalDB syncs across the tabs of a context. The recipe is the one
 * modA-chat-wait.spec.js, answers-bucket-routing.spec.js and a11y.spec.js use.
 */

// @ts-check
const { expect } = require("@playwright/test");

/* Tours suppressed (axe would otherwise scan the overlay mid fade-in, as
   a11y.spec.js explains), the chat's one-time consent pre-accepted
   (modA-chat-controls.spec.js covers that gate) and the resume keys cleared
   so a second tab shows the splash. */
async function participantInit(page, theme) {
  await page.addInitScript((t) => {
    // LOCAL mode for a second tab too (the fixture only pins `page`).
    function pin(name, value) {
      Object.defineProperty(window, name, { get: () => value, set: () => {}, configurable: true, enumerable: true });
    }
    pin("CANAMED_FIREBASE", null);
    pin("CANAMED_RECAPTCHA_SITE_KEY", null);
    try {
      localStorage.removeItem("canamed_session");
      localStorage.removeItem("canamed_resume");
      localStorage.removeItem("canamed_name");
      localStorage.setItem("canamed_tour_done", "v1");
      localStorage.setItem("canamed_tour_admin_done", "v1");
      localStorage.setItem("canamed_tour_student_done", "v1");
      localStorage.setItem("canamed_tour_student_moda_done", "v1");
      localStorage.setItem("canamedModALLMConsent", "1");
      if (t) localStorage.setItem("canamed_theme", t);
    } catch (e) {}
  }, theme || "");
}

/* Facilitator creates a session and opens the dashboard (same recipe as
   modA-chat-wait.spec.js / a11y.spec.js). */
/* A PBL section then a roleplay section, so the room has Module A AND
   Module B (the create form's default is one PBL section) — the same picks
   as answers-bucket-routing.spec.js. */
const PICK = ["chronic-pain-pbl", "jaundice-roleplay"];

async function createAndOpenAdmin(page, label) {
  await page.goto("/");
  await page.locator("#splash-go-create").click();
  await page.locator("#splash-create-name").fill("A11y States Fac");
  await page.locator("#splash-create-label").fill(label);
  await page.evaluate(() => window.CanamedLoader.ensureCaseContent());
  await page.waitForFunction(() => {
    const s = document.getElementById("splash-section-add");
    return !!(s && s.options.length > 0);
  });
  await page.evaluate((ids) => {
    // @ts-ignore — splash globals
    splashSectionPick.length = 0;
    // @ts-ignore
    ids.forEach((i) => splashSectionPick.push(i));
    // @ts-ignore
    renderSectionPick();
  }, PICK);
  await page.locator("#splash-create-pass").fill("a11y-states-pw-long");
  await page.locator("#splash-create-submit").click();
  const codeNode = page.locator("#splash-shown-code");
  await expect(codeNode).toHaveText(/^[A-Z0-9]{3}-[A-Z0-9]{3}$/i, { timeout: 10_000 });
  const code = (await codeNode.textContent()).trim();
  await page.locator("#splash-go-admin").click();
  await expect(page.locator("#admin-app")).toBeVisible({ timeout: 10_000 });
  return code;
}

async function joinAsParticipant(context, code, theme) {
  const tab2 = await context.newPage();
  tab2.on("dialog", (d) => { try { d.accept(); } catch (_) {} });
  await participantInit(tab2, theme);
  await tab2.goto("/");
  await tab2.locator("#splash-code").fill(code);
  await tab2.locator("#splash-enter").click();
  await expect(tab2.locator("#name-input")).toBeVisible({ timeout: 10_000 });
  await tab2.locator("#name-input").fill("A11y States Student");
  const uni = await tab2.locator("#uni-input option:not([disabled])").first().getAttribute("value");
  await tab2.locator("#uni-input").selectOption(uni);
  await tab2.locator("#consent-workshop").check();
  const joinBtn = tab2.locator("#join-btn");
  await expect(joinBtn).toBeEnabled({ timeout: 5000 });
  await joinBtn.click();
  await expect(tab2.locator("#waiting")).toBeVisible({ timeout: 10_000 });
  return tab2;
}

/* Click a facilitator control that may ask for confirmation in the in-page
   <dialog>; when it does, run `onDialog` with the dialog open, then confirm. */
async function clickMaybeConfirm(page, locator, onDialog) {
  await locator.dispatchEvent("click");
  const dlg = page.locator("#canamed-modal");
  const opened = await dlg.waitFor({ state: "visible", timeout: 2000 }).then(() => true, () => false);
  if (opened) {
    if (onDialog) await onDialog();
    // A confirmation can be followed by a second one (the same <dialog>,
    // re-filled): confirm until it stays closed.
    for (let i = 0; i < 4 && await dlg.isVisible(); i++) {
      await page.locator("#canamed-modal-confirm").dispatchEvent("click");
      await page.waitForTimeout(300);
    }
    await expect(dlg).toBeHidden();
  }
  return opened;
}

const advanceBtn = (page) => page.getByRole("button", { name: /^Advance\s*→?$/ }).first();

/* Advance the room from the dashboard until the participant shows `stageId`. */
async function advanceTo(page, tab2, stageId) {
  for (let i = 0; i < 6; i++) {
    if (await tab2.locator("#" + stageId).isVisible()) return;
    await expect(advanceBtn(page)).toBeVisible({ timeout: 10_000 });
    await clickMaybeConfirm(page, advanceBtn(page));
    await tab2.waitForTimeout(400);
  }
  await expect(tab2.locator("#" + stageId)).toBeVisible({ timeout: 10_000 });
}

module.exports = { PICK, participantInit, createAndOpenAdmin, joinAsParticipant, clickMaybeConfirm, advanceBtn, advanceTo };
