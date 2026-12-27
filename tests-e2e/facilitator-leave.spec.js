/* tests-e2e/facilitator-leave.spec.js
 *
 * The dashboard's own Leave button on a shared machine: whoever comes next in
 * that tab must find neither the facilitator's name nor what was typed there.
 * The button only reloaded the page, so the name came back in the lobby's join
 * form (from localStorage, every browser) and typed text did in Firefox.
 *
 * It returns to the lobby of the same session, as its question says; the
 * participants' ways out are in leave-session.spec and modB-observer-checklist.
 *
 * Mode: LOCAL (fixtures.js), on every device project.
 */

// @ts-check
const { test, expect } = require("./fixtures.js");

const NAME = "Zebulon Fac";

/** @param {import("@playwright/test").Page} page */
async function openDashboard(page) {
  await page.goto("/");
  await page.locator("#splash-go-create").click();
  await page.locator("#splash-create-name").fill(NAME);
  await page.locator("#splash-create-label").fill("facilitator leave");
  await page.locator("#splash-create-pass").fill("e2e-fac-leave-pw");
  await page.locator("#splash-create-submit").click();
  const code = page.locator("#splash-shown-code");
  await expect(code).toHaveText(/^[A-Z0-9]{3}-[A-Z0-9]{3}$/i, { timeout: 15_000 });
  const c = ((await code.textContent()) || "").trim().toLowerCase();
  await page.locator("#splash-go-admin").click();
  await expect(page.locator("#admin-app")).toBeVisible({ timeout: 15_000 });
  return c;
}

/* Every key of this browser's storage that holds the name, but for LocalDB's
   own: that one stands in for the server. */
const keysWithName = (page) => page.evaluate((name) => [localStorage, sessionStorage].flatMap((s) =>
  Object.keys(s).filter((k) => !k.startsWith("canamed_localdb") && (s.getItem(k) || "").includes(name))), NAME);

const lastWorkshop = (page) => page.evaluate(() => JSON.parse(localStorage.getItem("canamed_last_workshop") || "null"));

const fillBoxes = (page) => page.evaluate(() => {
  const all = [...document.querySelectorAll("#admin-app textarea, #admin-app input[type=text], #admin-app input[type=password], #admin-app input[type=url]")];
  all.forEach((n) => { /** @type {any} */ (n).value = "LEFTOVER"; });
  return all.length;
});
const leftovers = (page) => page.evaluate(() => /** @type {any} */ (window).e2eLeft());

test.beforeEach(({ page }) => page.addInitScript(() => {
  /** @type {any} */ (window).e2eLeft = () => [...document.querySelectorAll("textarea, input")]
    .filter((n) => /** @type {any} */ (n).value === "LEFTOVER").map((n) => n.id);
}));

test("Leave on the dashboard: the next visitor finds neither the facilitator's name nor typed text", async ({ page }) => {
  page.on("dialog", (d) => { d.accept().catch(() => {}); });
  const code = await openDashboard(page);
  // Before v223 the "Clone last workshop" record held the name as well.
  await page.evaluate((n) => {
    const w = JSON.parse(localStorage.getItem("canamed_last_workshop") || "null");
    localStorage.setItem("canamed_last_workshop", JSON.stringify({ ...w, facilitatorName: n }));
  }, NAME);
  const record = await lastWorkshop(page);
  expect(record.label, "fixture: a record of this workshop").toBe("facilitator leave");
  expect(await keysWithName(page), "fixture: the name is kept while the dashboard is open")
    .toEqual(expect.arrayContaining(["canamed_name", "canamed_last_workshop"]));
  expect(await fillBoxes(page), "fixture: the dashboard has text boxes").toBeGreaterThan(2);
  await page.evaluate(() => addEventListener("pagehide", () =>
    sessionStorage.setItem("e2e_boxes", JSON.stringify(/** @type {any} */ (window).e2eLeft()))));

  await page.locator("#admin-leave-btn").click();

  await expect(page.locator("#admin-app")).toBeHidden({ timeout: 15_000 });
  await expect(page.locator("#name-input")).toBeVisible({ timeout: 15_000 });
  expect(await keysWithName(page)).toEqual([]);
  delete record.facilitatorName;
  expect(await lastWorkshop(page), "the rest of the record, its date included, is for the next workshop").toEqual(record);
  await expect(page.locator("#name-input")).toHaveValue("");
  expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem("e2e_boxes") || "null")),
    "text boxes still filled as the page was left").toEqual([]);
  expect(await leftovers(page), "nor put back by the browser").toEqual([]);
  expect((await page.evaluate(() => localStorage.getItem("canamed_session")) || "").toLowerCase(),
    "the lobby of the same session, as the question says").toBe(code);
});

test("a refresh of a dashboard in use does not ask 'Is this you?'", async ({ page }) => {
  await openDashboard(page);
  // Also with a student's details of an earlier session left in the browser.
  await page.evaluate(() => localStorage.setItem("canamed_resume", JSON.stringify({ sessionNum: "old-class", name: "Beatrix" })));
  await page.locator("#admin-app").dispatchEvent("click");
  await page.reload();
  await expect(page.locator("#name-input")).toHaveValue(NAME, { timeout: 15_000 });
  await page.waitForTimeout(1000);
  await expect(page.locator("#canamed-modal[open]")).toHaveCount(0);
});

test("Leave works in a tab opened before the page had clearVisitorInput()", async ({ page }) => {
  // script-admin.js is loaded on demand: a tab still on an older script.js gets the new one.
  page.on("dialog", (d) => { d.accept().catch(() => {}); });
  await openDashboard(page);
  await page.evaluate(() => { for (const f of ["clearVisitorInput", "forgetVisitor", "reloadSignedOut"]) /** @type {any} */ (window)[f] = undefined; });
  await page.locator("#admin-leave-btn").click();
  await expect(page.locator("#admin-app")).toBeHidden({ timeout: 15_000 });
  await expect(page.locator("#name-input")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("#name-input")).toHaveValue("");
});

test("Leave on the dashboard, answered No, changes nothing", async ({ page }) => {
  const asked = [];
  page.on("dialog", (d) => { asked.push(d.message()); d.dismiss().catch(() => {}); });
  await openDashboard(page);
  const n = await fillBoxes(page);
  await page.locator("#admin-leave-btn").click();
  expect(asked.join()).toContain("Leave the admin dashboard?");
  await expect(page.locator("#admin-app")).toBeVisible();
  expect((await leftovers(page)).length).toBe(n);
  expect(await keysWithName(page)).toContain("canamed_name");
});

test("Leave on the dashboard: nor by way of a participant's join, or an account, of the facilitator's own", async ({ page }) => {
  const said = [];
  page.on("dialog", (d) => { said.push(d.message()); d.accept().catch(() => {}); });
  const code = await openDashboard(page);
  await page.evaluate(({ c, n }) => {
    // They had joined their own session as a participant, to try it.
    localStorage.setItem("canamed_resume", JSON.stringify({ sessionNum: c, name: n, university: "Caen",
      consent: { workshop: true, research: false, version: CONSENT_NOTICE_VERSION, at: Date.now() } }));
    auth = { currentUser: null, signInAnonymously: () => new Promise(() => {}),
      signOut() { sessionStorage.setItem("e2e_out", "1"); return Promise.resolve(); } };
    currentUser = auth.currentUser = { uid: "u_z", email: "z@example.test", isAnonymous: false };
    currentProfile = { name: "Zebulon Profile" };
  }, { c: code, n: NAME });

  await page.locator("#admin-leave-btn").click();

  await expect(page.locator("#admin-app")).toBeHidden({ timeout: 15_000 });
  await expect(page.locator("#name-input")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("#name-input")).toHaveValue("");
  await expect(page.locator("#waiting"), "the next visitor is not joined as the facilitator").toBeHidden();
  expect(await keysWithName(page)).toEqual([]);
  expect(said.length).toBe(2);
  expect(said[1]).toContain("Zebulon Profile");
  expect(await page.evaluate(() => sessionStorage.getItem("e2e_out")), "signed out, as answered").toBe("1");
});
