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
 *   UNREADABLE  when the session's purpose cannot be read, NEITHER form is
 *             shown: a message, a Retry control, and Join disabled. Asking for
 *             consent would be wrong in a course activity, and waiving it
 *             wrong in a research workshop. Retry brings up the form the
 *             session really has. (Rules from before the purpose are told
 *             apart from that, and are a research platform: last test.)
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
/* Each row carries, as `consent`, the record at consents/<code>/<cid>: its place
   since shell v208 (tests/consent-record.test.js). `rowConsent` is whatever the
   pool row itself holds, which every participant can read. */
const stored = (page) => page.evaluate(() => Promise.all([
  window.db.ref(window.sPath("purpose")).once("value"),
  window.db.ref(window.sPath("pool")).once("value"),
  window.db.ref(window.consentBasePath(window.sPath("").split("/").pop())).once("value")
]).then(([purpose, pool, recs]) => ({ purpose: purpose.val(),
  rows: Object.entries(pool.val() || {}).map(([cid, row]) =>
    Object.assign({}, row, { consent: (recs.val() || {})[cid], rowConsent: row.consent })) })));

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

/** Join as a student with nothing but what the session asks for, then read both
 *  test cards as they are ON SCREEN, and the line under the post-test's score. */
async function readTestCards(page, code, research) {
  await openLobby(page, code);
  await page.locator("#name-input").fill("Aiko");
  await page.locator("#uni-input").selectOption("Caen");
  if (research) {
    await page.locator("#year-input").selectOption({ index: 1 });
    await page.locator("#english-input").selectOption({ index: 1 });
    await page.locator("#consent-workshop").check();
    if (research !== "refused") await page.locator("#consent-research").check();
  }
  await page.locator("#join-btn").dispatchEvent("click");
  await expect(page.locator("#waiting")).toBeVisible({ timeout: 15_000 });

  await showPostTest(page);
  const shown = {};
  const post = page.locator("#posttest-card-intro");
  await expect(post).toBeVisible();
  shown.post = await post.innerText();
  /* A language change repaints every data-i18n node: the text must survive it. */
  await page.evaluate(() => window.setLang("fr"));
  await page.waitForFunction(() => window.getLang() === "fr");
  await page.evaluate(() => window.setLang("en"));
  await expect(post).toHaveText(shown.post);

  await page.waitForFunction(() => Array.isArray(window.PRETEST) && window.PRETEST.length > 0);
  await showWelcomeStage(page);
  await expect(page.locator("#pretest-start-btn")).toBeVisible({ timeout: 15_000 });
  const pre = page.locator("#pretest-card-intro");
  await expect(pre).toBeVisible();
  shown.pre = await pre.innerText();
  /* The card fits the screen it is read on. */
  expect(await pre.evaluate((n) => n.scrollWidth - n.clientWidth)).toBeLessThanOrEqual(0);

  await showPostTest(page);
  await finishPostTest(page);
  shown.result = await page.locator("#posttest-body .test-result").innerText();
  return shown;
}

/** The Welcome stage of the room the participant is in (after showPostTest). */
async function showWelcomeStage(page) {
  await page.evaluate(() => {
    window._test_setViewStage(0);
    window.renderStage();
  });
  await expect(page.locator("#stage-0")).toBeVisible();
}

/** Make reads of a session's purpose be REFUSED on this page's later loads,
 *  the way the database refuses a read (a rejected once()), until the test
 *  sets window.__purposeRefused = false. Every such read is counted in
 *  window.__purposeReads, refused or not.
 *    probeToo   the read of `purposeProbe` is refused as well: rules from
 *               before the purpose;
 *    fromCall   only the Nth read of a purpose and the ones after it are
 *               refused (default 1: all of them).
 *  LocalDB has no rules, so the refusal is put where the rules would put it. */
async function refusePurposeReads(page, opts) {
  await page.addInitScript((o) => {
    window.__purposeRefused = true;
    window.__purposeReads = 0;
    let cls;
    Object.defineProperty(window, "LocalRef", {
      configurable: true,
      get: () => cls,
      set: (v) => {
        cls = v;
        const once = v.prototype.once;
        v.prototype.once = function () {
          const isPurpose = /\/purpose$/.test(this._path);
          if (isPurpose) window.__purposeReads++;
          const refused = window.__purposeRefused && (
            (isPurpose && window.__purposeReads >= (o.fromCall || 1)) ||
            (o.probeToo && this._path === "purposeProbe"));
          return refused
            ? Promise.reject(Object.assign(new Error("permission_denied"), { code: "PERMISSION_DENIED" }))
            : once.apply(this, arguments);
        };
      }
    });
  }, opts || {});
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
    await expect(notice).toContainText("TEACH v4");
    await expect(notice).toContainText("The data controller for this session is Basile Chrétien (CaNaMED project)");
    /* What the notice says is seen by whom is what the screens show. */
    await expect(notice).toContainText("Your name and university are visible to everyone in the session");
    await expect(notice).toContainText("visible to your group and the facilitators");
    await expect(notice).toContainText("chat with a simulated patient");
    await expect(notice).toContainText("a one-way hash of your name and session is kept in a verification registry for up to 5 years");
    await expect(page.locator("#purpose-unknown")).toBeHidden();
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
    /* What the session still needs is still asked — and it is no longer
       described by the hidden hint about year and English level: the
       attribute is gone, not left empty. */
    await expect(page.locator("#uni-input")).toBeVisible();
    await expect(page.locator("#lobby-join-hint")).toBeHidden();
    expect(await page.locator("#uni-input").evaluate((n) => n.hasAttribute("aria-describedby")),
      "aria-describedby must be removed in a teaching lobby").toBe(false);
    /* The lobby's "your grade is not affected" note is not shown. */
    await expect(page.locator(".lobby-grade-note")).toBeHidden();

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
    expect(row.rowConsent, "the record is still in the peer-readable pool row").toBeUndefined();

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

  test("the pre- and post-test cards make no study, linkage or grade claim", async ({ page }) => {
    await pinGateway(page, false);
    const shown = await readTestCards(page, await createSession(page, "teaching"), false);
    for (const [where, text] of Object.entries(shown)) {
      expect(text, where).not.toMatch(/study|research|linked|CaNaMED|anonym|grade|optional/i);
    }
    for (const text of [shown.pre, shown.post]) {
      expect(text).toContain("The platform records your answers and your score, and the facilitators can see them.");
    }
    expect(shown.result).toContain("Thank you for taking the test.");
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

    /* The Welcome stage does not tell a student of a course activity that
       their grade is not affected (it may well count), and puts no other
       claim in its place: the note is simply not shown. */
    await showWelcomeStage(page);
    await expect(page.locator("#stage-0 .grade-note")).toBeHidden();
    await expect(page.locator("#stage-0 .vignette").first()).toBeVisible();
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
    await expect(page.locator("#lobby-join-hint")).toBeVisible();
    await expect(page.locator(".lobby-grade-note")).toBeVisible();
    await expect(page.locator("#purpose-unknown")).toBeHidden();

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
    expect(row.rowConsent, "the record is still in the peer-readable pool row").toBeUndefined();

    /* The questionnaire is still part of a research session's wrap-up. */
    await showPostTest(page);
    await page.evaluate(() => window.renderSurvey());
    await expect(page.locator("#survey-card")).toBeVisible();
    /* And the Welcome stage still carries the fairness note, as before. */
    await showWelcomeStage(page);
    await expect(page.locator("#stage-0 .grade-note")).toBeVisible();
    await expect(page.locator("#stage-0 .grade-note")).toContainText("Your grade and your standing are not affected");
  });

  test("the pre- and post-test cards still say the answers are linked for the study", async ({ page }) => {
    await pinGateway(page, false);
    const shown = await readTestCards(page, await createSession(page), true);
    expect(shown.pre).toBe("Before today's workshop starts, your facilitator has set up a short multiple-choice check on the scenario you're about to discuss. It's optional and your answers do not affect your grade; your answers are linked to you for the CaNaMED study.");
    expect(shown.post).toBe("Now that the workshop is finished, a short multiple-choice check helps us see what changed during today's session. It's optional and your answers do not affect your grade; your answers are linked to you for the CaNaMED study.");
    expect(shown.result).toContain("They are linked to you and used for the CaNaMED study.");
  });

  test("someone who refused research reads no claim that the answers go to the study", async ({ page }) => {
    await pinGateway(page, false);
    const shown = await readTestCards(page, await createSession(page), "refused");
    for (const card of ["pre", "post", "result"]) {
      expect(shown[card].length, card).toBeGreaterThan(20);
      expect(shown[card], card).not.toMatch(/study|linked/i);
    }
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

test.describe("A session whose purpose cannot be read", () => {
  for (const purpose of ["teaching", "research"]) {
    test(`a ${purpose} session: neither form is shown, Join is disabled, and Retry brings up the right one`, async ({ page }) => {
      await pinGateway(page, false);
      const code = await createSession(page, purpose);
      await refusePurposeReads(page);
      await openLobby(page, code);

      /* The read was refused, retried, and is still refused: the page does not
         guess. */
      const unknown = page.locator("#purpose-unknown");
      await expect(unknown).toBeVisible({ timeout: 15_000 });
      await expect(unknown).toContainText("Could not load this session's settings. Check your connection and try again.");
      expect(await page.evaluate(() => sessionPurpose)).toBe("");
      /* NEITHER FORM: no consent boxes to tick, and no notice saying none is needed. */
      for (const box of BOXES) await expect(page.locator(box), box).toBeHidden();
      await expect(page.locator('.consent-block[data-purpose="research"]')).toBeHidden();
      await expect(page.locator("#teaching-notice")).toBeHidden();
      await expect(page.locator("#year-input")).toBeHidden();
      /* Join is disabled, does not ask for a tick nobody can give, and cannot
         be gone round: Enter in the name field calls the join directly. */
      const join = page.locator("#join-btn");
      await expect(join).toBeDisabled();
      await expect(join).not.toHaveAttribute("title", /.+/, { timeout: 15_000 });
      await page.locator("#name-input").fill("Aiko");
      await page.locator("#uni-input").selectOption("Caen");
      await page.evaluate(() => {
        const box = document.getElementById("consent-workshop");
        box.checked = true;                      // a stale tick, on a box that is not on screen
        box.dispatchEvent(new Event("change", { bubbles: true }));
        joinParticipant();
      });
      await expect(join).toBeDisabled();
      await expect(page.locator("#waiting")).toBeHidden();
      /* (Read from the pool alone: stored() also reads the purpose, which is
         what is being refused here.) */
      const rows = await page.evaluate(() => window.db.ref(window.sPath("pool")).once("value")
        .then((snap) => Object.values(snap.val() || {})));
      expect(rows, "a row was written for a session whose purpose is unknown").toHaveLength(0);
      await page.evaluate(() => { document.getElementById("consent-workshop").checked = false; });

      /* Retry while it is still refused. The message is a live region
         (role="alert"), and the control shows that it is working: for the
         second and a half the read and its retries take, the button is
         disabled and the block is busy. */
      const retry = page.locator("#purpose-retry");
      const said = unknown.locator("p");
      await expect(unknown).toHaveAttribute("role", "alert");
      await expect(retry).toBeVisible();
      await expect(retry).toBeEnabled();
      await retry.dispatchEvent("click");
      await expect(retry, "Retry must be disabled while it runs").toBeDisabled();
      await expect(unknown).toHaveAttribute("aria-busy", "true");
      await expect(said).toHaveText("Trying again…");
      /* It failed again: the button is back, the block is no longer busy, and
         the text has CHANGED — an alert that repeats the same sentence is not
         spoken again; one that says something new is. */
      await expect(retry).toBeEnabled({ timeout: 15_000 });
      await expect(unknown).not.toHaveAttribute("aria-busy", "true");
      await expect(said).toHaveText("Still could not load this session's settings. Check your connection and try again.");
      await expect(unknown).toBeVisible();
      await expect(join).toBeDisabled();
      /* A third failure is spoken too: it passes through "Trying again…". */
      await retry.dispatchEvent("click");
      await expect(said).toHaveText("Trying again…");
      await expect(said).toHaveText(/^Still could not load/, { timeout: 15_000 });
      await expect(retry).toBeEnabled();

      /* The read works again: Retry brings up the form this session has. */
      await page.evaluate(() => { window.__purposeRefused = false; });
      await retry.dispatchEvent("click");
      await expect(unknown).toBeHidden({ timeout: 15_000 });
      expect(await page.evaluate(() => sessionPurpose)).toBe(purpose);
      if (purpose === "teaching") {
        await expect(page.locator("#teaching-notice")).toBeVisible();
        for (const box of BOXES) await expect(page.locator(box), box).toBeHidden();
        await expect(join).toBeEnabled();
      } else {
        await expect(page.locator("#teaching-notice")).toBeHidden();
        for (const box of BOXES) await expect(page.locator(box), box).toBeVisible();
        await expect(join, "a research session still needs the box").toBeDisabled();
        await page.locator("#consent-workshop").evaluate((b) => {
          b.checked = true;
          b.dispatchEvent(new Event("change", { bubbles: true }));
        });
        await expect(join).toBeEnabled();
      }
      /* And the join goes through, with the record of the session's purpose. */
      await join.dispatchEvent("click");
      await expect(page.locator("#waiting")).toBeVisible({ timeout: 15_000 });
      await expect.poll(async () => (await stored(page)).rows.length).toBe(1);
      const consent = (await stored(page)).rows[0].consent;
      if (purpose === "teaching") expect(consent).toMatchObject({ purpose: "teaching", workshop: false, research: false });
      else expect(consent).toMatchObject({ workshop: true, research: false });
    });
  }

  test("a returning research participant: after Retry their saved consent is back and they are rejoined, as on a normal load", async ({ page }) => {
    /* THE DEFECT THIS PINS. With the purpose unread at load, the page stopped
       before restoring the saved join, and Retry only brought the form up. A
       participant who had consented to research then saw three UNTICKED
       boxes; ticking the first and joining wrote research:false over their
       research:true — a withdrawal from research nobody made. */
    await pinGateway(page, false);
    const code = await createSession(page);
    await openLobby(page, code);
    await page.locator("#name-input").fill("Aiko");
    await page.locator("#uni-input").selectOption("Caen");
    for (const box of BOXES) {
      await page.locator(box).evaluate((b) => {
        b.checked = true;
        b.dispatchEvent(new Event("change", { bubbles: true }));
      });
    }
    await page.locator("#join-btn").dispatchEvent("click");
    await expect(page.locator("#waiting")).toBeVisible({ timeout: 15_000 });
    await expect.poll(async () => (await stored(page)).rows.length).toBe(1);
    expect((await stored(page)).rows[0].consent).toMatchObject({ workshop: true, research: true, transcript: true });

    /* They come back (a reload) while the purpose cannot be read. */
    await refusePurposeReads(page);
    await page.reload();
    await expect(page.locator("#purpose-unknown")).toBeVisible({ timeout: 20_000 });
    await expect(page.locator("#waiting"), "nobody is rejoined while the purpose is unknown").toBeHidden();
    await expect(page.locator("#name-input")).toHaveValue("Aiko");
    await expect(page.locator("#join-btn")).not.toHaveAttribute("title", /.+/, { timeout: 15_000 });
    expect(await page.evaluate((ids) => ids.map((id) => document.querySelector(id).checked), BOXES),
      "nothing is restored while no form is shown").toEqual([false, false, false]);

    /* The read works again, and they press Retry. */
    await page.evaluate(() => { window.__purposeRefused = false; });
    await page.locator("#purpose-retry").dispatchEvent("click");

    /* What a normal load does for a participant whose notice has not changed:
       the three answers are back in their boxes, and they are rejoined
       without being asked again. */
    await expect(page.locator("#waiting")).toBeVisible({ timeout: 15_000 });
    await expect(page.locator("#purpose-unknown")).toBeHidden();
    /* (Read from the boxes themselves: the lobby is behind the waiting room now.) */
    const ticked = await page.evaluate((ids) => ids.map((id) => document.querySelector(id).checked), BOXES);
    expect(ticked, "workshop / research / transcript: a box came back unticked").toEqual([true, true, true]);
    /* THE STORED RECORD still says what they said. */
    const rows = (await stored(page)).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0].consent, "the rejoin recorded a withdrawal the participant never made")
      .toMatchObject({ workshop: true, research: true, transcript: true });
    expect(rows[0].consent.version).toBe(await page.evaluate(() => CONSENT_NOTICE_VERSION));
  });

  test("the purpose is read once on the way in: a teaching session shows its notice even if every later read would fail", async ({ page }) => {
    /* It used to be read twice — before the lobby, and again with the
       session's content — and the second answer replaced the first. A
       teaching session whose first read had SUCCEEDED came up with "could
       not load" when the second failed. Here the first read of the purpose
       works and every read after it is refused. */
    await pinGateway(page, false);
    const code = await createSession(page, "teaching");
    await refusePurposeReads(page, { fromCall: 2 });
    await openLobby(page, code);

    await expect(page.locator("#teaching-notice")).toBeVisible({ timeout: 15_000 });
    /* Once the lobby is wired (Join is enabled by it), nothing has changed its mind. */
    await expect(page.locator("#join-btn")).toBeEnabled({ timeout: 15_000 });
    await expect(page.locator("#purpose-unknown")).toBeHidden();
    await expect(page.locator("#teaching-notice")).toBeVisible();
    for (const box of BOXES) await expect(page.locator(box), box).toBeHidden();
    expect(await page.evaluate(() => sessionPurpose)).toBe("teaching");
    expect(await page.evaluate(() => window.__purposeReads),
      "the purpose must be read exactly once on entering a session").toBe(1);

    /* And the join works under it. */
    await page.locator("#name-input").fill("Aiko");
    await page.locator("#uni-input").selectOption("Caen");
    await page.locator("#join-btn").dispatchEvent("click");
    await expect(page.locator("#waiting")).toBeVisible({ timeout: 15_000 });
  });

  test("rules from before the purpose (the probe is refused too): every session is a research session, at once", async ({ page }) => {
    /* The deploy ships the pages first and the rules after. Until the rules
       land, every read of a purpose is refused — and so is the probe, which
       is how the page knows that no session can have a purpose yet. The
       platform must go on working as the research platform it was. */
    await pinGateway(page, false);
    const code = await createSession(page);
    await refusePurposeReads(page, { probeToo: true });
    await openLobby(page, code);
    expect(await page.evaluate(() => sessionPurpose)).toBe("research");
    await expect(page.locator("#purpose-unknown")).toBeHidden();
    await expect(page.locator("#teaching-notice")).toBeHidden();
    for (const box of BOXES) await expect(page.locator(box), box).toBeVisible();
    await expect(page.locator("#join-btn")).toBeDisabled();
    await page.locator("#name-input").fill("Aiko");
    await page.locator("#uni-input").selectOption("Caen");
    await page.locator("#consent-workshop").evaluate((b) => {
      b.checked = true;
      b.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await page.locator("#join-btn").dispatchEvent("click");
    await expect(page.locator("#waiting")).toBeVisible({ timeout: 15_000 });
  });
});

test.describe("The account dialog, for a past teaching session", () => {
  test("it offers a deletion request, not a withdrawal of consent — and records the same request", async ({ page }) => {
    await pinGateway(page, false);
    await page.goto("/");
    await page.waitForFunction(() =>
      typeof dbInit === "function" && !!(window.CanamedLoader && window.CanamedLoader.ensureAccountUI));
    /* A signed-in participant stood in, as in account-dialog.spec.js (LOCAL
       mode signs nobody in; the dialog reads only uid and email), with two
       sessions in their history: a research one and a teaching one. */
    await page.evaluate(async () => {
      dbInit();
      currentUser = { uid: "u_local", email: "local@example.test", isAnonymous: false };
      const now = Date.now();
      await db.ref("users/u_local/history/res-111").set({ code: "res-111", joinedAt: now - 2000 });
      await db.ref("users/u_local/history/tea-222").set({ code: "tea-222", joinedAt: now - 1000, teaching: true });
      await window.CanamedLoader.ensureAccountUI();
      openAccountDialog();
    });
    await expect(page.locator("#account-dialog")).toBeVisible();
    const rows = page.locator("#account-history .account-history-row");
    await expect(rows).toHaveCount(2);
    const teaching = rows.filter({ hasText: "TEA-222" }).locator(".account-history-withdraw");
    const research = rows.filter({ hasText: "RES-111" }).locator(".account-history-withdraw");
    await expect(research).toHaveText("Withdraw consent");
    await expect(teaching).toHaveText("Request deletion of my data");
    await expect(teaching).toBeVisible();
    /* The row still fits the dialog with the longer label. */
    const overflow = await page.locator("#account-dialog").evaluate((d) => d.scrollWidth - d.clientWidth);
    expect(overflow, "the dialog overflows horizontally with the deletion label").toBeLessThanOrEqual(2);

    /* The confirmation speaks of deleting data, and of nothing else. */
    await teaching.dispatchEvent("click");
    const modal = page.locator("#canamed-modal");
    await expect(modal).toBeVisible();
    await expect(page.locator("#canamed-modal-title")).toHaveText("Request deletion of your data?");
    await expect(page.locator("#canamed-modal-message")).toContainText("Your data from this session will be deleted");
    await expect(page.locator("#canamed-modal-detail")).toBeHidden();
    await expect(page.locator("#canamed-modal-confirm")).toHaveText("Request deletion of my data");
    await expect(modal).not.toContainText(/consent|research|withdraw/i);
    await page.locator("#canamed-modal-confirm").dispatchEvent("click");
    await expect(page.locator("#account-action-hint")).toHaveText("Your deletion request is recorded.");

    /* THE SAME REQUEST underneath: the record the erasure job reads, for that
       session and for no other. */
    const records = await page.evaluate(() => db.ref("withdrawals").once("value").then((s) => s.val()));
    expect(Object.keys(records)).toEqual(["tea-222"]);
    expect(records["tea-222"].u_local).toMatchObject({ research: false, erasure: true });

    /* The research row's dialog is the withdrawal it always was. */
    await research.dispatchEvent("click");
    await expect(page.locator("#canamed-modal-title")).toHaveText("Withdraw research consent?");
    await expect(page.locator("#canamed-modal-confirm")).toHaveText("Withdraw consent");
    await expect(page.locator("#canamed-modal-detail")).toBeVisible();
    await page.locator("#canamed-modal-cancel").dispatchEvent("click");
  });
});
