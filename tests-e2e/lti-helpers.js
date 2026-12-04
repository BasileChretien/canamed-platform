/* tests-e2e/lti-helpers.js
 *
 * Shared by the LTI arrival/status specs. Not a spec: no project's testMatch
 * picks up a file that does not end in ".spec.js".
 *
 * The gateway never exists in these runs. configure() pins
 * window.CANAMED_LTI_GATEWAY before any page script runs, either to a stand-in
 * origin that stubGateway() answers through page.route(), or to null.
 * firebase-config.js ships the DEPLOYED gateway, so every page these helpers
 * open must go through configure() first: then no request can reach it.
 * LOCAL mode has no Firebase user; the ID token comes from
 * window._test_ltiIdToken, which lti-complete.js reads in LOCAL mode only.
 */

// @ts-check
const { expect } = require("./fixtures.js");

const GATEWAY = "https://lti-gateway.canamed.test";
const ID_TOKEN = "e2e-firebase-id-token";

function b64url(obj) {
  return Buffer.from(JSON.stringify(obj), "utf8").toString("base64url");
}
/** Shaped like the gateway's HS256 JWT; the signature is junk, as the
 *  browser cannot check it anyway. */
function token(payload) {
  return b64url({ alg: "HS256", typ: "JWT" }) + "." + b64url(payload) + ".c2lnbmF0dXJl";
}
const nowS = () => Math.floor(Date.now() / 1000);
function ticket(code, over) {
  return token(Object.assign({ v: 1, typ: "lti-launch", code: code, role: "student",
    name: "Aiko", exp: nowS() + 300 }, over));
}
function grant(code, over) {
  return token(Object.assign({ v: 1, typ: "lti-grant", iss: "https://lms.example",
    cid: "client-1", sub: "user-1", code: code, lineitem: "https://lms.example/li/1",
    exp: nowS() + 43200 }, over));
}

/** Pin the gateway (o.gateway === false: off) and the token hook; shorten the
 *  pauses between attempts; o.dark: dark theme. Every native dialog is
 *  recorded so a spec can assert there was none. */
async function configure(page, o) {
  o = o || {};
  await page.addInitScript(([url, idToken, dark]) => {
    const cfg = url ? { url: url, retryMs: [30, 30] } : null;
    Object.defineProperty(window, "CANAMED_LTI_GATEWAY",
      { get: () => cfg, set: () => {}, configurable: true });
    window._test_ltiIdToken = () => idToken;
    if (dark) { try { localStorage.setItem("canamed_theme", "dark"); } catch (e) {} }
  }, [o.gateway === false ? "" : GATEWAY, ID_TOKEN, !!o.dark]);
  const dialogs = [];
  page.on("dialog", (d) => { dialogs.push(d.message()); d.dismiss().catch(() => {}); });
  return dialogs;
}

/** Stand in for the gateway. `answers` are used in order, the last one for
 *  every later request: { http, status }, { http, html: true } (an HTML page,
 *  as a proxy in front of the gateway may send) or "network" (it fails).
 *  An answer with `hold` (a promise) is sent only once it resolves. Returns
 *  the list the POST bodies are recorded into. Anything else that reaches the
 *  stand-in origin is recorded too, so a spec can assert it stayed silent. */
async function stubGateway(page, answers) {
  const posts = [];
  const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS" };
  await page.route(GATEWAY + "/**", async (route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    posts.push({ url: req.url(), body: req.postDataJSON() });
    const a = answers[Math.min(posts.length, answers.length) - 1];
    if (a.hold) await a.hold;
    if (a === "network") return route.abort("failed");
    if (a.html) return route.fulfill({ status: a.http, headers: cors, contentType: "text/html", body: "<h1>x</h1>" });
    return route.fulfill({ status: a.http, headers: cors, contentType: "application/json",
      body: JSON.stringify({ ok: a.http === 200, status: a.status }) });
  });
  return posts;
}

async function createSession(page, label) {
  await page.goto("/");
  await page.locator("#splash-go-create").dispatchEvent("click");
  await page.locator("#splash-create-name").fill("E2E Fac");
  await page.locator("#splash-create-label").fill(label || "LTI status");
  await page.locator("#splash-create-pass").fill("e2e-lti-pw-long");
  await page.locator("#splash-create-submit").dispatchEvent("click");
  const codeNode = page.locator("#splash-shown-code");
  await expect(codeNode).toHaveText(/^[A-Z0-9]{3}-[A-Z0-9]{3}$/i, { timeout: 15_000 });
  return (await codeNode.textContent()).trim().toLowerCase();
}

/** Open a link (with `fragment`, or none) and wait for that session's lobby.
 *  Through about:blank: the app strips the fragment to /?s=<code>, so going
 *  straight to /?s=<code>#… from there would be a same-document fragment
 *  change, not the full load an LMS redirect is, and nothing would be read. */
async function launch(page, code, fragment) {
  await page.goto("about:blank");
  await page.goto("/?s=" + encodeURIComponent(code) + (fragment ? "#" + fragment : ""));
  await expect(page.locator("#splash")).toBeHidden({ timeout: 15_000 });
  await expect(page.locator("#name-input")).toBeVisible();
}

/** Press Join as the person at the screen would. */
async function join(page, name) {
  if (name) await page.locator("#name-input").fill(name);
  await page.locator("#uni-input").selectOption("Caen");
  await page.locator("#consent-workshop").evaluate((box) => {
    box.checked = true;
    box.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await page.locator("#join-btn").dispatchEvent("click");
  await expect(page.locator("#waiting")).toBeVisible({ timeout: 15_000 });
}

/** Put the joined participant in Room 1 on the wrap-up stage. What is under
 *  test starts at the post-test card; the facilitator's own start is not. */
async function enterWrapUp(page) {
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
    window.ltiReportCompletion();             // as enterRoom() does
  });
  await expect(page.locator("#posttest-card")).toBeVisible({ timeout: 15_000 });
}

/** Start the post-test and take it to its score panel. */
async function finishPostTest(page) {
  await expect(page.locator("#posttest-start-btn")).toBeVisible({ timeout: 15_000 });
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

/** Launch with a grant, join, reach the wrap-up and finish the post-test. */
async function arriveAndFinish(page, code) {
  await launch(page, code, "lti=" + ticket(code) + "&ltig=" + grant(code));
  await join(page);
  await enterWrapUp(page);
  await finishPostTest(page);
}

/** The page after a reload: the saved join resumes; the room is entered with
 *  the post-test already complete. */
async function reloadToWrapUp(page) {
  await page.reload();
  await expect(page.locator("#waiting")).toBeVisible({ timeout: 15_000 });
  await enterWrapUp(page);
}

module.exports = {
  GATEWAY, ID_TOKEN, token, ticket, grant, configure, stubGateway, createSession,
  launch, join, enterWrapUp, finishPostTest, arriveAndFinish, reloadToWrapUp
};
