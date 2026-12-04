/* tests-e2e/lti-arrival-status.spec.js
 *
 * What a student who arrives from their course's LMS (LTI 1.3 launch) sees
 * (lti-status.js):
 *
 *   - on the join screen, one sentence: they came from their course, and
 *     whether a completion mark will be sent; an expired or unreadable launch
 *     says so and the ordinary join by code still works;
 *   - after the post-test, whether the mark was sent: "Sending…", "sent", or
 *     "not sent" with a reason they can act on and a Retry where it can help;
 *     announced through a polite live region, never a native dialog, and
 *     shown again after a reload without sending again.
 *
 * A participant who did not come from an LMS sees none of it and never
 * fetches the chunk.
 *
 * The gateway is stubbed through page.route() and its setting pinned by
 * configure() on every page (lti-helpers.js): no request reaches the deployed
 * one. CSP is bypassed because the stand-in origin is not in connect-src.
 * Runs on desktop and on the three device projects (playwright.config.js).
 * Clicks go through dispatchEvent, as in the rest of the suite.
 */

// @ts-check
const { test, expect } = require("./fixtures.js");
const L = require("./lti-helpers.js");

test.use({ serviceWorkers: "block", bypassCSP: true });
test.describe.configure({ timeout: 180_000 });

const arrival = (page) => page.locator("#lti-arrival");
const status = (page) => page.locator("#lti-status");
const retry = (page) => page.locator("#lti-retry");
const chunkLoaded = (page) => page.evaluate(() => typeof window.CanamedLtiStatus === "object");

test.describe("LTI arrival notice", () => {
  test("each kind of launch gets its sentence; a plain link gets none and never loads the chunk", async ({ page }) => {
    const dialogs = await L.configure(page, {});
    const posts = await L.stubGateway(page, [{ http: 200, status: "reported" }]);
    const code = await L.createSession(page, "LTI arrival kinds");

    await L.launch(page, code, "");
    await expect(arrival(page)).toBeHidden();
    await expect(arrival(page)).toHaveText("");
    expect(await chunkLoaded(page), "no launch: lti-status.js is not fetched").toBe(false);

    const past = Math.floor(Date.now() / 1000) - 60;
    const cases = [
      ["mark", "lti=" + L.ticket(code) + "&ltig=" + L.grant(code),
        /from your course's learning platform: when you finish the quiz at the end of the workshop, CaNaMED will send your course a completion mark\./],
      ["nomark", "lti=" + L.ticket(code), /this link does not send a completion mark/],
      ["teacher", "lti=" + L.ticket(code, { role: "facilitator" }), /as a teacher: enter the session password/],
      ["expired", "lti=" + L.ticket(code, { exp: past }) + "&ltig=" + L.grant(code, { exp: past }),
        /has expired, so it cannot send a completion mark\. You can still join with the session code/],
      ["unreadable", "lti=" + L.ticket("ZZZ-ZZZ") + "&ltig=" + L.grant("ZZZ-ZZZ"),
        /could not be read, so it cannot send a completion mark\. You can still join with the session code/],
      ["unreadable", "lti=%3Cscript%3E&ltig=..", /could not be read/]
    ];
    for (const [kind, fragment, text] of cases) {
      await L.launch(page, code, fragment);
      await expect(arrival(page), kind).toBeVisible();
      await expect(arrival(page), kind).toHaveAttribute("data-kind", kind);
      await expect(arrival(page), kind).toHaveText(text);
      expect(await page.evaluate(() => location.hash), kind + ": the fragment is gone").toBe("");
    }
    expect(posts, "a launch sends nothing to the gateway").toHaveLength(0);
    expect(dialogs).toEqual([]);
  });

  test("an expired pass still allows an ordinary join by code, with nothing kept", async ({ page }) => {
    await L.configure(page, {});
    const posts = await L.stubGateway(page, [{ http: 200, status: "reported" }]);
    const code = await L.createSession(page, "LTI expired join");
    const past = Math.floor(Date.now() / 1000) - 60;
    await L.launch(page, code, "lti=" + L.ticket(code, { exp: past }) + "&ltig=" + L.grant(code, { exp: past }));
    await expect(arrival(page)).toHaveAttribute("data-kind", "expired");
    await expect(page.locator("#session-badge-code")).toHaveText(new RegExp(code, "i"));
    await L.join(page, "Aiko");
    expect(await page.evaluate(() => Object.keys(sessionStorage).filter((k) => /^canamed_lti_/.test(k))))
      .toEqual([]);
    /* And at the end: no grant, so no report and no status. */
    await L.enterWrapUp(page);
    await L.finishPostTest(page);
    await page.waitForTimeout(300);
    expect(posts).toHaveLength(0);
    await expect(status(page)).toHaveText("");
  });

  test("with the gateway switched off, a launch with a pass does not promise a mark", async ({ page }) => {
    await L.configure(page, { gateway: false });
    const code = await L.createSession(page, "LTI gateway off");
    await L.launch(page, code, "lti=" + L.ticket(code) + "&ltig=" + L.grant(code));
    await expect(arrival(page)).toHaveAttribute("data-kind", "nomark");
    await L.join(page);
    await expect(arrival(page), "the lobby's notice is cleared at the join").toBeHidden();
    await L.enterWrapUp(page);
    await L.finishPostTest(page);
    await expect(status(page)).toHaveAttribute("data-reason", "off");
    await expect(status(page)).toHaveText(/not set up to send completion marks\. Tell your facilitator\./);
    await expect(retry(page)).toBeHidden();
  });
});

test.describe("LTI completion status", () => {
  test("sending, then sent; a reload shows it again and sends nothing", async ({ page }) => {
    const dialogs = await L.configure(page, {});
    let release;
    const hold = new Promise((r) => { release = r; });
    const posts = await L.stubGateway(page, [{ http: 200, status: "reported", hold }]);
    const code = await L.createSession(page, "LTI status sent");
    await L.launch(page, code, "lti=" + L.ticket(code) + "&ltig=" + L.grant(code));
    await L.join(page);
    await L.enterWrapUp(page);
    await expect(status(page), "nothing is said before the quiz is finished").toHaveText("");
    await L.finishPostTest(page);

    await expect(status(page)).toHaveAttribute("data-state", "sending");
    await expect(status(page)).toHaveText("Sending your completion mark to your course…");
    release();
    await expect(status(page)).toHaveAttribute("data-state", "sent");
    await expect(status(page)).toHaveText("Completion mark sent: your course has received it.");
    await expect(retry(page)).toBeHidden();
    await expect(status(page)).toHaveAttribute("role", "status");
    await expect(status(page)).toHaveAttribute("aria-live", "polite");
    expect(posts).toHaveLength(1);

    await L.reloadToWrapUp(page);
    await expect(status(page)).toHaveAttribute("data-state", "sent");
    await expect(status(page)).toHaveText(/Completion mark sent/);
    await page.waitForTimeout(300);
    expect(posts, "already sent: never sent again").toHaveLength(1);
    expect(dialogs).toEqual([]);
  });

  test("not ready yet: Retry is offered, sends again and gets through, and keeps focus on the status", async ({ page }) => {
    await L.configure(page, {});
    const notReady = { http: 409, status: "not-complete" };
    const posts = await L.stubGateway(page, [notReady, notReady, notReady, { http: 200, status: "reported" }]);
    const code = await L.createSession(page, "LTI status retry");
    await L.arriveAndFinish(page, code);

    await expect(status(page)).toHaveAttribute("data-reason", "not-ready");
    await expect(status(page)).toHaveText(/not sent yet: CaNaMED cannot yet confirm that your group has reached the wrap-up\. When your facilitator has moved your group on, press Retry sending\./);
    await expect(retry(page)).toBeVisible();
    await expect(retry(page)).toHaveText("Retry sending");
    expect(posts).toHaveLength(3);

    await retry(page).focus();
    await retry(page).dispatchEvent("click");
    await expect(status(page)).toHaveAttribute("data-state", "sent");
    await expect(retry(page)).toBeHidden();
    expect(posts).toHaveLength(4);
    expect(await page.evaluate(() => document.activeElement && document.activeElement.id),
      "the hidden button hands focus to the status, not to <body>").toBe("lti-status");
  });

  test("a refusal says what to do, offers no Retry, and is shown again after a reload without sending", async ({ page }) => {
    await L.configure(page, {});
    const posts = await L.stubGateway(page, [{ http: 401, status: "refused" }]);
    const code = await L.createSession(page, "LTI status refused");
    await L.arriveAndFinish(page, code);

    await expect(status(page)).toHaveAttribute("data-reason", "refused");
    await expect(status(page)).toHaveText(/CaNaMED could not confirm your course link, your sign-in or your place in this session\. A course link lasts 12 hours: open the activity again from your course page and join this session again/);
    await expect(retry(page)).toBeHidden();
    expect(posts).toHaveLength(1);

    await L.reloadToWrapUp(page);
    await expect(status(page)).toHaveAttribute("data-reason", "refused");
    await page.waitForTimeout(300);
    expect(posts).toHaveLength(1);
  });

  test("network, LMS and service failures each say so and offer Retry, until it gets through", async ({ page }) => {
    await L.configure(page, {});
    const lms = { http: 502, status: "lms-unavailable" };
    const svc = { http: 503, status: "unavailable" };
    const posts = await L.stubGateway(page, ["network", "network", "network", lms, lms, lms, svc, svc, svc,
      { http: 200, status: "reported" }]);
    const code = await L.createSession(page, "LTI status outages");
    await L.arriveAndFinish(page, code);

    const steps = [
      ["network", /could not reach CaNaMED's course connection\. Check that you are online, then press Retry sending\./],
      ["lms", /your course's learning platform did not accept it just now\. Press Retry sending in a few minutes\./],
      ["service", /CaNaMED's connection to your course is not working just now\. Press Retry sending in a few minutes; if it keeps failing, tell your facilitator\./]
    ];
    for (const [reason, text] of steps) {
      await expect(status(page), reason).toHaveAttribute("data-reason", reason);
      await expect(status(page), reason).toHaveText(text);
      await expect(retry(page), reason).toBeVisible();
      await retry(page).dispatchEvent("click");
    }
    await expect(status(page)).toHaveAttribute("data-state", "sent");
    expect(posts).toHaveLength(10);
  });

  test("an HTML answer, even a 413, is worded as the service with Retry, and the pass is kept", async ({ page }) => {
    /* A proxy's error page is not the gateway's refusal: the reporter retries
       it, keeps the grant and stores no outcome, so the student must be told
       to retry, not to relaunch. */
    await L.configure(page, {});
    const html = { http: 413, html: true };
    const posts = await L.stubGateway(page, [html, html, html, { http: 200, status: "reported" }]);
    const code = await L.createSession(page, "LTI status html");
    await L.arriveAndFinish(page, code);
    await expect(status(page)).toHaveAttribute("data-reason", "service");
    await expect(retry(page)).toBeVisible();
    expect(posts).toHaveLength(3);
    const kept = await page.evaluate(() => Object.keys(sessionStorage).filter((k) => /^canamed_lti_/.test(k)));
    expect(kept.filter((k) => k.indexOf("canamed_lti_grant:") === 0), "the pass is still held").toHaveLength(1);
    expect(kept.filter((k) => k.indexOf("canamed_lti_done:") === 0), "no outcome stored").toHaveLength(0);
    await retry(page).dispatchEvent("click");
    await expect(status(page)).toHaveAttribute("data-state", "sent");
    expect(posts).toHaveLength(4);
  });

  test("a Retry whose run cannot send goes back to the not-sent message instead of staying on Sending", async ({ page }) => {
    await L.configure(page, {});
    const posts = await L.stubGateway(page, ["network"]);
    const code = await L.createSession(page, "LTI status retry back");
    await L.arriveAndFinish(page, code);
    await expect(status(page)).toHaveAttribute("data-reason", "network");
    expect(posts).toHaveLength(3);

    /* The post-test record cannot be read now (_loadTestStatus swallows a
       read error as null), then the participant is no longer in a room: in
       both, the run behind Retry sends nothing and tells nothing. */
    for (const breakIt of [
      () => { window._loadTestStatus = () => Promise.resolve(null); },
      () => { window._test_setMyRoom(null); }
    ]) {
      await page.evaluate(breakIt);
      await retry(page).dispatchEvent("click");
      await expect(status(page)).toHaveAttribute("data-reason", "network");
      await expect(status(page)).toHaveAttribute("data-state", "notsent");
      await expect(retry(page)).toBeVisible();
    }
    expect(posts).toHaveLength(3);
  });

  test("a participant who did not come from an LMS sees no status and never loads the chunk", async ({ page }) => {
    await L.configure(page, {});
    const posts = await L.stubGateway(page, [{ http: 200, status: "reported" }]);
    const code = await L.createSession(page, "LTI none");
    await L.launch(page, code, "");
    await L.join(page, "Aiko");
    await L.enterWrapUp(page);
    await L.finishPostTest(page);
    await page.waitForTimeout(300);
    await expect(status(page)).toHaveText("");
    await expect(retry(page)).toBeHidden();
    expect(await chunkLoaded(page)).toBe(false);
    expect(posts).toHaveLength(0);
    /* Invisible: the empty live region takes no room in the card. */
    const box = await status(page).boundingBox();
    expect(box ? box.height : 0).toBe(0);
  });
});
