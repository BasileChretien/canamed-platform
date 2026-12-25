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
 * THE SLOW CONNECTION (second test). The client stops waiting for the claim
 * after ten seconds. A claim that lands later must still bring the
 * conversation on screen, and until then the participant has the chat panel,
 * not the click-button workup it replaces. A question the participant sends
 * meanwhile waits, and is saved once the claim has landed. The page routes its own database
 * WebSocket and holds the one frame that writes roomOf/<uid>.
 *
 * Each participant is a browser CONTEXT of their own (a second page in one
 * context is the same anonymous account). The database is asserted before the
 * screen: a missing turn and an invisible one are different faults.
 */

// @ts-check
const { test, expect, useEmulator, dbReadAsOwner } = require("./fixtures.js");

const QUESTION = "Where exactly does it hurt?";
const EARLY_QUESTION = "Any fever?";

async function confirmIfAsked(page) {
  const ok = page.locator("#canamed-modal[open] #canamed-modal-confirm");
  if (await ok.waitFor({ state: "visible", timeout: 3_000 }).then(() => true, () => false)) await ok.click();
}

async function joinWaitingRoom(browser, code, name, university, holdClaimMs = 0) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await useEmulator(page);
  const held = [];
  const liveCalls = [];
  page.on("request", (r) => { if (/scw\.cloud|cloudfunctions\.net/.test(r.url())) liveCalls.push(r.url()); });
  if (holdClaimMs) {
    await page.routeWebSocket((url) => url.port === "9000", (ws) => {
      const server = ws.connectToServer();
      ws.onMessage((m) => {
        if (typeof m === "string" && /"a":"p"/.test(m) && /\/roomOf\//.test(m)) {
          held.push(m.length);
          setTimeout(() => server.send(m), holdClaimMs);
        } else {
          server.send(m);
        }
      });
      server.onMessage((m) => ws.send(m));
    });
  }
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
  return { ctx, page, held, liveCalls, uid: await page.evaluate(() => firebase.auth().currentUser.uid) };
}

/* One room, two participants, everyone on Module A. The mate's claim can be
   held back. */
async function roomOnModuleA(page, browser, mateHoldMs = 0) {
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
  const mate = await joinWaitingRoom(browser, code, "Mate", "Nagoya", mateHoldMs);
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
  }
  return { session: code.toLowerCase(), asker, mate };
}

/* Asks, and checks in the DATABASE that both turns were saved. */
async function askAndSave(session, asker) {
  await expect(asker.page.locator("#modA-chat-panel")).toBeVisible({ timeout: 15_000 });
  await asker.page.locator("#modA-chat-panel .moda-chat-consent-btn").click();
  await asker.page.locator("#modA-chat-input").fill(QUESTION);
  await asker.page.locator("#modA-chat-send").click();

  const chatPath = "roomChat/" + session + "/Room 1";
  await expect.poll(
    async () => Object.values((await dbReadAsOwner(chatPath)) || {}).map((t) => t.role).sort(),
    { message: "the question and the reply are saved", timeout: 20_000 }
  ).toEqual(["assistant", "user"]);
  expect(asker.liveCalls, "the question went to no outside language model").toEqual([]);
}

/* The SCREEN: one question, one reply, with no reload. toHaveText on a locator
   that matches two bubbles fails, so a doubled turn is caught too. */
async function seesBothTurns(who, p) {
  const chat = p.page.locator("#modA-chat-transcript");
  await expect(chat.locator(".moda-chat-bub-user"), who + " sees the question").toHaveText(QUESTION, { timeout: 10_000 });
  await expect(chat.locator(".moda-chat-bub-assistant"), who + " sees the reply").toHaveText(/\S/, { timeout: 10_000 });
}

test("the patient chat shows on a FIRST entry, to the one who asked and to a teammate", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const { session, asker, mate } = await roomOnModuleA(page, browser);
  await askAndSave(session, asker);
  await seesBothTurns("the asker", asker);
  await seesBothTurns("the teammate", mate);
  await asker.ctx.close();
  await mate.ctx.close();
});

test("a room claim that lands after the ten-second wait still brings the conversation, and the chat panel is there meanwhile", async ({ page, browser }) => {
  test.setTimeout(150_000);
  const { session, asker, mate } = await roomOnModuleA(page, browser, 25_000);
  const claim = () => dbReadAsOwner("sessions/" + session + "/roomOf/" + mate.uid);

  /* Meanwhile: the chat, not the buttons it replaces. */
  await expect(mate.page.locator("#modA-chat-panel"), "the chat panel does not wait for the claim").toBeVisible({ timeout: 2_000 });
  await expect(mate.page.locator("#group-history"), "the click-button history is hidden").toBeHidden();
  expect(mate.held.length, "fixture: the claim's write was held").toBe(1);
  expect(await claim(), "fixture: no claim in the database yet").toBeNull();

  await askAndSave(session, asker);
  await mate.page.waitForTimeout(11_000);   // past the client's own ten seconds
  expect(await claim(), "fixture: still no claim, past the client's wait").toBeNull();
  await expect(mate.page.locator("#modA-chat-transcript .moda-chat-bub"), "the rules still refuse the conversation").toHaveCount(0);
  await mate.page.locator("#modA-chat-panel .moda-chat-consent-btn").click();
  await mate.page.locator("#modA-chat-input").fill(EARLY_QUESTION);
  await mate.page.locator("#modA-chat-send").click();
  await expect(mate.page.locator("#modA-chat-status")).toContainText("Connecting…");
  expect(await claim(), "fixture: the question was sent before the claim").toBeNull();

  await expect.poll(async () => ((await claim()) || {}).room, { message: "the claim lands", timeout: 30_000 }).toBe("Room 1");
  const chatPath = "roomChat/" + session + "/Room 1";
  await expect.poll(
    async () => Object.values((await dbReadAsOwner(chatPath)) || {}).map((t) => t.role).sort(),
    { message: "the early question and its reply are saved, once", timeout: 20_000 }
  ).toEqual(["assistant", "assistant", "user", "user"]);
  for (const [who, p] of /** @type {const} */ ([["the late one", mate], ["the asker", asker]])) {
    const chat = p.page.locator("#modA-chat-transcript");
    await expect(chat.locator(".moda-chat-bub-user"), who + " sees both questions").toHaveText([QUESTION, EARLY_QUESTION], { timeout: 10_000 });
    await expect(chat.locator(".moda-chat-bub-assistant"), who + " sees both replies").toHaveText([/\S/, /\S/], { timeout: 10_000 });
  }
  expect(mate.liveCalls, "the question went to no outside language model").toEqual([]);
  await asker.ctx.close();
  await mate.ctx.close();
});
