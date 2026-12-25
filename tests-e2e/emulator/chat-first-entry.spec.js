/* tests-e2e/emulator/chat-first-entry.spec.js
 *
 * The patient chat is VISIBLE on a participant's first entry into a room.
 *
 * roomChat/<session>/<room> may be read by whoever holds the room claim
 * (roomOf/<uid>). Until shell v220 the client attached the chat's listener as
 * soon as the chat scripts were loaded, whether or not the claim had been
 * written. When the scripts won, the rules refused the listener, the SDK
 * dropped it, and nothing attached it again: questions and replies were saved,
 * and nobody saw one until they reloaded the page. Found by a rehearsal on the
 * live site (4 participants of 4).
 *
 * WHY NO OTHER SPEC SAW IT. LOCAL mode has no rules, so nothing is refused;
 * and a participant who RELOADS already holds the claim, so the second entry
 * always worked.
 *
 * THE RACE IS FORCED, not hoped for: the chat scripts are loaded while the
 * participants are still in the waiting room, so on entry the chat starts at
 * once, before a claim can have made its round trip. Left to chance, a slow
 * script download would let the broken client pass.
 *
 * Each participant is a browser CONTEXT of their own (a second page in one
 * context is the same anonymous account). The database is asserted before the
 * screen: a missing turn and an invisible one are different faults.
 */

// @ts-check
const { test, expect, useEmulator, dbReadAsOwner } = require("./fixtures.js");

const QUESTION = "Where exactly does it hurt?";

async function confirmIfAsked(page) {
  const ok = page.locator("#canamed-modal[open] #canamed-modal-confirm");
  if (await ok.waitFor({ state: "visible", timeout: 3_000 }).then(() => true, () => false)) await ok.click();
}

async function joinWaitingRoom(browser, code, name, university) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await useEmulator(page);
  await page.goto("/");
  await page.locator("#splash-code").fill(code);
  await page.locator("#splash-enter").click();
  await expect(page.locator("#name-input")).toBeVisible({ timeout: 15_000 });
  await page.locator("#name-input").fill(name);
  await page.locator("#consent-workshop").check();
  await page.locator("#uni-input").selectOption(university);
  await expect(page.locator("#uni-input")).toHaveValue(university);
  await expect(page.locator("#join-btn")).toBeEnabled({ timeout: 10_000 });
  await page.locator("#join-btn").click();
  await expect(page.locator("#waiting")).toBeVisible({ timeout: 15_000 });
  /* Force the race (see the header). */
  await page.evaluate(() => /** @type {any} */ (window).CanamedLoader.ensureModALlm());
  expect(await page.evaluate(() => typeof (/** @type {any} */ (window).modALLMInit)),
    "fixture: the chat scripts are loaded before the room is entered").toBe("function");
  return { ctx, page, uid: await page.evaluate(() => firebase.auth().currentUser.uid) };
}

test("the patient chat shows on a FIRST entry, to the one who asked and to a teammate", async ({ page, browser }) => {
  test.setTimeout(120_000);

  await page.goto("/");
  await page.locator("#splash-go-create").click();
  await page.locator("#splash-create-name").fill("Emu Fac");
  await page.locator("#splash-create-label").fill("chat first entry");
  await page.locator("#splash-create-pass").fill("emu-pw-long-enough");
  await page.locator("#splash-create-submit").click();
  const codeNode = page.locator("#splash-shown-code");
  await expect(codeNode).toHaveText(/^[A-Z0-9]{3}-[A-Z0-9]{3}$/i, { timeout: 20_000 });
  const code = ((await codeNode.textContent()) || "").trim();
  await page.locator("#splash-go-admin").click();
  await expect(page.locator("#admin-prestart")).toBeVisible({ timeout: 15_000 });

  const asker = await joinWaitingRoom(browser, code, "Asker", "Caen");
  const mate = await joinWaitingRoom(browser, code, "Mate", "Nagoya");
  expect(asker.uid, "two participants, two accounts").not.toBe(mate.uid);

  await expect(page.locator("#prestart-count")).toContainText("2", { timeout: 15_000 });
  await page.locator("#roomcount-input").selectOption("1");
  await page.locator("#start-session-btn").click();
  await confirmIfAsked(page);
  for (const p of [asker, mate]) await expect(p.page.locator("#app")).toBeVisible({ timeout: 20_000 });
  await page.locator("#advance-all-btn").click();
  await confirmIfAsked(page);
  for (const p of [asker, mate]) {
    await expect(p.page.locator("#stage-indicator")).toContainText("Stage 2", { timeout: 20_000 });
    await expect(p.page.locator("#modA-chat-panel")).toBeVisible({ timeout: 15_000 });
  }

  await asker.page.locator("#modA-chat-panel .moda-chat-consent-btn").click();
  await asker.page.locator("#modA-chat-input").fill(QUESTION);
  await asker.page.locator("#modA-chat-send").click();

  /* The DATABASE: both turns were saved. */
  const chatPath = "roomChat/" + code.toLowerCase() + "/Room 1";
  await expect.poll(
    async () => Object.values((await dbReadAsOwner(chatPath)) || {}).map((t) => t.role).sort(),
    { message: "the question and the reply are saved", timeout: 20_000 }
  ).toEqual(["assistant", "user"]);

  /* The SCREEN: both participants see both turns, with no reload. */
  for (const p of [asker, mate]) {
    const who = p === asker ? "the asker" : "the teammate";
    const chat = p.page.locator("#modA-chat-transcript");
    await expect(chat.locator(".moda-chat-bub-user"), who + " sees the question").toHaveText(QUESTION, { timeout: 10_000 });
    await expect(chat.locator(".moda-chat-bub-assistant"), who + " sees the reply").toHaveText(/\S/, { timeout: 10_000 });
  }

  await asker.ctx.close();
  await mate.ctx.close();
});
