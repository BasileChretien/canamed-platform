/* tests-e2e/emulator/account-survives-reload.spec.js
 *
 * An account stays signed in when the page is loaded again.
 *
 * dbInit() asked for an anonymous user at once. The SDK has not read its stored
 * session back at that point, so `auth.currentUser` is null for everybody, and
 * the SDK answers that request by REPLACING an account with a new anonymous
 * user. Every load of the front page therefore signed the account out, in every
 * tab of the browser: a facilitator's own cases left the "create a session"
 * form, and each load left one more anonymous user behind.
 *
 * Why this needs the emulator: what is stored, when it is read back and what an
 * anonymous sign-in does to it are the SDK's. tests/sign-in-at-load.test.js
 * covers the order of events against a stand-in, and the failure this cannot
 * produce (a browser whose storage cannot be read).
 *
 * The accounts created are counted on the wire as well: a uid read too early
 * would still be the account's.
 */

// @ts-check
const { test, expect, useEmulator } = require("./fixtures.js");

/* Who the SDK has AND the page's own handler was told of. */
const who = (page) => page.evaluate(() => {
  const u = firebase.auth().currentUser;
  return u && currentUser === u ? { uid: u.uid, anonymous: u.isAnonymous, email: u.email } : null;
});
async function settled(page) {
  await expect.poll(() => who(page), { timeout: 20_000 }).not.toBeNull();
  return /** @type {{uid: string, anonymous: boolean, email: string}} */ (await who(page));
}
/* Anonymous and e-mail accounts are both created by this one call. */
function countSignUps(page) {
  const seen = [];
  page.on("request", (r) => { if (/accounts:signUp/.test(r.url())) seen.push(r.url()); });
  return seen;
}

test("an account is still signed in after a reload, in this tab and in a new one", async ({ page, context }) => {
  const stamp = Date.now().toString(36) + Math.floor(Math.random() * 1e4);
  const email = "stays-" + stamp + "@example.test";
  await page.goto("/");
  expect((await settled(page)).anonymous, "premise: a visitor starts out anonymous").toBe(true);
  await page.evaluate(([e, s]) =>
    firebase.auth().createUserWithEmailAndPassword(e, "Emu-" + s + "-Aa1!"), [email, stamp]);
  await expect(page.locator("#splash-view-profile-setup")).toBeVisible({ timeout: 20_000 });
  await page.locator("#splash-prof-name").fill("Zebulon Owner");
  await page.locator("#splash-prof-uni").selectOption("Caen");
  await page.locator("#splash-prof-year").selectOption("3");
  await page.locator("#splash-prof-english").selectOption("C1");
  await page.locator("#splash-profile-setup-submit").click();
  await expect(page.locator("#splash-view-enter")).toBeVisible({ timeout: 20_000 });
  const owner = await settled(page);
  expect(owner).toMatchObject({ anonymous: false, email });

  // A case of her own: private, so only the account that owns it can list it.
  await page.evaluate((uid) => {
    const name = { en: "A case of my own", fr: "", ja: "" };
    return db.ref("scenarios/" + uid + "/mine").set({
      meta: { id: "mine", name: "A case of my own", updatedAt: firebase.database.ServerValue.TIMESTAMP },
      bodyJson: JSON.stringify({ id: "mine", name, moduleAName: name })
    });
  }, owner.uid);

  const signUps = countSignUps(page);
  for (const time of ["first", "second"]) {
    await page.reload();
    // At once, before the account is known: the form must not be taken away.
    await page.locator("#splash-go-create").click();
    // The profile is the account's own to read: its name needs the real sign-in.
    await expect(page.locator("#splash-signed-in-name"), time + " reload").toHaveText(/Zebulon Owner/, { timeout: 20_000 });
    expect(await settled(page), time + " reload").toEqual(owner);
    await expect(page.locator(`#splash-section-add option[value="authored:${owner.uid}:mine:pbl"]`),
      time + " reload: her own case is offered").toHaveCount(1, { timeout: 20_000 });
    await expect(page.locator("#splash-view-create"), time + " reload").toBeVisible();
  }

  // The sign-in is shared by the browser's tabs: opening one more must not
  // sign the first one out.
  const second = await context.newPage();
  await useEmulator(second);
  const secondSignUps = countSignUps(second);
  await second.goto("/");
  await expect(second.locator("#splash-signed-in-name")).toHaveText(/Zebulon Owner/, { timeout: 20_000 });
  expect(await settled(second)).toEqual(owner);
  expect(await settled(page), "the first tab").toEqual(owner);
  expect([...signUps, ...secondSignUps], "no anonymous user was made on the way").toEqual([]);

  // Signing out is still signing out, and it lasts.
  await second.close();
  await page.evaluate(() => firebase.auth().signOut());
  await expect.poll(async () => ((await who(page)) || {}).anonymous, { timeout: 20_000 }).toBe(true);
  const visitor = await settled(page);
  await page.reload();
  expect(await settled(page)).toEqual(visitor);
  expect(signUps.length, "one anonymous user, for the sign-out").toBe(1);
});

test("a visitor gets one anonymous user, whoever asks first, and keeps it", async ({ page }) => {
  const signUps = countSignUps(page);
  // Asked for the moment the page's scripts have run, as a join by link does.
  await page.goto("/", { waitUntil: "domcontentloaded" });
  const early = await page.evaluate(() => {
    dbInit();
    return Promise.all([ensureSignedIn(), ensureSignedIn()]).then((us) => us.map((u) => u && u.uid));
  });
  const visitor = await settled(page);
  expect(visitor.anonymous).toBe(true);
  expect(early).toEqual([visitor.uid, visitor.uid]);
  await page.reload();
  expect(await settled(page)).toEqual(visitor);
  expect(signUps.length).toBe(1);
});
