/* tests-e2e/modA-chat-wait.spec.js
 *
 * Module A chat, WAITING for a reply (found live 2026-09-11, shell v171).
 * Replies through the self-hosted proxy take 7–19 s, and the only feedback
 * was a static "<Character> is thinking…", so students took the chat for
 * frozen. While a turn is pending the thread it was asked in now shows three
 * typing dots, and after a threshold the status line counts the seconds.
 *
 * HOLDING A TURN PENDING. LOCAL mode wires no backend (no Firebase app, so
 * neither the proxy nor the callable branch is taken) and the stub patient
 * answers in the same task, so the dots would never paint. The spec swaps the
 * bridge's backend for a callable whose promise the PAGE keeps a handle on —
 * the same setCallable() seam the proxy and the Firebase callable use in
 * production, so everything above it (submit, persistence, the waiting cue,
 * teardown) runs as it does live; only the length of the wait is the test's.
 * The counter's threshold is set to 0 through CANAMED_CHAT_WAIT_HINT_MS rather
 * than sleeping five seconds on every device.
 *
 * The client-side TIMEOUT on the proxy path is proven with mock timers in
 * tests/modA-chat-wait-feedback.test.js — 50 s cannot be waited out here.
 *
 * Runs on desktop chromium + mobile-iphone / mobile-ipad / mobile-android
 * (registered in playwright.config.js), per the standing instruction.
 */
// @ts-check
const { test, expect } = require("./fixtures.js");

const CAST = [
  { id: "patient", role: "patient", module: ["A"], present: "start",
    name: "Mayumi", persona: "You are Mayumi, 15, guarded and sullen." },
  { id: "mother", role: "relative", module: ["A"], present: "start",
    name: "Mayumi's Mother", persona: "You are Mayumi's mother." }
];
const CASE = {
  history: [{ q: { en: "How are you sleeping?" }, a: { en: "PATIENT-LINE: badly." } }],
  exam: [], labs: [], prompts: []
};

/* Facilitator creates + starts a session; a participant joins in a second tab
   and lands on stage 1 with the chat. Same recipe as modA-switchboard.spec.js
   (LOCAL mode needs the SAME context: LocalDB syncs across its tabs). The
   chat's one-time consent is pre-accepted — modA-chat-controls.spec.js covers
   that gate. */
async function reachStage1(page, context) {
  await page.goto("/");
  await page.locator("#splash-go-create").click();
  await page.locator("#splash-create-name").fill("Wait Fac");
  await page.locator("#splash-create-pass").fill("wait-pw-long");
  await page.locator("#splash-create-submit").click();
  const codeNode = page.locator("#splash-shown-code");
  await expect(codeNode).toHaveText(/^[A-Z0-9]{3}-[A-Z0-9]{3}$/i, { timeout: 10_000 });
  const code = (await codeNode.textContent()).trim();
  await page.locator("#splash-go-admin").click();
  await expect(page.locator("#admin-app")).toBeVisible();

  const tab2 = await context.newPage();
  tab2.on("dialog", (d) => { try { d.accept(); } catch (_) {} });
  await tab2.addInitScript(() => {
    function pin(name, value) {
      Object.defineProperty(window, name, { get: () => value, set: () => {}, configurable: true, enumerable: true });
    }
    pin("CANAMED_FIREBASE", null);
    pin("CANAMED_RECAPTCHA_SITE_KEY", null);
    try {
      localStorage.removeItem("canamed_session");
      localStorage.removeItem("canamed_resume");
      localStorage.removeItem("canamed_name");
      localStorage.setItem("canamed_tour_done", "v1");
      localStorage.setItem("canamed_tour_admin_done", "v1");
      localStorage.setItem("canamed_tour_student_done", "v1");
      localStorage.setItem("canamed_tour_student_moda_done", "v1");
      localStorage.setItem("canamedModALLMConsent", "1");
    } catch (e) {}
  });
  await tab2.goto("/");
  await tab2.locator("#splash-code").fill(code);
  await tab2.locator("#splash-enter").click();
  await expect(tab2.locator("#name-input")).toBeVisible({ timeout: 10_000 });
  await tab2.locator("#name-input").fill("Wait Student");
  const uni = await tab2.locator("#uni-input option:not([disabled])").first().getAttribute("value");
  await tab2.locator("#uni-input").selectOption(uni);
  await tab2.locator("#consent-workshop").check();
  const joinBtn = tab2.locator("#join-btn");
  await expect(joinBtn).toBeEnabled({ timeout: 5000 });
  await joinBtn.click();
  await expect(tab2.locator("#waiting")).toBeVisible({ timeout: 10_000 });

  await expect(page.locator("#prestart-count")).not.toHaveText("0", { timeout: 10_000 });
  await page.locator("#start-session-btn").click();
  await expect(tab2.locator("#app")).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: /^Advance\s*→?$/ }).first().click();
  await expect(tab2.locator("#stage-1")).toBeVisible({ timeout: 10_000 });
  await expect(tab2.locator("#modA-chat-panel")).toBeVisible({ timeout: 10_000 });
  return tab2;
}

/* Instant pre-scroll, then a DISPATCHED click — never a coordinate click.
   On the WebKit projects Playwright's own "scrolling into view" step can hang
   while the collapsing room header shifts the layout (modA-chat-controls.spec.js,
   2026-07-21). On CI's mobile-android layout it also misfires: the trace of the
   first run of this spec shows the Send tap hit-tested onto the fixed
   #global-lang-select ("intercepts pointer events"), retried while the header
   settled, reported "click action done" — and the question was never sent (it
   was still in the input), so the dots never appeared, 3/3 attempts. A
   dispatched click runs the button's real activation (the form's `submit`
   handler) with no hit-test; it is the suite's established fix for exactly this
   (#119, the chip-jump spec). Every tap here is followed by an assertion on
   its effect, so a click that did nothing still fails the test. */
async function tap(locator) {
  await locator.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
  await locator.dispatchEvent("click");
}

/* Every patient reply now waits for release(). */
async function holdReplies(student) {
  await student.evaluate(() => {
    // @ts-ignore — test-only handles on the page
    window.__heldReplies = [];
    // @ts-ignore
    window.modALLMRuntime.bridge.setCallable(() => new Promise((resolve) => {
      // @ts-ignore
      window.__heldReplies.push((reply) => resolve({ data: { reply, state: "ok" } }));
    }));
  });
}

/* The same for a chat started again: the replies already held stay held. */
async function holdReplies2(student) {
  await student.evaluate(() => {
    const w = /** @type {any} */ (window);
    w.modALLMRuntime.bridge.setCallable(() => new Promise((resolve) => {
      w.__heldReplies.push((reply) => resolve({ data: { reply, state: "ok" } }));
    }));
  });
}

/* Release the oldest held reply. Throws — failing the test — when none is
   held, so a turn that never reached the backend cannot pass silently. */
async function release(student, reply) {
  await student.evaluate((r) => {
    // @ts-ignore
    const next = window.__heldReplies.shift();
    if (!next) throw new Error("no pending reply to release");
    next(r);
  }, reply);
}

const secondsIn = async (locator) => Number(((await locator.textContent()) || "").trim().split(/\s+/)[0]);

test.describe("Module A chat — waiting for a reply", () => {
  test.beforeEach(async ({ page }) => {
    page.on("dialog", (d) => { try { d.accept(); } catch (_) {} });
    await page.addInitScript(() => {
      try {
        localStorage.setItem("canamed_tour_done", "v1");
        localStorage.setItem("canamed_tour_admin_done", "v1");
        localStorage.setItem("canamed_tour_student_done", "v1");
        localStorage.setItem("canamed_tour_student_moda_done", "v1");
      } catch (e) {}
      const tryAccept = () => {
        const dlg = document.getElementById("canamed-modal");
        if (dlg && dlg.open) {
          const ok = document.getElementById("canamed-modal-confirm");
          if (ok) ok.click();
        }
      };
      document.addEventListener("DOMContentLoaded", () => setInterval(tryAccept, 200));
    });
  });

  test("dots in the asked thread, a ticking count, both gone on the reply; still under reduced motion", async ({ page, context }) => {
    test.setTimeout(120_000);
    const student = await reachStage1(page, context);
    await student.evaluate(() => { /* @ts-ignore */ window.CANAMED_CHAT_WAIT_HINT_MS = 0; });
    await holdReplies(student);

    const input = student.locator("#modA-chat-input");
    const send = student.locator("#modA-chat-send");
    const status = student.locator("#modA-chat-status");
    const elapsed = status.locator(".moda-chat-elapsed");
    const transcript = student.locator("#modA-chat-transcript");
    const dots = transcript.locator(".moda-chat-typing");
    const thread = transcript.locator('.moda-chat-thread[data-character="patient"]');

    await input.fill("Where exactly does it hurt?");
    await tap(send);

    // Pending: exactly one set of dots, in the asked thread, BELOW the question,
    // hidden from assistive tech, and not counted as a reply bubble.
    await expect(thread.locator(".moda-chat-typing")).toBeVisible({ timeout: 10_000 });
    await expect(dots).toHaveCount(1);
    await expect(dots).toHaveAttribute("aria-hidden", "true");
    await expect(dots.locator(".moda-chat-typing-dot")).toHaveCount(3);
    await expect(thread.locator(".moda-chat-bub-user")).toHaveText("Where exactly does it hurt?");
    expect(await thread.evaluate((el) => el.lastElementChild && el.lastElementChild.className)).toBe("moda-chat-typing");
    await expect(thread.locator(".moda-chat-bub-assistant")).toHaveCount(0);
    await expect(transcript).toHaveAttribute("aria-busy", "true");
    await expect(input).toBeDisabled();
    await expect(status).toContainText("is thinking…");
    expect(await dots.locator(".moda-chat-typing-dot").first()
      .evaluate((el) => getComputedStyle(el).animationName)).toBe("moda-typing");

    // The count joins the line (aria-hidden: the line is a live region) and ticks.
    await expect(elapsed).toHaveText(/^\s\d+ s$/, { timeout: 5_000 });
    await expect(elapsed).toHaveAttribute("aria-hidden", "true");
    await expect(status).toHaveText(/is thinking… \d+ s$/);
    const first = await secondsIn(elapsed);
    await expect.poll(() => secondsIn(elapsed), { timeout: 5_000 }).toBeGreaterThan(first);

    // A teammate's question landing in the same thread keeps the dots below it.
    await student.evaluate(() => {
      // @ts-ignore — page globals (LOCAL mode)
      window.db.ref(window.roomChatPath(window.sessionNum, window.myRoom))
        .push({ role: "user", content: "teammate: and since when?", at: Date.now() });
    });
    await expect(thread.locator(".moda-chat-bub-user")).toHaveCount(2, { timeout: 10_000 });
    expect(await thread.evaluate((el) => el.lastElementChild && el.lastElementChild.className)).toBe("moda-chat-typing");

    // The reply settles the turn: dots and count gone, the reply rendered, the
    // chat usable again — and nothing keeps writing the line afterwards.
    await release(student, "Just here, in my lower back.");
    await expect(dots).toHaveCount(0);
    await expect(thread.locator(".moda-chat-bub-assistant")).toHaveText("Just here, in my lower back.", { timeout: 10_000 });
    await expect(elapsed).toHaveCount(0);
    await expect(status).not.toContainText("thinking");
    await expect(input).toBeEnabled();
    await expect(transcript).toHaveAttribute("aria-busy", "false");
    const settled = await status.textContent();
    await student.waitForTimeout(2_200);
    expect(await status.textContent(), "the per-second count stopped with the turn").toBe(settled);

    // Reduced motion: the same cue, standing still.
    await student.emulateMedia({ reducedMotion: "reduce" });
    await input.fill("Any fever?");
    await tap(send);
    await expect(dots).toHaveCount(1, { timeout: 10_000 });
    expect(await dots.locator(".moda-chat-typing-dot").first()
      .evaluate((el) => getComputedStyle(el).animationName)).toBe("none");
    await release(student, "No fever.");
    await expect(dots).toHaveCount(0);
    await expect(thread.locator(".moda-chat-bub-assistant").last()).toHaveText("No fever.", { timeout: 10_000 });
    await student.close();
  });

  test("switching character mid-wait leaves no dots in the other thread; destroy() mid-wait stops the count", async ({ page, context }) => {
    test.setTimeout(120_000);
    const student = await reachStage1(page, context);
    await student.evaluate(() => { /* @ts-ignore */ window.CANAMED_CHAT_WAIT_HINT_MS = 0; });
    await holdReplies(student);
    await student.evaluate(({ cast, caseObj }) => {
      // @ts-ignore — republish a cast the way applySectionContent() does
      window.CURRENT_SCENARIO_CHARACTERS = cast;
      // @ts-ignore
      window.CASE = caseObj;
      window.dispatchEvent(new CustomEvent("canamed:castchange"));
    }, { cast: CAST, caseObj: CASE });

    const input = student.locator("#modA-chat-input");
    const send = student.locator("#modA-chat-send");
    const status = student.locator("#modA-chat-status");
    const elapsed = status.locator(".moda-chat-elapsed");
    const transcript = student.locator("#modA-chat-transcript");
    const dots = transcript.locator(".moda-chat-typing");
    const chips = student.locator("#modA-chat-cast .moda-chat-chip");
    const patientThread = transcript.locator('.moda-chat-thread[data-character="patient"]');
    const motherThread = transcript.locator('.moda-chat-thread[data-character="mother"]');
    await expect(chips).toHaveCount(2);

    // Ask the mother, then turn to the patient while she is still "thinking".
    await tap(chips.nth(1));
    await expect(chips.nth(1)).toHaveAttribute("aria-pressed", "true");
    await input.fill("How is your own mood?");
    await tap(send);
    await expect(motherThread.locator(".moda-chat-typing")).toBeVisible({ timeout: 10_000 });
    await expect(status).toContainText("Mayumi's Mother is thinking…");

    await tap(chips.nth(0));
    await expect(chips.nth(0)).toHaveAttribute("aria-pressed", "true");
    await expect(motherThread).toHaveJSProperty("hidden", true);
    await expect(patientThread.locator(".moda-chat-typing")).toHaveCount(0);
    await expect(dots).toHaveCount(1);   // still the mother's, hidden with her thread
    await expect(status).toContainText("Mayumi's Mother is thinking…", { timeout: 1_000 });

    await release(student, "MOTHER-LINE: I feel tired every spring.");
    await expect(dots).toHaveCount(0);
    await expect(motherThread.locator(".moda-chat-bub-assistant")).toHaveText(/^MOTHER-LINE/, { timeout: 10_000 });
    await expect(patientThread.locator(".moda-chat-typing")).toHaveCount(0);
    await expect(student.locator('#modA-chat-cast .moda-chat-chip[data-character="mother"] .moda-chat-chip-badge'))
      .toHaveText("1");
    await expect(input).toBeEnabled();
    await expect(input, "the box invites a question to the character now chosen").toHaveAttribute("placeholder", /Mayumi(?!'s Mother)/);

    // The panel torn down mid-wait (a room switch, a re-entry): the dots and
    // the count come down with it, and no interval keeps writing the line.
    await input.fill("How are you sleeping?");
    await tap(send);
    await expect(patientThread.locator(".moda-chat-typing")).toBeVisible({ timeout: 10_000 });
    await expect(elapsed).toHaveText(/^\s\d+ s$/, { timeout: 5_000 });
    await student.evaluate(() => { /* @ts-ignore */ window.modALLMRuntime.destroy(); });
    await expect(dots).toHaveCount(0);
    await expect(elapsed).toHaveCount(0);
    const frozen = await status.textContent();
    await student.waitForTimeout(2_200);
    expect(await status.textContent(), "no ticker survives destroy()").toBe(frozen);
    await expect(elapsed).toHaveCount(0);
    await student.close();
  });

  test("a chat started again mid-wait is not touched by the old one's reply (issue #542)", async ({ page, context }) => {
    test.setTimeout(120_000);
    const student = await reachStage1(page, context);
    await holdReplies(student);
    await student.evaluate(({ cast, caseObj }) => {
      // @ts-ignore
      window.CURRENT_SCENARIO_CHARACTERS = cast;
      // @ts-ignore
      window.CASE = caseObj;
      window.dispatchEvent(new CustomEvent("canamed:castchange"));
    }, { cast: CAST, caseObj: CASE });
    const input = student.locator("#modA-chat-input");
    const status = student.locator("#modA-chat-status");
    const chips = student.locator("#modA-chat-cast .moda-chat-chip");
    await expect(chips).toHaveCount(2);
    await tap(chips.nth(1));
    await input.fill("How is your own mood?");
    await tap(student.locator("#modA-chat-send"));
    await expect(status).toContainText("Mayumi's Mother is thinking…", { timeout: 10_000 });

    await student.evaluate(() => /** @type {any} */ (window).modALLMInit());
    const forPatient = /Mayumi(?!'s Mother)/;
    await expect(chips.nth(0)).toHaveAttribute("aria-pressed", "true");
    await expect(input, "the new chat's box is open").toBeEnabled();
    await expect(input).toHaveAttribute("placeholder", forPatient);
    await expect(status).not.toContainText("thinking");

    // The new chat is waiting in its turn when the old reply comes.
    await holdReplies2(student);
    await input.fill("How are you sleeping?");
    await tap(student.locator("#modA-chat-send"));
    await expect(status).toContainText("Mayumi is thinking…", { timeout: 10_000 });
    await release(student, "MOTHER-LINE: tired.");
    await student.waitForTimeout(500);
    await expect(input, "still waiting for the patient").toBeDisabled();
    await expect(status).toContainText("Mayumi is thinking…");
    await release(student, "Badly.");
    await expect(input).toBeEnabled({ timeout: 10_000 });
    await expect(input).toHaveAttribute("placeholder", forPatient);
    await student.close();
  });

  /* ── Follow-up (2026-09-24): the edges the #399 review found ──────────────── */

  test("the session closing mid-wait takes the dots and count down at once, and the settled turn leaves the chat locked", async ({ page, context }) => {
    test.setTimeout(120_000);
    const student = await reachStage1(page, context);
    await student.evaluate(() => { /* @ts-ignore */ window.CANAMED_CHAT_WAIT_HINT_MS = 0; });
    await holdReplies(student);

    const input = student.locator("#modA-chat-input");
    const send = student.locator("#modA-chat-send");
    const status = student.locator("#modA-chat-status");
    const elapsed = status.locator(".moda-chat-elapsed");
    const transcript = student.locator("#modA-chat-transcript");
    const dots = transcript.locator(".moda-chat-typing");

    await input.fill("Where exactly does it hurt?");
    await tap(send);
    await expect(dots).toBeVisible({ timeout: 10_000 });
    await expect(elapsed).toHaveText(/^\s\d+ s$/, { timeout: 5_000 });

    // The facilitator ends the session while the reply is still out (same
    // trigger as modA-chat-closed.spec.js: the closed node, then script.js's
    // renderClosedState() publishes the flag + event the chat listens to).
    await student.evaluate(() => {
      // @ts-ignore — page globals (LOCAL mode, no rules)
      db.ref(sPath("closed")).set({ at: Date.now(), by: "Wait Fac" });
    });
    await expect(status).toContainText(/session has ended/i, { timeout: 10_000 });
    // …and the waiting cue goes with it, immediately — not when the turn settles.
    await expect(dots).toHaveCount(0);
    await expect(elapsed).toHaveCount(0);
    await expect(transcript).toHaveAttribute("aria-busy", "false");
    await expect(input).toBeDisabled();

    // The late reply settles the turn. Before the fix this re-opened the input
    // and wiped the "session has ended" line.
    await release(student, "A reply that arrives after the end.");
    await student.waitForTimeout(1_500);
    await expect(status).toContainText(/session has ended/i);
    await expect(input).toBeDisabled();
    await expect(send).toBeDisabled();
    await expect(input).toHaveAttribute("placeholder", /session has ended/i);
    await expect(dots).toHaveCount(0);
    await student.close();
  });

  test("a section change mid-wait: the dots stay with the section they were asked in", async ({ page, context }) => {
    test.setTimeout(120_000);
    const student = await reachStage1(page, context);
    await student.evaluate(() => { /* @ts-ignore */ window.CANAMED_CHAT_WAIT_HINT_MS = 0; });
    await holdReplies(student);

    const input = student.locator("#modA-chat-input");
    const send = student.locator("#modA-chat-send");
    const status = student.locator("#modA-chat-status");
    const transcript = student.locator("#modA-chat-transcript");
    const dots = transcript.locator(".moda-chat-typing");
    const thread = transcript.locator('.moda-chat-thread[data-character="patient"]');

    /* The chat's contract with script.js is the CANAMED_ACTIVE_SLOT flag plus a
       canamed:slotchange event (refreshActiveSlotState()); modA-chat-per-slot.spec.js
       proves script.js publishes both on a real two-section walk. Driving the
       contract here keeps the wait held across the move without a second
       facilitator advance racing the held turn. */
    const goToSlot = (n) => student.evaluate((slot) => {
      // @ts-ignore
      window.CANAMED_ACTIVE_SLOT = slot;
      window.dispatchEvent(new CustomEvent("canamed:slotchange", { detail: { slot } }));
    }, n);
    const slot1 = await student.evaluate(() => /* @ts-ignore */ window.modALLMRuntime.getSlot());

    await input.fill("Where exactly does it hurt?");
    await tap(send);
    await expect(thread.locator(".moda-chat-typing")).toBeVisible({ timeout: 10_000 });

    // Move to another section: its transcript has neither the question nor the
    // dots, but the turn is still pending, so the chat stays busy.
    await goToSlot(slot1 + 1);
    await expect.poll(() => student.evaluate(() => /* @ts-ignore */ window.modALLMRuntime.getSlot())).toBe(slot1 + 1);
    await expect(dots).toHaveCount(0);
    await expect(transcript.locator(".moda-chat-bub-user")).toHaveCount(0);
    await expect(status).toContainText("is thinking…");
    await expect(input).toBeDisabled();

    // Back to the section the question was asked in: the dots return, below it.
    await goToSlot(slot1);
    await expect(thread.locator(".moda-chat-bub-user")).toHaveText("Where exactly does it hurt?", { timeout: 10_000 });
    await expect(thread.locator(".moda-chat-typing")).toBeVisible();
    await expect(dots).toHaveCount(1);
    expect(await thread.evaluate((el) => el.lastElementChild && el.lastElementChild.className)).toBe("moda-chat-typing");

    await release(student, "Just here, in my lower back.");
    await expect(dots).toHaveCount(0);
    await expect(thread.locator(".moda-chat-bub-assistant")).toHaveText("Just here, in my lower back.", { timeout: 10_000 });
    await expect(input).toBeEnabled();
    await student.close();
  });

  /* ── Follow-up 2 (2026-09-24): turns taken back, and points scored mid-wait ── */

  test("a turn the store takes back leaves the chat — the refused reply's add-then-revert, twice", async ({ page, context }) => {
    test.setTimeout(120_000);
    const student = await reachStage1(page, context);
    const transcript = student.locator("#modA-chat-transcript");
    const refused = transcript.getByText("REFUSED-REPLY", { exact: true });
    const bubblesBefore = await transcript.locator(".moda-chat-bub").count();
    const chatPath = await student.evaluate(() => /* @ts-ignore */ window.roomChatPath(window.sessionNum, window.myRoom));
    const key = "-zzrefused" + Date.now().toString(36);
    /* What production does to a reply refused after "End session" (probed on
       the emulator, tests/localdb-child-removed.test.js): the SDK applies the
       update() locally, reverts it, applies the fallback set() locally, reverts
       it. `at: 1` renders it whole (a replay-style turn), not typed out. */
    const turn = { role: "assistant", content: "REFUSED-REPLY", at: 1 };
    for (let i = 0; i < 2; i++) {
      await student.evaluate(({ p, k, t }) => /* @ts-ignore */ window.db.ref(p + "/" + k).set(t), { p: chatPath, k: key, t: turn });
      await expect(refused, "the local write shows (the SDK's optimistic event)").toHaveCount(1, { timeout: 10_000 });
      await student.evaluate(({ p, k }) => /* @ts-ignore */ window.db.ref(p + "/" + k).remove(), { p: chatPath, k: key });
      await expect(refused, "…and the revert takes it down again").toHaveCount(0, { timeout: 10_000 });
    }
    // A section rebuild replays the cache: the taken-back turn must not return.
    const slot1 = await student.evaluate(() => /* @ts-ignore */ window.modALLMRuntime.getSlot());
    for (const s of [slot1 + 1, slot1]) {
      await student.evaluate((slot) => {
        // @ts-ignore
        window.CANAMED_ACTIVE_SLOT = slot;
        window.dispatchEvent(new CustomEvent("canamed:slotchange", { detail: { slot } }));
      }, s);
    }
    await expect.poll(() => student.evaluate(() => /* @ts-ignore */ window.modALLMRuntime.getSlot())).toBe(slot1);
    await expect(refused).toHaveCount(0);
    await expect(transcript.locator(".moda-chat-bub")).toHaveCount(bubblesBefore);
    await student.close();
  });

  test("points scored while the student is on another section: no chip drawn there; on the asked section, one in the asked thread", async ({ page, context }) => {
    test.setTimeout(120_000);
    const student = await reachStage1(page, context);
    await holdReplies(student);
    const input = student.locator("#modA-chat-input");
    const send = student.locator("#modA-chat-send");
    const transcript = student.locator("#modA-chat-transcript");
    const chips = transcript.locator(".moda-chat-score");
    const goToSlot = (n) => student.evaluate((slot) => {
      // @ts-ignore
      window.CANAMED_ACTIVE_SLOT = slot;
      window.dispatchEvent(new CustomEvent("canamed:slotchange", { detail: { slot } }));
    }, n);
    const slot1 = await student.evaluate(() => /* @ts-ignore */ window.modALLMRuntime.getSlot());

    // A scoring question (malignancy red flags), then move to another section
    // before the reply settles.
    await input.fill("Have you lost weight recently?");
    await tap(send);
    await expect(transcript.locator(".moda-chat-typing")).toHaveCount(1, { timeout: 10_000 });
    /* …and publish that section's chat scoring the way applySectionContent()
       does for a section with none: the live SCORING global no longer holds the
       asked section's families when the reply settles. */
    await student.evaluate(() => {
      // @ts-ignore
      window.__askedSectionQs = window.SCORING.moduleA_questions;
      // @ts-ignore
      window.SCORING.moduleA_questions = [];
    });
    await goToSlot(slot1 + 1);
    await expect.poll(() => student.evaluate(() => /* @ts-ignore */ window.modALLMRuntime.getSlot())).toBe(slot1 + 1);
    await release(student, "No, my weight is stable.");
    await expect(input).toBeEnabled({ timeout: 10_000 });
    // Before the fix the chip was appended to THIS section's transcript.
    await expect(chips, "no chip in a section the question was not asked in").toHaveCount(0);
    // …but the toast still names what the question earned in ITS section
    // (before: "+0 ✓ " and a blank label, looked up in this section's scoring).
    // It comes after the finding the question opened, which keeps the toast for
    // its 8 seconds (shell v232; the points used to wipe it off at once).
    const toastMsg = student.locator("#toast .toast-msg");
    await expect(toastMsg).toContainText("+6", { timeout: 15_000 });
    await expect(toastMsg).toContainText("Screened malignancy red flags");

    // Positive control on the asked section: a second scoring question
    // (infection red flags) that settles in place draws its chip, in the
    // asked character's thread.
    await student.evaluate(() => { /* @ts-ignore */ window.SCORING.moduleA_questions = window.__askedSectionQs; });
    await goToSlot(slot1);
    await expect.poll(() => student.evaluate(() => /* @ts-ignore */ window.modALLMRuntime.getSlot())).toBe(slot1);
    await input.fill("Any fever or night sweats?");
    await tap(send);
    await release(student, "No fever, no sweats.");
    const thread = transcript.locator('.moda-chat-thread[data-character="patient"]');
    await expect(thread.locator(".moda-chat-score"), "the chip mechanism works where it belongs").toHaveCount(1, { timeout: 10_000 });
    await expect(thread.locator(".moda-chat-score")).toContainText("+");
    await student.close();
  });

  test("a turn taken back takes back the unread badge it raised", async ({ page, context }) => {
    test.setTimeout(120_000);
    const student = await reachStage1(page, context);
    const transcript = student.locator("#modA-chat-transcript");
    const badge = student.locator("#chart-tab-badge-dialogue");
    const dialogueTab = student.locator("#chart-tab-dialogue");
    const chatPath = await student.evaluate(() => /* @ts-ignore */ window.roomChatPath(window.sessionNum, window.myRoom));
    const key = "-zzunread" + Date.now().toString(36);
    const tagged = transcript.locator(`[data-turn-key="${key}"]`);

    // On the Examination tab, a NEW reply flags the Dialogue tab.
    await student.locator("#chart-tab-exam-btn").dispatchEvent("click");
    await expect(student.locator("#chart-section-history")).toBeHidden();
    const turn = { role: "assistant", content: "REFUSED-REPLY", at: Date.now() + 60_000 };
    for (let i = 0; i < 2; i++) {
      await student.evaluate(({ p, k, t }) => /* @ts-ignore */ window.db.ref(p + "/" + k).set(t), { p: chatPath, k: key, t: turn });
      await expect(tagged).toHaveCount(1, { timeout: 10_000 });
      await expect(badge).toBeVisible();
      await expect(badge).toHaveText("1");
      await student.evaluate(({ p, k }) => /* @ts-ignore */ window.db.ref(p + "/" + k).remove(), { p: chatPath, k: key });
      await expect(tagged).toHaveCount(0, { timeout: 10_000 });
      await expect(badge, "the reverted reply's flag comes down with it").toBeHidden();
      await expect(dialogueTab).not.toHaveClass(/has-attention/);
    }
    // A reply that stays still flags exactly once.
    await student.evaluate(({ p, k, t }) => /* @ts-ignore */ window.db.ref(p + "/" + k).set(t),
      { p: chatPath, k: key + "b", t: Object.assign({}, turn, { content: "A REAL REPLY" }) });
    await expect(badge).toHaveText("1", { timeout: 10_000 });
    await expect(dialogueTab).toHaveClass(/has-attention/);
    await student.close();
  });
});

/* ── A chat that cannot be read yet (PR #539) ─────────────────────────────────
   The rules open the conversation to the holder of the room claim. Until that
   claim lands they refuse the listener AND every write, so a question sent then
   was lost for good. LOCAL mode has no rules: refuseChat() makes the room's
   conversation refuse its readers the way the SDK does (the listener dropped,
   its cancel callback called), and starts the chat again under it. The real
   rules are exercised in tests-e2e/emulator/chat-first-entry.spec.js. */
async function refuseChat(student) {
  await student.evaluate(() => {
    const w = /** @type {any} */ (window);
    const chat = w.db.ref(w.roomChatPath(w.sessionNum, w.myRoom));
    const proto = Object.getPrototypeOf(chat);
    const real = { on: proto.on, once: proto.once };
    const denied = () => ({ code: "PERMISSION_DENIED" });
    const g = w.__chatGate = { open: false, listens: 0, cancels: [] };
    proto.on = function (event, cb, cancel) {
      if (this._path !== chat._path) return real.on.apply(this, arguments);
      if (event === "child_added") g.listens += 1;
      if (g.open) {
        if (cancel) g.cancels.push(() => { this.off(event, cb); cancel(denied()); });
        return real.on.call(this, event, cb);
      }
      if (cancel) setTimeout(() => cancel(denied()), 0);
    };
    proto.once = function () {
      if (this._path === chat._path && !g.open) return Promise.reject(denied());
      return real.once.apply(this, arguments);
    };
    w.modALLMInit(Promise.resolve());
  });
}
const openChat = (student) => student.evaluate(() => { /** @type {any} */ (window).__chatGate.open = true; });
const savedTurns = (student) => student.evaluate(async () => {
  const w = /** @type {any} */ (window);
  const snap = await w.db.ref("roomChat").once("value");
  const find = (o) => (o && typeof o === "object")
    ? (o.role && o.content ? [o.role + ": " + o.content] : Object.values(o).flatMap(find)) : [];
  return find(snap.val());
});
const publishCast = (student) => student.evaluate(({ cast, caseObj }) => {
  const w = /** @type {any} */ (window);
  w.CURRENT_SCENARIO_CHARACTERS = cast;
  w.CASE = caseObj;
  window.dispatchEvent(new CustomEvent("canamed:castchange"));
}, { cast: CAST, caseObj: CASE });

test.describe("Module A chat — the conversation cannot be read yet", () => {
  test.beforeEach(async ({ page }) => {
    page.on("dialog", (d) => { try { d.accept(); } catch (_) {} });
    await page.addInitScript(() => {
      try { localStorage.setItem("canamed_tour_admin_done", "v1"); } catch (e) {}
      document.addEventListener("DOMContentLoaded", () => setInterval(() => {
        const dlg = /** @type {any} */ (document.getElementById("canamed-modal"));
        const ok = document.getElementById("canamed-modal-confirm");
        if (dlg && dlg.open && ok) ok.click();
      }, 200));
    });
  });

  test("a question sent too early waits, then is asked and saved once", async ({ page, context }) => {
    test.setTimeout(120_000);
    const student = await reachStage1(page, context);
    await refuseChat(student);
    const input = student.locator("#modA-chat-input");
    const status = student.locator("#modA-chat-status");
    const transcript = student.locator("#modA-chat-transcript");

    await input.fill("Where exactly does it hurt?");
    await tap(student.locator("#modA-chat-send"));
    await expect(status).toContainText("Connecting…");
    await expect(input, "one question at a time").toBeDisabled();
    await expect(input, "the question is still on screen").toHaveValue("Where exactly does it hurt?");
    expect(await savedTurns(student), "nothing is written while it would be refused").toEqual([]);

    await openChat(student);
    await expect(transcript.locator(".moda-chat-bub-user")).toHaveText("Where exactly does it hurt?", { timeout: 15_000 });
    await expect(transcript.locator(".moda-chat-bub-assistant")).toHaveText(/\S/, { timeout: 10_000 });
    await expect(input).toBeEnabled();
    await expect(input).toHaveValue("");
    await expect(status).not.toContainText("Connecting…");
    expect((await savedTurns(student)).map((t) => t.split(":")[0])).toEqual(["user", "assistant"]);
    await student.close();
  });

  test("a waiting question is not put to another character", async ({ page, context }) => {
    test.setTimeout(120_000);
    const student = await reachStage1(page, context);
    await publishCast(student);
    await refuseChat(student);
    const input = student.locator("#modA-chat-input");
    const chips = student.locator("#modA-chat-cast .moda-chat-chip");
    await expect(chips).toHaveCount(2);

    await input.fill("How are you sleeping?");
    await tap(student.locator("#modA-chat-send"));
    await expect(input).toBeDisabled();
    await tap(chips.nth(1));
    await expect(chips.nth(1)).toHaveAttribute("aria-pressed", "true");
    // The question no longer waits: nothing promises to send it, and the box is
    // the student's again, addressed to the character now chosen.
    await expect(student.locator("#modA-chat-status")).not.toContainText("will be sent");
    await expect(input).toBeEnabled();
    await expect(input).toHaveAttribute("placeholder", /Mayumi's Mother/);
    const listens = () => student.evaluate(() => /** @type {any} */ (window).__chatGate.listens);
    const refused = await listens();
    await openChat(student);
    await expect.poll(listens, { timeout: 15_000 }).toBeGreaterThan(refused);
    await expect(input, "kept for the student to send").toHaveValue("How are you sleeping?");
    expect(await savedTurns(student)).toEqual([]);
    await tap(student.locator("#modA-chat-send"));
    await expect(student.locator('#modA-chat-transcript .moda-chat-thread[data-character="mother"] .moda-chat-bub-user'))
      .toHaveText("How are you sleeping?", { timeout: 10_000 });
    await student.close();
  });

  test("a chat that stays closed says so, and keeps the question", async ({ page, context }) => {
    test.setTimeout(120_000);
    const student = await reachStage1(page, context);
    /* The retries span nearly five minutes: run their pauses at once. */
    await student.evaluate(() => {
      const real = window.setTimeout;
      // @ts-ignore
      window.setTimeout = (fn, ms, ...a) => real(fn, ms >= 1000 && ms <= 5000 ? 1 : ms, ...a);
    });
    await refuseChat(student);
    const input = student.locator("#modA-chat-input");
    const status = student.locator("#modA-chat-status");
    await expect(status).toContainText("could not be loaded", { timeout: 20_000 });
    await expect(status).toHaveAttribute("data-kind", "error");
    await input.fill("Any fever?");
    await tap(student.locator("#modA-chat-send"));
    await expect(status).toContainText("could not be loaded");
    await expect(input).toBeEnabled();
    await expect(input).toHaveValue("Any fever?");
    expect(await savedTurns(student)).toEqual([]);

    // Leaving and re-entering the room mounts the chat again, in the same panel.
    await openChat(student);
    await student.evaluate(() => { /** @type {any} */ (window).modALLMInit(Promise.resolve()); });
    await expect(status, "a chat that loads does not say it could not").not.toContainText("could not be loaded");
    await tap(student.locator("#modA-chat-send"));
    await expect(student.locator("#modA-chat-transcript .moda-chat-bub-user")).toHaveText("Any fever?", { timeout: 10_000 });
    await student.close();
  });

  test("access lost and regained: the conversation stays, shows once, and the keyboard keeps its place", async ({ page, context }) => {
    test.setTimeout(120_000);
    const student = await reachStage1(page, context);
    await publishCast(student);
    await refuseChat(student);
    await openChat(student);
    const input = student.locator("#modA-chat-input");
    const bubbles = student.locator("#modA-chat-transcript .moda-chat-bub");
    await input.fill("How are you sleeping?");
    await tap(student.locator("#modA-chat-send"));
    await expect(bubbles).toHaveCount(2, { timeout: 15_000 });
    await expect(input).toBeEnabled();

    const chip = student.locator("#modA-chat-cast .moda-chat-chip").nth(1);
    await chip.focus();
    const listens = () => student.evaluate(() => /** @type {any} */ (window).__chatGate.listens);
    const before = await listens();
    await student.evaluate(() => {
      const g = /** @type {any} */ (window).__chatGate;
      g.open = false;
      g.cancels.pop()();
    });
    await expect.poll(listens, { timeout: 15_000 }).toBeGreaterThanOrEqual(before + 2);
    await expect(bubbles, "what was read stays on screen").toHaveCount(2);
    await expect(chip, "the character buttons are not rebuilt").toBeFocused();

    // A turn that leaves the store meanwhile: nobody is listening to say so.
    await student.evaluate(async () => {
      const w = /** @type {any} */ (window);
      const path = w.roomChatPath(w.sessionNum, w.myRoom);
      const at = path.lastIndexOf("/");
      const rooms = (await w.db.ref(path.slice(0, at)).once("value")).val();
      const turns = rooms[path.slice(at + 1)];
      await w.db.ref(path + "/" + Object.keys(turns).find((k) => turns[k].role === "user")).remove();
    });
    await expect(bubbles).toHaveCount(2);
    await openChat(student);
    await expect(bubbles, "once readable, the screen shows what is stored").toHaveCount(1, { timeout: 15_000 });
    await input.fill("Since when?");
    await tap(student.locator("#modA-chat-send"));
    await expect(bubbles, "the replay adds no second copy").toHaveCount(3, { timeout: 15_000 });
    await student.close();
  });
});
