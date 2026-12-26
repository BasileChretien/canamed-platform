/* tests-e2e/modB-observer-checklist.spec.js
 *
 * Runtime check for the Module B observer SPIKES checklist (2026-05-20):
 * a per-tab private scratchpad. Tick a step + type a note, reload, and
 * confirm the state restored from sessionStorage (no Firebase).
 *
 * Lab machines are shared, and the next student may use the same tab: the three
 * buttons out of a session, and entering another session, empty the pad and the
 * room's text boxes.
 *
 * Mode: LOCAL (forceLocalMode). Runs on the desktop browser matrix and, via the
 * testMatch entries in playwright.config.js, on the three mobile projects.
 */

// @ts-check
const { test, expect } = require("./fixtures.js");

async function revealModuleB(page) {
  await page.evaluate(() => {
    ["splash", "lobby", "waiting", "admin-app", "session-ended"].forEach(id => {
      const e = document.getElementById(id);
      if (e) e.classList.add("hidden");
    });
    document.getElementById("app").classList.remove("hidden");
    const s2 = document.getElementById("stage-2");
    if (s2) s2.classList.remove("hidden");
    document.body.classList.remove("locked");
    // The observer checklist now lives in the "Your role" reference tab — open
    // that panel (2026-06-26) before opening the (default-collapsed) checklist.
    const roleBtn = document.getElementById("refB-btn-role");
    if (roleBtn) roleBtn.setAttribute("aria-expanded", "true");
    const rolePanel = document.getElementById("refB-panel-role");
    if (rolePanel) rolePanel.hidden = false;
    // open the (default-collapsed) observer checklist
    const d = document.getElementById("observer-checklist");
    if (d) d.setAttribute("open", "");
  });
}

test.describe("Module B observer SPIKES checklist", () => {
  test("ticking a step + a note persists across a reload (per-tab, local)", async ({ page }) => {
    await page.goto("/");
    await revealModuleB(page);

    // Tick the "Knowledge" step and type a win note.
    await page.locator('#observer-spikes-list input[data-obs="k"]').check();
    await page.locator("#observer-note-win").fill("paused after the warning shot");

    // sessionStorage should now hold the state.
    const stored = await page.evaluate(() => sessionStorage.getItem("canamed_obs_spikes"));
    expect(stored, "checklist state must be written to sessionStorage").toBeTruthy();

    // Reload (same tab → sessionStorage survives) and re-reveal.
    await page.reload();
    await revealModuleB(page);

    await expect(page.locator('#observer-spikes-list input[data-obs="k"]')).toBeChecked();
    await expect(page.locator("#observer-note-win")).toHaveValue("paused after the warning shot");
    // A step we never ticked stays unchecked.
    await expect(page.locator('#observer-spikes-list input[data-obs="s"]')).not.toBeChecked();
  });

  /* Lab machines are shared, and sessionStorage outlives the reload that ends
     a visit. The buttons behind these three are pressed in leave-session.spec. */
  for (const wayOut of ["leaveAndReload", "switchSession", "forgetSavedSession"]) {
    test(`${wayOut}: the next student does not find the last observer's notes`, async ({ page }) => {
      await page.goto("/");
      await revealModuleB(page);
      await page.locator('#observer-spikes-list input[data-obs="k"]').check();
      await page.locator("#observer-note-win").fill("Alice let the silence last");
      await page.locator("#observer-note-hard").fill("Bruno gave the number too early");
      expect(await page.evaluate(() => sessionStorage.getItem("canamed_obs_spikes")),
        "fixture: the notes are stored").toContain("Bruno");

      // An answer typed but not sent would be saved under the next student's name.
      const boxes = await page.evaluate(() => {
        const all = [...document.querySelectorAll("textarea, input[type=text], input[type=password], input[type=email]")];
        all.filter((n) => !n.closest("#observer-checklist")).forEach((n) => { /** @type {any} */ (n).value = "LEFTOVER"; });
        return all.map((n) => n.id);
      });
      expect(boxes, "fixture: the room's boxes are among them").toEqual(expect.arrayContaining(
        ["name-input", "team-name-input", "hypothesis-input", "answer-input-moduleA-diagnosis", "answer-input-moduleB-practice-change"]));
      await page.evaluate(() => addEventListener("pagehide", () => sessionStorage.setItem("e2e_boxes",
        JSON.stringify([...document.querySelectorAll("textarea, input")]
          .filter((n) => /** @type {any} */ (n).value === "LEFTOVER").map((n) => n.id)))));

      // A saved answer open for editing is saved when its box loses focus, and an
      // empty box deletes it. Firefox sends that blur after pagehide.
      await page.evaluate(() => {
        const li = document.createElement("li");
        li.innerHTML = '<span class="answer-text">saved answer</span>';
        /** @type {any} */ (document.getElementById("app")).append(li);
        /** @type {any} */ (window).editAnswer("moduleA", { id: "a1", text: "saved answer" }, li);
        addEventListener("pagehide", () => sessionStorage.setItem("e2e_edit",
          /** @type {HTMLInputElement} */ (li.querySelector(".answer-edit")).value));
      });

      // Read as the page goes: a browser may put the fields back after a reload (Firefox does).
      await page.evaluate(() => addEventListener("pagehide", () => sessionStorage.setItem("e2e_left",
        JSON.stringify([...document.querySelectorAll("#observer-checklist input, #observer-checklist textarea")]
          .map((n) => (/** @type {HTMLInputElement} */ (n).type === "checkbox"
            ? /** @type {HTMLInputElement} */ (n).checked : /** @type {HTMLTextAreaElement} */ (n).value))))));
      await Promise.all([
        page.waitForEvent("load"),
        page.evaluate((f) => { setTimeout(() => /** @type {any} */ (window)[f](), 0); }, wayOut),
      ]);
      await expect(page.locator("#splash")).toBeVisible({ timeout: 15_000 });

      expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem("e2e_left") || "null")),
        "the pad as the page was left").toEqual([false, false, false, false, false, false, "", ""]);
      expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem("e2e_boxes") || "null")),
        "text boxes still filled as the page was left").toEqual([]);
      expect(await page.evaluate(() => sessionStorage.getItem("e2e_edit")),
        "a saved answer being edited is not emptied, which would delete it").toBe("saved answer");
      expect(await page.evaluate(() => sessionStorage.getItem("canamed_obs_spikes"))).toBeNull();
      await revealModuleB(page);
      await expect(page.locator('#observer-spikes-list input[data-obs="k"]')).not.toBeChecked();
      await expect(page.locator("#observer-note-win")).toHaveValue("");
      await expect(page.locator("#observer-note-hard")).toHaveValue("");
    });
  }

  /** @param {import("@playwright/test").Page} page */
  async function createSession(page) {
    await page.goto("/");
    await page.locator("#splash-go-create").click();
    await page.locator("#splash-create-name").fill("E2E Fac");
    await page.locator("#splash-create-pass").fill("e2e-observer-pw");
    await page.locator("#splash-create-submit").click();
    const code = page.locator("#splash-shown-code");
    await expect(code).toHaveText(/^[A-Z0-9]{3}-[A-Z0-9]{3}$/i, { timeout: 15_000 });
    return ((await code.textContent()) || "").trim().toLowerCase();
  }
  const pad = (page) => page.evaluate(() => sessionStorage.getItem("canamed_obs_spikes"));

  /* Nobody pressed Leave: the student walked away. */
  for (const route of ["the session was closed and a new code is typed", "a link to another session is opened"]) {
    test(`${route}: the last observer's notes are gone, and a refresh before that keeps them`, async ({ page }) => {
      test.slow();   // two sessions created, then four page loads
      const first = await createSession(page), second = await createSession(page);
      await page.evaluate((c) => localStorage.setItem("canamed_session", c), first);
      await page.goto("/");
      await expect(page.locator("#name-input")).toBeVisible({ timeout: 15_000 });
      await revealModuleB(page);
      await page.locator('#observer-spikes-list input[data-obs="k"]').check();
      await page.locator("#observer-note-win").fill("Alice let the silence last");

      await page.reload();
      await expect(page.locator("#name-input")).toBeVisible({ timeout: 15_000 });
      expect(await pad(page), "same session: a refresh keeps the notes").toContain("Alice");
      await expect(page.locator("#observer-note-win")).toHaveValue("Alice let the silence last");

      if (route.startsWith("the session was closed")) {
        await page.evaluate(() => /** @type {any} */ (window).eval('db.ref(sPath("closed")).set({ at: Date.now(), by: "E2E Fac" })'));
        await page.reload();
        await expect(page.locator("#splash-code")).toBeVisible({ timeout: 15_000 });
        // What Firefox does by itself after a reload.
        await page.evaluate(() => { /** @type {any} */ (document.getElementById("hypothesis-input")).value = "LEFTOVER"; });
        await page.locator("#splash-code").fill(second);
        await page.locator("#splash-enter").click();
      } else {
        await page.goto("/?s=" + second);
      }
      await expect(page.locator("#name-input")).toBeVisible({ timeout: 15_000 });
      expect((await page.evaluate(() => localStorage.getItem("canamed_session")) || "").toLowerCase(),
        "fixture: the tab is in the second session").toBe(second);
      expect(await pad(page)).toBeNull();
      await revealModuleB(page);
      await expect(page.locator('#observer-spikes-list input[data-obs="k"]')).not.toBeChecked();
      await expect(page.locator("#observer-note-win")).toHaveValue("");
      await expect(page.locator("#hypothesis-input")).toHaveValue("");
    });
  }
});
