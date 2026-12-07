/* tests-e2e/record-blocked-notice.spec.js
 *
 * The two in-page notices added for the session-read narrowing (#507, #508),
 * on all four device projects (registered in playwright.config.js):
 *
 *   1. A pre/post test or the feedback survey whose answers could not be saved.
 *      Once tests/<cid> and survey/<cid> are readable by their owner only
 *      (clientMapping/<cid> == auth.uid), a participant whose best-effort
 *      clientMapping write never landed can still WRITE there but not READ,
 *      and the startedAt / skip writes are transactions, which need the read.
 *      They used to fail silently and every later answer failed validation, so
 *      a whole test was lost with no message. Now the card checks the mapping
 *      first (ensureOwnMapping(), bounded retry of claimClientMapping) and a
 *      refused start or skip is surfaced: a notice in the card, role="alert",
 *      with a Try again button, and nothing to answer into the void.
 *   2. The facilitator dashboard whose rooms listener the rules cancelled
 *      (another facilitator's password reset changes the hash the proof must
 *      equal): a notice at the top of the dashboard instead of a silent freeze.
 *
 * LOCAL mode has no rules, so the refusal is stood in for by overriding the
 * two global functions the card calls (ensureOwnMapping, _saveTestStart):
 * classic-script function declarations, looked up by bare name at call time.
 * What the rules actually refuse is in tests-e2e/emulator/session-read-scope.spec.js.
 * The cards sit in a stage behind the splash here, so the checks are on the
 * DOM and on layout-independent computed styles, as in survey-feedback.spec.js.
 */

// @ts-check
const { test, expect } = require("./fixtures");

const BANK = [{ id: "q1", q: { en: "Q?" }, options: [{ text: { en: "A" }, correct: true }, { text: { en: "B" } }], explanation: { en: "E" } }];

async function inRoom(page) {
  await page.goto("/");
  await page.evaluate(() => window.CanamedLoader.ensureRoomStyles());
  await page.evaluate((bank) => {
    window._test_setSessionNum("abc123");
    window._test_setMyRoom("Room 1");
    window._test_setClientId("cdevice0000000001");
    window.PRETEST = bank;
  }, BANK);
}

function notice(page, card) {
  return page.evaluate((id) => {
    const box = document.querySelector("#" + id + " .record-blocked");
    if (!box) return null;
    const btn = box.querySelector("button");
    return {
      role: box.getAttribute("role"),
      text: box.textContent,
      button: btn ? btn.textContent : null,
      buttonMinHeight: btn ? parseInt(getComputedStyle(btn).minHeight, 10) || 0 : 0,
    };
  }, card);
}
const hidden = (page, id) => page.evaluate((i) => document.getElementById(i).classList.contains("hidden"), id);

test.describe("answers that cannot be saved are said so, in the card", () => {
  test("pre-test: no mapping → a notice with Try again, and no Start or Skip", async ({ page }) => {
    await inRoom(page);
    await page.evaluate(() => {
      window.ensureOwnMapping = () => Promise.resolve("missing");
      window.renderPreTest();
    });
    await expect.poll(() => notice(page, "pretest-card")).not.toBeNull();
    const n = await notice(page, "pretest-card");
    expect(n.role, "announced to assistive technology").toBe("alert");
    expect(n.text).toMatch(/cannot be saved/i);
    expect(n.button).toMatch(/try again/i);
    expect(n.buttonMinHeight, "a touch-sized retry").toBeGreaterThanOrEqual(44);
    expect(await hidden(page, "pretest-start-btn")).toBe(true);
    expect(await hidden(page, "pretest-skip-btn")).toBe(true);

    /* Try again, once the mapping is there: the notice goes, Start comes back. */
    await page.evaluate(() => {
      window.ensureOwnMapping = () => Promise.resolve("ok");
      document.querySelector("#pretest-card .record-blocked button").click();
    });
    await expect.poll(() => notice(page, "pretest-card")).toBeNull();
    await expect.poll(() => hidden(page, "pretest-start-btn")).toBe(false);
  });

  test("pre-test: an id held by another sign-in → no retry, a notice to reload and join again", async ({ page }) => {
    await inRoom(page);
    await page.evaluate(() => {
      window.__calls = 0;
      window.ensureOwnMapping = () => { window.__calls++; return Promise.resolve("taken"); };
      window.renderPreTest();
    });
    await expect.poll(() => notice(page, "pretest-card")).not.toBeNull();
    const n = await notice(page, "pretest-card");
    expect(n.role).toBe("alert");
    expect(n.text).toMatch(/linked to another sign-in/i);
    expect(n.text).toMatch(/reload the page and join the session again/i);
    expect(n.button).toMatch(/reload and join again/i);
    expect(n.buttonMinHeight).toBeGreaterThanOrEqual(44);
    expect(await hidden(page, "pretest-start-btn")).toBe(true);
    expect(await page.evaluate(() => window.__calls), "checked once, no retry loop").toBe(1);
  });

  test("pre-test: a refused start is surfaced, and the question runner is taken away", async ({ page }) => {
    await inRoom(page);
    await page.evaluate(() => {
      window.ensureOwnMapping = () => Promise.resolve("ok");
      window._saveTestStart = () => Promise.resolve(false);
      window.renderPreTest();
    });
    await expect.poll(() => hidden(page, "pretest-start-btn")).toBe(false);
    await page.evaluate(() => document.getElementById("pretest-start-btn").click());
    await expect.poll(() => notice(page, "pretest-card")).not.toBeNull();
    expect((await notice(page, "pretest-card")).role).toBe("alert");
    expect(await hidden(page, "pretest-body"), "no questions to answer into the void").toBe(true);
    expect(await page.evaluate(() => document.getElementById("pretest-body").children.length)).toBe(0);
  });

  test("feedback survey: no mapping → the same notice; Try again restores it", async ({ page }) => {
    await inRoom(page);
    await page.evaluate(() => {
      window.ensureOwnMapping = () => Promise.resolve("missing");
      window.renderSurvey();
    });
    await expect.poll(() => notice(page, "survey-card")).not.toBeNull();
    expect((await notice(page, "survey-card")).role).toBe("alert");
    expect(await hidden(page, "survey-start-btn")).toBe(true);
    await page.evaluate(() => {
      window.ensureOwnMapping = () => Promise.resolve("ok");
      document.querySelector("#survey-card .record-blocked button").click();
    });
    await expect.poll(() => notice(page, "survey-card")).toBeNull();
    await expect.poll(() => hidden(page, "survey-start-btn")).toBe(false);
  });
});

test("dashboard: a cancelled rooms read shows one notice asking to reload", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => window.CanamedLoader.ensureAdminApp());
  await page.waitForFunction(() => typeof window.adminReadLost === "function");
  const out = await page.evaluate(() => {
    window.adminReadLost({ code: "PERMISSION_DENIED" });
    window.adminReadLost({ code: "PERMISSION_DENIED" });   // a second cancel adds nothing
    const boxes = document.querySelectorAll("#admin-app .admin-read-lost");
    const box = boxes[0];
    const btn = box && box.querySelector("button");
    return {
      count: boxes.length,
      first: box && box.parentNode.firstChild === box,
      role: box && box.getAttribute("role"),
      text: box && box.textContent,
      button: btn && btn.textContent,
      minHeight: btn ? parseInt(getComputedStyle(btn).minHeight, 10) || 0 : 0,
    };
  });
  expect(out.count).toBe(1);
  expect(out.first, "at the top of the dashboard").toBe(true);
  expect(out.role).toBe("alert");
  expect(out.text).toMatch(/lost access to the session data/i);
  expect(out.button).toMatch(/reload/i);
  expect(out.minHeight).toBeGreaterThanOrEqual(44);
});

/* Review round 3, finding 1: the waiting-list row can be refused while the
   participant is already in a room (the pool listener's safety net re-writes
   a row that went missing). The notice must be on the screen in view, the
   room, not on the hidden waiting screen. LOCAL mode never refuses, so the
   refusal is stood in for by making LocalRef.set reject for pool paths. */
async function refusedInRoom(page) {
  page.on("dialog", (d) => { try { d.accept(); } catch (_) {} });
  await page.goto("/");
  await page.locator("#splash-go-create").dispatchEvent("click");
  await page.locator("#splash-create-name").fill("E2E Fac");
  await page.locator("#splash-create-label").fill("pool notice");
  await page.locator("#splash-create-pass").fill("e2e-pool-pw-long");
  await page.locator("#splash-create-submit").dispatchEvent("click");
  const codeNode = page.locator("#splash-shown-code");
  await expect(codeNode).toHaveText(/^[A-Z0-9]{3}-[A-Z0-9]{3}$/i, { timeout: 15_000 });
  const code = (await codeNode.textContent()).trim().toLowerCase();

  await page.goto("/?s=" + encodeURIComponent(code));
  await expect(page.locator("#name-input")).toBeVisible({ timeout: 15_000 });
  await page.locator("#name-input").fill("Aiko");
  await page.locator("#uni-input").selectOption("Caen");
  await page.locator("#consent-workshop").evaluate((box) => {
    box.checked = true;
    box.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await page.locator("#join-btn").dispatchEvent("click");
  await expect(page.locator("#waiting")).toBeVisible({ timeout: 15_000 });

  await page.evaluate(() => window.CanamedLoader.ensureRoomStyles());
  await page.evaluate(() => {
    window._test_setMyRoom("Room 1");
    ["splash", "lobby", "waiting", "admin-app", "session-ended"].forEach((id) => {
      const e = document.getElementById(id);
      if (e) e.classList.add("hidden");
    });
    document.getElementById("app").classList.remove("hidden");
    document.body.classList.remove("locked");
    const set = window.LocalRef.prototype.set;
    window.LocalRef.prototype.set = function (v) {
      return /\/pool\//.test(this._path) ? Promise.reject(Object.assign(new Error("denied"), { code: "PERMISSION_DENIED" })) : set.call(this, v);
    };
    window.ensureOwnMapping = () => Promise.resolve("missing");
    window.scrollTo(0, document.body.scrollHeight);
    window.writeOwnPoolRow(null);
  });
}

test("in a room: a refused waiting-list write shows a visible notice in the room", async ({ page }) => {
  await refusedInRoom(page);
  const box = page.locator("#app > .record-blocked");
  await expect(box).toBeVisible({ timeout: 10_000 });
  await expect(box).toHaveAttribute("role", "alert");
  await expect(page.locator("#waiting .record-blocked")).toHaveCount(0);
  const btn = box.locator("button");
  await expect(btn).toBeVisible();
  expect(parseInt(await btn.evaluate((b) => getComputedStyle(b).minHeight), 10) || 0).toBeGreaterThanOrEqual(44);
  await expect(box, "brought into view").toBeInViewport();
});

/* Review round 4, finding 3: above 960px #app is a flex row, and the notice
   became a left column beside #room-main. It is a full-width banner above
   the room content at every width. */
test("in a room at 1280px: the notice is a full-width banner above the room content", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await refusedInRoom(page);
  const box = page.locator("#app > .record-blocked");
  await expect(box).toBeVisible({ timeout: 10_000 });
  const geo = await page.evaluate(() => {
    const r = (sel) => document.querySelector(sel).getBoundingClientRect();
    const app = document.getElementById("app");
    const cs = getComputedStyle(app);
    const inner = app.getBoundingClientRect().width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    return { box: r("#app > .record-blocked").toJSON(), main: r("#room-main").toJSON(), inner };
  });
  expect(Math.abs(geo.box.width - geo.inner), "as wide as #app's content box").toBeLessThanOrEqual(4);
  expect(geo.box.bottom, "above #room-main").toBeLessThanOrEqual(geo.main.top + 1);
  await expect(box).toBeInViewport();
});

/* Phase 2 of the consent move (shell v214): the consent record goes to its
   own node and nowhere else. When the database refuses it, the participant is
   told on the screen they are on — here the waiting screen, right after Join —
   with a Try again; the join goes on, and nothing is written into the pool
   row (every participant reads the pool). LOCAL mode never refuses, so the
   refusal is stood in for by making LocalRef.set reject for consents/ paths;
   what the rules refuse is in tests-e2e/emulator/consent-record-private.spec.js. */
async function localTree(page) {
  return page.evaluate(() => {
    const t = JSON.parse(localStorage.getItem("canamed_localdb_v1") || "{}");
    const at = (p) => p.split("/").filter(Boolean).reduce((n, k) => (n && typeof n === "object" ? n[k] : undefined), t);
    // @ts-ignore — script.js bindings
    const row = at(sPath("pool/" + clientId));
    // @ts-ignore
    const rec = at(consentBasePath(sessionNum) + "/" + clientId);
    return { row: row === undefined ? null : row, rec: rec === undefined ? null : rec };
  });
}

test("joining: a consent record the database refuses is said on the waiting screen, with Try again; nothing goes into the pool row", async ({ page }) => {
  page.on("dialog", (d) => { try { d.accept(); } catch (_) {} });
  await page.goto("/");
  await page.locator("#splash-go-create").dispatchEvent("click");
  await page.locator("#splash-create-name").fill("E2E Fac");
  await page.locator("#splash-create-label").fill("consent notice");
  await page.locator("#splash-create-pass").fill("e2e-consent-pw-long");
  await page.locator("#splash-create-submit").dispatchEvent("click");
  const codeNode = page.locator("#splash-shown-code");
  await expect(codeNode).toHaveText(/^[A-Z0-9]{3}-[A-Z0-9]{3}$/i, { timeout: 15_000 });
  const code = (await codeNode.textContent()).trim().toLowerCase();

  await page.goto("/?s=" + encodeURIComponent(code));
  await expect(page.locator("#name-input")).toBeVisible({ timeout: 15_000 });
  await page.evaluate(() => {
    const set = window.LocalRef.prototype.set;
    // @ts-ignore — kept to put back below
    window.__realSet = set;
    window.LocalRef.prototype.set = function (v) {
      return /^consents\//.test(this._path)
        ? Promise.reject(Object.assign(new Error("denied"), { code: "PERMISSION_DENIED" }))
        : set.call(this, v);
    };
  });
  await page.locator("#name-input").fill("Aiko");
  await page.locator("#uni-input").selectOption("Caen");
  for (const id of ["#consent-workshop", "#consent-research"]) {
    await page.locator(id).evaluate((box) => {
      box.checked = true;
      box.dispatchEvent(new Event("change", { bubbles: true }));
    });
  }
  await page.locator("#join-btn").dispatchEvent("click");
  await expect(page.locator("#waiting")).toBeVisible({ timeout: 15_000 });

  /* The DB first: the row landed without the record, and no record. */
  await expect.poll(async () => ((await localTree(page)).row || {}).name, { timeout: 10_000 }).toBe("Aiko");
  const before = await localTree(page);
  expect(before.row.consent, "the refused record went into the pool row").toBeUndefined();
  expect(before.rec).toBeNull();

  /* The notice: at the top of the waiting screen, announced, with a touch-sized retry. */
  const box = page.locator('#waiting > .record-blocked[data-kind="consent"]');
  await expect(box).toBeVisible({ timeout: 10_000 });
  await expect(box).toHaveAttribute("role", "alert");
  await expect(box).toContainText(/consent choice could not be saved/i);
  await expect(box).toContainText(/go on with the workshop/i);
  const btn = box.locator("button");
  await expect(btn).toHaveText(/try again/i);
  expect(parseInt(await btn.evaluate((b) => getComputedStyle(b).minHeight), 10) || 0).toBeGreaterThanOrEqual(44);
  await expect(box, "brought into view").toBeInViewport();
  expect(await page.evaluate(() => document.querySelector("#waiting").firstElementChild.classList.contains("record-blocked")),
    "the first thing on the waiting screen").toBe(true);

  /* Try again, once the database takes it: the record lands, the notice goes. */
  await page.evaluate(() => {
    // @ts-ignore
    window.LocalRef.prototype.set = window.__realSet;
  });
  await btn.dispatchEvent("click");
  await expect.poll(async () => ((await localTree(page)).rec || {}).research, { timeout: 10_000 }).toBe(true);
  await expect(page.locator("#waiting .record-blocked")).toHaveCount(0);
  expect((await localTree(page)).row.consent, "still nothing in the pool row").toBeUndefined();
});
