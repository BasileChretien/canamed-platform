/* tests-e2e/lti-launch-handoff.spec.js
 *
 * An LMS launch through the LTI gateway (lti/) lands on
 *
 *   /?s=<code>#lti=<ticket>[&ltig=<grant>]
 *
 * The platform reads the ticket as an UNTRUSTED hint (it cannot verify the
 * signature): it pre-fills an empty name field, opens the facilitator's
 * password panel for a facilitator, and removes the fragment from the address
 * bar. The grant (for the completion report) reaches sessionStorage only when
 * the person presses Join themself: a launch that carries one never rejoins
 * silently as the identity saved on the device, which on a shared machine may
 * be somebody else's. A ticket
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
  await page.locator("#splash-create-pass").fill("e2e-lti-pw-long");
  await page.locator("#splash-create-submit").dispatchEvent("click");
  const codeNode = page.locator("#splash-shown-code");
  await expect(codeNode).toHaveText(/^[A-Z0-9]{3}-[A-Z0-9]{3}$/i, { timeout: 15_000 });
  return (await codeNode.textContent()).trim();
}

/** Open a launch URL and wait for the lobby of that session. Through
 *  about:blank: the app strips the fragment to /?s=<code>, so a second launch
 *  of the same code straight from there would be a same-document fragment
 *  change (no load, nothing read), not the full load an LMS redirect is. */
async function launch(page, code, fragment) {
  await page.goto("about:blank");
  await page.goto("/?s=" + encodeURIComponent(code) + (fragment ? "#" + fragment : ""));
  await expect(page.locator("#splash")).toBeHidden({ timeout: 15_000 });
  await expect(page.locator("#name-input")).toBeVisible();
}

/** Press Join as the person in front of the screen would: a university, the
 *  workshop consent, the button. */
async function join(page, name, answer) {
  if (name !== undefined) await page.locator("#name-input").fill(name);
  await page.locator("#uni-input").selectOption("Caen");
  await page.locator("#consent-workshop").evaluate((box) => {
    box.checked = true;
    box.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await page.locator("#join-btn").dispatchEvent("click");
  if (answer) {   // "Is this you?", about the student saved here
    await expect(page.locator("#canamed-modal[open]")).toBeVisible({ timeout: 15_000 });
    await expect(page.locator("#waiting"), "nobody joins before the answer").toBeHidden();
    await expect(page.locator("#canamed-modal-message")).toContainText(answer[0]);
    await page.locator(answer[1] ? "#canamed-modal-confirm" : "#canamed-modal-cancel").dispatchEvent("click");
  }
  await expect(page.locator("#waiting")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("#canamed-modal[open]")).toHaveCount(0);
}

/** "This device already joined `code` as `name`, consent at today's notice":
 *  the state autoResume() rejoins from without asking anything. */
async function seedIdentity(page, code, name, room = null) {
  await page.evaluate(([c, n, r]) => {
    localStorage.setItem("canamed_session", c);
    localStorage.setItem("canamed_name", n);
    localStorage.setItem("canamed_resume", JSON.stringify({
      sessionNum: c, name: n, university: "Caen", year: 1, english: "B2", room: r,
      consent: { workshop: true, research: false, version: CONSENT_NOTICE_VERSION, at: Date.now() }
    }));
  }, [norm(code), name, room]);
}

async function grantsOf(page) {
  return page.evaluate((prefix) => {
    const out = {};
    for (let i = 0; i < sessionStorage.length; i++) {
      const k = sessionStorage.key(i);
      if (k && k.indexOf(prefix) === 0) out[k] = sessionStorage.getItem(k);
    }
    return out;
  }, GRANT_PREFIX);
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

/* The lasting identifier: this page's, the browser's, and the one in the
   waiting-list row of `name`, read from the database once it is there. */
async function ids(page, name) {
  const h = await page.waitForFunction(async (n) => {
    const w = /** @type {any} */ (window);
    const rows = Object.values((await db.ref(w.sPath("pool")).once("value")).val() || {}).filter((r) => r.name === n);
    return rows.length === 1 && { row: rows[0].stableId, page: stableId, stored: localStorage.getItem("canamed_stable_id") };
  }, name, { timeout: 15_000 });
  return h.jsonValue();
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
    // Consent is still the participant's to give, and until they join the
    // grant is nowhere a later page could find it.
    expect(s.joinDisabled).toBe(true);
    expect(s.grants).toEqual({});
    expect(s.leaked).toEqual([]);

    // Once they join: sessionStorage, one key for this session, the token
    // untouched. Nothing of it in localStorage.
    await join(page);
    await expect(page.locator("#waiting-name")).toHaveText("Aiko");
    expect(await grantsOf(page)).toEqual({ [GRANT_PREFIX + norm(code)]: g });
    expect((await joinState(page)).leaked).toEqual([]);
  });

  test("a launch with a grant does not rejoin as the identity saved on the device", async ({ page }) => {
    // Shared lab machine: A joined this session and never left. B opens the
    // LMS link for the same session. Without the hold, B is joined as A in
    // silence and B's grant is kept against A's work.
    const code = await createSession(page, "LTI shared machine");
    await seedIdentity(page, code, "A");
    const g = grant(code);
    await page.goto("/?s=" + encodeURIComponent(code) +
      "#lti=" + ticket(code, { name: "B" }) + "&ltig=" + g);
    await expect(page.locator("#splash")).toBeHidden({ timeout: 15_000 });
    await expect(page.locator("#name-input")).toBeVisible();

    // On the join form, not in the waiting room; the saved name is shown for
    // the person to confirm or correct; consent is theirs to give again.
    await expect(page.locator("#waiting")).toBeHidden();
    const held = await joinState(page);
    expect(held.name).toBe("A");
    expect(held.joinDisabled).toBe(true);
    expect(held.grants).toEqual({});
    expect(held.hash).toBe("");
    expect(await page.locator("#consent-workshop").isChecked()).toBe(false);

    // B corrects the name and joins: B's grant, B's join.
    await join(page, "B", ["A", false]);
    await expect(page.locator("#waiting-name")).toHaveText("B");
    expect(await grantsOf(page)).toEqual({ [GRANT_PREFIX + norm(code)]: g });
  });

  /* The lasting identifier keys the ballots and links the research records. The
     page asks "Is this you?" on Join, when the name is not the saved student's. */
  for (const [who, name, same] of /** @type {[string, string, boolean][]} */ ([
    ["another student", "B", false], ["the saved student, who corrects their name", "A. Corrected", true], ["the saved student", "A", true], ["the saved student, typed otherwise", " a ", true]]))
  test("a launch with a grant, joined by " + who + ": the lasting identifier is " + (same ? "kept" : "a new one"), async ({ page }) => {
    const code = await createSession(page, "LTI identifier");
    await seedIdentity(page, code, "A");
    const old = await page.evaluate(() => localStorage.getItem("canamed_stable_id"));
    expect(old).toMatch(/^s[0-9a-f]{16}$/);
    await page.evaluate(() => sessionStorage.clear());   // a tab of their own
    await launch(page, code, "lti=" + ticket(code, { name }) + "&ltig=" + grant(code));
    await join(page, name, name.trim().toLowerCase() === "a" ? undefined : ["A", same]);
    const now = await ids(page, name.trim());
    expect(now.row, "their waiting-list row carries this page's identifier").toBe(now.page);
    expect(now.stored).toBe(now.page);
    expect(now.page === old).toBe(same);
    // A refresh is the same person, under the same identifier, and is not asked.
    await page.reload();
    await expect(page.locator("#waiting-name")).toHaveText(name.trim(), { timeout: 15_000 });
    expect((await ids(page, name.trim())).page).toBe(now.page);
  });

  test("the saved student had a room: another student waits for one of their own", async ({ page }) => {
    const code = await createSession(page, "LTI room");
    await seedIdentity(page, code, "A", "Room 2");
    await page.evaluate(() => sessionStorage.clear());
    await launch(page, code, "lti=" + ticket(code, { name: "B" }) + "&ltig=" + grant(code));
    await join(page, "B", ["A", false]);
    await ids(page, "B");
    const row = await page.evaluate(async () =>
      Object.values((await db.ref(sPath("pool")).once("value")).val()).find((r) => r.name === "B"));
    expect(row.room || null).toBeNull();
    await expect(page.locator("#waiting"), "nor taken there afterwards").toBeVisible();
  });

  test("the saved student had a room: another student, on their own account, waits for one of their own", async ({ page }) => {
    const code = await createSession(page, "LTI room, account");
    await seedIdentity(page, code, "A", "Room 2");
    await page.evaluate(() => sessionStorage.clear());
    await launch(page, code, "lti=" + ticket(code, { name: "B" }) + "&ltig=" + grant(code));
    await page.evaluate(() => {   // as handleAuthStateChange() and loadProfile() leave the page
      currentUser = { uid: "u_b", isAnonymous: false, email: "b@example.test" };
      currentProfile = { name: "B" };
      stableId = "u_b";
      localStorage.setItem("canamed_stable_id", "u_b");
    });
    await join(page, "B");
    expect((await ids(page, "B")).row).toBe("u_b");
    const row = await page.evaluate(async () =>
      Object.values((await db.ref(sPath("pool")).once("value")).val()).find((r) => r.name === "B"));
    expect(row.room || null).toBeNull();
    await expect(page.locator("#waiting"), "nor taken there afterwards").toBeVisible();
  });

  test("a student who corrects their name votes once, and another student has a vote of their own", async ({ page }) => {
    const vote = (choice) => page.evaluate(async (c) => {
      refVotes = db.ref(sPath("rooms/Room 1/votes"));
      castVote("d1", c);
      await new Promise((r) => setTimeout(r, 300));
      return Object.values((await refVotes.child("d1/ballots").once("value")).val() || {}).map((b) => b.choice).sort();
    }, choice);
    const code = await createSession(page, "LTI one vote");
    const again = async (name, answer) => {
      await page.evaluate(() => sessionStorage.clear());   // the LMS opens a new tab
      await launch(page, code, "lti=" + ticket(code, { name }) + "&ltig=" + grant(code));
      await join(page, name, answer);
    };
    await again("Taro");
    expect(await vote(0)).toEqual([0]);
    await again("Taro Yamada", ["Taro", true]);
    expect(await vote(1), "their second vote replaces the first").toEqual([1]);
    await again("Beatrix", ["Taro Yamada", false]);
    expect(await vote(2)).toEqual([1, 2]);
  });

  test("without a grant, the saved identity still resumes on its own", async ({ page }) => {
    // The control for the test above: same device state, a ticket but no
    // grant. Nothing is at stake for the LMS, so the reload-survival path
    // (autoResume) is left exactly as it was - in the tab A is using. In any
    // other the page asks first whether this is A: is-this-you.spec.js.
    const code = await createSession(page, "LTI resume control");
    await seedIdentity(page, code, "A");
    await page.evaluate((c) => {
      sessionStorage.setItem("canamed_tab_session", c);
      sessionStorage.setItem("canamed_tab_seen", Date.now() + " " + localStorage.getItem("canamed_stable_id") + " A");
    }, norm(code));
    await page.goto("/?s=" + encodeURIComponent(code) + "#lti=" + ticket(code, { name: "B" }));
    await expect(page.locator("#waiting")).toBeVisible({ timeout: 15_000 });
    await expect(page.locator("#waiting-name")).toHaveText("A");
    expect(await grantsOf(page)).toEqual({});
    expect(await page.evaluate(() => location.hash)).toBe("");
  });

  for (const saved of ["this session", "another session"])
  test("asked whether they are the student saved for " + saved + ", and answering No: the LMS's name fills the empty form", async ({ page }) => {
    const code = await createSession(page, "LTI answered No");
    await seedIdentity(page, saved === "this session" ? code : "old-class", "A");
    await page.evaluate(() => sessionStorage.clear());   // a tab of B's own
    await page.goto("/?s=" + encodeURIComponent(code) + "#lti=" + ticket(code, { name: "B" }));
    await expect(page.locator("#canamed-modal[open]")).toBeVisible({ timeout: 15_000 });
    await page.locator("#canamed-modal-cancel").dispatchEvent("click");
    await expect(page.locator("#name-input")).toHaveValue("B", { timeout: 15_000 });
    await expect(page.locator("#canamed-modal[open]")).toHaveCount(0);
    expect(await page.evaluate(() => location.hash), "read once more, and removed").toBe("");
    expect((await joinState(page)).leaked).toEqual([]);
  });

  test("a link to a session that has ended, another code typed, and No: that session's empty form", async ({ page }) => {
    const code = await createSession(page, "LTI outdated link");
    await page.evaluate(() => Promise.all(["created", "closed"].map((k) =>
      db.ref("sessions/old-link/" + k).set({ at: Date.now(), by: "E2E" }))));
    await seedIdentity(page, code, "A");
    await page.evaluate(() => sessionStorage.clear());
    await page.goto("/?s=old-link#lti=" + ticket("old-link", { name: "B" }));
    await expect(page.locator("#splash-hint")).toContainText("ended", { timeout: 15_000 });
    await page.locator("#splash-code").fill(code);
    await page.locator("#splash-enter").dispatchEvent("click");
    await expect(page.locator("#canamed-modal[open]")).toBeVisible({ timeout: 15_000 });
    await page.locator("#canamed-modal-cancel").dispatchEvent("click");
    await expect(page.locator("#canamed-modal[open]")).toHaveCount(0);
    await expect(page.locator("#name-input")).toBeVisible({ timeout: 15_000 });
    await expect(page.locator("#name-input")).toHaveValue("", { timeout: 15_000 });
    await expect(page.locator("#splash")).toBeHidden();
  });

  test("a code typed without its dash keeps the hand-off", async ({ page }) => {
    // The gateway passes the code on as the teacher typed it in the LMS; the
    // splash enters "ABCDEF" as "abc-def". Name and grant must follow.
    const code = await createSession(page, "LTI dashless");
    const bare = code.replace(/-/g, "");
    expect(bare).toMatch(/^[A-Z0-9]{6}$/i);
    const g = grant(bare);
    await launch(page, bare, "lti=" + ticket(bare, { name: "Aiko" }) + "&ltig=" + g);
    const s = await joinState(page);
    expect(norm(s.session)).toBe(norm(code));
    expect(s.name).toBe("Aiko");
    await join(page);
    expect(await grantsOf(page)).toEqual({ [GRANT_PREFIX + norm(code)]: g });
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
    await expect(page.locator("#lti-arrival"), "a plain link says nothing about an LMS").toBeHidden();

    const past = Math.floor(Date.now() / 1000) - 60;
    /* [fragment, what the join screen says]: the same join state as a plain
       link, plus a sentence that the course link cannot send a mark (the
       ordinary join stays open; lti-arrival-status.spec.js covers the words). */
    const fragments = [
      // expired
      ["lti=" + ticket(code, { role: "facilitator", name: "Late", exp: past }) +
        "&ltig=" + grant(code, { exp: past }), "expired"],
      // minted for another session
      ["lti=" + ticket("ZZZ-ZZZ", { role: "facilitator", name: "Other" }) +
        "&ltig=" + grant("ZZZ-ZZZ"), "unreadable"],
      // the wrong kind of token in each slot
      ["lti=" + grant(code) + "&ltig=" + ticket(code, { name: "Swap" }), "unreadable"],
      // not a token at all
      ["lti=%3Cscript%3E&ltig=..", "unreadable"],
      ["lti=" + "A".repeat(9000), "unreadable"]
    ];
    for (const [fragment, kind] of fragments) {
      // Leave the session first so each launch starts from the same state.
      await page.evaluate(() => { localStorage.removeItem("canamed_session"); });
      await launch(page, code, fragment);
      expect(await joinState(page), fragment.slice(0, 40)).toEqual(plain);
      await expect(page.locator("#lti-arrival"), fragment.slice(0, 40)).toHaveAttribute("data-kind", kind);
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
    await launch(page, code, "lti=" + ticket(code, { name: "Aiko" }) + "&ltig=" + grant(code));
    await join(page);
    expect(Object.keys(await grantsOf(page))).toHaveLength(1);

    await page.evaluate(() => { /* global switchSession */ switchSession(); });
    await expect(page.locator("#splash")).toBeVisible({ timeout: 15_000 });
    expect(await grantsOf(page)).toEqual({});
  });
});
