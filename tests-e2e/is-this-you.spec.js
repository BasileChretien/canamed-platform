/* tests-e2e/is-this-you.spec.js
 *
 * A shared computer whose last visitor walked away without pressing Leave. The
 * page used to rejoin the session under that student's name, unasked, for
 * whoever opened it next. It now asks "Is this you?" when it cannot tell:
 *   - a new tab, or a closed one the browser reopened;
 *   - a tab entering another session than its last;
 *   - a tab nobody touched for half an hour.
 * A refresh is still the same person, and is not asked.
 *
 * And every way out offers to sign out an account that is still signed in: its
 * profile would fill the next visitor's form.
 *
 * Mode: LOCAL (fixtures.js), on every device project.
 */

// @ts-check
const { test, expect } = require("./fixtures.js");

const NAME = "Zebulon Student";
const HALF_HOUR = 31 * 60 * 1000;

/* A session with no facilitator page: the lobby and the waiting room need none. */
async function seedSession(page, code) {
  await page.goto("/");
  await page.waitForFunction(() => typeof dbInit === "function");
  await page.evaluate(async (c) => {
    dbInit();
    await db.ref("sessions/" + c + "/created").set({ at: Date.now(), by: "E2E" });
  }, code);
}

async function enterCode(page, code) {
  await page.locator("#splash-code").fill(code);
  await page.locator("#splash-enter").click();
  await expect(page.locator("#splash")).toBeHidden({ timeout: 10_000 });
}

async function join(page, code) {
  await seedSession(page, code);
  await enterCode(page, code);
  await page.locator("#name-input").fill(NAME);
  await page.locator("#uni-input").selectOption("Caen");
  await page.locator("#consent-workshop").check();
  await page.locator("#join-btn").dispatchEvent("click");
  await expect(page.locator("#waiting")).toBeVisible({ timeout: 15_000 });
}

const asked = (page) => page.locator("#canamed-modal[open]");
const yes = (page) => page.locator("#canamed-modal-confirm").dispatchEvent("click");
const no = (page) => page.locator("#canamed-modal-cancel").dispatchEvent("click");

/* Every key of this browser's storage that holds the name, but for LocalDB's
   own: that one stands in for the server. */
const keysWithName = (page) => page.evaluate((name) => [localStorage, sessionStorage].flatMap((s) =>
  Object.keys(s).filter((k) => !k.startsWith("canamed_localdb") && (s.getItem(k) || "").includes(name))), NAME);

async function expectBlankLobby(page) {
  await expect(page.locator("#name-input")).toBeVisible({ timeout: 15_000 });
  await expect(asked(page)).toHaveCount(0);
  await expect(page.locator("#name-input")).toHaveValue("");
  await expect(page.locator("#waiting")).toBeHidden();
  expect(await keysWithName(page)).toEqual([]);
}

/* fixtures.js prepares its own page only. */
async function newTab(context) {
  const tab = await context.newPage();
  await tab.addInitScript(() => {
    for (const k of ["CANAMED_FIREBASE", "CANAMED_RECAPTCHA_SITE_KEY"]) {
      Object.defineProperty(window, k, { get: () => null, set: () => {}, configurable: true, enumerable: true });
    }
  });
  await tab.goto("/");
  return tab;
}

test("a new tab asks before it rejoins; No leaves nothing of the last student", async ({ page, context }) => {
  await join(page, "new-tab");
  const oldId = await page.evaluate(() => localStorage.getItem("canamed_stable_id"));
  await page.close();
  const tab = await newTab(context);

  await expect(asked(tab)).toBeVisible({ timeout: 15_000 });
  await expect(tab.locator("#canamed-modal-message")).toContainText(NAME);
  await expect(tab.locator("#waiting"), "nobody is rejoined before the answer").toBeHidden();
  for (const id of ["#canamed-modal-confirm", "#canamed-modal-cancel"]) {
    expect(/** @type {any} */ (await tab.locator(id).boundingBox()).height, id + " is a touch target").toBeGreaterThanOrEqual(43);
  }
  expect(await tab.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

  await no(tab);
  await expectBlankLobby(tab);
  expect(await tab.evaluate(() => localStorage.getItem("canamed_session")), "still this session's lobby").toBe("new-tab");
  expect(await tab.evaluate(() => localStorage.getItem("canamed_stable_id")), "nor the identifier the answers are linked by").not.toBe(oldId);
});

test("a new tab, answered Yes, rejoins as before", async ({ page, context }) => {
  await join(page, "new-yes");
  await page.close();
  const tab = await newTab(context);
  await expect(asked(tab)).toBeVisible({ timeout: 15_000 });
  await yes(tab);
  await expect(tab.locator("#waiting")).toBeVisible({ timeout: 15_000 });
  await expect(tab.locator("#waiting-name")).toHaveText(NAME);
  await tab.reload();
  await expect(tab.locator("#waiting"), "asked once: a refresh is the same person").toBeVisible({ timeout: 15_000 });
  await expect(asked(tab)).toHaveCount(0);
});

test("Escape does not answer the question", async ({ page, context }) => {
  await join(page, "esc-key");
  await page.close();
  const tab = await newTab(context);
  await expect(asked(tab)).toBeVisible({ timeout: 15_000 });
  await tab.keyboard.press("Escape");
  await tab.waitForTimeout(500);
  expect(await keysWithName(tab), "nothing is erased").toContain("canamed_resume");
  await expect(tab.locator("#waiting"), "nobody is rejoined").toBeHidden();
});

test("a refresh is not asked", async ({ page }) => {
  await join(page, "refresh");
  await page.reload();
  await expect(page.locator("#waiting")).toBeVisible({ timeout: 15_000 });
  await expect(asked(page)).toHaveCount(0);
});

test("a page the browser brings back (a closed tab, Back) is asked", async ({ page }) => {
  await join(page, "went-back");
  await page.goto("/privacy.html");
  await page.goBack();
  await page.waitForLoadState();
  expect(await page.evaluate(() => /** @type {any} */ (performance.getEntriesByType("navigation")[0]).type),
    "fixture: loaded again, as a reopened tab is").toBe("back_forward");
  await expect(asked(page)).toBeVisible({ timeout: 15_000 });
  await page.reload();
  await expect(asked(page), "a refresh is no way round the question").toBeVisible({ timeout: 15_000 });
  await no(page);
  await expectBlankLobby(page);
});

test("what the browser types back into a reopened page is taken out again", async ({ page }) => {
  /* Firefox 162 puts the values back AFTER the load event, with an input event
     on a box nobody is in (measured with "Reopen closed tab"). By hand here, so
     that every browser tests it. The name was typed; nobody joined. */
  await seedSession(page, "typed-only");
  await enterCode(page, "typed-only");
  await page.goto("/privacy.html");
  await page.goBack();
  await page.waitForLoadState();
  await expect(page.locator("#name-input")).toBeVisible({ timeout: 15_000 });
  await page.evaluate((v) => {
    [["name-input", v], ["splash-create-name", v], ["session-input", "typed-only"]].forEach(([id, value]) => {
      const n = /** @type {HTMLInputElement} */ (document.getElementById(id));
      n.value = value;
      n.dispatchEvent(new Event("input", { bubbles: true }));
    });
    /** @type {HTMLSelectElement} */ (document.getElementById("uni-input")).value = "Nagoya";
  }, NAME);
  await expect(page.locator("#name-input")).toHaveValue("");
  await expect(page.locator("#splash-create-name")).toHaveValue("");
  await expect(page.locator("#uni-input")).toHaveValue("");

  // The visitor's own typing stays, and so does what a password manager adds then.
  await page.locator("#name-input").pressSequentially("Yuki");
  await page.evaluate(() => {
    const n = /** @type {HTMLInputElement} */ (document.getElementById("splash-create-name"));
    n.value = "Filled in";
    n.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await expect(page.locator("#splash-create-name")).toHaveValue("Filled in");
  // And they can join: the session code, the page's own, was not taken out.
  await page.locator("#uni-input").selectOption("Caen");
  await page.locator("#consent-workshop").check();
  await page.locator("#join-btn").dispatchEvent("click");
  await expect(page.locator("#waiting")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("#waiting-name")).toHaveText("Yuki");
});

test("another session in the same tab is asked about", async ({ page }) => {
  await join(page, "class-one");
  await seedSessionInPlace(page, "class-two");
  await page.goto("/?s=class-two");
  await expect(asked(page)).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("#canamed-modal-message")).toContainText(NAME);
  await page.reload();
  await expect(asked(page), "a refresh is no way round the question").toBeVisible({ timeout: 15_000 });
  await no(page);
  await expectBlankLobby(page);
  expect(await page.evaluate(() => localStorage.getItem("canamed_session"))).toBe("class-two");
});

async function seedSessionInPlace(page, code) {
  await page.evaluate((c) => db.ref("sessions/" + c + "/created").set({ at: Date.now(), by: "E2E" }), code);
}

/* Half an hour passes for the page: Date itself, as a clock does. */
const wait31Minutes = (page) => page.evaluate((ms) => {
  const Real = Date;
  // @ts-ignore
  window.Date = class extends Real {
    constructor(...a) { a.length ? super(.../** @type {[any]} */ (a)) : super(Real.now() + ms); }
    static now() { return Real.now() + ms; }
  };
}, HALF_HOUR);

test("a tab left open for half an hour asks whoever touches it; No is a Leave", async ({ page }) => {
  await join(page, "idle-tab");
  await page.locator("#waiting-name").dispatchEvent("click");
  await expect(asked(page), "in use: not asked").toHaveCount(0);
  await wait31Minutes(page);
  await page.locator("#waiting-name").dispatchEvent("click");
  await expect(asked(page)).toBeVisible();
  await yes(page);
  await page.locator("#waiting-name").dispatchEvent("click");
  await expect(asked(page), "answered: not asked again").toHaveCount(0);
  await expect(page.locator("#waiting")).toBeVisible();

  await wait31Minutes(page);
  await page.evaluate(() => /** @type {any} */ (window).checkVisitor());   // what the page's own timer calls
  await expect(asked(page), "asked even before anybody touches it").toBeVisible();
  await no(page);
  await expect(page.locator("#splash")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("#waiting")).toBeHidden();
  expect(await keysWithName(page)).toEqual([]);
});

/* The question used to open under the very key that raised it: Enter went on to
   press "No", which erased everything unseen. */
for (const key of ["Enter", "Space"]) {
  test("after half an hour, the " + key + " that raises the question neither answers it nor does anything else", async ({ page }) => {
    await join(page, "idle-key");
    await page.evaluate(() => {
      const b = document.createElement("button");
      b.id = "e2e-btn";
      b.textContent = "Send";
      b.onclick = () => { b.textContent = "sent"; };
      /** @type {any} */ (document.getElementById("waiting")).append(b);
    });
    await wait31Minutes(page);
    await page.locator("#e2e-btn").focus();
    await page.keyboard.down(key);
    await expect(asked(page)).toBeVisible();
    await page.waitForTimeout(500);
    // Held, it repeats: into the dialog, whose OK has the focus by then.
    for (let i = 0; i < 3; i++) await page.keyboard.down(key);
    await page.keyboard.up(key);
    await page.waitForTimeout(500);
    await expect(asked(page), "still to be answered").toBeVisible();
    await expect(page.locator("#e2e-btn")).toHaveText("Send");
    expect(await keysWithName(page)).toContain("canamed_resume");
  });
}

test("after half an hour, a tap where the dialog's buttons appear does not answer it", async ({ page }) => {
  await join(page, "idle-tap");
  await wait31Minutes(page);
  const box = async (sel) => /** @type {any} */ (await page.locator(sel).boundingBox());
  await page.evaluate(() => /** @type {any} */ (window).checkVisitor());
  const at = await box("#canamed-modal-cancel");
  await yes(page);
  await wait31Minutes(page);
  const x = at.x + at.width / 2, y = at.y + at.height / 2;
  if (await page.evaluate(() => navigator.maxTouchPoints > 0 && "ontouchstart" in window)) await page.touchscreen.tap(x, y);
  else await page.mouse.click(x, y, { delay: 80 });
  await expect(asked(page)).toBeVisible();
  await page.waitForTimeout(500);
  await expect(asked(page), "still to be answered").toBeVisible();
  expect(await keysWithName(page)).toContain("canamed_resume");
});

/* Beatrix opens her own tab, is not the saved student, and joins. */
async function secondStudent(context, name = "Beatrix") {
  const tab = await newTab(context);
  await expect(asked(tab)).toBeVisible({ timeout: 15_000 });
  await no(tab);
  await expectBlankLobby(tab);
  await joinAs(tab, name);
  return tab;
}
/* `last`: the student saved here, whom they say they are not. */
async function joinAs(tab, name, last) {
  await tab.locator("#name-input").fill(name);
  await tab.locator("#uni-input").selectOption("Nagoya");
  await tab.locator("#consent-workshop").check();
  await tab.locator("#join-btn").dispatchEvent("click");
  if (last) {
    await expect(tab.locator("#canamed-modal-message")).toContainText(last, { timeout: 15_000 });
    await no(tab);
  }
  await expect(tab.locator("#waiting")).toBeVisible({ timeout: 15_000 });
}
const storedName = (page) => page.evaluate(() => [JSON.parse(localStorage.getItem("canamed_resume") || "{}").name || null,
  localStorage.getItem("canamed_name")]);

test("two tabs, two students: each is taken for themself only", async ({ page, context }) => {
  await join(page, "two-tabs");
  const tab = await secondStudent(context);
  const stored = () => tab.evaluate(() => [JSON.parse(localStorage.getItem("canamed_resume") || "{}").name,
    localStorage.getItem("canamed_name"), localStorage.getItem("canamed_session"), !!localStorage.getItem("canamed_stable_id")]);
  expect(await stored()).toEqual(["Beatrix", "Beatrix", "two-tabs", true]);

  // The first tab, long untouched, asks about its own student. No is about them.
  await wait31Minutes(page);
  await page.locator("#waiting-name").dispatchEvent("click");
  await expect(page.locator("#canamed-modal-message")).toContainText(NAME);
  await no(page);
  // Then it is a tab like any other: the saved student is the second one.
  await expect(page.locator("#canamed-modal-message")).toContainText("Beatrix", { timeout: 15_000 });
  expect(await stored(), "the second student's details stay").toEqual(["Beatrix", "Beatrix", "two-tabs", true]);
  await tab.reload();
  await expect(tab.locator("#waiting-name"), "and their refresh works").toHaveText("Beatrix", { timeout: 15_000 });
});

test("a refresh does not rejoin as the student who joined in another tab since", async ({ page, context }) => {
  await join(page, "two-names");
  const tab = await secondStudent(context);
  await page.reload();
  await expect(asked(page)).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("#canamed-modal-message")).toContainText("Beatrix");
  await expect(page.locator("#waiting")).toBeHidden();
});

/* The facilitator starts, and the first student's tab enters its room last:
   entering saves the student again (enterRoom). */
for (const leaver of ["nobody", "the first", "the second"]) {
  test("two students, the first one's tab enters its room last; then " + leaver + " leaves", async ({ page, context }) => {
    await join(page, "rooms-open");
    const tab = await secondStudent(context);
    await page.evaluate(() => /** @type {any} */ (window).saveResume("Room 1"));
    expect(await storedName(tab), "still the last one who joined").toEqual(["Beatrix", "Beatrix"]);
    if (leaver === "the second") {
      await tab.locator("#waiting-leave").dispatchEvent("click");
      await expect(tab.locator("#splash")).toBeVisible({ timeout: 15_000 });
      expect(await storedName(tab), "nothing of theirs is left").toEqual([null, null]);
      await page.evaluate(() => /** @type {any} */ (window).saveResume("Room 1"));
      expect(await storedName(page), "and the first one's tab is saved again").toEqual([NAME, NAME]);
      expect(await page.evaluate(() => localStorage.getItem("canamed_stable_id") === stableId), "with its own identifier").toBe(true);
      return;
    }
    if (leaver === "the first") {
      await page.locator("#waiting-leave").dispatchEvent("click");
      await expect(asked(page)).toBeVisible({ timeout: 15_000 });
      expect(await storedName(page)).toEqual(["Beatrix", "Beatrix"]);
    }
    await tab.reload();
    await expect(tab.locator("#waiting-name"), "their refresh is theirs").toHaveText("Beatrix", { timeout: 15_000 });
    await expect(asked(tab)).toHaveCount(0);
  });
}

test("two students of the same name: the first one's room does not take the second one's identifier", async ({ page, context }) => {
  await join(page, "same-name");
  const tab = await secondStudent(context, NAME);
  await page.evaluate(() => /** @type {any} */ (window).saveResume("Room 1"));
  expect(await tab.evaluate(() => localStorage.getItem("canamed_stable_id") === stableId)).toBe(true);
});

test("Join pressed with a box still empty, then a refresh: not asked", async ({ page }) => {
  await seedSession(page, "too-early");
  await enterCode(page, "too-early");
  await page.locator("#name-input").fill(NAME);
  await page.locator("#consent-workshop").check();
  for (let i = 0; i < 2; i++) {
    await page.locator("#join-btn").dispatchEvent("click");
    await expect(page.locator("#lobby-hint")).not.toBeEmpty();
    await page.reload();
    await expect(page.locator("#name-input")).toHaveValue(NAME, { timeout: 15_000 });
    await page.waitForTimeout(1000);
    await expect(asked(page)).toHaveCount(0);
    await page.locator("#consent-workshop").check();
    await page.locator("#join-btn").dispatchEvent("click");   // and twice in one page
  }
});

test("Leave removes the student's name, also after an account was signed out in another tab", async ({ page }) => {
  await join(page, "signed-out");
  await page.evaluate(() => localStorage.setItem("canamed_stable_id", "s0000000000000001"));   // resetStableId(), there
  await page.locator("#waiting-leave").dispatchEvent("click");
  await expect(page.locator("#splash")).toBeVisible({ timeout: 15_000 });
  expect(await keysWithName(page)).toEqual([]);
});

test("two tabs opened before anyone joined: a refresh is not taken for the other student", async ({ page, context }) => {
  await seedSession(page, "both-open");
  await enterCode(page, "both-open");
  const tab = await newTab(context);
  await expect(tab.locator("#name-input")).toBeVisible({ timeout: 15_000 });
  await page.locator("#name-input").fill(NAME);
  await page.locator("#uni-input").selectOption("Caen");
  await page.locator("#consent-workshop").check();
  await page.locator("#join-btn").dispatchEvent("click");
  await expect(page.locator("#waiting")).toBeVisible({ timeout: 15_000 });
  // The second one presses Join too early, and refreshes: not the first one.
  await tab.locator("#name-input").fill("Beatrix");
  await tab.locator("#consent-workshop").check();
  await tab.locator("#join-btn").dispatchEvent("click");
  await tab.reload();
  await expect(asked(tab)).toBeVisible({ timeout: 15_000 });
  await expect(tab.locator("#waiting")).toBeHidden();
  await no(tab);
  await expectBlankLobby(tab);
  await joinAs(tab, "Beatrix");
  await page.reload();
  await expect(asked(page)).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("#canamed-modal-message")).toContainText("Beatrix");
  await tab.reload();
  await expect(tab.locator("#waiting-name")).toHaveText("Beatrix", { timeout: 15_000 });
});

/* A tab holds the lasting identifier it was opened with. The next student may
   join in one that was already open, where nobody is asked anything. */
const idIn = (page) => page.evaluate(() => ({ page: stableId, stored: localStorage.getItem("canamed_stable_id") }));
async function joinedId(page, name) {
  const h = await page.waitForFunction(async (n) => {
    const w = /** @type {any} */ (window);
    const rows = Object.values((await db.ref(w.sPath("pool")).once("value")).val() || {}).filter((r) => r.name === n);
    return rows.length > 0 && rows[rows.length - 1].stableId;
  }, name, { timeout: 15_000 });
  return h.jsonValue();
}
for (const first of ["left", "is still there"]) {
  test("two tabs open, the first student " + first + ", the second joins in the other: an identifier of their own", async ({ page, context }) => {
    await seedSession(page, "own-ident");
    await enterCode(page, "own-ident");
    const tab = await newTab(context);
    await expect(tab.locator("#name-input")).toBeVisible({ timeout: 15_000 });
    await joinAs(page, NAME);
    const old = await joinedId(page, NAME);
    expect(old, "fixture: the other tab holds it too").toBe((await idIn(tab)).page);
    if (first === "left") {
      await page.locator("#waiting-leave").dispatchEvent("click");
      await expect(page.locator("#splash")).toBeVisible({ timeout: 15_000 });
      // The page is reloading: the splash is there before the script is.
      await page.waitForFunction((o) => typeof stableId === "string" && stableId !== o, old, { timeout: 15_000 });
    }
    await joinAs(tab, "Beatrix", first === "left" ? undefined : NAME);
    const now = await idIn(tab);
    expect(await joinedId(tab, "Beatrix")).toBe(now.page);
    expect(now.stored).toBe(now.page);
    expect(now.page).not.toBe(old);
    if (first !== "left") expect((await idIn(page)).page, "the first one's page keeps theirs").toBe(old);
    await tab.reload();
    await expect(tab.locator("#waiting-name")).toHaveText("Beatrix", { timeout: 15_000 });
    await expect(asked(tab)).toHaveCount(0);
    expect((await idIn(tab)).page).toBe(now.page);
  });
}

test("two students press Join before the server has answered the first: two identifiers", async ({ page, context }) => {
  await seedSession(page, "at-once");
  await enterCode(page, "at-once");
  const tab = await newTab(context);
  await expect(tab.locator("#name-input")).toBeVisible({ timeout: 15_000 });
  await page.evaluate(() => { claimMembership = () => new Promise(() => {}); });   // no answer yet
  await joinAs(page, NAME);
  await tab.evaluate(() => { claimMembership = () => new Promise(() => {}); });
  await tab.locator("#year-input").selectOption("3");
  await joinAs(tab, "Beatrix", NAME);
  // A refresh now must find all of it, or the student is not rejoined.
  const saved = await tab.evaluate(() => JSON.parse(localStorage.getItem("canamed_resume") || "{}"));
  expect(saved).toMatchObject({ name: "Beatrix", university: "Nagoya", year: 3, consent: { workshop: true } });
  const [a, b] = [await idIn(page), await idIn(tab)];
  expect(b.page).not.toBe(a.page);
  expect(b.stored).toBe(b.page);
});

/* An account left signed in: its identifier is its uid, whoever joins. */
for (const [who, typed, ok] of /** @type {[string, string, boolean | null][]} */ ([
  ["its owner", "Zebulon Profile", null], ["somebody else, who signs it out", "Beatrix", true], ["somebody else, who keeps it signed in", "Beatrix", false]]))
test("joining on an account: " + who, async ({ page }) => {
  const said = [];
  page.on("dialog", (d) => { said.push(d.message()); (ok ? d.accept() : d.dismiss()).catch(() => {}); });
  await seedSession(page, "acct-join");
  await enterCode(page, "acct-join");
  await signedIn(page);
  await page.evaluate(() => {
    stableId = currentUser.uid;   // handleAuthStateChange()
    localStorage.setItem("canamed_stable_id", stableId);
    const out = auth.signOut;
    // handleAuthStateChange(): the account's profile leaves the form with it.
    auth.signOut = () => out().then(() => { currentUser = null; resetAccountUI(); });
    ensureSignedIn = () => Promise.resolve(null);
    currentProfile = { name: "Zebulon Profile", university: "Caen", year: 3, english: "C1" };
    applyProfileToJoinForm();
  });
  await page.locator("#name-input").fill(typed);
  await page.locator("#consent-workshop").check();
  await page.locator("#join-btn").dispatchEvent("click");
  if (ok !== null) {
    await expect(asked(page)).toBeVisible({ timeout: 15_000 });
    await expect(page.locator("#canamed-modal-message")).toContainText("Zebulon Profile");
    await no(page);
    await expect.poll(() => said.join()).toContain("Zebulon Profile");
  }
  if (ok === false) {
    await expect(asked(page)).toHaveCount(0);
    await expect(page.locator("#waiting"), "nobody joins under an account that is not theirs").toBeHidden();
    await expect(page.locator("#name-input")).toHaveValue(typed);
    return;
  }
  await expect(page.locator("#waiting")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("#waiting-name")).toHaveText(typed);
  const id = await idIn(page);
  expect(await joinedId(page, typed)).toBe(id.page);
  expect(id.stored).toBe(id.page);
  expect(id.page === "u_z").toBe(ok === null);
  // What was on the screen when they pressed Join, whoever had filled it in.
  expect(await page.evaluate(async (n) =>
    Object.values((await db.ref(sPath("pool")).once("value")).val()).find((r) => r.name === n), typed))
    .toMatchObject({ university: "Caen", year: 3, english: "C1" });
  expect(await signedOut(page)).toBe(ok ? "1" : null);
});

test("one student in two tabs is asked in the new one only", async ({ page, context }) => {
  await join(page, "same-twice");
  const tab = await newTab(context);
  await expect(asked(tab)).toBeVisible({ timeout: 15_000 });
  await yes(tab);
  await expect(tab.locator("#waiting")).toBeVisible({ timeout: 15_000 });
  for (const p of [page, tab]) {
    await p.reload();
    await expect(p.locator("#waiting-name")).toHaveText(NAME, { timeout: 15_000 });
    await expect(asked(p)).toHaveCount(0);
  }
});

/* ── An account that is still signed in ─────────────────────────────────── */

/* The least of an auth backend: one account, and nobody once it signs out. */
const signedIn = (page) => page.evaluate(() => {
  const w = /** @type {any} */ (window);
  auth = { currentUser: null, signInAnonymously: () => new Promise(() => {}),
    signOut() { sessionStorage.setItem("e2e_out", "1"); auth.currentUser = null; return Promise.resolve(); } };
  currentUser = auth.currentUser = { uid: "u_z", email: "z@example.test", isAnonymous: false };
  currentProfile = { name: "Zebulon Profile" };
});
const signedOut = (page) => page.evaluate(() => sessionStorage.getItem("e2e_out"));

for (const answer of [true, false]) {
  test("Leave offers to sign out an account; answered " + (answer ? "OK" : "Cancel"), async ({ page }) => {
    const said = [];
    page.on("dialog", (d) => { said.push(d.message()); (answer ? d.accept() : d.dismiss()).catch(() => {}); });
    await join(page, "account");
    await signedIn(page);
    await page.locator("#waiting-leave").dispatchEvent("click");
    await expect(page.locator("#splash")).toBeVisible({ timeout: 15_000 });
    expect(said.join()).toContain("Zebulon Profile");
    expect(await signedOut(page)).toBe(answer ? "1" : null);
    expect(await keysWithName(page)).toEqual([]);
  });
}

test("Leave asks a visitor with no account nothing", async ({ page }) => {
  const said = [];
  page.on("dialog", (d) => { said.push(d.message()); d.accept().catch(() => {}); });
  await join(page, "no-account");
  await page.locator("#waiting-leave").dispatchEvent("click");
  await expect(page.locator("#splash")).toBeVisible({ timeout: 15_000 });
  expect(said).toEqual([]);
});
