/* tests-e2e/lti-completion-report.spec.js
 *
 * A participant who came from an LMS launch finishes the post-test, and the
 * platform reports it to the LTI gateway (lti-complete.js):
 *
 *   POST <gateway>/complete   { grant, idToken, cid }
 *
 * The gateway does not exist in this run: its URL is pinned into
 * window.CANAMED_LTI_GATEWAY and every request to it is answered by
 * page.route(), which also records what was sent. LOCAL mode has no Firebase
 * user, so the ID token comes from window._test_ltiIdToken, the hook
 * lti-complete.js reads in LOCAL mode only.
 *
 * The join is the real one (launch link, form, Join button), so the grant is in
 * sessionStorage the way a participant's is. The room is then entered through
 * the _test_ setters rather than by a facilitator starting the session: what
 * is under test starts at the post-test card. That enterRoom() itself asks for
 * the report is pinned in tests/lti-completion.test.js.
 *
 * CSP is bypassed for this spec: the stand-in gateway's origin is not in
 * connect-src, which names only the deployed one (tests/lti-completion.test.js
 * pins the URL and the two CSPs to each other). The setting is ALWAYS pinned
 * here, on or off, so no test can reach the deployed gateway.
 *
 * Registered on the device projects too, per the standing per-device rule.
 */

// @ts-check
const { test, expect } = require("./fixtures.js");

test.use({ serviceWorkers: "block", bypassCSP: true });
test.describe.configure({ timeout: 180_000 });

const GATEWAY = "https://lti-gateway.canamed.test";
const ID_TOKEN = "e2e-firebase-id-token";
const GRANT_PREFIX = "canamed_lti_grant:";
const DONE_PREFIX = "canamed_lti_done:";

function b64url(obj) {
  return Buffer.from(JSON.stringify(obj), "utf8").toString("base64url");
}
function token(payload) {
  return b64url({ alg: "HS256", typ: "JWT" }) + "." + b64url(payload) + ".c2lnbmF0dXJl";
}
const ticket = (code) => token({ v: 1, typ: "lti-launch", code: code, role: "student",
  name: "Aiko", exp: Math.floor(Date.now() / 1000) + 300 });
const grant = (code) => token({ v: 1, typ: "lti-grant", iss: "https://lms.example",
  cid: "client-1", sub: "user-1", code: code, lineitem: "https://lms.example/li/1",
  exp: Math.floor(Date.now() / 1000) + 43200 });

/** Pin the gateway setting (to the stand-in, or to null: firebase-config.js
 *  ships the deployed gateway, which a test must never call) and the token
 *  hook, before any page script runs. Pauses between attempts are shortened. */
async function configure(page, o) {
  await page.addInitScript(([url, idToken]) => {
    const cfg = url ? { url: url, retryMs: [50, 50] } : null;
    Object.defineProperty(window, "CANAMED_LTI_GATEWAY",
      { get: () => cfg, set: () => {}, configurable: true });
    window._test_ltiIdToken = () => idToken;
  }, [o.gateway === false ? "" : GATEWAY, ID_TOKEN]);
}

/** Stand in for the gateway. `answers` are used in order, the last one for
 *  every later request. Returns the list the POST bodies are recorded into. */
async function stubGateway(page, answers) {
  const posts = [];
  const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS" };
  await page.route(GATEWAY + "/**", async (route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    posts.push({ url: req.url(), method: req.method(), type: req.headers()["content-type"],
      body: req.postDataJSON() });
    const a = answers[Math.min(posts.length, answers.length) - 1];
    return route.fulfill({ status: a.http, headers: cors, contentType: "application/json",
      body: JSON.stringify({ ok: a.http === 200, status: a.status }) });
  });
  return posts;
}

async function createSession(page) {
  await page.goto("/");
  await page.locator("#splash-go-create").dispatchEvent("click");
  await page.locator("#splash-create-name").fill("E2E Fac");
  await page.locator("#splash-create-label").fill("LTI completion");
  await page.locator("#splash-create-pass").fill("e2e-lti-pw-long");
  await page.locator("#splash-create-submit").dispatchEvent("click");
  const codeNode = page.locator("#splash-shown-code");
  await expect(codeNode).toHaveText(/^[A-Z0-9]{3}-[A-Z0-9]{3}$/i, { timeout: 15_000 });
  return (await codeNode.textContent()).trim().toLowerCase();
}

/** Open the link, fill the form, press Join: with a grant when `withGrant`. */
async function launchAndJoin(page, code, withGrant) {
  const fragment = withGrant
    ? "#lti=" + ticket(code) + "&ltig=" + grant(code)
    : "";
  await page.goto("/?s=" + encodeURIComponent(code) + fragment);
  await expect(page.locator("#splash")).toBeHidden({ timeout: 15_000 });
  await expect(page.locator("#name-input")).toBeVisible();
  if (!withGrant) await page.locator("#name-input").fill("Aiko");
  await page.locator("#uni-input").selectOption("Caen");
  await page.locator("#consent-workshop").evaluate((box) => {
    box.checked = true;
    box.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await page.locator("#join-btn").dispatchEvent("click");
  await expect(page.locator("#waiting")).toBeVisible({ timeout: 15_000 });
}

/** Put the joined participant in a room, on the wrap-up stage, with the
 *  post-test card on screen. */
async function showPostTest(page) {
  await page.evaluate(() => window.CanamedLoader.ensureRoomStyles());
  await page.evaluate(() => window.CanamedLoader.ensureCaseContent());
  await page.waitForFunction(() => Array.isArray(window.POSTTEST) && window.POSTTEST.length > 0);
  await page.evaluate(() => {
    window._test_setMyRoom("Room 1");
    ["splash", "lobby", "waiting", "admin-app", "session-ended"].forEach((id) => {
      const e = document.getElementById(id);
      if (e) e.classList.add("hidden");
    });
    document.getElementById("app").classList.remove("hidden");
    document.body.classList.remove("locked");
    window._test_setViewStage(window.CANAMED_LAST_STAGE);
    window.renderStage();
    window.renderPostTest();
  });
  await expect(page.locator("#posttest-start-btn")).toBeVisible({ timeout: 15_000 });
}

/** Take the post-test to its score panel: first option, Submit, Next. */
async function finishPostTest(page) {
  await page.locator("#posttest-start-btn").dispatchEvent("click");
  const body = page.locator("#posttest-body");
  const count = await page.evaluate(() => window.POSTTEST.length);
  for (let i = 0; i < count; i++) {
    await body.locator(".test-option").first().dispatchEvent("click");
    await body.locator(".test-controls .teams-btn").dispatchEvent("click");   // Submit
    await expect(body.locator(".test-feedback")).toBeVisible();
    await body.locator(".test-controls .teams-btn").dispatchEvent("click");   // Next
  }
  await expect(body.locator(".test-result")).toBeVisible();
}

const stateOf = (page) => page.evaluate(([g, d]) => {
  const keys = [];
  for (let i = 0; i < sessionStorage.length; i++) keys.push(sessionStorage.key(i));
  return {
    completion: document.body.dataset.ltiCompletion || null,
    grant: keys.filter((k) => k.indexOf(g) === 0).map((k) => sessionStorage.getItem(k)),
    done: keys.filter((k) => k.indexOf(d) === 0),
    chunkLoaded: typeof window.ltiCompleteRun === "function"
  };
}, [GRANT_PREFIX, DONE_PREFIX]);

/** Ask the reporter directly and wait for it to settle: the strongest way to
 *  show that it sends nothing in a state where it must not. */
const runReporter = (page) => page.evaluate(() =>
  window.CanamedLoader.ensureLtiComplete().then(() => window.ltiCompleteRun()));

test.describe("LTI completion report", () => {
  test("a finished post-test is reported once, with the grant, the ID token and the client id", async ({ page }) => {
    await configure(page, {});
    const posts = await stubGateway(page, [{ http: 200, status: "reported" }]);
    const code = await createSession(page);
    await launchAndJoin(page, code, true);

    const before = await stateOf(page);
    expect(before.completion).toBe("pending");
    expect(before.grant).toHaveLength(1);
    expect(before.chunkLoaded, "nothing to report before a room: the chunk is not fetched").toBe(false);

    await showPostTest(page);
    expect(posts, "nothing is sent before the post-test is finished").toHaveLength(0);
    await finishPostTest(page);

    await expect.poll(() => posts.length).toBe(1);
    await expect.poll(async () => (await stateOf(page)).completion).toBe("reported");
    expect(posts[0].url).toBe(GATEWAY + "/complete");
    expect(posts[0].method).toBe("POST");
    expect(posts[0].type).toContain("application/json");
    expect(Object.keys(posts[0].body).sort()).toEqual(["cid", "grant", "idToken"]);
    expect(posts[0].body.grant).toBe(before.grant[0]);
    expect(posts[0].body.idToken).toBe(ID_TOKEN);
    /* The client id is the key this participant's post-test is stored under. */
    expect(await page.evaluate((cid) => window.db.ref(
      window.sPath("rooms/Room 1/tests/" + cid + "/post")).once("value")
      .then((snap) => typeof (snap.val() || {}).completedAt), posts[0].body.cid)).toBe("number");

    const after = await stateOf(page);
    expect(after.grant, "a reported grant is used up").toHaveLength(0);
    expect(after.done).toEqual([DONE_PREFIX + code]);

    /* The room is entered again, the card is drawn again: still one report. */
    await page.evaluate(() => { window.ltiReportCompletion(); window.renderPostTest(); });
    await runReporter(page);
    expect(posts).toHaveLength(1);

    /* After a reload there is no grant, only the "1" kept for the tab: that
       alone loads the chunk and sets the attribute to "reported" (so it is
       not "absent until a grant is held"), and nothing is sent. */
    await page.reload();
    await expect(page.locator("#waiting")).toBeVisible({ timeout: 15_000 });
    const reloaded = await stateOf(page);
    expect(reloaded.grant).toHaveLength(0);
    expect(reloaded.completion).toBeNull();
    expect(reloaded.chunkLoaded).toBe(false);
    await page.evaluate(() => {
      window._test_setMyRoom("Room 1");
      window.ltiReportCompletion();           // as enterRoom() does
    });
    await expect.poll(async () => (await stateOf(page)).completion).toBe("reported");
    const again = await stateOf(page);
    expect(again.chunkLoaded, "loaded on the kept outcome alone").toBe(true);
    expect(again.grant).toHaveLength(0);
    expect(again.done).toEqual([DONE_PREFIX + code]);
    expect(posts).toHaveLength(1);
  });

  test("without a grant nothing is sent and the reporter is never fetched", async ({ page }) => {
    await configure(page, {});
    const posts = await stubGateway(page, [{ http: 200, status: "reported" }]);
    const code = await createSession(page);
    await launchAndJoin(page, code, false);
    await showPostTest(page);
    await finishPostTest(page);
    await page.evaluate(() => window.ltiReportCompletion());

    const s = await stateOf(page);
    expect(s.completion).toBeNull();
    expect(s.chunkLoaded).toBe(false);
    await runReporter(page);
    expect(posts).toHaveLength(0);
    expect((await stateOf(page)).completion).toBeNull();
  });

  test("with the gateway unconfigured nothing is sent and the grant is kept", async ({ page }) => {
    await configure(page, { gateway: false });
    const posts = await stubGateway(page, [{ http: 200, status: "reported" }]);
    const code = await createSession(page);
    await launchAndJoin(page, code, true);
    expect(await page.evaluate(() => window.CANAMED_LTI_GATEWAY),
      "the gateway setting is pinned off for this test").toBeNull();
    await showPostTest(page);
    await finishPostTest(page);
    await runReporter(page);

    expect(posts).toHaveLength(0);
    const s = await stateOf(page);
    expect(s.grant).toHaveLength(1);
    expect(s.completion).toBe("pending");
  });

  test("a skip alone sends nothing; skipped and then taken is reported once", async ({ page }) => {
    await configure(page, {});
    const posts = await stubGateway(page, [{ http: 200, status: "reported" }]);
    const code = await createSession(page);
    await launchAndJoin(page, code, true);
    await showPostTest(page);
    await page.locator("#posttest-skip-btn").dispatchEvent("click");
    await expect(page.locator("#posttest-skip-btn")).toBeHidden();
    await expect.poll(() => page.evaluate(() =>
      window._loadTestStatus("post").then((rec) => !!(rec && rec.skipped === true)))).toBe(true);
    await page.evaluate(() => window.ltiReportCompletion());
    await runReporter(page);

    expect(posts).toHaveLength(0);
    const s = await stateOf(page);
    expect(s.grant).toHaveLength(1);
    expect(s.completion).toBe("pending");

    /* "Take it now": the record keeps skipped: true and gains completedAt,
       which alone means taken and finished. */
    await finishPostTest(page);
    await expect.poll(() => posts.length).toBe(1);
    await expect.poll(async () => (await stateOf(page)).completion).toBe("reported");
    expect(await page.evaluate(() => window._loadTestStatus("post").then((rec) =>
      [rec.skipped, typeof rec.completedAt]))).toEqual([true, "number"]);
    await runReporter(page);
    expect(posts).toHaveLength(1);
  });

  test("a refusal drops the grant and is not retried", async ({ page }) => {
    await configure(page, {});
    const posts = await stubGateway(page, [{ http: 403, status: "refused" }]);
    const code = await createSession(page);
    await launchAndJoin(page, code, true);
    await showPostTest(page);
    await finishPostTest(page);

    await expect.poll(async () => (await stateOf(page)).completion).toBe("failed");
    const s = await stateOf(page);
    expect(s.grant).toHaveLength(0);
    /* Kept as "0" (refused), not "1" (reported), so a reload can tell the
       student again (lti-arrival-status.spec.js). */
    expect(s.done).toEqual([DONE_PREFIX + code]);
    expect(await page.evaluate((k) => sessionStorage.getItem(k), DONE_PREFIX + code)).toBe("0");
    await page.evaluate(() => window.ltiReportCompletion());
    await runReporter(page);
    expect(posts).toHaveLength(1);

    /* After a reload: no grant, the "0" kept for the tab. Entering the room
       sets the page state to failed, matching the card's "not sent", and
       sends nothing. */
    await page.reload();
    await expect(page.locator("#waiting")).toBeVisible({ timeout: 15_000 });
    expect((await stateOf(page)).completion).toBeNull();
    await page.evaluate(() => {
      window._test_setMyRoom("Room 1");
      window.ltiReportCompletion();           // as enterRoom() does
    });
    await expect.poll(async () => (await stateOf(page)).completion).toBe("failed");
    const after = await stateOf(page);
    expect(after.chunkLoaded, "loaded on the kept outcome alone").toBe(true);
    expect(after.grant).toHaveLength(0);
    expect(posts).toHaveLength(1);
  });

  test("an unavailable LMS is retried three times, the grant is kept, and the next load reports", async ({ page }) => {
    await configure(page, {});
    const unavailable = { http: 502, status: "lms-unavailable" };
    const posts = await stubGateway(page,
      [unavailable, unavailable, unavailable, { http: 200, status: "reported" }]);
    const code = await createSession(page);
    await launchAndJoin(page, code, true);
    await showPostTest(page);
    await finishPostTest(page);

    await expect.poll(async () => (await stateOf(page)).completion).toBe("failed");
    expect(posts).toHaveLength(3);
    const kept = await stateOf(page);
    expect(kept.grant, "the grant waits for the next load").toHaveLength(1);
    expect(kept.done).toHaveLength(0);
    /* The post-test flow itself was not disturbed. */
    await expect(page.locator("#posttest-body .test-result")).toBeVisible();

    /* Three attempts are all this load gets. A language change redraws the
       score panel, which saves the completion and asks for the report again;
       so does entering the room again. Nothing more is sent. */
    /* setLang() resolves once the locale is in and the re-render has run.
       (<html lang> is no signal of it: the page stays "en" by design.) */
    await page.evaluate(() => window.setLang("fr"));
    expect(await page.evaluate(() => window.getLang())).toBe("fr");
    await page.evaluate(() => window.setLang("en"));
    await page.evaluate(() => window.ltiReportCompletion());
    await runReporter(page);
    expect(posts).toHaveLength(3);
    expect((await stateOf(page)).completion).toBe("failed");

    /* The next load: the page is reloaded, the saved join resumes, and the
       room is entered with the post-test already complete. */
    await page.reload();
    await expect(page.locator("#waiting")).toBeVisible({ timeout: 15_000 });
    expect((await stateOf(page)).completion).toBe("pending");
    expect(posts).toHaveLength(3);
    await page.evaluate(() => {
      window._test_setMyRoom("Room 1");
      window.ltiReportCompletion();           // as enterRoom() does
    });
    await expect.poll(async () => (await stateOf(page)).completion).toBe("reported");
    expect(posts).toHaveLength(4);
    expect(posts[3].body.grant).toBe(kept.grant[0]);
    expect((await stateOf(page)).grant).toHaveLength(0);
  });
});
