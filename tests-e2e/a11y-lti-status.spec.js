/* tests-e2e/a11y-lti-status.spec.js
 *
 * axe-core (WCAG 2.1 A + AA, serious and critical fail) on the states a
 * student who came from their course's LMS sees (lti-status.js): the join
 * screen's arrival sentence (a launch with a completion pass, and an expired
 * one), and the post-test card's completion status (not sent with Retry,
 * sending, sent). Each in the light and the dark theme, for contrast: the
 * notice and the status use theme tokens (--surface-sunk, --ink, --primary,
 * --key, --ok), which the dark theme remaps.
 *
 * The gateway is stubbed and pinned (lti-helpers.js): nothing reaches the
 * deployed one.
 */

// @ts-check
const { test, expect } = require("./fixtures.js");
const { scan } = require("./a11y-helpers.js");
const L = require("./lti-helpers.js");

test.use({ serviceWorkers: "block", bypassCSP: true });

for (const theme of ["light", "dark"]) {
  test(`LTI arrival notice and completion status, ${theme} theme`, async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    await L.configure(page, { dark: theme === "dark" });
    let release;
    const hold = new Promise((r) => { release = r; });
    const notReady = { http: 409, status: "not-complete" };
    await L.stubGateway(page, [notReady, notReady, notReady, { http: 200, status: "reported", hold }]);
    const code = await L.createSession(page, "A11y LTI " + theme);
    const html = page.locator("html");
    if (theme === "dark") await expect(html).toHaveAttribute("data-theme", "dark");

    const past = Math.floor(Date.now() / 1000) - 60;
    await L.launch(page, code, "lti=" + L.ticket(code, { exp: past }) + "&ltig=" + L.grant(code, { exp: past }));
    await expect(page.locator("#lti-arrival")).toHaveAttribute("data-kind", "expired");
    await scan(page, testInfo, `lobby, expired course link notice (${theme})`);

    await L.launch(page, code, "lti=" + L.ticket(code) + "&ltig=" + L.grant(code));
    await expect(page.locator("#lti-arrival")).toHaveAttribute("data-kind", "mark");
    await scan(page, testInfo, `lobby, arrival from the course (${theme})`);

    await L.join(page);
    await L.enterWrapUp(page);
    await L.finishPostTest(page);
    const status = page.locator("#lti-status");
    await expect(status).toHaveAttribute("data-reason", "not-ready");
    await expect(page.locator("#lti-retry")).toBeVisible();
    await scan(page, testInfo, `post-test, completion not sent with Retry (${theme})`);

    await page.locator("#lti-retry").dispatchEvent("click");
    await expect(status).toHaveAttribute("data-state", "sending");
    await scan(page, testInfo, `post-test, completion sending (${theme})`);
    release();
    await expect(status).toHaveAttribute("data-state", "sent");
    await scan(page, testInfo, `post-test, completion sent (${theme})`);
  });
}
