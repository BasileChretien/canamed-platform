/* tests-e2e/teaching-mode.spec.js
 *
 * A session has a PURPOSE, chosen by the facilitator on the create form and
 * fixed from then on: "Research workshop" (the platform as it has always
 * been) or "Course activity" — a TEACHING session, typically launched from a
 * university's LMS as part of a course.
 *
 * WHY. A student who is required to take a course activity cannot give a
 * valid consent to it: a consent that cannot be refused is not one. So in a
 * teaching session taking part — and the LMS completion mark that depends on
 * the post-test — must not hang on a tick.
 *
 * WHAT THE RUNNING PAGE MUST DO, and what is driven here through the real
 * form, the real lobby and the real buttons:
 *
 *   TEACHING  the lobby shows an information notice where the three consent
 *             boxes are; the boxes, the year-of-study and English-level
 *             fields and the research-consent withdrawal are gone; Join is
 *             enabled with nothing ticked; the stored row has no year, no
 *             English level and no research linkage id, and its consent
 *             record says `purpose: "teaching"`; the research questionnaire is
 *             not shown; a finished post-test is still reported to the LTI
 *             gateway; the facilitator's research exports and e-mail roster
 *             are disabled, with one line saying why.
 *
 *   RESEARCH  exactly as before: the three boxes are shown, Join is refused
 *             until the first is ticked, and the row and the record are the
 *             ones they always were. THIS IS THE REGRESSION TEST: the same
 *             assertions, with the opposite expected value, on a session
 *             created the default way.
 *
 * Every stored value is read from the LocalDB itself, not from the screen.
 *
 * THE LTI GATEWAY DOES NOT EXIST IN THIS RUN. As in
 * lti-completion-report.spec.js, its URL is pinned into
 * window.CANAMED_LTI_GATEWAY — to a stand-in answered by page.route(), or to
 * null — in EVERY test, before any page script runs, so no test can reach the
 * deployed gateway. CSP is bypassed because the stand-in's origin is not in
 * connect-src. LOCAL mode has no Firebase user: the ID token comes from the
 * window._test_ltiIdToken hook that lti-complete.js reads in LOCAL mode only.
 *
 * Hermetic LOCAL mode: an in-page database with no rules. What the rules
 * allow is tests-e2e/emulator/session-purpose-rules.spec.js; the logic is
 * pinned in tests/teaching-mode.test.js.
 *
 * Registered on the device projects too (mobile-iphone, mobile-ipad,
 * mobile-android), per the standing per-device rule: this is a change to the
 * join screen, which is what a student opens on a phone.
 */

// @ts-check
const { test, expect } = require("./fixtures.js");

test.use({ serviceWorkers: "block", bypassCSP: true });
test.describe.configure({ timeout: 180_000 });

const GATEWAY = "https://lti-gateway.canamed.test";
const ID_TOKEN = "e2e-firebase-id-token";
const BOXES = ["#consent-workshop", "#consent-research", "#consent-transcript"];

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

/** Pin the gateway setting — to the stand-in, or to null: firebase-config.js
 *  ships the deployed gateway, which a test must never call — and the token
 *  hook, before any page script runs. Called by EVERY test. */
async function pinGateway(page, on) {
  await page.addInitScript(([url, idToken]) => {
    const cfg = url ? { url: url, retryMs: [50, 50] } : null;
    Object.defineProperty(window, "CANAMED_LTI_GATEWAY",
      { get: () => cfg, set: () => {}, configurable: true });
    window._test_ltiIdToken = () => idToken;
  }, [on ? GATEWAY : "", ID_TOKEN]);
}

/** Stand in for the gateway; returns the list the POST bodies are recorded into. */
async function stubGateway(page) {
  const posts = [];
  const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS" };
  await page.route(GATEWAY + "/**", async (route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    posts.push({ url: req.url(), method: req.method(), body: req.postDataJSON() });
    return route.fulfill({ status: 200, headers: cors, contentType: "application/json",
      body: JSON.stringify({ ok: true, status: "reported" }) });
  });
  return posts;
}

/** Create a session through the real form. `purpose`: "teaching" picks
 *  "Course activity"; anything else leaves the form as it opens. */
async function createSession(page, purpose) {
  await page.goto("/");
  await page.locator("#splash-go-create").dispatchEvent("click");
  await page.locator("#splash-create-name").fill("E2E Fac");
  await page.locator("#splash-create-label").fill("purpose " + (purpose || "default"));
  await page.locator("#splash-create-pass").fill("e2e-teaching-pw-long");
  const select = page.locator("#splash-create-purpose");
  await expect(select, "a new session is a research workshop unless the facilitator says otherwise")
    .toHaveValue("research");
  if (purpose === "teaching") await select.selectOption("teaching");
  await page.locator("#splash-create-submit").dispatchEvent("click");
  const codeNode = page.locator("#splash-shown-code");
  await expect(codeNode).toHaveText(/^[A-Z0-9]{3}-[A-Z0-9]{3}$/i, { timeout: 15_000 });
  return (await codeNode.textContent()).trim().toLowerCase();
}

/** Open the session's link and wait for the lobby. */
async function openLobby(page, code, fragment) {
  await page.goto("/?s=" + encodeURIComponent(code) + (fragment || ""));
  await expect(page.locator("#splash")).toBeHidden({ timeout: 15_000 });
  await expect(page.locator("#name-input")).toBeVisible();
}

/** What the database holds for this session: its purpose and its pool rows. */
const stored = (page) => page.evaluate(() => Promise.all([
  window.db.ref(window.sPath("purpose")).once("value"),
  window.db.ref(window.sPath("pool")).once("value")
]).then(([purpose, pool]) => ({ purpose: purpose.val(), rows: Object.values(pool.val() || {}) })));

/** Put the joined participant in a room, on the wrap-up stage, with the
 *  post-test card on screen (as lti-completion-report.spec.js does). */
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

test.describe("Teaching session (a course activity)", () => {
  test("the lobby shows the notice instead of the consent boxes, and Join works with nothing ticked", async ({ page }) => {
    await pinGateway(page, false);
    const code = await createSession(page, "teaching");
    await openLobby(page, code);
    expect((await stored(page)).purpose, "the create form stored the purpose").toBe("teaching");
    expect(await page.evaluate(() => sessionPurpose)).toBe("teaching");

    /* The notice is there, readable, and names its own version. */
    const notice = page.locator("#teaching-notice");
    await expect(notice).toBeVisible();
    await expect(notice).toContainText("This session is a course activity");
    await expect(notice).toContainText("not used for research");
    await expect(notice).toContainText("TEACH v1");
    await expect(notice.locator('a[href*="privacy.html"]')).toBeVisible();

    /* The three boxes are gone — not merely unticked — and so is everything
       that belongs to the research workshop. */
    for (const box of BOXES) await expect(page.locator(box), box).toBeHidden();
    await expect(page.locator('.consent-block[data-purpose="research"]')).toBeHidden();
    await expect(page.locator("#consent-version")).toBeHidden();
    await expect(page.locator("#year-input")).toBeHidden();
    await expect(page.locator("#english-input")).toBeHidden();
    await expect(page.locator("#lobby-english-hint")).toBeHidden();
    /* Nothing inside the notice can be ticked or typed into. */
    await expect(notice.locator("input, select, textarea")).toHaveCount(0);
    /* What the session still needs is still asked. */
    await expect(page.locator("#uni-input")).toBeVisible();

    /* Join is enabled from the start, with no "tick the box" tooltip. */
    const join = page.locator("#join-btn");
    await expect(join).toBeEnabled();
    await expect(join).not.toHaveAttribute("title", /.+/);

    await page.locator("#name-input").fill("Aiko");
    await page.locator("#uni-input").selectOption("Caen");
    await join.dispatchEvent("click");
    await expect(page.locator("#waiting")).toBeVisible({ timeout: 15_000 });
    await expect(page.locator("#lobby-hint")).toHaveText("");

    /* There is no research consent to withdraw; the data export stays. */
    await expect(page.locator("#gdpr-withdraw-btn")).toBeHidden();
    await expect(page.locator("#gdpr-export-btn")).toBeVisible();

    /* THE STORED ROW: only what the room needs, and a record that says nobody
       was asked. */
    await expect.poll(async () => (await stored(page)).rows.length).toBe(1);
    const row = (await stored(page)).rows[0];
    expect(row.name).toBe("Aiko");
    expect(row.university).toBe("Caen");
    for (const field of ["year", "english", "stableId"]) {
      expect(row[field], field + " was written in a teaching session").toBeUndefined();
    }
    expect(row.consent).toMatchObject({
      purpose: "teaching", workshop: false, research: false, transcript: false, verification: true
    });
    expect(row.consent.version).toBe(await page.evaluate(() => TEACHING_NOTICE_VERSION));
    expect(typeof row.consent.at).toBe("number");

    /* A reload resumes the session — still with nothing to tick. */
    await page.reload();
    await expect(page.locator("#waiting")).toBeVisible({ timeout: 15_000 });
    const after = (await stored(page)).rows;
    expect(after).toHaveLength(1);
    expect(after[0].consent).toMatchObject({ purpose: "teaching", research: false, transcript: false });
    expect(after[0].year).toBeUndefined();
  });

  test("the notice follows the participant's language; the page stays English", async ({ page }) => {
    await pinGateway(page, false);
    const code = await createSession(page, "teaching");
    await openLobby(page, code);
    const text = page.locator('#teaching-notice [data-i18n-html="lobby.consent-teaching"]');
    await expect(text).toHaveAttribute("lang", "en");

    await page.evaluate(() => window.setLang("fr"));
    await expect(text).toContainText("Cette séance est une activité de cours");
    await expect(text).toContainText("pas utilisées pour la recherche");
    await expect(text).toHaveAttribute("lang", "fr");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    /* The interface around it is still English: translations are not back. */
    await expect(page.locator("#join-btn")).toHaveText("Join the waiting room");

    await page.evaluate(() => window.setLang("ja"));
    await expect(text).toContainText("授業の一環として行われる活動");
    await expect(text).toHaveAttribute("lang", "ja");
    await expect(page.locator("#join-btn")).toHaveText("Join the waiting room");
    /* Still nothing to tick, in any language. */
    for (const box of BOXES) await expect(page.locator(box), box).toBeHidden();
    await expect(page.locator("#join-btn")).toBeEnabled();
  });

  test("launched from an LMS: joined without consent, and the finished post-test is reported to the gateway", async ({ page }) => {
    await pinGateway(page, true);
    const posts = await stubGateway(page);
    const code = await createSession(page, "teaching");
    await openLobby(page, code, "#lti=" + ticket(code) + "&ltig=" + grant(code));

    /* The launch names the student; they still press Join themselves. */
    await expect(page.locator("#name-input")).toHaveValue("Aiko");
    for (const box of BOXES) await expect(page.locator(box), box).toBeHidden();
    await page.locator("#uni-input").selectOption("Caen");
    await page.locator("#join-btn").dispatchEvent("click");
    await expect(page.locator("#waiting")).toBeVisible({ timeout: 15_000 });
    expect(await page.evaluate(() => document.body.dataset.ltiCompletion)).toBe("pending");

    await showPostTest(page);
    /* The research questionnaire is not part of a teaching session. */
    await page.evaluate(() => window.renderSurvey());
    await expect(page.locator("#survey-card")).toBeHidden();
    expect(posts, "nothing is sent before the post-test is finished").toHaveLength(0);

    await finishPostTest(page);
    await expect(page.locator("#survey-card"), "finishing the post-test must not bring the questionnaire up")
      .toBeHidden();

    /* THE COMPLETION PATH, as in lti-completion-report.spec.js: one POST, with
       the grant, the ID token and the client id. */
    await expect.poll(() => posts.length).toBe(1);
    await expect.poll(() => page.evaluate(() => document.body.dataset.ltiCompletion)).toBe("reported");
    expect(posts[0].url).toBe(GATEWAY + "/complete");
    expect(posts[0].method).toBe("POST");
    expect(Object.keys(posts[0].body).sort()).toEqual(["cid", "grant", "idToken"]);
    expect(posts[0].body.idToken).toBe(ID_TOKEN);

    /* What the gateway reads — the post-test's completedAt — is there, and the
       record carries no research linkage id. */
    const post = await page.evaluate((cid) => window.db.ref(
      window.sPath("rooms/Room 1/tests/" + cid + "/post")).once("value").then((snap) => snap.val()),
    posts[0].body.cid);
    expect(typeof post.completedAt).toBe("number");
    expect(post.stableId, "the research linkage id was written to a teaching session's post-test")
      .toBeUndefined();
  });

  test("the facilitator's research exports and e-mail roster are off, and one line says why", async ({ page }) => {
    await pinGateway(page, false);
    await createSession(page, "teaching");
    await page.locator("#splash-go-admin").dispatchEvent("click");
    await expect(page.locator("#admin-app")).toBeVisible({ timeout: 20_000 });

    const why = page.locator("#admin-research-off");
    await expect(why).toBeVisible();
    await expect(why).toContainText("Course activity");
    await expect(why).toContainText("not used or exported for research");
    for (const id of ["#admin-research-btn", "#admin-research-csv-btn", "#admin-roster-btn"]) {
      await expect(page.locator(id), id).toBeDisabled();
    }
    /* What is not a research export still works: the session archive, the
       attestations. */
    await expect(page.locator("#admin-archive-csv-btn")).toBeEnabled();
    await expect(page.locator("#admin-attest-btn")).toBeEnabled();

    /* The generators refuse on their own too — the buttons are not the gate. */
    const downloads = [];
    page.on("download", (d) => downloads.push(d.suggestedFilename()));
    await page.evaluate(() => window.CanamedLoader.ensureAdminTools().then(() => {
      window.generateResearchExport();
      window.generateResearchExportCSV();
      window.generateEmailRoster();
    }));
    await page.waitForTimeout(500);
    expect(downloads, "a research file was downloaded from a teaching session").toEqual([]);
  });
});

test.describe("Research session — unchanged by teaching mode", () => {
  test("the three consent boxes are shown and the first is required, exactly as before", async ({ page }) => {
    await pinGateway(page, false);
    const code = await createSession(page);
    await openLobby(page, code);
    expect((await stored(page)).purpose, "a research workshop stores no purpose").toBeNull();
    expect(await page.evaluate(() => sessionPurpose)).toBe("research");

    /* The same things the teaching test looked at, with the opposite answer. */
    await expect(page.locator("#teaching-notice")).toBeHidden();
    for (const box of BOXES) {
      await expect(page.locator(box), box).toBeVisible();
      await expect(page.locator(box), box).not.toBeChecked();
    }
    await expect(page.locator("#consent-version")).toBeVisible();
    await expect(page.locator("#year-input")).toBeVisible();
    await expect(page.locator("#english-input")).toBeVisible();
    await expect(page.locator("#uni-input")).toHaveAttribute("aria-describedby", "lobby-join-hint");

    /* Join is locked, and says why. */
    const join = page.locator("#join-btn");
    await expect(join).toBeDisabled();
    await expect(join).toHaveAttribute("title", /Tick the workshop-consent box/);

    /* The other two boxes do not open it. */
    await page.locator("#name-input").fill("Aiko");
    await page.locator("#uni-input").selectOption("Caen");
    for (const box of ["#consent-research", "#consent-transcript"]) {
      await page.locator(box).evaluate((b) => {
        b.checked = true;
        b.dispatchEvent(new Event("change", { bubbles: true }));
      });
    }
    await expect(join).toBeDisabled();
    /* …and neither does going round the button: the join itself refuses. */
    await page.evaluate(() => joinParticipant());
    await expect(page.locator("#lobby-hint")).toContainText("tick the consent box");
    await expect(page.locator("#waiting")).toBeHidden();
    expect((await stored(page)).rows, "a row was written without workshop consent").toHaveLength(0);

    /* THE ALLOW LEG: the first box, and the join goes through. */
    await page.locator("#consent-workshop").evaluate((b) => {
      b.checked = true;
      b.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await expect(join).toBeEnabled();
    await join.dispatchEvent("click");
    await expect(page.locator("#waiting")).toBeVisible({ timeout: 15_000 });
    await expect(page.locator("#gdpr-withdraw-btn")).toBeVisible();

    /* The stored row and record are the ones they always were. */
    await expect.poll(async () => (await stored(page)).rows.length).toBe(1);
    const row = (await stored(page)).rows[0];
    expect(row).toMatchObject({ name: "Aiko", university: "Caen", english: "B2" });
    expect(typeof row.year).toBe("number");
    expect(typeof row.stableId).toBe("string");
    expect(row.consent).toMatchObject({ workshop: true, research: true, transcript: true, verification: true });
    expect(row.consent.version).toBe(await page.evaluate(() => CONSENT_NOTICE_VERSION));
    expect(row.consent.purpose, "a research record carries no purpose").toBeUndefined();

    /* The questionnaire is still part of a research session's wrap-up. */
    await showPostTest(page);
    await page.evaluate(() => window.renderSurvey());
    await expect(page.locator("#survey-card")).toBeVisible();
  });

  test("the facilitator's research exports are available, with no notice", async ({ page }) => {
    await pinGateway(page, false);
    await createSession(page);
    await page.locator("#splash-go-admin").dispatchEvent("click");
    await expect(page.locator("#admin-app")).toBeVisible({ timeout: 20_000 });
    await expect(page.locator("#admin-research-off")).toBeHidden();
    for (const id of ["#admin-research-btn", "#admin-research-csv-btn", "#admin-roster-btn"]) {
      await expect(page.locator(id), id).toBeEnabled();
    }
  });

  test("a tab that was in a teaching session shows the boxes again in a research one", async ({ page }) => {
    /* The purpose is the SESSION's. A browser that has just left a course
       activity must not carry "nothing to tick" into a research workshop. */
    await pinGateway(page, false);
    const teaching = await createSession(page, "teaching");
    const research = await createSession(page);

    await openLobby(page, teaching);
    await expect(page.locator("#teaching-notice")).toBeVisible();
    await expect(page.locator("#join-btn")).toBeEnabled();

    await openLobby(page, research);
    await expect(page.locator("#teaching-notice")).toBeHidden();
    for (const box of BOXES) await expect(page.locator(box), box).toBeVisible();
    await expect(page.locator("#join-btn")).toBeDisabled();
  });
});
