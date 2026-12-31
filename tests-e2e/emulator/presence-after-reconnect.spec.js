/* tests-e2e/emulator/presence-after-reconnect.spec.js
 *
 * A participant whose device loses the connection comes BACK on the list of
 * people present. The server takes the line out when the connection drops (a
 * locked phone), and until shell v230 nothing wrote it again: the participant
 * stayed in the room, but the votes read "4 of 3 voted", the role draw passed
 * them over and a new disconnection was not followed.
 *
 * The connection is really dropped (goOffline closes the socket, the emulator
 * runs the onDisconnect), which LOCAL mode cannot do. Two browser contexts, so
 * two accounts. The database is asserted before the screen.
 */

// @ts-check
const { test, expect, useEmulator, dbReadAsOwner, dbEraseAsOwner } = require("./fixtures.js");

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
  await expect(page.locator("#join-btn")).toBeEnabled({ timeout: 10_000 });
  await page.locator("#join-btn").click();
  await expect(page.locator("#waiting")).toBeVisible({ timeout: 15_000 });
  return { ctx, page, uid: await page.evaluate(() => firebase.auth().currentUser.uid) };
}

test("a participant who loses the connection is on the list again once it is back", async ({ page, browser }) => {
  test.setTimeout(120_000);
  await page.goto("/");
  await page.locator("#splash-go-create").click();
  await page.locator("#splash-create-name").fill("Emu Fac");
  await page.locator("#splash-create-label").fill("presence after reconnect");
  await page.locator("#splash-create-pass").fill("emu-pw-long-enough");
  await page.locator("#splash-create-submit").click();
  const codeNode = page.locator("#splash-shown-code");
  await expect(codeNode).toHaveText(/^[A-Z0-9]{3}-[A-Z0-9]{3}$/i, { timeout: 20_000 });
  const code = ((await codeNode.textContent()) || "").trim();
  await page.locator("#splash-go-admin").click();
  await expect(page.locator("#admin-prestart")).toBeVisible({ timeout: 15_000 });

  const phone = await joinWaitingRoom(browser, code, "Phone", "Caen");
  const mate = await joinWaitingRoom(browser, code, "Mate", "Nagoya");
  expect(phone.uid, "two participants, two accounts").not.toBe(mate.uid);
  await expect(page.locator("#prestart-count")).toContainText("2", { timeout: 15_000 });
  await page.locator("#roomcount-input").selectOption("1");
  await page.locator("#start-session-btn").click();
  await confirmIfAsked(page);
  for (const p of [phone, mate]) await expect(p.page.locator("#app")).toBeVisible({ timeout: 20_000 });

  const names = async () => Object.values((await dbReadAsOwner("sessions/" + code.toLowerCase() + "/rooms/Room 1/presence")) || {})
    .map((p) => p.name).sort();
  const drop = () => phone.page.evaluate(() => firebase.database().goOffline());
  const back = () => phone.page.evaluate(() => firebase.database().goOnline());
  await expect.poll(names, { timeout: 15_000 }).toEqual(["Mate", "Phone"]);

  // Twice: the removal must be armed again too.
  for (const time of ["first", "second"]) {
    await drop();
    await expect.poll(names, { message: time + " loss: the server takes the line out", timeout: 15_000 }).toEqual(["Mate"]);
    await expect(mate.page.locator("#presence-bar .chip")).toHaveCount(1, { timeout: 10_000 });
    await back();
    await expect.poll(names, { message: time + " return: the line is back", timeout: 15_000 }).toEqual(["Mate", "Phone"]);
    await expect(mate.page.locator("#presence-bar .chip")).toHaveCount(2, { timeout: 10_000 });
  }

  // Leaving on purpose is not undone.
  await phone.page.evaluate(() => { leaveAndReload(); });
  await expect.poll(names, { timeout: 15_000 }).toEqual(["Mate"]);
  await page.waitForTimeout(1500);
  expect(await names()).toEqual(["Mate"]);

  // Nor is an erasure: it removes the line and the claim on the client id in
  // one update (scripts/lib/erasure.js), here with the tab still open.
  const base = "sessions/" + code.toLowerCase();
  const cid = Object.keys(await dbReadAsOwner(base + "/rooms/Room 1/presence"))[0];
  await dbEraseAsOwner([base + "/rooms/Room 1/presence/" + cid, base + "/pool/" + cid, base + "/clientMapping/" + cid]);
  await expect(mate.page.locator("#presence-bar .chip")).toHaveCount(0, { timeout: 10_000 });
  await page.waitForTimeout(2500);
  expect(await names(), "an erased name stays erased").toEqual([]);
  await phone.ctx.close();
  await mate.ctx.close();
});
