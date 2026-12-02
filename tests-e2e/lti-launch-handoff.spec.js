/* tests-e2e/lti-launch-handoff.spec.js
 *
 * An LMS launch through the LTI gateway (lti/) lands on
 *
 *   /?s=<code>#lti=<ticket>[&ltig=<grant>]
 *
 * The platform reads the ticket as an UNTRUSTED hint (it cannot verify the
 * signature): it pre-fills an empty name field, opens the facilitator's
 * password panel for a facilitator, keeps the grant in sessionStorage for the
 * completion report, and removes the fragment from the address bar. A ticket
 * that is forged for another session, or expired, changes nothing: the link
 * behaves as the plain ?s= link it also is.
 *
 * Runs on desktop and on the three device projects (see playwright.config.js).
 * The service worker is blocked so the script.js under test is the one on disk.
 */

// @ts-check
const { test, expect } = require("./fixtures.js");

test.use({ serviceWorkers: "block" });

const GRANT_PREFIX = "canamed_lti_grant:";

function norm(code) {
  return String(code || "").trim().toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 20);
}
function b64url(obj) {
  return Buffer.from(JSON.stringify(obj), "utf8").toString("base64url");
}
/** Shaped like the gateway's HS256 JWT; the signature is junk, as any forged
 *  one would be — the browser has no key to tell the difference. */
function token(payload) {
  return b64url({ alg: "HS256", typ: "JWT" }) + "." + b64url(payload) + ".c2lnbmF0dXJl";
}
function ticket(code, over) {
  return token(Object.assign({ v: 1, typ: "lti-launch", code: code, role: "student",
    exp: Math.floor(Date.now() / 1000) + 300 }, over));
}
function grant(code, over) {
  return token(Object.assign({ v: 1, typ: "lti-grant", iss: "https://lms.example",
    cid: "client-1", sub: "user-1", code: code, lineitem: "https://lms.example/li/1",
    exp: Math.floor(Date.now() / 1000) + 43200 }, over));
}

async function createSession(page, label) {
  await page.goto("/");
  await page.locator("#splash-go-create").dispatchEvent("click");
  await page.locator("#splash-create-name").fill("E2E Fac");
  await page.locator("#splash-create-label").fill(label);
  await page.locator("#splash-create-pass").fill("e2e-lti-pw");
  await page.locator("#splash-create-submit").dispatchEvent("click");
  const codeNode = page.locator("#splash-shown-code");
  await expect(codeNode).toHaveText(/^[A-Z0-9]{3}-[A-Z0-9]{3}$/i, { timeout: 15_000 });
  return (await codeNode.textContent()).trim();
}

/** Open a launch URL and wait for the lobby of that session. */
async function launch(page, code, fragment) {
  await page.goto("/?s=" + encodeURIComponent(code) + (fragment ? "#" + fragment : ""));
  await expect(page.locator("#splash")).toBeHidden({ timeout: 15_000 });
  await expect(page.locator("#name-input")).toBeVisible();
}

/** What the join flow looks like, in one object, so two launches compare. */
async function joinState(page) {
  return page.evaluate((prefix) => {
    const grants = {};
    for (let i = 0; i < sessionStorage.length; i++) {
      const k = sessionStorage.key(i);
      if (k && k.indexOf(prefix) === 0) grants[k] = sessionStorage.getItem(k);
    }
    const leaked = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (/lti/i.test(k) || /lti-(launch|grant)|c2lnbmF0dXJl/.test(localStorage.getItem(k) || "")) {
        leaked.push(k);
      }
    }
    return {
      session: localStorage.getItem("canamed_session"),
      sessionInput: document.getElementById("session-input").value,
      name: document.getElementById("name-input").value,
      adminOpen: !document.getElementById("admin-lobby-body").classList.contains("hidden"),
      adminExpanded: document.getElementById("admin-toggle").getAttribute("aria-expanded"),
      adminPass: document.getElementById("admin-pass-input").value,
      isAdminView: !!document.querySelector("#admin-app:not(.hidden)"),
      joinDisabled: document.getElementById("join-btn").disabled,
      href: location.href,
      hash: location.hash,
      grants: grants,
      leaked: leaked
    };
  }, GRANT_PREFIX);
}

test.describe("LTI launch hand-off", () => {
  // Each test creates a session and then loads the app again, up to six times;
  // the WebKit projects need more than the default 30 s for that.
  test.describe.configure({ timeout: 180_000 });

  test("a student ticket fills the code and the name, and the fragment is gone", async ({ page }) => {
    const code = await createSession(page, "LTI student");
    const g = grant(code);
    await launch(page, code, "lti=" + ticket(code, { name: "Aiko" }) + "&ltig=" + g);

    const s = await joinState(page);
    expect(norm(s.session)).toBe(norm(code));
    expect(norm(s.sessionInput)).toBe(norm(code));
    expect(s.name).toBe("Aiko");
    expect(s.adminOpen).toBe(false);
    expect(s.hash).toBe("");
    expect(s.href).not.toContain("lti");
    expect(s.href).not.toContain("#");
    // The grant waits for the completion report: sessionStorage, one key for
    // this session, the token untouched. Nothing of it in localStorage.
    expect(s.grants).toEqual({ [GRANT_PREFIX + norm(code)]: g });
    expect(s.leaked).toEqual([]);
    // Consent is still the participant's to give.
    expect(s.joinDisabled).toBe(true);
  });

  test("a facilitator ticket opens the password panel and grants nothing", async ({ page }) => {
    const code = await createSession(page, "LTI facilitator");
    await launch(page, code, "lti=" + ticket(code, { role: "facilitator", name: "Renaud" }));

    const s = await joinState(page);
    expect(s.name).toBe("Renaud");
    expect(s.adminOpen).toBe(true);
    expect(s.adminExpanded).toBe("true");
    await expect(page.locator("#admin-pass-input")).toBeVisible();
    // Role is a hint: no password was supplied, no dashboard was opened.
    expect(s.adminPass).toBe("");
    expect(s.isAdminView).toBe(false);
    expect(s.grants).toEqual({});
    expect(s.hash).toBe("");
  });

  test("a name is text, never markup", async ({ page }) => {
    const code = await createSession(page, "LTI markup");
    const evil = '<img src=x onerror="window.__ltiXss=1">';
    await launch(page, code, "lti=" + ticket(code, { name: evil }));
    const s = await joinState(page);
    expect(s.name).toBe(evil.slice(0, 40));
    expect(await page.evaluate(() => window.__ltiXss)).toBeUndefined();
    expect(await page.locator("img[src='x']").count()).toBe(0);
  });

  test("a forged or expired ticket behaves exactly like a plain ?s= link", async ({ page }) => {
    const code = await createSession(page, "LTI forged");

    await launch(page, code, "");
    const plain = await joinState(page);
    expect(plain.name).toBe("");
    expect(plain.adminOpen).toBe(false);

    const past = Math.floor(Date.now() / 1000) - 60;
    const fragments = [
      // expired
      "lti=" + ticket(code, { role: "facilitator", name: "Late", exp: past }) +
        "&ltig=" + grant(code, { exp: past }),
      // minted for another session
      "lti=" + ticket("ZZZ-ZZZ", { role: "facilitator", name: "Other" }) +
        "&ltig=" + grant("ZZZ-ZZZ"),
      // the wrong kind of token in each slot
      "lti=" + grant(code) + "&ltig=" + ticket(code, { name: "Swap" }),
      // not a token at all
      "lti=%3Cscript%3E&ltig=..",
      "lti=" + "A".repeat(9000)
    ];
    for (const fragment of fragments) {
      // Leave the session first so each launch starts from the same state.
      await page.evaluate(() => { localStorage.removeItem("canamed_session"); });
      await launch(page, code, fragment);
      expect(await joinState(page), fragment.slice(0, 40)).toEqual(plain);
    }
  });

  test("a name already on the device is not overwritten", async ({ page }) => {
    const code = await createSession(page, "LTI keep name");
    await page.evaluate(() => localStorage.setItem("canamed_name", "Typed Before"));
    await launch(page, code, "lti=" + ticket(code, { name: "From LMS" }));
    expect((await joinState(page)).name).toBe("Typed Before");
  });

  test("the grant is forgotten when the participant switches session", async ({ page }) => {
    const code = await createSession(page, "LTI leave");
    await launch(page, code, "lti=" + ticket(code) + "&ltig=" + grant(code));
    expect(Object.keys((await joinState(page)).grants)).toHaveLength(1);

    await page.evaluate(() => { /* global switchSession */ switchSession(); });
    await expect(page.locator("#splash")).toBeVisible({ timeout: 15_000 });
    const left = await page.evaluate((prefix) => {
      const keys = [];
      for (let i = 0; i < sessionStorage.length; i++) keys.push(sessionStorage.key(i));
      return keys.filter(k => k.indexOf(prefix) === 0);
    }, GRANT_PREFIX);
    expect(left).toEqual([]);
  });
});
