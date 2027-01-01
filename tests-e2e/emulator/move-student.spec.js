/* tests-e2e/emulator/move-student.spec.js
 *
 * Against the REAL rules (shell v233):
 *   - a facilitator moves a student to another room. A student's writes are
 *     accepted only in the room their claim names (`roomOf/<uid>`, write-once
 *     for the student), so the proof of a move is that the student's next write
 *     lands in the new room. The same change asked by a student is refused.
 *   - research consent is withdrawn from inside a room, and from the "session
 *     ended" page: the record lands in the database, after the confirmation.
 * LOCAL mode has neither rules nor sign-in; the screens on every device are
 * tests-e2e/session-end-and-rooms.spec.js.
 */

// @ts-check
const { test, expect, useEmulator, dbReadAsOwner, dbUpdateAs } = require("./fixtures.js");

async function createSession(page, rooms) {
  page.on("dialog", (d) => { d.accept().catch(() => {}); });
  // The facilitator's page only: creating and starting both ask to confirm.
  await page.addInitScript(() => {
    setInterval(() => {
      const dlg = /** @type {any} */ (document.getElementById("canamed-modal"));
      if (dlg && dlg.open) document.getElementById("canamed-modal-confirm").click();
    }, 200);
  });
  await page.goto("/");
  await page.locator("#splash-go-create").click();
  await page.locator("#splash-create-name").fill("Move Fac");
  await page.locator("#splash-create-label").fill("move-student");
  await page.locator("#splash-create-pass").fill("emu-move-pass");
  await page.locator("#splash-create-submit").click();
  const codeNode = page.locator("#splash-shown-code");
  await expect(codeNode).toHaveText(/^[A-Z0-9]{3}-[A-Z0-9]{3}$/i, { timeout: 20_000 });
  const code = (await codeNode.textContent()).trim();
  const base = await page.evaluate((c) => /** @type {any} */ (window).eval("(c) => oPath(sanitizeCode(c))")(c), code);
  await page.locator("#splash-go-admin").click();
  await expect(page.locator("#admin-app")).toBeVisible({ timeout: 15_000 });
  await page.locator("#roomcount-input").selectOption(String(rooms));
  return { code, base: String(base).replace(/\/+$/, "") };
}

async function participant(browser, code, name, uni, shared) {
  const ctx = shared || await browser.newContext();
  const page = await ctx.newPage();
  await useEmulator(page);
  await page.goto("/");
  await page.locator("#splash-code").fill(code);
  await page.locator("#splash-enter").click();
  await expect(page.locator("#session-badge")).toBeVisible({ timeout: 15_000 });
  await page.locator("#name-input").fill(name);
  await page.locator("#uni-input").selectOption(uni);
  await page.locator("#consent-workshop").check();
  await page.locator("#consent-research").check();
  await expect(page.locator("#join-btn")).toBeEnabled({ timeout: 10_000 });
  await page.locator("#join-btn").click();
  await expect(page.locator("#waiting")).toBeVisible({ timeout: 20_000 });
  const read = (expr) => page.evaluate((e) => /** @type {any} */ (window).eval(e), expr);
  await page.waitForFunction(() => !!(/** @type {any} */ (window).firebase.auth().currentUser), null, { timeout: 20_000 });
  return { ctx, page, read, uid: await read("firebase.auth().currentUser.uid"), cid: await read("clientId") };
}

async function start(fac, students) {
  await expect(fac.locator("#prestart-count")).toHaveText(String(students.length), { timeout: 15_000 });
  await fac.locator("#start-session-btn").click();
  for (const s of students) await expect(s.page.locator("#app")).toBeVisible({ timeout: 20_000 });
}

/* Asked with the person's own sign-in, but not from their page: a page applies
   its own write before the server answers, and would follow it for a moment. */
const write = async (p, path, value) =>
  dbUpdateAs(await p.read("firebase.auth().currentUser.getIdToken()"), path, value);

test("a facilitator moves a student: the claim follows, and the student's work lands in the new room", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const { code, base } = await createSession(page, 2);
  const ana = await participant(browser, code, "Ana", "Caen");
  const ben = await participant(browser, code, "Ben", "Nagoya");
  await start(page, [ana, ben]);
  expect(ana.uid).not.toBe(ben.uid);
  const room = { ana: await ana.read("myRoom"), ben: await ben.read("myRoom") };
  expect([room.ana, room.ben].sort()).toEqual(["Room 1", "Room 2"]);
  await expect.poll(() => dbReadAsOwner(`${base}/roomOf/${ben.uid}`), { timeout: 15_000 })
    .toEqual({ room: room.ben, cid: ben.cid });

  // A student cannot do it: neither for themselves nor for someone else.
  const move = (who) => ({ [`pool/${who.cid}/room`]: room.ana, [`roomOf/${who.uid}`]: { room: room.ana, cid: who.cid } });
  expect(await write(ben, base, move(ben)), "the student's own claim is write-once").toBe("DENIED");
  expect(await write(ana, base, move(ben)), "nor a classmate's").toBe("DENIED");
  expect(await dbReadAsOwner(`${base}/roomOf/${ben.uid}`)).toEqual({ room: room.ben, cid: ben.cid });
  // The same request shape is answered: each may write their own list row.
  expect(await write(ana, `${base}/pool/${ana.cid}`, { room: room.ana })).toBe("ALLOWED");

  // He had already taken a role in his first room.
  await ben.read("refRoleChoices.child(clientId).set({ role: 'observer', name: 'Ben', at: serverNow() })");
  const roleIn = (r) => dbReadAsOwner(`${base}/rooms/${r}/roleChoices/${ben.cid}`);
  expect((await roleIn(room.ben) || {}).role).toBe("observer");

  // The facilitator, by the dashboard.
  const from = page.locator("#dashboard .dash-room").filter({ hasText: "Ben" });
  await from.locator(".move-btn").click();
  const panel = page.locator(".dash-move-panel");
  await panel.getByRole("button", { name: "Ben", exact: true }).click();
  await panel.getByRole("button", { name: room.ana + " (1)" }).click();

  await expect.poll(() => dbReadAsOwner(`${base}/roomOf/${ben.uid}`), { timeout: 15_000 })
    .toEqual({ room: room.ana, cid: ben.cid });
  expect((await dbReadAsOwner(`${base}/pool/${ben.cid}`)).room).toBe(room.ana);
  await expect(ben.page.locator("#room-name")).toHaveText(room.ana, { timeout: 15_000 });
  await expect.poll(async () => Object.keys((await dbReadAsOwner(`${base}/rooms/${room.ana}/presence`)) || {}).sort(),
    { timeout: 15_000 }).toEqual([ana.cid, ben.cid].sort());
  await expect.poll(async () => (await dbReadAsOwner(`${base}/rooms/${room.ben}/presence`)) || null,
    { message: "no longer counted in the old room", timeout: 15_000 }).toBeNull();
  await expect.poll(() => roleIn(room.ben), { message: "nor shown there with a role", timeout: 15_000 }).toBeNull();

  // His work is accepted there, and his classmate sees it.
  await page.locator("#dashboard .dash-room").filter({ hasText: "Ben" })
    .getByRole("button", { name: /^Advance/ }).click();
  await expect(ben.page.locator("#stage-indicator")).toContainText(/Stage 2/i, { timeout: 15_000 });
  await ben.page.locator("#chart-hypotheses > summary").click();
  await ben.page.locator("#hypothesis-input").fill("moved and writing");
  await ben.page.locator("#hypothesis-input").press("Enter");
  await expect.poll(async () => JSON.stringify(await dbReadAsOwner(`${base}/rooms/${room.ana}/sections`)),
    { timeout: 15_000 }).toContain("moved and writing");
  await expect(ana.page.locator("#hypothesis-list")).toContainText("moved and writing", { timeout: 15_000 });

  // A reload keeps the new room.
  await ben.page.reload();
  expect(await dbReadAsOwner(`${base}/roomOf/${ben.uid}`)).toEqual({ room: room.ana, cid: ben.cid });
  for (const s of [ana, ben]) await s.ctx.close();
});

test("two students on one laptop share one claim: moving one moves both, and both can write", async ({ page, browser }) => {
  test.setTimeout(150_000);
  const { code, base } = await createSession(page, 2);
  const dana = await participant(browser, code, "Dana", "Caen");
  const eli = await participant(browser, code, "Eli", "Nagoya", dana.ctx);
  expect(eli.uid, "two tabs of one browser are one account").toBe(dana.uid);
  expect(eli.cid).not.toBe(dana.cid);
  await start(page, [dana, eli]);
  const claim = () => dbReadAsOwner(`${base}/roomOf/${dana.uid}`);
  await expect.poll(async () => (await claim() || {}).room, { timeout: 15_000 }).toMatch(/^Room [12]$/);
  const before = (await claim()).room;
  const to = before === "Room 1" ? "Room 2" : "Room 1";
  for (const s of [dana, eli]) await expect(s.page.locator("#room-name")).toHaveText(before, { timeout: 15_000 });

  const card = page.locator("#dashboard .dash-room").filter({ hasText: "Dana" });
  await expect(card).toContainText("Eli", { timeout: 15_000 });
  await card.locator(".move-btn").click();
  const panel = page.locator(".dash-move-panel");
  await panel.getByRole("button", { name: "Dana", exact: true }).click();
  await panel.getByRole("button", { name: to + " (0)" }).click();
  for (const s of [dana, eli]) {
    await expect(s.page.locator("#room-name"), s.cid).toHaveText(to, { timeout: 15_000 });
    await expect.poll(async () => (await dbReadAsOwner(`${base}/pool/${s.cid}`)).room, { timeout: 15_000 }).toBe(to);
    await expect.poll(async () => !!((await dbReadAsOwner(`${base}/rooms/${to}/presence`)) || {})[s.cid],
      { message: "a write only the claimed room accepts", timeout: 15_000 }).toBe(true);
  }
  await dana.ctx.close();
});

test("consent is withdrawn from inside a room, and from the page shown once the session has ended", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const { code, base } = await createSession(page, 1);
  const ana = await participant(browser, code, "Ana", "Caen");
  const ben = await participant(browser, code, "Ben", "Nagoya");
  await start(page, [ana, ben]);
  const org = /^orgs\/([^/]+)\/sessions\/(.+)$/.exec(base);
  const withdrawals = "withdrawals/" + (org ? "orgs/" + org[1] + "/" + org[2] : base.replace(/^sessions\//, ""));
  expect(await dbReadAsOwner(withdrawals)).toBeNull();

  // ---- in the room: cancelled first, then confirmed ----
  await ana.page.locator("#global-settings-btn").click();
  const btn = ana.page.locator("#settings-withdraw .js-withdraw");
  await btn.click();
  await ana.page.locator("#canamed-modal-cancel").click();
  await expect(btn, "the panel is still open after the dialog").toBeVisible();
  expect(await dbReadAsOwner(withdrawals)).toBeNull();
  await btn.click();
  await ana.page.locator("#canamed-modal-confirm").click();
  await expect.poll(async () => ((await dbReadAsOwner(`${withdrawals}/${ana.uid}`)) || {}).research, { timeout: 15_000 }).toBe(false);
  await expect(ana.page.locator("#settings-withdraw [role=status]")).toContainText(/Withdrawn/i);
  await expect(ana.page.locator("#settings-withdraw [role=status]")).toBeVisible();

  // ---- the certificate says what was played, from its real button ----
  const last = await ana.read("lastStage()");
  for (let i = 1; i <= last; i++) {
    await page.locator("#advance-all-btn").click();
    await expect.poll(() => ana.read("viewStage"), { timeout: 20_000 }).toBe(i);
  }
  const cert = await ana.page.evaluate(async () => {
    const w = /** @type {any} */ (window);
    await w.CanamedLoader.ensureStudentPdf();
    return new Promise((done) => {
      w.CanamedPdf.certificate = async (d) => done({ parts: d.parts, id: d.certId, slots: w.sectionSlots().map((s) => s.type) });
      document.getElementById("wrapup-cert-btn").click();
    });
  });
  expect(cert.id).toMatch(/^CNM-/);
  expect(cert.parts.talk, "a role-play only if one was picked").toBe(cert.slots.includes("roleplay"));
  expect(cert.parts.workup).toBe(cert.slots.some((t) => t !== "roleplay"));

  // ---- after the end ----
  await page.evaluate(() => /** @type {any} */ (window).eval(
    "db.ref(sPath('closed')).set({ by: 'Move Fac', at: serverNow() })"));
  await expect(ben.page.locator("#session-ended")).toBeVisible({ timeout: 15_000 });
  await ben.page.locator("#session-ended .js-withdraw").click();
  await ben.page.locator("#canamed-modal-confirm").click();
  await expect.poll(async () => ((await dbReadAsOwner(`${withdrawals}/${ben.uid}`)) || {}).research, { timeout: 15_000 }).toBe(false);
  await expect(ben.page.locator("#session-ended [role=status]")).toContainText(/Withdrawn/i);
  for (const s of [ana, ben]) await s.ctx.close();
});
