/* tests-e2e/emulator/rules-smoke.spec.js
 *
 * Smoke test against the REAL Firebase emulators (RTDB + Auth), exercising
 * database.rules.json end-to-end — the gap the LOCAL-mode suite can't cover.
 *
 * This is the test that would have caught the clientMapping regression
 * (PR #30) before merge: the participant join writes members/$uid +
 * clientMapping/$clientId + pool/$clientId, all gated by the real rules.
 *
 * Two checks:
 *   1. POSITIVE — a facilitator creates a session, a participant joins, the
 *      admin sees the head-count, and an Advance propagates. Every step is a
 *      real rules-gated read/write; if a rule breaks the flow, this fails.
 *   2. NEGATIVE — a write to a path the rules deny (the locked-down root)
 *      is rejected with PERMISSION_DENIED. Proves the emulator is actually
 *      enforcing the rules (guards against a rule accidentally opened to
 *      `true`, or the emulator running rule-less).
 */

// @ts-check
const { test, expect, useEmulator, claimRoom, clientIdFor, dbReadAsOwner } = require("./fixtures.js");

// Auto-accept the in-page confirm modal that Start/Advance open.
async function installModalAutoAccept(page) {
  await page.addInitScript(() => {
    const tryAccept = () => {
      const dlg = document.getElementById("canamed-modal");
      if (dlg && dlg.open) {
        const ok = document.getElementById("canamed-modal-confirm");
        if (ok) ok.click();
      }
    };
    document.addEventListener("DOMContentLoaded", () => {
      const dlg = document.getElementById("canamed-modal");
      if (dlg) new MutationObserver(tryAccept)
        .observe(dlg, { attributes: true, attributeFilter: ["open"] });
      setInterval(tryAccept, 200);
    });
  });
}

test("rules: create → join → advance round-trips through the real emulator", async ({ page, browser }) => {
  page.on("dialog", d => { try { d.accept(); } catch (_) {} });
  await installModalAutoAccept(page);

  // ---- Facilitator: create a session (writes created/label/scenario/hash) ----
  await page.goto("/");
  await page.locator("#splash-go-create").click();
  await page.locator("#splash-create-name").fill("Emu Fac");
  await page.locator("#splash-create-label").fill("rules-smoke");
  await page.locator("#splash-create-pass").fill("emu-pw-long-enough");
  await page.locator("#splash-create-submit").click();
  const codeNode = page.locator("#splash-shown-code");
  await expect(codeNode).toHaveText(/^[A-Z0-9]{3}-[A-Z0-9]{3}$/i, { timeout: 20_000 });
  const code = (await codeNode.textContent()).trim();
  await page.locator("#splash-go-admin").click();
  await expect(page.locator("#admin-app")).toBeVisible({ timeout: 15_000 });

  // ---- Participant: join in a second tab (writes members + clientMapping + pool) ----
  /* A fresh CONTEXT, not context.newPage(). A second page in the facilitator's
     context shares its storage, and that is not a participant — it is the
     facilitator again, which broke this test in two separate ways:
       - it reuses the facilitator's persisted ANONYMOUS SESSION, so every
         "participant" write carries the CREATOR's uid. Participant-side rules
         are then evaluated against the creator's carve-out instead of against
         a participant, and admin-only nodes become writable from this tab —
         which is how a stray `stage = 0` in startRoom() could overwrite the
         Advance below. (That write is gone from script.js, but the test should
         not be able to reach an admin-only node from the participant tab at
         all.)
       - it inherits localStorage `canamed_name`, and the lobby prefills the
         name field from it. Under load that prefill lands AFTER the fill()
         below, restoring the FACILITATOR's name into the join form; the join
         then never reaches #waiting.
     The FINDING-01 test below isolates its second identity for the same
     reason. */
  const participantCtx = await browser.newContext();
  const tab2 = await participantCtx.newPage();
  await useEmulator(tab2);
  tab2.on("dialog", d => { try { d.accept(); } catch (_) {} });
  await tab2.goto("/");
  await tab2.locator("#splash-code").fill(code);
  await tab2.locator("#splash-enter").click();
  await expect(tab2.locator("#name-input")).toBeVisible({ timeout: 15_000 });
  await tab2.locator("#name-input").fill("Emu Student");
  const uni = await tab2.locator("#uni-input option:not([disabled])").first().getAttribute("value");
  await tab2.locator("#uni-input").selectOption(uni);
  await tab2.locator("#consent-workshop").check();
  const joinBtn = tab2.locator("#join-btn");
  await expect(joinBtn).toBeEnabled({ timeout: 10_000 });
  await joinBtn.click();
  await expect(tab2.locator("#waiting")).toBeVisible({ timeout: 15_000 });

  /* The isolation above must actually have produced a second identity. Without
     this, a regression to a shared context would silently turn every
     participant-side assertion below into a second facilitator assertion — the
     test would stay green while covering half of what it claims. */
  const uidFacilitator = await page.evaluate(() => firebase.auth().currentUser.uid);
  const uidParticipant = await tab2.evaluate(() => firebase.auth().currentUser.uid);
  expect(uidParticipant, "the participant must be a DISTINCT anonymous user")
    .not.toBe(uidFacilitator);

  // ---- Admin sees the participant (real cross-tab read of pool under rules) ----
  await expect(page.locator("#admin-prestart")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("#prestart-count")).not.toHaveText("0", { timeout: 15_000 });

  // ---- Start + advance: stage writes are admin-gated; participant follows ----
  await page.locator("#start-session-btn").click();
  await expect(tab2.locator("#app")).toBeVisible({ timeout: 20_000 });

  /* The Advance control must EXIST. This used to be `if (await adv().count())`,
     so a run where the dashboard had not yet rendered its room rows skipped the
     entire rules-gated advance and still reported green — the one assertion
     this test exists for, made optional. */
  const adv = page.getByRole("button", { name: /^Advance\s*→?$/ }).first();
  await expect(adv).toBeEnabled({ timeout: 15_000 });
  await adv.click();

  /* Assert the WRITE, then the RENDER — in that order, and never the render
     alone. `stage` is the admin-gated node this test is about; the indicator is
     downstream of it. Checking only the DOM cannot tell a rejected write from a
     write that landed and was overwritten from a write that arrived and never
     rendered, and all three read as `expected Stage 2, got "Stage 1 of 3"`.
     (That ambiguity is not hypothetical: it hid a participant-side `stage = 0`
     write racing this advance — see tests/room-stage-single-writer.test.js.) */
  await expect.poll(
    async () => (await dbReadAsOwner(`sessions/${code.toLowerCase()}/rooms`)) || {},
    { message: "the facilitator's advance should have written stage = 1",
      timeout: 15_000 }
  ).toMatchObject({ [await participantRoom(tab2)]: { stage: 1 } });

  await expect(tab2.locator("#stage-indicator")).toContainText(/Stage 2/i, { timeout: 15_000 });

  await participantCtx.close();
});

/* The room this participant was assigned to. Read from the page rather than
   assumed to be "Room 1": assignRooms() decides it, and hardcoding the name
   would turn a room-assignment change into a confusing stage failure.
   `myRoom` is a top-level `let` in script.js, i.e. a script-scope global — it
   resolves as a bare identifier but is deliberately NOT `window.myRoom`. */
async function participantRoom(page) {
  return page.evaluate(() => myRoom);
}

/* Wait until the app has finished its anonymous sign-in so a write carries
   an auth.uid. Returns the signed-in uid. */
async function waitForUid(page) {
  await page.waitForFunction(() => {
    try {
      return !!(window.firebase && firebase.auth && firebase.auth().currentUser);
    } catch (_) { return false; }
  }, { timeout: 20_000 });
  return page.evaluate(() => firebase.auth().currentUser.uid);
}

/* Attempt a write through the REAL rules; resolves "ALLOWED" or the
   PERMISSION_DENIED code/message. */
function tryWrite(page, path, value) {
  return page.evaluate(async ({ p, v }) => {
    try {
      await firebase.database().ref(p).set(v);
      return "ALLOWED";
    } catch (e) {
      return (e && (e.code || e.message)) || "DENIED";
    }
  }, { p: path, v: value });
}

test("rules: FINDING-01 — a peer cannot overwrite a ballot bound to another stableId", async ({ page, browser }) => {
  // Unique session/key per run: stableIdMapping is write-once, so reusing a
  // key across runs (with a different uid) would spuriously fail.
  const code = "rul-" + Date.now().toString(36) + Math.floor(Math.random() * 1e4);
  const room = "Room 1";
  const voteId = "d1";
  const victimKey = "s_victim_" + Math.floor(Math.random() * 1e9); // owner A's stableId
  const attackerKey = "s_attacker_" + Math.floor(Math.random() * 1e9);
  const ballotPath = (k) =>
    `sessions/${code}/rooms/${room}/votes/${voteId}/ballots/${k}`;
  const bindPath = (k) => `sessions/${code}/stableIdMapping/${k}`;

  // ---- Owner A ----
  await page.goto("/");
  const uidA = await waitForUid(page);

  // A joins as a member so the membership-gated session .read (R2-09) lets
  // A read its own ballot back at the end; this also mirrors a real voter.
  expect(await tryWrite(page, `sessions/${code}/members/${uidA}`, { at: Date.now() }))
    .toBe("ALLOWED");

  // A binds its stableId (write-once, value must equal auth.uid) then casts.
  expect(await tryWrite(page, bindPath(victimKey), uidA)).toBe("ALLOWED");
  expect(await tryWrite(page, ballotPath(victimKey), { choice: 1, at: Date.now() }))
    .toBe("ALLOWED");

  // ---- Peer B (a second anonymous uid) ----
  // A fresh, isolated context — NOT context.newPage() — so B gets its own
  // empty storage and signs in as a DISTINCT anonymous user (a new page in
  // the same context would reuse A's persisted anonymous session).
  const ctxB = await browser.newContext();
  const tab2 = await ctxB.newPage();
  await useEmulator(tab2);
  await tab2.goto("/");
  const uidB = await waitForUid(tab2);
  expect(uidB).not.toBe(uidA); // distinct anonymous identities

  // B tries to overwrite A's claimed ballot → DENIED (the FINDING-01 fix).
  const overwrite = await tryWrite(tab2, ballotPath(victimKey), { choice: 9, at: Date.now() });
  expect(overwrite).not.toBe("ALLOWED");
  expect(String(overwrite)).toMatch(/PERMISSION_DENIED|permission_denied|denied/i);

  // B tries to steal the binding itself → DENIED (write-once).
  const rebind = await tryWrite(tab2, bindPath(victimKey), uidB);
  expect(rebind).not.toBe("ALLOWED");

  // But B CAN cast under its own unclaimed key (first-write tolerance keeps
  // the happy path working before the binding round-trips).
  expect(await tryWrite(tab2, ballotPath(attackerKey), { choice: 2, at: Date.now() }))
    .toBe("ALLOWED");

  // And A's ballot is unchanged (B's overwrite never landed).
  const finalChoice = await page.evaluate(async (p) => {
    const snap = await firebase.database().ref(p).get();
    return snap.val() && snap.val().choice;
  }, ballotPath(victimKey));
  expect(finalChoice).toBe(1);

  await ctxB.close();
});

test("rules: FINDING-07 — admin hash is unreadable; login verifies by proof-write", async ({ page }) => {
  const code = "sec-" + Date.now().toString(36) + Math.floor(Math.random() * 1e4);
  const realHash = "v2$100000$" + "ab".repeat(32);   // 64 hex → valid envelope
  const wrongHash = "v2$100000$" + "cd".repeat(32);

  await page.goto("/");
  const uid = await waitForUid(page);
  // Join as a member — proves the oracle is closed even for session members.
  expect(await tryWrite(page, `sessions/${code}/members/${uid}`, { at: Date.now() }))
    .toBe("ALLOWED");

  // The real hash is stored in adminSecrets (write-once, allowed first time).
  expect(await tryWrite(page, `adminSecrets/${code}/hash`, realHash)).toBe("ALLOWED");

  // It is UNREADABLE — a member's read is denied (no .read on adminSecrets).
  const readBack = await page.evaluate(async (p) => {
    try { const s = await firebase.database().ref(p).get(); return "READ:" + JSON.stringify(s.val()); }
    catch (e) { return (e && (e.code || e.message)) || "DENIED"; }
  }, `adminSecrets/${code}/hash`);
  expect(readBack).not.toContain("READ:");
  expect(String(readBack)).toMatch(/permission_denied|denied/i);

  // Proof-write with the CORRECT hash → allowed (verification succeeds).
  expect(await tryWrite(page, `adminSecrets/${code}/proof/${uid}`, realHash)).toBe("ALLOWED");

  // Proof-write with a WRONG hash → denied (wrong password).
  const wrong = await tryWrite(page, `adminSecrets/${code}/proof/${uid}`, wrongHash);
  expect(wrong).not.toBe("ALLOWED");
  expect(String(wrong)).toMatch(/permission_denied|denied/i);

  // Hash is write-once: overwrite without a fresh reset flag is denied.
  const overwrite = await tryWrite(page, `adminSecrets/${code}/hash`, wrongHash);
  expect(overwrite).not.toBe("ALLOWED");
});

test("rules: the dormant prompt/exchange nodes are now DENIED at the DB (M3a)", async ({ page }) => {
  /* Until 2026-07-24 these four nodes were participant-writable for state that
     nothing rendered: their DOM had been deleted, so the render code was a
     guarded no-op (and later removed entirely in M3a part 2), and no export ever
     read them. M3a removed the rules — with no rule and a `.write:false` root,
     RTDB denies by default. This is the emulator-level proof that the writable
     surface is really gone, not merely unused. */
  await page.goto("/");
  const uid = await waitForUid(page);
  const code = "gone-" + Date.now().toString(36) + Math.floor(Math.random() * 1e4);
  const room = `sessions/${code}/rooms/Room 1`;

  // Claim membership first, so a denial can't be blamed on the uidMembers gate.
  await claimRoom(page, `sessions/${code}`, "Room 1", uid);

  const reply = { text: "note", by: "Emu", cid: uid, at: Date.now() };
  const dead = [
    [`${room}/moduleA/promptCursor`, 1],
    [`${room}/moduleA/promptReplies/0/${uid}`, reply],
    [`${room}/moduleB/exchangeCursor`, 1],
    [`${room}/moduleB/exchangeReplies/0/${uid}`, reply]
  ];
  for (const [p, v] of dead) {
    const res = await tryWrite(page, p, v);
    expect(res, "removed node must be denied: " + p).not.toBe("ALLOWED");
    expect(String(res)).toMatch(/permission_denied|denied/i);
  }

  // …and the LIVE progress state still writes, so the deletion was surgical.
  expect(await tryWrite(page, `${room}/moduleB/phase`, 3),
    "moduleB/phase is the real roleplay timetable and must survive").toBe("ALLOWED");
});

test("rules: roleAssign (random role assignment) is member-gated and validates role values", async ({ page }) => {
  await page.goto("/");
  const uid = await waitForUid(page);
  const code = "rassign-" + Date.now().toString(36) + Math.floor(Math.random() * 1e4);
  const path = `sessions/${code}/rooms/Room 1/moduleB/roleAssign`;

  // A non-member cannot write the draw (the .write rule requires uidMembers).
  expect(await tryWrite(page, path, { assignments: { [uid]: "physician" }, by: uid, at: Date.now() }))
    .not.toBe("ALLOWED");

  // Claim Room 1 membership (as a participant entering the room does), then a
  // well-formed distinct-role draw is allowed.
  await claimRoom(page, `sessions/${code}`, "Room 1", uid);
  expect(await tryWrite(page, path, {
    assignments: { c1: "physician", c2: "patient", c3: "family", c4: "observer" },
    by: uid, at: Date.now()
  })).toBe("ALLOWED");

  /* S1c-1 — an authored roleplay declares its OWN cast, so the validator can no
     longer be the four built-in role ids: it is the same id GRAMMAR the client
     enforces. This was a real defect in S1c-1 — the client happily assigned a
     pharmacist and the DB rejected the write, invisible to the LOCAL-mode E2E
     suite because it does not exercise rules at all. */
  expect(await tryWrite(page, path, {
    assignments: { c1: "pharmacist", c2: "prescriber" }, by: uid, at: Date.now()
  })).toBe("ALLOWED");
  // …but the grammar still holds: no spaces, no capitals, bounded length.
  for (const bad of ["Has Space", "UPPER", "1leading", "x".repeat(40), ""]) {
    expect(await tryWrite(page, path, { assignments: { c1: bad }, by: uid, at: Date.now() }))
      .not.toBe("ALLOWED");
  }

  // An unknown sibling field is rejected ($other sentinel).
  expect(await tryWrite(page, path, {
    assignments: { c1: "physician" }, by: uid, at: Date.now(), evil: "x"
  })).not.toBe("ALLOWED");

  // Clearing the draw (null) is allowed.
  expect(await tryWrite(page, path, null)).toBe("ALLOWED");
});

test("rules: /moduleB/phase accepts an authored phase list, bounded", async ({ page }) => {
  await page.goto("/");
  const uid = await waitForUid(page);
  const code = "mbphase-" + Date.now().toString(36) + Math.floor(Math.random() * 1e4);
  const path = `sessions/${code}/rooms/Room 1/moduleB/phase`;
  // M3a added the uidMembers gate to phase (it was the one room-scoped write
  // without it), so claim membership first — exactly as enterRoom/startRoom does
  // for participants AND for a facilitator opening the room as admin.
  await claimRoom(page, `sessions/${code}`, "Room 1", uid);
  /* S1c-3b — an authored roleplay declares its own phase list, so a bound of 5
     (the built-in six-phase timetable) would have made phase 7 of an 8-phase
     roleplay unwritable. Second defect of the same class as the role-id enum:
     making content authorable moved a boundary the rules still policed against
     the BUILT-IN shape. The bound is now a generous sanity cap, not the shipped
     timetable's length. */
  expect(await tryWrite(page, path, 0)).toBe("ALLOWED");
  expect(await tryWrite(page, path, 5)).toBe("ALLOWED");
  expect(await tryWrite(page, path, 12)).toBe("ALLOWED");
  expect(await tryWrite(page, path, 19)).toBe("ALLOWED");
  expect(await tryWrite(page, path, 20)).not.toBe("ALLOWED");
  expect(await tryWrite(page, path, -1)).not.toBe("ALLOWED");
  expect(await tryWrite(page, path, null)).toBe("ALLOWED");
  // Integer-only: the client floors phase on read, so a fractional value would
  // persist shared state the UI never shows — the rule rejects it.
  expect(await tryWrite(page, path, 2.5)).not.toBe("ALLOWED");
});

test("rules: per-room write gating — a Room 1 member cannot write into Room 2 (cross-room tampering denied)", async ({ page }) => {
  await page.goto("/");
  const uid = await waitForUid(page);
  const code = "xroom-" + Date.now().toString(36) + Math.floor(Math.random() * 1e4);

  // Become a member of Room 1 only. The client id is kept: a hypothesis is
  // accepted only under an id its writer owns.
  const cid = await claimRoom(page, `sessions/${code}`, "Room 1", uid);

  // Writing into Room 1 (own room) is allowed for every gated path...
  const ok = (p, v) => tryWrite(page, `sessions/${code}/rooms/Room 1/${p}`, v);
  expect(await ok("moduleA/hypotheses/h1", { text: "dx X", by: "S", cid, at: Date.now() })).toBe("ALLOWED");
  expect(await ok("moduleA/scoring/awarded/fam1", { points: 2, at: Date.now() })).toBe("ALLOWED");
  expect(await ok("moduleB/phase", 3), "a room member still drives their OWN roleplay phase").toBe("ALLOWED");
  expect(await ok("score/auto/e1", { points: 3, at: Date.now() })).toBe("ALLOWED");
  expect(await ok("score/penalties/e1", { points: 1, at: Date.now() })).toBe("ALLOWED");
  expect(await ok("votes/v1/committed", { choice: 2, at: Date.now() })).toBe("ALLOWED");

  // ...but the SAME writes targeting Room 2 (where this uid is NOT a member)
  // are all denied. This is the cross-room tampering boundary.
  const x = (p, v) => tryWrite(page, `sessions/${code}/rooms/Room 2/${p}`, v);
  const denied = [
    await x("moduleA/hypotheses/h1", { text: "dx X", by: "S", cid, at: Date.now() }),
    await x("moduleA/scoring/awarded/fam1", { points: 2, at: Date.now() }),
    // moduleB/phase gained the uidMembers gate in M3a: it was the ONE room-scoped
    // write without it, so anyone who knew the session code could jump another
    // room's roleplay to a different beat. Safe for facilitators because
    // openRoomAsAdmin → enterRoom → startRoom claims uidMembers on entry.
    await x("moduleB/phase", 2),
    await x("score/auto/e1", { points: 999, at: Date.now() }),
    await x("score/penalties/e1", { points: 999, at: Date.now() }),
    await x("votes/v1/committed", { choice: 2, at: Date.now() })
  ];
  for (const r of denied) {
    expect(r).not.toBe("ALLOWED");
    expect(String(r)).toMatch(/permission_denied|denied/i);
  }
});

test("rules: org-scoped adminSecrets — real hash unreadable; proof-write verifies; write-once (D1)", async ({ page }) => {
  await page.goto("/");
  const uid = await waitForUid(page);
  const slug = "org" + Math.floor(Math.random() * 1e6);
  const sid = "os-" + Date.now().toString(36) + Math.floor(Math.random() * 1e4);
  const hashPath = `adminSecrets/orgs/${slug}/${sid}/hash`;
  const proofPath = `adminSecrets/orgs/${slug}/${sid}/proof/${uid}`;
  const realHash = "a".repeat(64);
  const wrongHash = "b".repeat(64);

  // Initial set (no data yet) is allowed without a reset flag.
  expect(await tryWrite(page, hashPath, realHash)).toBe("ALLOWED");

  // The real hash is UNREADABLE — adminSecrets has no .read rule (closes the
  // org hash-oracle that the readable adminPasswordHash used to be).
  const read = await page.evaluate(async (p) => {
    try { const s = await firebase.database().ref(p).get(); return "READ:" + s.val(); }
    catch (e) { return (e && (e.code || e.message)) || "DENIED"; }
  }, hashPath);
  expect(read).not.toContain("READ:");
  expect(String(read)).toMatch(/permission_denied|denied/i);

  // Proof-write with the CORRECT hash → allowed (server-side compare).
  expect(await tryWrite(page, proofPath, realHash)).toBe("ALLOWED");

  // Proof-write with a WRONG hash → denied (wrong password).
  const wrong = await tryWrite(page, proofPath, wrongHash);
  expect(wrong).not.toBe("ALLOWED");
  expect(String(wrong)).toMatch(/permission_denied|denied/i);

  // Hash is write-once: overwrite without a fresh reset flag is denied.
  const overwrite = await tryWrite(page, hashPath, wrongHash);
  expect(overwrite).not.toBe("ALLOWED");
});

test("rules: org per-room gating — moduleA/B writes allowed in own org room, denied cross-room", async ({ page }) => {
  await page.goto("/");
  const uid = await waitForUid(page);
  const slug = "org" + Math.floor(Math.random() * 1e6);
  const code = "oc-" + Date.now().toString(36) + Math.floor(Math.random() * 1e4);
  const base = `orgs/${slug}/sessions/${code}`;

  // Member of Room 1 only. The client id is kept: a hypothesis is accepted
  // only under an id its writer owns.
  const cid = await claimRoom(page, base, "Room 1", uid);

  // Own room: the org-tree paths added for parity (2026-05-30 R2) accept writes.
  const own = (p, v) => tryWrite(page, `${base}/rooms/Room 1/${p}`, v);
  expect(await own("moduleA/hypotheses/h1", { text: "dx", by: "S", cid, at: Date.now() })).toBe("ALLOWED");
  expect(await own("moduleA/scoring/awarded/fam1", { points: 2, at: Date.now() })).toBe("ALLOWED");

  // Room 2 (not a member): denied — cross-room tampering is closed in the org
  // tree too. Only hypotheses is listed: promptReplies/exchangeReplies were
  // dropped in M3a (a denial there would prove "no rule", not the ROOM gate),
  // and scoring/awarded would reject this payload on .validate, which likewise
  // would not prove the gate.
  for (const p of ["moduleA/hypotheses/h1"]) {
    const r = await tryWrite(page, `${base}/rooms/Room 2/${p}`, { text: "x", by: "S", cid, at: Date.now() });
    expect(r, p).not.toBe("ALLOWED");
    expect(String(r)).toMatch(/permission_denied|denied/i);
  }
});

test("rules: sections/<slot>/triage — member rule-out allowed + refinable; bad disposition/reason/extra-field/cross-room denied (appropriateness triage)", async ({ page }) => {
  await page.goto("/");
  const uid = await waitForUid(page);
  const code = "triage-" + Date.now().toString(36) + Math.floor(Math.random() * 1e4);

  // Become a member of Room 1 only. roomOf, not the retired uidMembers marker
  // (#268): nothing writes uidMembers any more, so gating on it would make this
  // node unsatisfiable and every denial below would prove nothing.
  await claimRoom(page, `sessions/${code}`, "Room 1", uid);
  const ok = (p, v) => tryWrite(page, `sessions/${code}/rooms/Room 1/${p}`, v);

  // A well-formed rule-out is allowed for a room member...
  expect(await ok("sections/1/triage/labs:1",
    { disposition: "ruleout", reason: "not_indicated", by: "S", at: Date.now() })).toBe("ALLOWED");
  // ...and is REFINABLE (deliberately NOT write-once) — a second reason for the
  // same item is accepted, unlike the write-once reveal/score paths.
  expect(await ok("sections/1/triage/labs:1",
    { disposition: "ruleout", reason: "harm", by: "S", at: Date.now() })).toBe("ALLOWED");

  // Validation (named-child rules + $other sentinel):
  //  - a disposition other than "ruleout" is rejected,
  expect(String(await ok("sections/1/triage/labs:2",
    { disposition: "order", reason: "harm", by: "S", at: Date.now() }))).toMatch(/permission_denied|denied/i);
  //  - a reason outside the controlled vocabulary is rejected,
  expect(String(await ok("sections/1/triage/labs:2",
    { disposition: "ruleout", reason: "because", by: "S", at: Date.now() }))).toMatch(/permission_denied|denied/i);
  //  - an unknown/injected field is rejected by the $other sentinel,
  expect(String(await ok("sections/1/triage/labs:2",
    { disposition: "ruleout", reason: "harm", by: "S", at: Date.now(), evil: "x" }))).toMatch(/permission_denied|denied/i);
  //  - a missing required child (no reason) is rejected.
  expect(String(await ok("sections/1/triage/labs:2",
    { disposition: "ruleout", by: "S", at: Date.now() }))).toMatch(/permission_denied|denied/i);

  // Cross-room: the SAME valid write into Room 2 (not a member) is denied.
  expect(String(await tryWrite(page, `sessions/${code}/rooms/Room 2/sections/1/triage/labs:1`,
    { disposition: "ruleout", reason: "not_indicated", by: "S", at: Date.now() }))).toMatch(/permission_denied|denied/i);
});

/* The asymmetry the triage scoring rests on, pinned at the rules layer.
 *
 * sections/<slot>/triage IS refinable (asserted in the test above) but
 * score/penalties/$eventId is write-ONCE. That combination is exactly why
 * _triageWants withholds the decline_ reward once a declinereason_ penalty has
 * been banked: a client CANNOT clear the stale penalty, so the alternative fix
 * — "delete it on refinement" — would be rejected by these rules and fail
 * silently. If either half ever changes, that guard becomes either unnecessary
 * or wrong, and this test is what says so out loud.
 *
 * NB scope, so nobody reads more into a green run than it earns: this pins the
 * PREMISE, not the guard. The guard itself is client logic in _triageWants and
 * cannot be exercised from the rules layer. */
test("rules: score/penalties is write-ONCE while triage refines — the asymmetry the no-double-pay guard rests on", async ({ page }) => {
  await page.goto("/");
  const uid = await waitForUid(page);
  const code = "pen1-" + Date.now().toString(36) + Math.floor(Math.random() * 1e4);
  await claimRoom(page, `sessions/${code}`, "Room 1", uid);
  const ok = (p, v) => tryWrite(page, `sessions/${code}/rooms/Room 1/${p}`, v);

  const pid = "score/penalties/declinereason_labs:2";

  // Positive control FIRST: this member may bank the penalty at all. Without
  // this leg every denial below would also pass on a node nobody can write.
  expect(await ok(pid, { points: 3, at: Date.now() })).toBe("ALLOWED");

  // ...and now it is immutable. Re-writing it (e.g. to a smaller cost after a
  // refinement) is DENIED — same member, same room, same shape of payload.
  expect(String(await ok(pid, { points: 1, at: Date.now() })))
    .toMatch(/permission_denied|denied/i);

  // ...and it cannot be DELETED either, which is the specific move the naive
  // "clear the stale penalty on refinement" fix would have made.
  expect(String(await ok(pid, null))).toMatch(/permission_denied|denied/i);

  // Meanwhile the triage entry for that very item still refines freely, so the
  // two halves of the asymmetry are proven against ONE session, not two runs.
  const t = (r) => ok("sections/1/triage/labs:2",
    { disposition: "ruleout", reason: r, by: "S", at: Date.now() });
  expect(await t("premature")).toBe("ALLOWED");
  expect(await t("not_indicated"), "a rule-out stays refinable while its penalty does not")
    .toBe("ALLOWED");

  // The reward node itself is unrelated to the penalty and remains writable —
  // which is WHY the client-side guard is load-bearing: the rules do not stop
  // a room banking both, only _triageWants does.
  expect(await ok("score/auto/decline_labs:2", { points: 5, at: Date.now() })).toBe("ALLOWED");
});

/* Org parity for the same asymmetry.
 *
 * The sessions-tree test above is the one that documents WHY this matters; this
 * is the org mirror. Splitting it out rather than bolting an org leg onto that
 * test keeps each one a single session, so a failure names which TREE broke.
 *
 * Parity here is not decoration: the two subtrees have drifted before — the
 * 2026-08-05 diff found 'audit' declared only under orgs/ and 'rosters' org
 * branch mis-nested by one level, both silent. A write-once clause dropped from
 * one tree only is exactly that class of defect, and the client guard it
 * underwrites (_triageWants) is tree-agnostic. */
test("rules: org score/penalties is write-ONCE while triage refines (org parity)", async ({ page }) => {
  await page.goto("/");
  const uid = await waitForUid(page);
  const slug = "org" + Math.floor(Math.random() * 1e6);
  const code = "openx-" + Date.now().toString(36) + Math.floor(Math.random() * 1e4);
  const base = `orgs/${slug}/sessions/${code}`;
  await claimRoom(page, base, "Room 1", uid);
  const ok = (p, v) => tryWrite(page, `${base}/rooms/Room 1/${p}`, v);

  const pid = "score/penalties/declinereason_labs:4";

  // Positive control first — otherwise the denials below prove nothing.
  expect(await ok(pid, { points: 3, at: Date.now() })).toBe("ALLOWED");
  // Immutable: neither overwritten...
  expect(String(await ok(pid, { points: 1, at: Date.now() })))
    .toMatch(/permission_denied|denied/i);
  // ...nor deleted, which is the move the naive "clear it on refinement" fix makes.
  expect(String(await ok(pid, null))).toMatch(/permission_denied|denied/i);

  // ...while the triage entry for the same item still refines freely.
  const t = (r) => ok("sections/1/triage/labs:4",
    { disposition: "ruleout", reason: r, by: "S", at: Date.now() });
  expect(await t("premature")).toBe("ALLOWED");
  expect(await t("harm"), "a rule-out stays refinable in the org tree too").toBe("ALLOWED");

  // And the reward node stays writable here too — the rules do not stop a room
  // banking both; only the client guard does, in either tree.
  expect(await ok("score/auto/decline_labs:4", { points: 5, at: Date.now() })).toBe("ALLOWED");
});

test("rules: org sections/<slot>/triage — own org room allowed, cross-room denied (org parity)", async ({ page }) => {
  await page.goto("/");
  const uid = await waitForUid(page);
  const slug = "org" + Math.floor(Math.random() * 1e6);
  const code = "otriage-" + Date.now().toString(36) + Math.floor(Math.random() * 1e4);
  const base = `orgs/${slug}/sessions/${code}`;

  await claimRoom(page, base, "Room 1", uid);
  expect(await tryWrite(page, `${base}/rooms/Room 1/sections/1/triage/labs:4`,
    { disposition: "ruleout", reason: "low_value", by: "S", at: Date.now() })).toBe("ALLOWED");

  // Cross-room in the org tree is denied too (parity with sessions/).
  expect(String(await tryWrite(page, `${base}/rooms/Room 2/sections/1/triage/labs:4`,
    { disposition: "ruleout", reason: "low_value", by: "S", at: Date.now() }))).toMatch(/permission_denied|denied/i);
});

test("rules: initial-set admin hash is creatorUid-bound — a non-creator can't claim admin in the create gap (R4)", async ({ page, browser }) => {
  await page.goto("/");
  const uidA = await waitForUid(page);
  const code = "init-" + Date.now().toString(36) + Math.floor(Math.random() * 1e4);

  // Creator A claims creatorUid (write-once, == auth.uid, before any admin hash).
  expect(await tryWrite(page, `sessions/${code}/creatorUid`, uidA)).toBe("ALLOWED");

  // A DIFFERENT uid B cannot do the INITIAL set of adminPasswordHash (racing the
  // create gap) once creatorUid is claimed — the !data.exists() branch is now
  // guarded by creatorUid == auth.uid (R4 initial-set-race fix).
  const ctxB = await browser.newContext();
  const tabB = await ctxB.newPage();
  await useEmulator(tabB);
  await tabB.goto("/");
  const uidB = await waitForUid(tabB);
  expect(uidB).not.toBe(uidA);
  const bClaim = await tryWrite(tabB, `sessions/${code}/adminPasswordHash`, "a".repeat(64));
  expect(bClaim, "a non-creator must not initial-set the admin hash").not.toBe("ALLOWED");
  expect(String(bClaim)).toMatch(/permission_denied|denied/i);
  await ctxB.close();

  // The creator A CAN set the initial admin hash.
  expect(await tryWrite(page, `sessions/${code}/adminPasswordHash`, "a".repeat(64))).toBe("ALLOWED");
});

test("rules: roleChoices is owner-bound — a peer cannot overwrite another participant's role choice", async ({ page, browser }) => {
  const code = "role-" + Date.now().toString(36) + Math.floor(Math.random() * 1e4);
  const cid = "c_" + Math.floor(Math.random() * 1e9);
  const cmPath = `sessions/${code}/clientMapping/${cid}`;          // clientMapping is session-level
  const rcPath = `sessions/${code}/rooms/Room 1/roleChoices/${cid}`; // roleChoices is per-room

  // Owner A binds the clientId to its uid (write-once = auth.uid) and sets a role.
  await page.goto("/");
  const uidA = await waitForUid(page);
  expect(await tryWrite(page, cmPath, uidA)).toBe("ALLOWED");
  expect(await tryWrite(page, rcPath, { role: "Doctor", name: "A", at: Date.now() })).toBe("ALLOWED");

  // Peer B — a fresh isolated context so it signs in as a DISTINCT anonymous
  // uid (context.newPage would reuse A's session).
  const ctxB = await browser.newContext();
  const tab2 = await ctxB.newPage();
  await useEmulator(tab2);
  await tab2.goto("/");
  const uidB = await waitForUid(tab2);
  expect(uidB).not.toBe(uidA);

  // B cannot overwrite A's role choice for that cid (clientMapping ownership).
  const overwrite = await tryWrite(tab2, rcPath, { role: "Nurse", name: "B", at: Date.now() });
  expect(overwrite).not.toBe("ALLOWED");
  expect(String(overwrite)).toMatch(/permission_denied|denied/i);
  await ctxB.close();
});

test("rules: the retired mail queue is DENIED to everyone — the session's creator and a proof-holding co-facilitator included", async ({ page, browser }) => {
  /* The platform does not send email (2026-09-24): sendQueuedMail, its
     sessions/{code}/mail queue and enqueueMail() were removed. That queue sat
     inside the MEMBER-READABLE session tree, so any recipient address written
     there was visible to every participant — so the path must now be closed,
     not merely unused.

     Removing the child rule is only a closure because nothing above it grants
     a write — tests/no-platform-email.test.js pins that structurally, for every
     ancestor in both trees. This test proves it against the real rules, in the
     sessions tree AND the orgs tree. Each denial is paired with an ALLOWED
     admin write in the same session by the same uid, so a denial cannot be
     explained by the identity not being an admin — only by the path being
     shut. Plain ASCII on purpose (see build-emulator-rules.js on the emulator's
     tighter character classes). */
  await page.goto("/");
  const uidA = await waitForUid(page);
  const REAL_HASH = "d".repeat(64);
  const code = "mail-" + Date.now().toString(36) + Math.floor(Math.random() * 1e4);
  const job = { to: "facilitator@example.test", subject: "Debrief", at: Date.now() };
  const GOOD_URL = "https://teams.example.test/meet?id=7";

  // ── 1. Creator A establishes the session and PROVES it is an admin ──
  expect(await tryWrite(page, `sessions/${code}/creatorUid`, uidA)).toBe("ALLOWED");
  expect(await tryWrite(page, `sessions/${code}/adminPasswordHash`, "a".repeat(64))).toBe("ALLOWED");
  expect(await tryWrite(page, `adminSecrets/${code}/hash`, REAL_HASH)).toBe("ALLOWED");
  expect(await tryWrite(page, `sessions/${code}/teamsLink`, GOOD_URL),
    "positive control: the creator IS an admin of this session — if this " +
    "denies, the mail denial below proves nothing").toBe("ALLOWED");

  // ── 2. …and still cannot write the old queue ──
  const byCreator = await tryWrite(page, `sessions/${code}/mail/m0`, job);
  expect(byCreator, "not even the creator may write sessions/{code}/mail").not.toBe("ALLOWED");
  expect(String(byCreator)).toMatch(/permission_denied|denied/i);

  // ── 3. A co-facilitator holding a valid password proof: admin, still denied ──
  const ctxB = await browser.newContext();
  const tabB = await ctxB.newPage();
  await useEmulator(tabB);
  await tabB.goto("/");
  const uidB = await waitForUid(tabB);
  expect(uidB).not.toBe(uidA);
  expect(await tryWrite(tabB, `adminSecrets/${code}/proof/${uidB}`, REAL_HASH)).toBe("ALLOWED");
  expect(await tryWrite(tabB, `sessions/${code}/teamsLink`, GOOD_URL),
    "positive control: the proof-holder IS an admin").toBe("ALLOWED");
  const byCoFacilitator = await tryWrite(tabB, `sessions/${code}/mail/m1`, job);
  expect(byCoFacilitator, "a proof-holding co-facilitator may not write it either").not.toBe("ALLOWED");
  expect(String(byCoFacilitator)).toMatch(/permission_denied|denied/i);
  await ctxB.close();

  // ── 4. The org tree had its own mail rule — same closure, same control ──
  const slug = "org" + Math.floor(Math.random() * 1e6);
  const orgBase = `orgs/${slug}/sessions/${code}`;
  expect(await tryWrite(page, `${orgBase}/creatorUid`, uidA)).toBe("ALLOWED");
  expect(await tryWrite(page, `${orgBase}/adminPasswordHash`, "a".repeat(64))).toBe("ALLOWED");
  expect(await tryWrite(page, `${orgBase}/teamsLink`, GOOD_URL),
    "positive control: the creator IS an admin of the org session").toBe("ALLOWED");
  const inOrg = await tryWrite(page, `${orgBase}/mail/m0`, job);
  expect(inOrg, "not even the creator may write orgs/{slug}/sessions/{code}/mail").not.toBe("ALLOWED");
  expect(String(inOrg)).toMatch(/permission_denied|denied/i);

  // ── 5. Observe: nothing landed in either tree ──
  /* Per the suite's standing rule: assert the DB value, never the verdict
     alone. The owner read is for OBSERVATION only. */
  expect(await dbReadAsOwner(`sessions/${code}/mail`),
    "no mail job may exist under the session").toBeNull();
  expect(await dbReadAsOwner(`${orgBase}/mail`),
    "no mail job may exist under the org session").toBeNull();
});

test("rules: the three session links are admin-gated and https-validated", async ({ page, browser }) => {
  /* teamsLink / questionnaireLink / preQuestionnaireLink are the OTHER six
     places database.rules.json used `\s` (`^https:[/][/][^\s]+$`), so until
     2026-08-06 they were un-exercisable for exactly the same reason as the
     (since removed) mail queue: the emulator mistranslated the class and no
     valid URL could satisfy the validator. Nothing had ever asserted on them.
     This is the suite's positive control for the emulator's `[!-~]`
     translation — keep its ALLOWED legs. They are
     participant-visible links a facilitator publishes, so an ungated write
     would let anyone redirect a class to a URL of their choosing.

     Values are plain ASCII on purpose — the emulator's `[!-~]` is a strictly
     tighter variant of production's `[^\s]`, so ASCII verdicts carry over and
     non-ASCII ones would not. */
  await page.goto("/");
  const uidA = await waitForUid(page);
  const REAL_HASH = "e".repeat(64);
  const code = "link-" + Date.now().toString(36) + Math.floor(Math.random() * 1e4);
  const LINKS = ["teamsLink", "questionnaireLink", "preQuestionnaireLink"];

  expect(await tryWrite(page, `sessions/${code}/creatorUid`, uidA)).toBe("ALLOWED");
  expect(await tryWrite(page, `sessions/${code}/adminPasswordHash`, "a".repeat(64))).toBe("ALLOWED");
  expect(await tryWrite(page, `adminSecrets/${code}/hash`, REAL_HASH)).toBe("ALLOWED");

  /* ONE url for both the admin allow and the participant denial, so the only
     difference between those two writes is who made them. A different URL on
     each side would let a payload-specific rule change pass this test while
     the identity gate was gone. */
  const GOOD_URL = "https://teams.example.test/meet?id=42";

  for (const field of LINKS) {
    const p = `sessions/${code}/${field}`;
    // Positive control: a real https URL from the admin must be ACCEPTED. If
    // this denies, every denial below proves nothing.
    expect(await tryWrite(page, p, GOOD_URL), field).toBe("ALLOWED");
    // Clearing to "" is explicitly allowed by the validator.
    expect(await tryWrite(page, p, ""), field).toBe("ALLOWED");
    // …and the whitespace exclusion actually bites.
    expect(await tryWrite(page, p, "https://teams.example.test/a b"), field).not.toBe("ALLOWED");
    expect(await tryWrite(page, p, "https://teams.example.test/a\nb"), field).not.toBe("ALLOWED");
    expect(await tryWrite(page, p, "http://teams.example.test/x"), field).not.toBe("ALLOWED");
    expect(await tryWrite(page, p, "javascript:alert(1)"), field).not.toBe("ALLOWED");
  }

  // A participant who knows the code cannot publish a link to the class —
  // attempting the very URL the admin just published successfully, so identity
  // is the only variable.
  const ctxB = await browser.newContext();
  const tabB = await ctxB.newPage();
  await useEmulator(tabB);
  await tabB.goto("/");
  const uidB = await waitForUid(tabB);
  expect(uidB).not.toBe(uidA);
  for (const field of LINKS) {
    const r = await tryWrite(tabB, `sessions/${code}/${field}`, GOOD_URL);
    expect(r, field).not.toBe("ALLOWED");
    expect(String(r)).toMatch(/permission_denied|denied/i);
  }
  await ctxB.close();

  // Observe the stored values: the denials must not have landed.
  for (const field of LINKS) {
    expect(await dbReadAsOwner(`sessions/${code}/${field}`), field).toBe("");
  }
});

test("rules: /credentials/$id — public read by exact id; listing denied; write-once enforced; bad payload denied", async ({ page }) => {
  await page.goto("/");
  const uid = await waitForUid(page);
  const id = "CNM-T582B-V53WX"; // valid Crockford format
  const path = "credentials/" + id;
  const goodHash = "a".repeat(64);

  // Reading the parent /credentials node (listing) is DENIED — no enumeration.
  const list = await page.evaluate(async () => {
    try { const s = await firebase.database().ref("credentials").get(); return "READ:" + (s.exists() ? "exists" : "empty"); }
    catch (e) { return (e && (e.code || e.message)) || "DENIED"; }
  });
  expect(list, "/credentials must not be listable").not.toMatch(/^READ:/);

  // Write a well-formed credential entry → ALLOWED.
  expect(await tryWrite(page, path, {
    nameHash: goodHash, session: "ABC-DEF", sessionLabel: "Test session",
    at: Date.now(), retentionUntil: Date.now() + 365 * 86400 * 1000
  })).toBe("ALLOWED");

  // Reading that exact id back is ALLOWED (rule .read: true on $id).
  const readBack = await page.evaluate(async (p) => {
    try { const s = await firebase.database().ref(p).get(); return s.val(); }
    catch (e) { return "DENIED:" + (e && (e.code || e.message)); }
  }, path);
  expect(readBack && readBack.nameHash, "by-id read must return the stored entry").toBe(goodHash);

  // Overwriting is DENIED (write-once).
  const over = await tryWrite(page, path, {
    nameHash: "b".repeat(64), session: "ABC-DEF", at: Date.now()
  });
  expect(over).not.toBe("ALLOWED");

  // Client-initiated delete is DENIED (withdrawal is admin-only via console).
  const del = await tryWrite(page, path, null);
  expect(del).not.toBe("ALLOWED");

  // A bad payload (bad nameHash format) at a fresh id is DENIED.
  const bad = await tryWrite(page, "credentials/CNM-BADHX-PAYL2", {
    nameHash: "not-hex", session: "ABC-DEF", at: Date.now()
  });
  expect(bad).not.toBe("ALLOWED");

  // A bad key format (not CNM-XXXXX-XXXXX) is DENIED.
  const badKey = await tryWrite(page, "credentials/not-a-cnm-id", {
    nameHash: goodHash, session: "ABC-DEF", at: Date.now()
  });
  expect(badKey).not.toBe("ALLOWED");
});

test("rules: a write to a denied path is rejected (rules ARE enforced)", async ({ page }) => {
  await page.goto("/");
  // Wait for the app to finish anonymous sign-in so a write is even attempted.
  await page.waitForFunction(() => {
    try {
      return !!(window.firebase && firebase.apps && firebase.apps.length &&
                firebase.auth && firebase.auth().currentUser);
    } catch (_) { return false; }
  }, { timeout: 20_000 });

  // The root is `.read:false / .write:false`; a write to an unmatched
  // top-level key MUST be denied. If this resolves "ALLOWED", either the
  // emulator is running rule-less or a rule was opened to `true`.
  const result = await page.evaluate(async () => {
    try {
      await firebase.database().ref("/__attack_probe").set({ x: Date.now() });
      return "ALLOWED";
    } catch (e) {
      return (e && (e.code || e.message)) || "DENIED";
    }
  });
  expect(result).not.toBe("ALLOWED");
  expect(String(result)).toMatch(/PERMISSION_DENIED|permission_denied|denied/i);
});

test("rules: closing a session is creator/proof-bound — a student who knows the code cannot end it", async ({ page, browser }) => {
  // Before this rule, ANY authenticated user could write the (write-once,
  // unrecoverable) closed marker for any session whose code they knew — i.e.
  // any student could end the whole session for everyone. The rule now
  // requires the writer to be the session's creator (creatorUid == auth.uid)
  // or to hold a fresh admin password-proof at adminSecrets/<code>/proof/<uid>.
  await page.goto("/");
  const uidA = await waitForUid(page);
  const REAL_HASH = "b".repeat(64);

  // --- scenario 1: creator closes; a student cannot -----------------------
  const code = "close-" + Date.now().toString(36) + Math.floor(Math.random() * 1e4);
  expect(await tryWrite(page, `sessions/${code}/creatorUid`, uidA)).toBe("ALLOWED");
  expect(await tryWrite(page, `sessions/${code}/adminPasswordHash`, "a".repeat(64))).toBe("ALLOWED");
  expect(await tryWrite(page, `adminSecrets/${code}/hash`, REAL_HASH)).toBe("ALLOWED");

  // Student B (distinct anonymous uid) knows the code but is neither creator
  // nor proof-holder — the close write must be denied.
  const ctxB = await browser.newContext();
  const tabB = await ctxB.newPage();
  await useEmulator(tabB);
  await tabB.goto("/");
  const uidB = await waitForUid(tabB);
  expect(uidB).not.toBe(uidA);
  const grief = await tryWrite(tabB, `sessions/${code}/closed`, { by: "Student B", at: Date.now() });
  expect(grief, "a non-creator/non-proof-holder must not close the session").not.toBe("ALLOWED");
  expect(String(grief)).toMatch(/permission_denied|denied/i);

  // The creator CAN close it…
  expect(await tryWrite(page, `sessions/${code}/closed`, { by: "Facilitator", at: Date.now() })).toBe("ALLOWED");
  // …and the marker stays write-once even for the creator.
  const again = await tryWrite(page, `sessions/${code}/closed`, { by: "Facilitator", at: Date.now() });
  expect(again).not.toBe("ALLOWED");

  // --- scenario 2: a different-browser facilitator closes via password proof
  const code2 = "close2-" + Date.now().toString(36) + Math.floor(Math.random() * 1e4);
  expect(await tryWrite(page, `sessions/${code2}/creatorUid`, uidA)).toBe("ALLOWED");
  expect(await tryWrite(page, `sessions/${code2}/adminPasswordHash`, "a".repeat(64))).toBe("ALLOWED");
  expect(await tryWrite(page, `adminSecrets/${code2}/hash`, REAL_HASH)).toBe("ALLOWED");

  // B still cannot close code2 (no proof yet)…
  const grief2 = await tryWrite(tabB, `sessions/${code2}/closed`, { by: "B", at: Date.now() });
  expect(grief2).not.toBe("ALLOWED");
  // …but after a successful password proof-write (FINDING-07 scheme: the
  // candidate must equal the stored hash, verified server-side), B is a
  // legitimate facilitator on another browser and CAN close.
  expect(await tryWrite(tabB, `adminSecrets/${code2}/proof/${uidB}`, REAL_HASH)).toBe("ALLOWED");
  expect(await tryWrite(tabB, `sessions/${code2}/closed`, { by: "Co-facilitator", at: Date.now() })).toBe("ALLOWED");
  await ctxB.close();
});

test("rules: admin-write nodes + pool/room are creator/proof-bound (Phase 4a)", async ({ page, browser }) => {
  // Before this, any authed user who knew the code could write admin-gated
  // nodes (started, roomCount, summary) and assign ANY participant's room —
  // fine under a supervised classroom, grief-able once self-serve. They are now
  // bound to the session's creator (creatorUid == auth.uid) or a fresh
  // password-proof, and pool/$clientId/room is restricted to the client itself
  // (clientMapping ownership) OR an admin.
  await page.goto("/");
  const uidA = await waitForUid(page);
  const REAL_HASH = "c".repeat(64);
  const code = "adm-" + Date.now().toString(36) + Math.floor(Math.random() * 1e4);

  // Creator A establishes the session.
  expect(await tryWrite(page, `sessions/${code}/creatorUid`, uidA)).toBe("ALLOWED");
  expect(await tryWrite(page, `sessions/${code}/adminPasswordHash`, "a".repeat(64))).toBe("ALLOWED");
  expect(await tryWrite(page, `adminSecrets/${code}/hash`, REAL_HASH)).toBe("ALLOWED");

  // Student B — distinct uid, knows the code, neither creator nor proof-holder.
  const ctxB = await browser.newContext();
  const tabB = await ctxB.newPage();
  await useEmulator(tabB);
  await tabB.goto("/");
  const uidB = await waitForUid(tabB);
  expect(uidB).not.toBe(uidA);

  // B cannot perform admin writes…
  expect(String(await tryWrite(tabB, `sessions/${code}/started`, true))).toMatch(/denied/i);
  expect(String(await tryWrite(tabB, `sessions/${code}/roomCount`, 3))).toMatch(/denied/i);
  expect(String(await tryWrite(tabB, `sessions/${code}/summary`, { at: Date.now() }))).toMatch(/denied/i);
  // …incl. advancing a room's stage (now identity-bound; setRoomStage was
  // changed from a transaction to a set so the server evaluates the rule).
  expect(String(await tryWrite(tabB, `sessions/${code}/rooms/r1/stage`, 2))).toMatch(/denied/i);
  // A "victim" participant owned by A (clientMapping = uidA) with a full pool
  // entry, so a room reassignment is decided by the room .write rule (not the
  // pool-entry .validate, which requires name/university/…).
  const entry = (name) => ({ name, university: "U", year: 2, english: "B2", at: Date.now() });
  // Binding first, then the row, as the join does (a pool row is writable
  // only under its writer's mapping: tests/pool-mapping-bound.test.js).
  expect(await tryWrite(page, `sessions/${code}/clientMapping/cidV`, uidA)).toBe("ALLOWED");
  expect(await tryWrite(page, `sessions/${code}/pool/cidV`, entry("Victim"))).toBe("ALLOWED");

  // B (non-owner, non-admin) cannot reassign the victim's room…
  expect(String(await tryWrite(tabB, `sessions/${code}/pool/cidV/room`, "Room 9"))).toMatch(/denied/i);
  // …but the creator can (admin-assign path), and can do the other admin writes.
  expect(await tryWrite(page, `sessions/${code}/pool/cidV/room`, "Room 1")).toBe("ALLOWED");
  /* roomCount BEFORE started, and this ordering is load-bearing: its .write
     alone among these nodes also requires `started != true` (and no `closed`),
     so once the session has started even the creator is legitimately denied.
     Until now roomCount was DENIED for B and never once ALLOWED for anyone
     anywhere in the suite, so B's denial could not be told apart from the node
     being unwritable — the same shape as the open-relay defect, on an admin
     node. This is that missing positive control. */
  expect(await tryWrite(page, `sessions/${code}/roomCount`, 3),
    "the creator must be able to set roomCount before the session starts")
    .toBe("ALLOWED");
  expect(await tryWrite(page, `sessions/${code}/started`, true)).toBe("ALLOWED");
  /* …and after `started`, roomCount closes for the creator too — not an identity
     denial, a lifecycle one; asserting it keeps the two reasons distinguishable.
     The SAME value 3 as the allowed write above, so `started` is the only thing
     that changed. A different number would leave a payload-sensitive rule able
     to produce this denial without the lifecycle clause existing at all. */
  expect(await tryWrite(page, `sessions/${code}/roomCount`, 3),
    "roomCount is frozen once the session has started").not.toBe("ALLOWED");
  expect(await tryWrite(page, `sessions/${code}/rooms/r1/stage`, 2)).toBe("ALLOWED");

  // B CAN self-assign its OWN room (owns cidB via clientMapping).
  // Binding first, then the row, as the join does (tests/pool-mapping-bound.test.js).
  expect(await tryWrite(tabB, `sessions/${code}/clientMapping/cidB`, uidB)).toBe("ALLOWED");
  expect(await tryWrite(tabB, `sessions/${code}/pool/cidB`, entry("Bee"))).toBe("ALLOWED");
  expect(await tryWrite(tabB, `sessions/${code}/pool/cidB/room`, "Room 3")).toBe("ALLOWED");

  // After a valid password proof-write, B is a legitimate facilitator and CAN
  // do admin writes — incl. reassigning the victim's room (proof path).
  expect(await tryWrite(tabB, `adminSecrets/${code}/proof/${uidB}`, REAL_HASH)).toBe("ALLOWED");
  expect(await tryWrite(tabB, `sessions/${code}/summary`, { at: Date.now() })).toBe("ALLOWED");
  expect(await tryWrite(tabB, `sessions/${code}/pool/cidV/room`, "Room 2")).toBe("ALLOWED");
  expect(await tryWrite(tabB, `sessions/${code}/rooms/r1/stage`, 3)).toBe("ALLOWED");

  await ctxB.close();
});

// Phase 4c — session-creation soft-launch gate (facilitatorGate). Admin-only
// node (.write:false): seeded via the emulator's owner REST token, which
// bypasses rules. Default (absent/enforce!=true) → creation open (current
// behaviour); enforce==true → only allow/<uid>==true may create.
const EMU_DB_REST = "http://127.0.0.1:9000";
const EMU_NS = "canamed-sim-default-rtdb";
async function adminPut(pathNoJson, value) {
  const res = await fetch(`${EMU_DB_REST}/${pathNoJson}.json?ns=${EMU_NS}`, {
    method: "PUT",
    headers: { "Authorization": "Bearer owner", "Content-Type": "application/json" },
    body: JSON.stringify(value)
  });
  if (!res.ok) throw new Error(`admin PUT ${pathNoJson} -> ${res.status}`);
}

test("rules: facilitatorGate — every session-establishment write is gated when enforced (Phase 4c)", async ({ page, browser }) => {
  // A 64-hex string is a valid adminPasswordHash / adminSecrets hash, so a
  // denial here is unambiguously the .write gate, not a .validate failure.
  const HEX = "a".repeat(64), HEX2 = "b".repeat(64);
  await page.goto("/");
  const uidA = await waitForUid(page);
  const ts = Date.now().toString(36);
  const org = "fgorg" + ts; // org tree must gate the same establishment writes

  // 1) Default (no facilitatorGate) — any authed user can begin a session: both
  //    the `created` marker AND the load-bearing `creatorUid` write are open,
  //    in the legacy sessions/ tree AND the orgs/ tree.
  expect(await tryWrite(page, `sessions/fgA-${ts}/created`, { by: "A", at: Date.now() })).toBe("ALLOWED");
  expect(await tryWrite(page, `sessions/fgAc-${ts}/creatorUid`, uidA)).toBe("ALLOWED");
  expect(await tryWrite(page, `orgs/${org}/sessions/fgOA-${ts}/creatorUid`, uidA)).toBe("ALLOWED");

  let ctxB;
  try {
    // 2) Enforce, allowlisting ONLY uidA (admin/console-only node → owner REST).
    await adminPut("facilitatorGate", { enforce: true, allow: { [uidA]: true } });

    // Allowlisted uidA still creates — every establishment write is allowed,
    // including the recovery code (itself a first-write bootstrap field).
    expect(await tryWrite(page, `sessions/fgA2-${ts}/created`, { by: "A", at: Date.now() })).toBe("ALLOWED");
    expect(await tryWrite(page, `sessions/fgA2c-${ts}/creatorUid`, uidA)).toBe("ALLOWED");
    expect(await tryWrite(page, `recovery/sessions/fgA2r-${ts}`, { code: "estrecover12345" })).toBe("ALLOWED");

    // Establish a full session as the allowlisted admin so step 4 can prove its
    // recovery/reset chain still works under enforcement.
    const est = `est-${ts}`, estRC = "estreset-code-99";
    expect(await tryWrite(page, `recovery/sessions/${est}`, { code: estRC })).toBe("ALLOWED");
    expect(await tryWrite(page, `sessions/${est}/creatorUid`, uidA)).toBe("ALLOWED");
    expect(await tryWrite(page, `sessions/${est}/adminPasswordHash`, HEX)).toBe("ALLOWED");

    // 3) A different, non-allowlisted uid B cannot begin a session by ANY path.
    //    Gating only `created` was bypassable (CodeRabbit): B could instead write
    //    creatorUid (ownership admin path) or adminPasswordHash + the real
    //    adminSecrets hash (password-proof admin path) and operate the session
    //    without ever writing `created`. All of these must now be denied.
    ctxB = await browser.newContext();
    const tabB = await ctxB.newPage();
    await useEmulator(tabB);
    await tabB.goto("/");
    const uidB = await waitForUid(tabB);
    expect(uidB).not.toBe(uidA);
    for (const [path, value] of [
      [`sessions/fgB-${ts}/created`, { by: "B", at: Date.now() }],
      [`sessions/fgBc-${ts}/creatorUid`, uidB],
      [`sessions/fgBh-${ts}/adminPasswordHash`, HEX],
      [`adminSecrets/fgBs-${ts}/hash`, HEX2],
      // …and every mirror in the orgs/ tree (CodeRabbit: org parity).
      [`orgs/${org}/sessions/fgOB-${ts}/created`, { by: "B", at: Date.now() }],
      [`orgs/${org}/sessions/fgOBc-${ts}/creatorUid`, uidB],
      [`orgs/${org}/sessions/fgOBh-${ts}/adminPasswordHash`, HEX],
      [`adminSecrets/orgs/${org}/fgOBs-${ts}/hash`, HEX2],
      // …including the recovery-code bootstrap (the reset flag's entry point):
      // seeding it on a fresh, hashless session was the recovery bypass.
      [`recovery/sessions/fgBr-${ts}`, { code: "attacker-code-01" }],
      [`recovery/orgs/${org}/sessions/fgOBr-${ts}`, { code: "attacker-code-02" }],
    ]) {
      expect(String(await tryWrite(tabB, path, value)), `uidB must be denied ${path}`).toMatch(/denied/i);
    }

    // 4) The recovery BRANCHES stay open for an ALREADY-established session, so
    //    gating the recovery-code bootstrap does not break legitimate password
    //    recovery under enforcement. uidA resets `est` (established in step 2):
    //    the reset flag with the known code, then overwrite the hash via the
    //    (ungated) recovery branch — both must succeed.
    const now = Date.now();
    /* The flag lives where no client can read it, under the writer's own uid
       (reset-flag-unreadable.spec.js); it used to be sessions/<est>/_superadminReset. */
    expect(await tryWrite(page, `adminSecrets/${est}/reset/${uidA}`,
      { requestedAt: now, code: estRC })).toBe("ALLOWED");
    expect(await tryWrite(page, `sessions/${est}/adminPasswordHash`, HEX2)).toBe("ALLOWED");
  } finally {
    // ALWAYS clear the gate so later tests' session creation isn't blocked.
    await adminPut("facilitatorGate", null);
    if (ctxB) await ctxB.close();
  }
});

test("rules: Phase 4d moderation — report write-own/once; tombstone moderator-gated", async ({ page }) => {
  await page.goto("/");
  const uidA = await waitForUid(page);
  const ts = Date.now().toString(36);
  const sid = `sc-${ts}`, sid2 = `sc2-${ts}`;

  // A report may only target an EXISTING shared scenario — publish two first
  // (uidA is the owner). This also bounds the moderation queue: reports for
  // fabricated share ids are rejected (see the nonexistent-target case below).
  const scenario = { ownerUid: uidA, scenarioId: "s1", meta: { name: "T", updatedAt: Date.now() }, bodyJson: "{}" };
  expect(await tryWrite(page, `sharedScenarios/${sid}`, scenario)).toBe("ALLOWED");
  expect(await tryWrite(page, `sharedScenarios/${sid2}`, scenario)).toBe("ALLOWED");

  // A user can file ONE report on that scenario, under their own uid.
  expect(await tryWrite(page, `reports/scenarios/${sid}/${uidA}`, { at: Date.now(), reason: "spam" })).toBe("ALLOWED");
  // …cannot overwrite their own report (write-once — no silent edit/retract).
  expect(String(await tryWrite(page, `reports/scenarios/${sid}/${uidA}`, { at: Date.now(), reason: "changed" }))).toMatch(/denied/i);
  // …cannot file under ANOTHER uid (write-own) — this also covers a peer trying to
  // spoof/overwrite someone else's report slot.
  expect(String(await tryWrite(page, `reports/scenarios/${sid}/not-my-uid`, { at: Date.now() }))).toMatch(/denied/i);
  // …cannot include unknown keys, even on a valid target+uid ($other sentinel).
  expect(String(await tryWrite(page, `reports/scenarios/${sid2}/${uidA}`, { at: Date.now(), evil: 1 }))).toMatch(/denied/i);
  // …and cannot report a NONEXISTENT scenario (no unbounded queue/storage pollution
  // via fabricated share ids).
  expect(String(await tryWrite(page, `reports/scenarios/nope-${ts}/${uidA}`, { at: Date.now() }))).toMatch(/denied/i);

  // Tombstone: a non-moderator cannot mark a scenario removed.
  expect(String(await tryWrite(page, `moderation/removed/${sid}`, true))).toMatch(/denied/i);

  // Promote uidA to moderator (admin-only node → owner REST bypasses rules); now
  // uidA CAN tombstone. Always demote in finally so later tests are unaffected.
  try {
    await adminPut(`moderators/${uidA}`, true);
    expect(await tryWrite(page, `moderation/removed/${sid}`, true)).toBe("ALLOWED");
    // …and the tombstone is READABLE by any authed client — that is the whole
    // point of moderation/removed (the picker reads it to filter removed scenarios).
    const readBack = await page.evaluate(async (p) => {
      try { const s = await firebase.database().ref(p).get(); return s.val(); }
      catch (e) { return "DENIED:" + ((e && (e.code || e.message)) || e); }
    }, `moderation/removed/${sid}`);
    expect(readBack).toBe(true);
  } finally {
    await adminPut(`moderators/${uidA}`, null);
  }
});

/* Attempt a read through the REAL rules; resolves the value or the
   PERMISSION_DENIED code/message. */
function tryRead(page, path) {
  return page.evaluate(async (p) => {
    try {
      const snap = await firebase.database().ref(p).once("value");
      return { ok: true, val: snap.val() };
    } catch (e) {
      return { ok: false, err: (e && (e.code || e.message)) || "DENIED" };
    }
  }, path);
}

test("rules: roomChat is room-private — a session member in another room cannot read it (gap 3)", async ({ page, browser }) => {
  const code = "chat-" + Date.now().toString(36) + Math.floor(Math.random() * 1e4);
  const turn = { role: "user", content: "my private question to the patient", at: Date.now() };

  // ---- A: member of the session AND of Room 1 ----
  await page.goto("/");
  const uidA = await waitForUid(page);
  expect(await tryWrite(page, `sessions/${code}/members/${uidA}`, { at: Date.now() })).toBe("ALLOWED");
  const cidA = await claimRoom(page, `sessions/${code}`, "Room 1", uidA);
  expect(await tryWrite(page, `roomChat/${code}/Room 1/t1`, turn)).toBe("ALLOWED");

  // A can read its OWN room's chat back.
  const own = await tryRead(page, `roomChat/${code}/Room 1`);
  expect(own.ok, "a room member must be able to read their own room's chat").toBe(true);
  expect(own.val.t1.content).toBe(turn.content);

  // ---- B: member of the SAME SESSION, but of Room 2 ----
  // A fresh, isolated context — NOT ctx.newPage() — so B signs in as a
  // DISTINCT anonymous user. useEmulator() must run BEFORE goto().
  const ctx = await browser.newContext();
  const pageB = await ctx.newPage();
  await useEmulator(pageB);
  await pageB.goto("/");
  const uidB = await waitForUid(pageB);
  expect(uidB).not.toBe(uidA);
  expect(await tryWrite(pageB, `sessions/${code}/members/${uidB}`, { at: Date.now() })).toBe("ALLOWED");
  await claimRoom(pageB, `sessions/${code}`, "Room 2", uidB);

  // THE FIX: B is a fully-fledged session member, and the session-wide .read
  // still cascades over the session subtree — but roomChat lives OUTSIDE it,
  // so B cannot read Room 1's conversation.
  const peek = await tryRead(pageB, `roomChat/${code}/Room 1`);
  expect(peek.ok, "a member of another room must NOT be able to read this chat").toBe(false);
  expect(String(peek.err)).toMatch(/permission_denied|denied/i);
  // Nor a single turn, nor the whole session's chat collection.
  expect((await tryRead(pageB, `roomChat/${code}/Room 1/t1`)).ok).toBe(false);
  expect((await tryRead(pageB, `roomChat/${code}`)).ok).toBe(false);

  // B CAN still write+read its own room's chat — the tree is not simply closed.
  expect(await tryWrite(pageB, `roomChat/${code}/Room 2/t1`,
    { role: "user", content: "B's own question", at: Date.now() })).toBe("ALLOWED");
  expect((await tryRead(pageB, `roomChat/${code}/Room 2`)).ok).toBe(true);

  // And B cannot write into Room 1's chat either (write gating unchanged).
  expect(await tryWrite(pageB, `roomChat/${code}/Room 1/t2`,
    { role: "user", content: "injected", at: Date.now() })).not.toBe("ALLOWED");

  // CONTRAST — this is why the chat had to MOVE rather than get a deeper rule:
  // the session-wide .read genuinely does reach every room's structured data,
  // and no rule at a deeper path can revoke it.
  expect(await tryWrite(page, `sessions/${code}/rooms/Room 1/moduleA/hypotheses/h1`,
    { text: "dx X", by: "S", cid: cidA, at: Date.now() })).toBe("ALLOWED");
  const cascade = await tryRead(pageB, `sessions/${code}/rooms/Room 1/moduleA/hypotheses`);
  expect(cascade.ok, "the session read-cascade is real — hence the move").toBe(true);

  await ctx.close();
});

test("rules: a roomChat turn may name its addressee — a valid character id is ALLOWED, a malformed one DENIED, none still ALLOWED (switchboard)", async ({ page }) => {
  // The switchboard tags each turn with the character it was addressed to, so
  // a teammate's client can route it to the right thread. The field is
  // OPTIONAL (every pre-switchboard turn lacks it) and, when present, an
  // authored slug. Every denial below is paired with an ALLOW of the same
  // shape minus the offending field, by the SAME identity — otherwise a
  // denial could just mean the node is unwritable (CLAUDE.md, 2026-08-06).
  const code = "swb-" + Date.now().toString(36) + Math.floor(Math.random() * 1e4);
  await page.goto("/");
  const uid = await waitForUid(page);
  expect(await tryWrite(page, `sessions/${code}/members/${uid}`, { at: Date.now() })).toBe("ALLOWED");
  await claimRoom(page, `sessions/${code}`, "Room 1", uid);
  const base = `roomChat/${code}/Room 1`;
  const turn = (extra) => Object.assign({ role: "user", content: "to whom it may concern", at: Date.now() }, extra || {});

  expect(await tryWrite(page, `${base}/t1`, turn({ character: "mother" })), "a slug id").toBe("ALLOWED");
  expect(await tryWrite(page, `${base}/t2`, turn({ character: "patient_2-b" })), "digits, _ and - are fine").toBe("ALLOWED");
  expect(await tryWrite(page, `${base}/t3`, turn()), "no field at all — the pre-switchboard shape").toBe("ALLOWED");

  expect(await tryWrite(page, `${base}/t4`, turn({ character: "Mayumi's Mother" })), "a display name is not an id").not.toBe("ALLOWED");
  expect(await tryWrite(page, `${base}/t5`, turn({ character: "MOTHER" })), "upper case").not.toBe("ALLOWED");
  expect(await tryWrite(page, `${base}/t6`, turn({ character: "" })), "empty").not.toBe("ALLOWED");
  expect(await tryWrite(page, `${base}/t7`, turn({ character: "x".repeat(41) })), "over 40").not.toBe("ALLOWED");
  expect(await tryWrite(page, `${base}/t8`, turn({ character: 7 })), "not a string").not.toBe("ALLOWED");

  // Positive control for the denials: the identical turn without the field.
  expect(await tryWrite(page, `${base}/t9`, turn())).toBe("ALLOWED");
  // And the stored shape is what the client will read back.
  const back = await dbReadAsOwner(`${base}/t1`);
  expect(back && back.character).toBe("mother");

  // ── per-slot (2026-09-07): `slot` is optional too, and bounded like
  //    sections/$slot — 1..9. Same allow/deny pairing.
  expect(await tryWrite(page, `${base}/s1`, turn({ slot: 1 })), "slot 1").toBe("ALLOWED");
  expect(await tryWrite(page, `${base}/s2`, turn({ slot: 9, character: "mother" })), "slot 9 with a character").toBe("ALLOWED");
  expect(await tryWrite(page, `${base}/s3`, turn({ slot: 0 })), "slot 0").not.toBe("ALLOWED");
  expect(await tryWrite(page, `${base}/s4`, turn({ slot: 10 })), "slot 10").not.toBe("ALLOWED");
  expect(await tryWrite(page, `${base}/s5`, turn({ slot: "2" })), "a string is not a slot").not.toBe("ALLOWED");
  expect(await tryWrite(page, `${base}/s6`, turn()), "positive control").toBe("ALLOWED");
  const s2 = await dbReadAsOwner(`${base}/s2`);
  expect(s2 && s2.slot).toBe(9);
});

test("rules: certIds/$id — random cert-id map is owner write-once + owner-read, PEER-DENIED, admin-lists, closed-blocked", async ({ page, browser }) => {
  // The published certificate id is now crypto-random and persisted here (was a
  // deterministic hash any classmate could recompute from the pool keys). This
  // proves the new node's guarantees against the REAL rules.
  const code = "cert-" + Date.now().toString(36) + Math.floor(Math.random() * 1e4);
  const cidA = "cA_" + Math.floor(Math.random() * 1e9);
  const cidB = "cB_" + Math.floor(Math.random() * 1e9);
  const cidD = "cD_" + Math.floor(Math.random() * 1e9);   // spare (owned, unwritten) for the closed check
  const idA = "CNM-2ABCD-3EFGH";      // well-formed Crockford ids (no I/L/O/U)
  const idA2 = "CNM-9WXYZ-9WXYZ";
  const idB = "CNM-5MNPQ-6RSTV";
  const certA = `certIds/${code}/${cidA}`;

  // ---- Owner A: bind clientMapping, then write the cert id (owner write-once) ----
  await page.goto("/");
  const uidA = await waitForUid(page);
  expect(await tryWrite(page, `sessions/${code}/clientMapping/${cidA}`, uidA)).toBe("ALLOWED");
  expect(await tryWrite(page, certA, idA)).toBe("ALLOWED");

  // Write-once: A cannot overwrite its own published id.
  const rewrite = await tryWrite(page, certA, idA2);
  expect(rewrite, "cert ids are write-once").not.toBe("ALLOWED");
  expect(String(rewrite)).toMatch(/permission_denied|denied/i);

  // .validate: a spare cid A owns still rejects a malformed (non-CNM) id.
  expect(await tryWrite(page, `sessions/${code}/clientMapping/${cidD}`, uidA)).toBe("ALLOWED");
  const badShape = await tryWrite(page, `certIds/${code}/${cidD}`, "not-a-cnm-id");
  expect(badShape, "malformed id rejected by .validate").not.toBe("ALLOWED");

  // Owner reads its OWN id back.
  const own = await tryRead(page, certA);
  expect(own.ok).toBe(true);
  expect(own.val).toBe(idA);

  // ---- Peer B: fresh context = distinct anon uid ----
  const ctxB = await browser.newContext();
  const tabB = await ctxB.newPage();
  await useEmulator(tabB);
  await tabB.goto("/");
  const uidB = await waitForUid(tabB);
  expect(uidB).not.toBe(uidA);

  // B CANNOT read A's cert id (child .read is owner-only; parent .read is admin-only).
  const peerRead = await tryRead(tabB, certA);
  expect(peerRead.ok, "a classmate must not read a peer's published cert id").toBe(false);

  // B CANNOT write into A's cert slot (clientMapping ownership).
  const peerWrite = await tryWrite(tabB, certA, idA2);
  expect(peerWrite, "a classmate must not write a peer's cert slot").not.toBe("ALLOWED");
  expect(String(peerWrite)).toMatch(/permission_denied|denied/i);

  // B CAN write its OWN slot (owns cidB) — proves the rule isn't a blanket deny.
  expect(await tryWrite(tabB, `sessions/${code}/clientMapping/${cidB}`, uidB)).toBe("ALLOWED");
  expect(await tryWrite(tabB, `certIds/${code}/${cidB}`, idB)).toBe("ALLOWED");
  await ctxB.close();

  // ---- Admin (creator) can LIST the whole map (parent .read), for the export.
  //      Seed creatorUid via the emulator owner token, then A reads the map. ----
  await adminPut(`sessions/${code}/creatorUid`, uidA);
  const map = await tryRead(page, `certIds/${code}`);
  expect(map.ok, "the facilitator (creator) can list all published ids for the export").toBe(true);
  expect(map.val && map.val[cidA]).toBe(idA);
  expect(map.val && map.val[cidB]).toBe(idB);

  // ---- Closed session blocks new writes. Force the closed marker via the owner
  //      token, then A's first write for the spare (owned) cidD is denied. ----
  await adminPut(`sessions/${code}/closed`, { at: Date.now() });
  const closedWrite = await tryWrite(page, `certIds/${code}/${cidD}`, "CNM-7WXYZ-8ABCD");
  expect(closedWrite, "no cert ids can be minted after the session is closed").not.toBe("ALLOWED");
  expect(String(closedWrite)).toMatch(/permission_denied|denied/i);
});

test("rules: sessions/$id/modules — per-session module narrowing is write-once, readable, validated (M2)", async ({ page }) => {
  // The facilitator's module selection is fixed at create (mirrors scenarioId).
  // NB sessions/$sessionId has NO $other catch-all, so an undeclared key would be
  // DENIED — this test is what proves the field is actually declared in BOTH trees.
  await page.goto("/");
  const uid = await waitForUid(page);
  const rnd = () => Date.now().toString(36) + Math.floor(Math.random() * 1e4);
  const code = "mods-" + rnd();
  /* The narrowing is the session CREATOR's to write, and nobody else's
     (2026-10-08), so each session below is claimed first.
     session-config-creator-bound.spec.js holds the denials. */
  const claim = (base) => tryWrite(page, base + "/creatorUid", uid);
  expect(await claim(`sessions/${code}`)).toBe("ALLOWED");

  // A valid CSV of module ids is accepted exactly once.
  expect(await tryWrite(page, `sessions/${code}/modules`, "A")).toBe("ALLOWED");
  const again = await tryWrite(page, `sessions/${code}/modules`, "B");
  expect(again, "write-once: a session's shape must not shift under participants")
    .not.toBe("ALLOWED");
  expect(String(again)).toMatch(/permission_denied|denied/i);

  // Participants must be able to READ it — it decides their stage flow.
  const back = await tryRead(page, `sessions/${code}/modules`);
  expect(back.ok).toBe(true);
  expect(back.val).toBe("A");

  // .validate rejects malformed selections.
  const code2 = "mods2-" + rnd();
  expect(await claim(`sessions/${code2}`)).toBe("ALLOWED");
  const bad = ["", "A,,B", "A,", ",A", "A B", "x".repeat(80), 7, ["A"], { A: true }];
  for (const v of bad) {
    const res = await tryWrite(page, `sessions/${code2}/modules`, v);
    expect(res, "malformed modules value must be rejected: " + JSON.stringify(v))
      .not.toBe("ALLOWED");
  }
  // …and a well-formed multi-module list IS accepted (the regex isn't over-tight).
  expect(await tryWrite(page, `sessions/${code2}/modules`, "A,B")).toBe("ALLOWED");

  // Org-tree parity — the org mirror must exist or org sessions fail closed.
  const orgBase = `orgs/org${Math.floor(Math.random() * 1e6)}/sessions/s${Math.floor(Math.random() * 1e6)}`;
  const orgPath = orgBase + "/modules";
  expect(await claim(orgBase)).toBe("ALLOWED");
  expect(await tryWrite(page, orgPath, "B")).toBe("ALLOWED");
  expect(await tryWrite(page, orgPath, "A"), "org tree must be write-once too")
    .not.toBe("ALLOWED");
});

test("rules: answers/moduleBranched accepts a composed branched deliverable (M4d)", async ({ page }) => {
  /* A branched case COMPOSED into a mixed session writes its final answer +
     in-card reasoning here instead of answers/moduleA, so it cannot pollute a
     concurrently-running Module A. The node is new in M4d — with no rule, RTDB
     would deny by default, so this is the proof it is actually declared. */
  await page.goto("/");
  const uid = await waitForUid(page);
  const code = "mbr-" + Date.now().toString(36) + Math.floor(Math.random() * 1e4);
  const base = `sessions/${code}/rooms/Room 1/answers/moduleBranched`;
  /* `cid` is the client id this user claims below (claimRoom's default): an
     answer is accepted only under an id its writer owns, so a made-up one
     would be refused for its author and prove nothing about the schema. */
  const good = { text: "Post-op sepsis; escalate to the outreach team.",
                 by: "Emu Student", cid: clientIdFor(uid), at: Date.now(), bulletKey: "finalDx" };

  /* HARDENED beyond the moduleA rule it was cloned from (CodeRabbit review):
     writes require ROOM MEMBERSHIP, and the entry schema is sealed with
     $other:false. Prove the gate BEFORE joining the room. */
  const beforeJoin = await tryWrite(page, `${base}/e0`, good);
  expect(beforeJoin, "a non-member must not write branched answers").not.toBe("ALLOWED");

  // Join the session + claim room membership, exactly as enterRoom/startRoom do.
  expect(await tryWrite(page, `sessions/${code}/members/${uid}`, { at: Date.now() }))
    .toBe("ALLOWED");
  await claimRoom(page, `sessions/${code}`, "Room 1", uid);

  expect(await tryWrite(page, `${base}/e1`, good)).toBe("ALLOWED");

  // Schema: empty text and >1000 chars fail…
  const empty = await tryWrite(page, `${base}/e2`, Object.assign({}, good, { text: "" }));
  expect(empty, "empty text must be rejected").not.toBe("ALLOWED");
  const long = await tryWrite(page, `${base}/e3`, Object.assign({}, good, { text: "x".repeat(1001) }));
  expect(long, "over-long text must be rejected").not.toBe("ALLOWED");
  // …and an UNDECLARED field is rejected outright ($other sentinel).
  const junk = await tryWrite(page, `${base}/e4`, Object.assign({}, good, { evil: "x" }));
  expect(junk, "an unknown entry field must be rejected").not.toBe("ALLOWED");
  // A missing required field is rejected too.
  const noAt = await tryWrite(page, `${base}/e5`,
    { text: "t", by: "B", cid: clientIdFor(uid) });
  expect(noAt, "a missing required field must be rejected").not.toBe("ALLOWED");

  // CROSS-ROOM: membership in Room 1 must not authorise writing into Room 2.
  const other = await tryWrite(page,
    `sessions/${code}/rooms/Room 2/answers/moduleBranched/e1`, good);
  expect(other, "cross-room branched answers must be denied").not.toBe("ALLOWED");

  // Readable back (the entry lists render from it) and clearable (null).
  const back = await tryRead(page, `${base}/e1`);
  expect(back.ok).toBe(true);
  expect(back.val && back.val.bulletKey).toBe("finalDx");
  expect(await tryWrite(page, `${base}/e1`, null)).toBe("ALLOWED");

  // Org-tree parity — same gate, same seal.
  const oslug = `o${Math.floor(Math.random() * 1e6)}`;
  const osid = `s${Math.floor(Math.random() * 1e6)}`;
  const orgBase = `orgs/${oslug}/sessions/${osid}/rooms/Room 1/answers/moduleBranched`;
  expect(await tryWrite(page, `${orgBase}/e1`, good),
    "org tree must gate on membership too").not.toBe("ALLOWED");
  await claimRoom(page, `orgs/${oslug}/sessions/${osid}`, "Room 1", uid);
  expect(await tryWrite(page, `${orgBase}/e1`, good)).toBe("ALLOWED");
  expect(await tryWrite(page, `${orgBase}/e2`, Object.assign({}, good, { evil: "x" })),
    "org tree must seal unknown fields too").not.toBe("ALLOWED");

  /* CLOSED session: a member may no longer contribute. Force the marker via the
     emulator owner token (the `closed` write is admin-gated) and re-try. */
  await adminPut(`sessions/${code}/closed`, { at: Date.now() });
  const afterClose = await tryWrite(page, `${base}/e9`, good);
  expect(afterClose, "no branched answers after the session closes").not.toBe("ALLOWED");
});

/* ── S2a — per-slot section nodes (section model) ───────────────────────────
 * A session is Welcome + N independently-picked sections + wrap-up, and two
 * sections of the SAME TYPE may run in one session — so room state can no
 * longer hang off `moduleA` / `moduleB`. These land INERT: the rules accept the
 * per-slot paths, nothing writes them yet (S2b moves the client).
 *
 * The blocks are CLONED from each tree's own moduleA/moduleB, so validation is
 * identical by construction rather than by careful re-typing. What these tests
 * pin is the plumbing around that: the slot guard, the $other sentinel, and
 * that two slots really are independent.
 */
test("rules: per-slot section state is accepted, and slots are independent", async ({ page }) => {
  await page.goto("/");
  const uid = await waitForUid(page);
  const code = "slots-" + Date.now().toString(36) + Math.floor(Math.random() * 1e4);
  const room = `sessions/${code}/rooms/Room 1`;
  /* Reading room state needs SESSION membership as well as room membership —
     the read cascade hangs off sessions/<code>/members. Claiming only
     uidMembers writes fine and then reads back undefined, which is the rules
     working, not a bug. */
  expect(await tryWrite(page, `sessions/${code}/members/${uid}`, { at: Date.now() }))
    .toBe("ALLOWED");
  const cid = await claimRoom(page, `sessions/${code}`, "Room 1", uid);

  // Two PBL sections in one session: slot 1 and slot 3 keep separate boards.
  expect(await tryWrite(page, `${room}/sections/1/revealed/history:0`,
    { by: "Ann", at: Date.now() })).toBe("ALLOWED");
  expect(await tryWrite(page, `${room}/sections/3/revealed/history:0`,
    { by: "Ann", at: Date.now() })).toBe("ALLOWED");
  // …and slot 1's reveal did not leak into slot 3's node.
  expect((await tryRead(page, `${room}/sections/3/revealed/history:0/by`)).val).toBe("Ann");

  // A roleplay slot carries its phase; a PBL slot its hypotheses.
  expect(await tryWrite(page, `${room}/sections/2/phase`, 3)).toBe("ALLOWED");
  expect(await tryWrite(page, `${room}/sections/1/hypotheses/h1`,
    { text: "Mechanical low-back pain", by: "Ann", cid, at: Date.now() })).toBe("ALLOWED");
});

test("rules: the slot key is bounded, and unknown children are rejected", async ({ page }) => {
  await page.goto("/");
  const uid = await waitForUid(page);
  const code = "slotguard-" + Date.now().toString(36) + Math.floor(Math.random() * 1e4);
  const room = `sessions/${code}/rooms/Room 1`;
  await claimRoom(page, `sessions/${code}`, "Room 1", uid);

  /* MAX_SECTION_SLOTS is 8 and stage 0 is Welcome, so 1..9 is the accepted
     range. A slot key outside it — or one that is not a slot at all — must not
     open an unvalidated corner of the room. */
  for (const bad of ["0", "10", "99", "moduleA", "../x", "a"]) {
    expect(await tryWrite(page, `${room}/sections/${bad}/phase`, 1)).not.toBe("ALLOWED");
  }
  // The $other sentinel: an unknown child of a slot is refused outright.
  expect(await tryWrite(page, `${room}/sections/1/somethingElse`, { x: 1 }))
    .not.toBe("ALLOWED");
});

test("rules: per-slot answers validate exactly like the module-scoped ones", async ({ page }) => {
  await page.goto("/");
  const uid = await waitForUid(page);
  const code = "slotans-" + Date.now().toString(36) + Math.floor(Math.random() * 1e4);
  const room = `sessions/${code}/rooms/Room 1`;
  /* The writer's own client id in every payload: with a made-up one the three
     refusals below would be refused for the author, not for the bounds. */
  const cid = await claimRoom(page, `sessions/${code}`, "Room 1", uid);

  const path = `${room}/answers/sections/2/plan`;
  expect(await tryWrite(page, path,
    { text: "Taper over 8 weeks", by: "Ann", cid, at: Date.now() })).toBe("ALLOWED");
  // Same bounds as answers/moduleA — cloned, so these must hold for free.
  expect(await tryWrite(page, path,
    { text: "", by: "Ann", cid, at: Date.now() })).not.toBe("ALLOWED");
  expect(await tryWrite(page, path,
    { text: "x".repeat(1001), by: "Ann", cid, at: Date.now() })).not.toBe("ALLOWED");
  expect(await tryWrite(page, `${room}/answers/sections/0/plan`,
    { text: "ok", by: "Ann", cid, at: Date.now() })).not.toBe("ALLOWED");
});

test("rules: the session's ordered section pick is write-once and bounded", async ({ page }) => {
  await page.goto("/");
  const uid = await waitForUid(page);
  const code = "secpick-" + Date.now().toString(36) + Math.floor(Math.random() * 1e4);
  const path = `sessions/${code}/sections`;
  /* Both sessions are claimed first, as createSession() does. The pick would be
     accepted on an unclaimed code too (it rides the create batch with the
     claim), but that branch has its own test in
     session-config-creator-bound.spec.js; here the writer is the creator. */
  expect(await tryWrite(page, `sessions/${code}/creatorUid`, uid)).toBe("ALLOWED");
  expect(await tryWrite(page, `sessions/${code}-b/creatorUid`, uid)).toBe("ALLOWED");

  /* S3a — an ordered CSV of section ids, modelled on M2's `modules`. Section
     ids are longer than module ids ("chronic-pain-pbl"), so the per-segment
     bound is 48 rather than 16. */
  expect(await tryWrite(page, path, "sore-throat-roleplay,chronic-pain-pbl"))
    .toBe("ALLOWED");
  /* Write-once: a session's shape must not shift under participants mid-flight.
     To change it, make another session. */
  expect(await tryWrite(page, path, "jaundice-pbl")).not.toBe("ALLOWED");

  const other = `sessions/${code}-b/sections`;
  expect(await tryWrite(page, other, "")).not.toBe("ALLOWED");
  expect(await tryWrite(page, other, "has space,x")).not.toBe("ALLOWED");
  expect(await tryWrite(page, other, "x".repeat(60))).not.toBe("ALLOWED");
  expect(await tryWrite(page, other, 42)).not.toBe("ALLOWED");
  // Two sections of the SAME type is the whole point — it must be accepted.
  expect(await tryWrite(page, other, "chronic-pain-pbl,jaundice-pbl")).toBe("ALLOWED");
});

/* ── S7 — sectionBodies: an AUTHORED section snapshotted per slot ───────────
 * The create form is losing its Scenario select, so a session must be able to
 * carry sections a facilitator authored, mixed freely with built-in ones.
 *
 * It cannot do that through the `sections` CSV: that validator is
 * `^[A-Za-z0-9_-]{1,48}(,...)*$` — no colons, 48 chars max — so the obvious
 * token `__ref:private:<uid>:<scenarioId>-pbl` is REJECTED at write time (a
 * Firebase uid alone is 28 chars). LOCAL-mode Playwright never exercises rules,
 * so that would have surfaced only in production, at session creation. Hence:
 * the CSV keeps legal placeholder tokens (`custom-1`) and the section's own
 * JSON is snapshotted here, per slot, at create time.
 *
 * Snapshotting (rather than resolving the author's live copy at join) is
 * deliberate and mirrors scenarioCustomJson: a session renders the version it
 * was created with, so a facilitator editing their scenario mid-workshop cannot
 * change what a running session shows. That was PR #221's fix for scenarios.
 */
test("rules: an authored section body can be snapshotted per slot, write-once", async ({ page }) => {
  await page.goto("/");
  const uid = await waitForUid(page);
  const code = "secbody-" + Date.now().toString(36) + Math.floor(Math.random() * 1e4);
  const body = JSON.stringify({ id: "my-case-pbl", modules: ["A"], name: { en: "My case" } });

  expect(await tryWrite(page, `sessions/${code}/members/${uid}`, { at: Date.now() }))
    .toBe("ALLOWED");
  // The pick and its bodies are the session creator's to write: claim it first.
  expect(await tryWrite(page, `sessions/${code}/creatorUid`, uid)).toBe("ALLOWED");
  // The CSV keeps LEGAL tokens; the bodies live alongside it.
  expect(await tryWrite(page, `sessions/${code}/sections`, "chronic-pain-pbl,custom-2"))
    .toBe("ALLOWED");
  expect(await tryWrite(page, `sessions/${code}/sectionBodies/2`, body)).toBe("ALLOWED");
  /* A body may only be written for a slot the PICK CLAIMS. Slot 1 is a built-in
     in this CSV, so a body there is an orphan blob and is refused — that is
     what bounds the storage surface (9 slots x 128 KB per fabricated code) to
     sessions where a matching pick was also written, and it catches the client
     bug of snapshotting a body the CSV never asked for. */
  expect(await tryWrite(page, `sessions/${code}/sectionBodies/1`, body),
    "slot 1 is a built-in in this pick — no body belongs there").not.toBe("ALLOWED");
  expect((await tryRead(page, `sessions/${code}/sectionBodies/2`)).val).toBe(body);

  // WRITE-ONCE: a session's content must not change after it is created.
  expect(await tryWrite(page, `sessions/${code}/sectionBodies/2`,
    JSON.stringify({ id: "swapped" })), "a body cannot be swapped later").not.toBe("ALLOWED");
});

test("rules: sectionBodies bounds the slot key and the payload size", async ({ page }) => {
  await page.goto("/");
  const uid = await waitForUid(page);
  const code = "secbodyguard-" + Date.now().toString(36) + Math.floor(Math.random() * 1e4);
  expect(await tryWrite(page, `sessions/${code}/members/${uid}`, { at: Date.now() }))
    .toBe("ALLOWED");
  /* Claimed first, so that every refusal below is the VALIDATOR's (slot key,
     size, missing pick) and not the creator gate's. */
  expect(await tryWrite(page, `sessions/${code}/creatorUid`, uid)).toBe("ALLOWED");
  /* With NO pick at all, no body is writable — the node cannot be used as free
     storage on a fabricated session code. */
  expect(await tryWrite(page, `sessions/${code}/sectionBodies/1`, "{}"),
    "no sections CSV ⇒ no bodies").not.toBe("ALLOWED");
  expect(await tryWrite(page, `sessions/${code}/sections`, "custom-1")).toBe("ALLOWED");

  // Slot key is a single digit 1-9 — same guard as the per-room section nodes,
  // so an unbounded key cannot be used as free storage.
  expect(await tryWrite(page, `sessions/${code}/sectionBodies/0`, "{}"))
    .not.toBe("ALLOWED");
  expect(await tryWrite(page, `sessions/${code}/sectionBodies/12`, "{}"))
    .not.toBe("ALLOWED");
  expect(await tryWrite(page, `sessions/${code}/sectionBodies/x`, "{}"))
    .not.toBe("ALLOWED");

  // A non-string (an object) is rejected: the body is stored serialised, like
  // scenarioCustomJson, so the rules can bound its SIZE.
  expect(await tryWrite(page, `sessions/${code}/sectionBodies/1`, { id: "obj" }))
    .not.toBe("ALLOWED");

  // 128 KB cap per SECTION — half of scenarioCustomJson's 256 KB, which covers
  // a whole two-module scenario. With up to 8 slots this bounds a session's
  // content at ~1 MB rather than 2 MB; free-tier quota abuse is the stated
  // threat model for this deployment.
  expect(await tryWrite(page, `sessions/${code}/sectionBodies/1`, "x".repeat(131073)))
    .not.toBe("ALLOWED");
  expect(await tryWrite(page, `sessions/${code}/sectionBodies/1`, "x".repeat(1000)))
    .toBe("ALLOWED");
});

/* ── answers/moduleA + moduleB — brought up to the moduleBranched contract ──
 * These were the weakest participant-writable nodes left: `.write` was only
 * `auth != null && !closed`, with NO room-membership gate and NO $other
 * sentinel — so any authenticated user who knew a session code could write or
 * overwrite an answer in ANY room, carrying undeclared fields. Every other
 * per-room participant node (hypotheses, scoring/awarded, votes/committed,
 * roomChat) was already membership-gated, so this was an outlier rather than
 * the house standard, and moduleBranched (M4d) had already shipped hardened.
 *
 * The rules are now CLONED from each tree's own moduleBranched block, so the
 * three modules and the two trees cannot drift. What this test pins is the
 * behaviour that clone is supposed to produce — including the two things the
 * branched test never exercised, because branched answers are written once by
 * the deliverable rather than edited: the `edits` append-log and the
 * child-only `text` overwrite that inline editing performs.
 */
for (const mod of ["moduleA", "moduleB"]) {
  test(`rules: answers/${mod} is room-gated and schema-sealed, and editing still works`, async ({ page }) => {
    await page.goto("/");
    const uid = await waitForUid(page);
    const code = "ans-" + Date.now().toString(36) + Math.floor(Math.random() * 1e4);
    const base = `sessions/${code}/rooms/Room 1/answers/${mod}`;
    /* The REAL client payload (addAnswer): by, cid, university, text, at, plus
       bulletKey for the structured form. If the seal rejected any of these the
       node would look hardened while silently breaking every session — which is
       the ordering trap this change had to avoid. */
    /* `cid` is the client id this user claims below (claimRoom's default): an
       answer is accepted only under an id its writer owns. */
    const good = { by: "Emu Student", cid: clientIdFor(uid), university: "Caen",
                   text: "Ascending cholangitis — start antibiotics now.",
                   at: Date.now(), bulletKey: "dx" };

    // Gate: a non-member cannot write, even knowing the code.
    expect(await tryWrite(page, `${base}/e0`, good),
      "a non-member must not write answers").not.toBe("ALLOWED");

    expect(await tryWrite(page, `sessions/${code}/members/${uid}`, { at: Date.now() }))
      .toBe("ALLOWED");
    await claimRoom(page, `sessions/${code}`, "Room 1", uid);

    // The full real payload is ACCEPTED — university and bulletKey included.
    expect(await tryWrite(page, `${base}/e1`, good),
      "the client's real payload must still be accepted").toBe("ALLOWED");

    // Seal: an undeclared field is refused.
    expect(await tryWrite(page, `${base}/e2`, Object.assign({}, good, { evil: "x" })),
      "an unknown entry field must be rejected").not.toBe("ALLOWED");
    // Schema still enforced.
    expect(await tryWrite(page, `${base}/e3`, Object.assign({}, good, { text: "" })),
      "empty text must be rejected").not.toBe("ALLOWED");
    expect(await tryWrite(page, `${base}/e4`, Object.assign({}, good, { text: "x".repeat(1001) })),
      "over-long text must be rejected").not.toBe("ALLOWED");

    /* THE EDIT PATH, which branched never exercised. editAnswer() appends the
       prior text to `edits` and then overwrites `text` ALONE — a child write,
       not a whole-entry write. A seal that only validated whole entries would
       pass the tests above and still break every inline edit in production. */
    expect(await tryWrite(page, `${base}/e1/edits/ed1`,
      { text: "Ascending cholangitis.", by: "Emu Student", at: Date.now() }),
      "the edits append-log must accept a prior-text record").toBe("ALLOWED");
    expect(await tryWrite(page, `${base}/e1/text`, "Ascending cholangitis — ERCP within 24h."),
      "an inline edit overwrites text alone and must still be allowed").toBe("ALLOWED");

    // CROSS-ROOM: membership in Room 1 must not authorise Room 2 — the hole.
    expect(await tryWrite(page, `sessions/${code}/rooms/Room 2/answers/${mod}/e1`, good),
      "cross-room answer tampering must be denied").not.toBe("ALLOWED");

    // Still readable (the answer lists render from it) and clearable.
    const back = await tryRead(page, `${base}/e1`);
    expect(back.ok).toBe(true);
    expect(back.val && back.val.bulletKey).toBe("dx");
    expect(await tryWrite(page, `${base}/e1`, null)).toBe("ALLOWED");

    // Org-tree parity — same gate, same seal.
    const oslug = `o${Math.floor(Math.random() * 1e6)}`;
    const osid = `s${Math.floor(Math.random() * 1e6)}`;
    const orgBase = `orgs/${oslug}/sessions/${osid}/rooms/Room 1/answers/${mod}`;
    expect(await tryWrite(page, `${orgBase}/e1`, good),
      "org tree must gate on membership too").not.toBe("ALLOWED");
    await claimRoom(page, `orgs/${oslug}/sessions/${osid}`, "Room 1", uid);
    expect(await tryWrite(page, `${orgBase}/e1`, good)).toBe("ALLOWED");
    expect(await tryWrite(page, `${orgBase}/e2`, Object.assign({}, good, { evil: "x" })),
      "org tree must seal unknown fields too").not.toBe("ALLOWED");

    // Closed session: no further contributions.
    await adminPut(`sessions/${code}/closed`, { at: Date.now() });
    expect(await tryWrite(page, `${base}/e9`, good),
      "no answers after the session closes").not.toBe("ALLOWED");
  });
}

/* ── answersDeleted — the sibling of the answers nodes ──────────────────────
 * Same family, same defect, found while hardening answers/moduleA+B. `.write`
 * was `auth != null && !closed && !data.exists()` — no room gate, no $other.
 *
 * The write-once clause does NOT bound this: `!data.exists()` is evaluated PER
 * $pushId, and push ids are client-generated, so it prevents overwriting an
 * existing record while permitting unlimited NEW ones. A non-member could
 * therefore inject fabricated "deleted answer" bodies into any room — and this
 * log feeds the research export, so the payload is exactly the kind of free
 * text a researcher would later read as participant-authored.
 *
 * `module` and the write-once clause are KEPT: this log is append-only by
 * design (a withdrawn point stays recoverable for analysis), which is a
 * property the answers nodes do not have.
 */
test("rules: answersDeleted is room-gated and sealed; write-once does not bound creation", async ({ page }) => {
  await page.goto("/");
  const uid = await waitForUid(page);
  const code = "adel-" + Date.now().toString(36) + Math.floor(Math.random() * 1e4);
  const base = `sessions/${code}/rooms/Room 1/answersDeleted`;
  /* The REAL deleteAnswer() payload. */
  const good = { text: "Withdrawn: start broad-spectrum antibiotics.", by: "Emu Student",
                 module: "moduleA", at: Date.now(), cid: clientIdFor(uid),
                 bulletKey: "dx", university: "Caen" };

  expect(await tryWrite(page, `${base}/d0`, good),
    "a non-member must not archive a deleted answer").not.toBe("ALLOWED");

  expect(await tryWrite(page, `sessions/${code}/members/${uid}`, { at: Date.now() }))
    .toBe("ALLOWED");
  await claimRoom(page, `sessions/${code}`, "Room 1", uid);

  expect(await tryWrite(page, `${base}/d1`, good),
    "the client's real delete-archive payload must still be accepted").toBe("ALLOWED");

  // Append-only: the SAME id cannot be rewritten…
  expect(await tryWrite(page, `${base}/d1`, Object.assign({}, good, { text: "rewritten" })),
    "an existing archive record must not be overwritten").not.toBe("ALLOWED");
  // …but a NEW id is fine, which is exactly why write-once was never a gate.
  expect(await tryWrite(page, `${base}/d2`, good)).toBe("ALLOWED");

  // Seal + schema.
  expect(await tryWrite(page, `${base}/d3`, Object.assign({}, good, { evil: "x" })),
    "an unknown field must be rejected").not.toBe("ALLOWED");
  expect(await tryWrite(page, `${base}/d4`, Object.assign({}, good, { text: "x".repeat(1001) })),
    "over-long text must be rejected").not.toBe("ALLOWED");
  expect(await tryWrite(page, `${base}/d5`, { text: "t", by: "B" }),
    "a missing required field must be rejected").not.toBe("ALLOWED");

  // CROSS-ROOM injection — the actual hole.
  expect(await tryWrite(page, `sessions/${code}/rooms/Room 2/answersDeleted/d1`, good),
    "a member of Room 1 must not inject archives into Room 2").not.toBe("ALLOWED");

  // Org parity.
  const oslug = `o${Math.floor(Math.random() * 1e6)}`;
  const osid = `s${Math.floor(Math.random() * 1e6)}`;
  const orgBase = `orgs/${oslug}/sessions/${osid}/rooms/Room 1/answersDeleted`;
  expect(await tryWrite(page, `${orgBase}/d1`, good),
    "org tree must gate on membership too").not.toBe("ALLOWED");
  await claimRoom(page, `orgs/${oslug}/sessions/${osid}`, "Room 1", uid);
  expect(await tryWrite(page, `${orgBase}/d1`, good)).toBe("ALLOWED");
});

/* ── The room gate is no longer SELF-ASSERTABLE (2026-08-03) ────────────────
 * Until this fix, `uidMembers/$uid` was `auth.uid == $uid && !data.exists()`:
 * a participant CLAIMED membership and nothing checked they had been assigned
 * to that room. Every per-room gate was therefore a speed bump — self-claim the
 * target room, then write. It also defeated the roomChat READ gate.
 *
 * The claim's VALUE is now the claimant's clientId, so the rule can verify what
 * it used to assume: you own that clientId (`clientMapping/<cid> == auth.uid`,
 * write-once) and it is assigned to THIS room (`pool/<cid>/room == $roomId`).
 * It has to travel in the value because RTDB rules cannot iterate — there is no
 * way to ask "does SOME clientId owned by me map to this room".
 *
 * This is the assertion the old suite was missing: it only ever tried the
 * cross-room write BEFORE claiming, which passed while the hole stayed open.
 */
test("rules: roomOf is ONE room per participant — the pool-rewrite escalation is dead", async ({ page }) => {
  /* THE ATTACK THIS EXISTS FOR. Binding the claim to `pool/<cid>/room` achieved
     nothing, because that path is participant-writable by design (self-assign):
     assign yourself Room 1, claim it, REWRITE your own pool room to Room 2,
     claim Room 2 — the old marker was write-once PER ROOM, so every room's key
     was free. Repeat and you are a member of every room. Reproduced on the
     emulator before this fix.

     roomOf is write-once at SESSION level, so the second claim has nowhere to
     go and rewriting the pool afterwards changes nothing. */
  await page.goto("/");
  const uid = await waitForUid(page);
  const code = "rof-" + Date.now().toString(36) + Math.floor(Math.random() * 1e4);
  const base = `sessions/${code}`;
  const cid = "c" + uid.replace(/[^A-Za-z0-9]/g, "").slice(0, 20);
  const pool = (room) => ({ name: "A", university: "Caen", year: 4, english: "B2", at: Date.now(), room });

  expect(await tryWrite(page, `${base}/members/${uid}`, { at: Date.now() })).toBe("ALLOWED");
  expect(await tryWrite(page, `${base}/clientMapping/${cid}`, uid)).toBe("ALLOWED");
  expect(await tryWrite(page, `${base}/pool/${cid}`, pool("Room 1"))).toBe("ALLOWED");

  // The legitimate claim works, or this fix would have broken room entry.
  expect(await tryWrite(page, `${base}/roomOf/${uid}`, { room: "Room 1", cid }),
    "the assigned room must still be claimable").toBe("ALLOWED");

  // A clientId you do not own cannot back a claim.
  expect(await tryWrite(page, `${base}/roomOf/${uid}`, { room: "Room 1", cid: "cnotmine" }),
    "a foreign clientId must not back a claim").not.toBe("ALLOWED");

  /* THE ESCALATION: rewrite my own pool assignment, then try to claim the new
     room. The pool rewrite is still permitted (self-assign is intentional) —
     what must fail is the second CLAIM. */
  expect(await tryWrite(page, `${base}/pool/${cid}/room`, "Room 2"),
    "self-assign remains intentional").toBe("ALLOWED");
  expect(await tryWrite(page, `${base}/roomOf/${uid}`, { room: "Room 2", cid }),
    "a participant gets ONE room per session — the escalation must be dead")
    .not.toBe("ALLOWED");

  // …and the per-room gates still refuse the other room.
  const good = { by: "A", cid, university: "Caen", text: "injected", at: Date.now() };
  expect(await tryWrite(page, `${base}/rooms/Room 2/answers/moduleA/e1`, good),
    "cross-room writes stay denied").not.toBe("ALLOWED");
  expect(await tryWrite(page, `${base}/rooms/Room 1/answers/moduleA/e1`, good),
    "…while the participant's OWN room still works").toBe("ALLOWED");
});

/* ── roomOf/$uid — the three-way disjunction, all branches ─────────────────
 * `roomOf/$uid` is the predicate for ~20 per-room `.write` rules AND the
 * `roomChat` read gate: it IS the per-room security boundary. Its `.write` is
 *
 *   auth != null && !<session>/closed
 *   && (   (auth.uid == $uid && !data.exists())          // A self-claim, ONCE
 *       ||  <session>/creatorUid == auth.uid             // B session creator
 *       || (adminSecrets/<…>/hash exists &&              // C admin proof-write
 *           adminSecrets/<…>/proof/<auth.uid> == adminSecrets/<…>/hash) )
 *
 * Until now every emulator test wrote its OWN uid, so only branch A was ever
 * exercised, and only in its allowed direction. That leaves the whole rule's
 * reason for existing untested: if the disjunction were refactored so that any
 * authenticated user could write ANOTHER uid's slot, the per-room boundary
 * would collapse for the entire platform — chat privacy included — and the
 * suite would still report every test green. These two tests pin:
 *
 *   A (denied)  a peer writing someone else's slot, both CREATE and OVERWRITE
 *   A (denied)  the owner REWRITING its own slot (the `!data.exists()` clause)
 *   B (allowed) the session creator reassigning a participant
 *   C (allowed) an admin who holds a fresh password proof doing the same
 *
 * ISOLATION — read this before editing. `roomOf/$uid` also carries a `.validate`
 * (`hasChildren(['room','cid'])`, room ≤ 30, and a `cid` whose owner must be the
 * writer or the creator/admin). A denial caused by `.validate` would look exactly
 * like a `.write` denial and would make the test a FALSE PASS. So every denial
 * below re-uses a payload that is PROVEN valid at that same path, either because
 * the same writer already wrote it to a sibling `$uid` (validate never looks at
 * $uid), or because a privileged caller lands it immediately afterwards.
 */
test("rules: roomOf/$uid is peer-proof — self-claim is write-ONCE; only the creator or an admin proof may reassign", async ({ page, browser }) => {
  const code = "rofw-" + Date.now().toString(36) + Math.floor(Math.random() * 1e4);
  const base = `sessions/${code}`;
  const REAL_HASH = "d".repeat(64);

  // ---- A: the facilitator who creates the session (branch B identity) ----
  await page.goto("/");
  const uidA = await waitForUid(page);
  expect(await tryWrite(page, `${base}/creatorUid`, uidA)).toBe("ALLOWED");
  expect(await tryWrite(page, `${base}/adminPasswordHash`, "a".repeat(64))).toBe("ALLOWED");
  expect(await tryWrite(page, `adminSecrets/${code}/hash`, REAL_HASH)).toBe("ALLOWED");

  // ---- B: a participant. A FRESH context, so it is a DISTINCT anonymous uid
  // (context.newPage() would reuse A's persisted anonymous session). ----
  const ctxB = await browser.newContext();
  const tabB = await ctxB.newPage();
  await useEmulator(tabB);
  await tabB.goto("/");
  const uidB = await waitForUid(tabB);
  expect(uidB).not.toBe(uidA);

  const cidB = "cidB" + Math.floor(Math.random() * 1e9);
  const entry = (room) => ({ name: "Bee", university: "Caen", year: 4, english: "B2", at: Date.now(), room });
  expect(await tryWrite(tabB, `${base}/members/${uidB}`, { at: Date.now() })).toBe("ALLOWED");
  expect(await tryWrite(tabB, `${base}/clientMapping/${cidB}`, uidB)).toBe("ALLOWED");
  expect(await tryWrite(tabB, `${base}/pool/${cidB}`, entry("Room 1"))).toBe("ALLOWED");

  // BRANCH A, allowed direction — B claims its own slot. This write is also the
  // validity certificate for `claim`: the SAME writer landing the SAME payload
  // means every later denial of `claim` is a .write denial, never a .validate one.
  const claim = { room: "Room 1", cid: cidB };
  expect(await tryWrite(tabB, `${base}/roomOf/${uidB}`, claim),
    "a participant must still be able to claim its assigned room").toBe("ALLOWED");

  // ---- BRANCH A is write-ONCE: even an IDENTICAL re-write is denied --------
  // Nothing pinned `!data.exists()` on its own before. The existing
  // "ONE room per participant" test only rewrites a DIFFERENT room, so a rule
  // that allowed idempotent re-writes would pass it and fail here. An
  // owner-rewritable slot re-opens the escalation: rewrite pool, rewrite roomOf.
  const selfRewrite = await tryWrite(tabB, `${base}/roomOf/${uidB}`, claim);
  expect(selfRewrite, "the self-claim must be write-ONCE, even for the same value")
    .not.toBe("ALLOWED");
  expect(String(selfRewrite)).toMatch(/PERMISSION_DENIED|permission_denied|denied/i);

  // ---- THE SECURITY NEGATIVE, case 1: peer CREATE (target slot absent) -----
  // `roomOf/${uidA}` does not exist yet. B sends the byte-identical payload it
  // just wrote successfully one path over — `.validate` cannot see `$uid`, so
  // the ONLY thing that changed is the `auth.uid == $uid` conjunct.
  const peerCreate = await tryWrite(tabB, `${base}/roomOf/${uidA}`, claim);
  expect(peerCreate, "an authenticated peer must NOT be able to create another uid's roomOf")
    .not.toBe("ALLOWED");
  expect(String(peerCreate)).toMatch(/PERMISSION_DENIED|permission_denied|denied/i);

  // …and the privileged caller lands that very payload, so the denial above
  // cannot be blamed on the payload.
  expect(await tryWrite(page, `${base}/roomOf/${uidA}`, claim),
    "the creator must be able to write the same payload B was denied").toBe("ALLOWED");

  // ---- THE SECURITY NEGATIVE, case 2: peer OVERWRITE (target slot present) --
  const moved = { room: "Room 2", cid: cidB };
  const peerOverwrite = await tryWrite(tabB, `${base}/roomOf/${uidA}`, moved);
  expect(peerOverwrite, "an authenticated peer must NOT be able to overwrite another uid's roomOf")
    .not.toBe("ALLOWED");
  expect(String(peerOverwrite)).toMatch(/PERMISSION_DENIED|permission_denied|denied/i);
  expect(await tryWrite(page, `${base}/roomOf/${uidA}`, moved),
    "…while the same overwrite from the creator is fine").toBe("ALLOWED");

  // ---- BRANCH B: the session creator reassigns a participant ---------------
  expect(await tryWrite(page, `${base}/roomOf/${uidB}`, moved),
    "the creator must be able to move a participant to another room").toBe("ALLOWED");
  const afterCreator = await tryRead(page, `${base}/roomOf/${uidB}`);
  expect(afterCreator.ok, "the creator may read the slot it just wrote").toBeTruthy();
  expect(afterCreator.val && afterCreator.val.room,
    "the reassignment must actually LAND, not merely be permitted").toBe("Room 2");

  // ---- BRANCH C: an admin who holds a fresh password proof ------------------
  // C is a co-facilitator on another browser: a third anonymous uid, neither
  // the creator nor the slot owner. It registers a clientId it OWNS so the
  // `cid` .validate passes on its own merits — leaving the proof-write as the
  // single variable between the denial and the success below.
  const ctxC = await browser.newContext();
  const tabC = await ctxC.newPage();
  await useEmulator(tabC);
  await tabC.goto("/");
  const uidC = await waitForUid(tabC);
  expect(uidC).not.toBe(uidA);
  expect(uidC).not.toBe(uidB);

  const cidC = "cidC" + Math.floor(Math.random() * 1e9);
  expect(await tryWrite(tabC, `${base}/clientMapping/${cidC}`, uidC)).toBe("ALLOWED");
  const adminMove = { room: "Room 3", cid: cidC };

  const beforeProof = await tryWrite(tabC, `${base}/roomOf/${uidB}`, adminMove);
  expect(beforeProof, "without a proof, a third party must not reassign anyone")
    .not.toBe("ALLOWED");
  expect(String(beforeProof)).toMatch(/PERMISSION_DENIED|permission_denied|denied/i);

  // The FINDING-07 proof-write: the candidate hash is compared server-side
  // against the unreadable adminSecrets/<code>/hash.
  expect(await tryWrite(tabC, `adminSecrets/${code}/proof/${uidC}`, REAL_HASH)).toBe("ALLOWED");

  // Identical payload, identical writer, identical path — only the proof is new.
  expect(await tryWrite(tabC, `${base}/roomOf/${uidB}`, adminMove),
    "an admin holding a fresh password proof must be able to reassign").toBe("ALLOWED");
  const afterAdmin = await tryRead(tabC, `${base}/roomOf/${uidB}`);
  expect(afterAdmin.ok, "the proof-holder may read the slot").toBeTruthy();
  expect(afterAdmin.val && afterAdmin.val.room,
    "the admin reassignment must actually LAND").toBe("Room 3");

  await ctxB.close();
  await ctxC.close();
});

/* The org tree carries its own copy of the same rule (different root paths for
   `closed`, `creatorUid` and `adminSecrets`), so a refactor can break one tree
   and leave the other intact. Branches A-denied and B-allowed are mirrored here;
   branch C is covered on the default tree above and by the org adminSecrets
   test ("D1"), so it is not repeated. */
test("rules: roomOf peer-write denial + creator reassignment hold in the org tree too", async ({ page, browser }) => {
  const slug = "org" + Math.floor(Math.random() * 1e6);
  const sid = "s" + Math.floor(Math.random() * 1e6);
  const base = `orgs/${slug}/sessions/${sid}`;

  await page.goto("/");
  const uidA = await waitForUid(page);
  expect(await tryWrite(page, `${base}/creatorUid`, uidA)).toBe("ALLOWED");

  const ctxB = await browser.newContext();
  const tabB = await ctxB.newPage();
  await useEmulator(tabB);
  await tabB.goto("/");
  const uidB = await waitForUid(tabB);
  expect(uidB).not.toBe(uidA);

  // A real org-room join (clientMapping + pool + roomOf), via the shared helper.
  const cidB = await claimRoom(tabB, base, "Room 1", uidB);
  const claim = { room: "Room 1", cid: cidB };

  // Write-ONCE: the owner cannot re-write its own slot.
  expect(await tryWrite(tabB, `${base}/roomOf/${uidB}`, claim),
    "the org self-claim must be write-ONCE too").not.toBe("ALLOWED");

  // Peer CREATE and peer OVERWRITE of another uid's slot, each with the same
  // payload proven valid by the privileged caller landing it right after.
  const peerCreate = await tryWrite(tabB, `${base}/roomOf/${uidA}`, claim);
  expect(peerCreate, "org: a peer must not create another uid's roomOf").not.toBe("ALLOWED");
  expect(String(peerCreate)).toMatch(/PERMISSION_DENIED|permission_denied|denied/i);
  expect(await tryWrite(page, `${base}/roomOf/${uidA}`, claim),
    "org: the creator lands the payload B was denied").toBe("ALLOWED");

  const moved = { room: "Room 2", cid: cidB };
  const peerOverwrite = await tryWrite(tabB, `${base}/roomOf/${uidA}`, moved);
  expect(peerOverwrite, "org: a peer must not overwrite another uid's roomOf").not.toBe("ALLOWED");
  expect(String(peerOverwrite)).toMatch(/PERMISSION_DENIED|permission_denied|denied/i);

  // Branch B: the org session's creator reassigns the participant, and it lands.
  expect(await tryWrite(page, `${base}/roomOf/${uidB}`, moved)).toBe("ALLOWED");
  const after = await tryRead(page, `${base}/roomOf/${uidB}`);
  expect(after.ok).toBeTruthy();
  expect(after.val && after.val.room).toBe("Room 2");

  await ctxB.close();
});

/* ── rateLimits: the self-hosted LLM proxy's counters ───────────────────
 *
 * The proxy writes these with the CALLER'S OWN token — it deliberately holds
 * no service-account key — so the RULES are the whole security story. A
 * structural test (tests/rules.test.js) checks the predicate is present; this
 * one checks the emulator actually behaves that way.
 *
 * Every denial below is paired with an ALLOW of the same shape, per the
 * standing rule that a denial is not evidence of a gate: without the allow
 * legs these would all pass just as well on a node nothing can ever write.
 */

test("rules: a rateLimits counter is increment-only and cannot be reset", async ({ page }) => {
  await page.goto("/");
  const uid = await waitForUid(page);
  const bucket = "h" + Math.floor(Date.now() / 3600000);
  const p = `rateLimits/uid/${uid}/${bucket}`;

  // ALLOW: the first write must be exactly 1.
  expect(await tryWrite(page, p, 1), "a first write of 1 must be allowed").toBe("ALLOWED");
  // ALLOW: +1 steps.
  expect(await tryWrite(page, p, 2)).toBe("ALLOWED");
  expect(await tryWrite(page, p, 3)).toBe("ALLOWED");

  /* DENY: the whole point. If a participant could reset their own counter the
   * rate limit would be decorative — they would zero it and keep going. */
  expect(await tryWrite(page, p, 0), "resetting a counter must be denied").not.toBe("ALLOWED");
  expect(await tryWrite(page, p, 1), "rewinding a counter must be denied").not.toBe("ALLOWED");
  expect(await tryWrite(page, p, null), "deleting a counter must be denied").not.toBe("ALLOWED");

  /* DENY: skipping ahead is refused too. This is what makes the increment
   * ATOMIC — a concurrent writer whose read is stale computes the same value
   * as the winner and is rejected, then retries. */
  expect(await tryWrite(page, p, 99), "a jump must be denied").not.toBe("ALLOWED");
  expect(await tryWrite(page, p, 5), "skipping 4 must be denied").not.toBe("ALLOWED");

  // Non-numbers are refused by .validate.
  expect(await tryWrite(page, p, "4"), "a string must be denied").not.toBe("ALLOWED");

  // The value really is 3 — proving the denials above changed nothing.
  expect(await dbReadAsOwner(p)).toBe(3);

  // ALLOW again afterwards: the node is still usable, not bricked.
  expect(await tryWrite(page, p, 4)).toBe("ALLOWED");
});

test("rules: a participant cannot inflate ANOTHER participant's counter", async ({ page, browser }) => {
  /* A second CONTEXT, not a second page: a second page shares storage and so
   * reuses the first anonymous session, which would make this test assert
   * nothing (see the CLAUDE.md note about that exact trap). */
  await page.goto("/");
  const uidA = await waitForUid(page);

  const ctx = await browser.newContext();
  const pageB = await ctx.newPage();
  /* useEmulator() BEFORE the first navigation: a fresh context does not
   * inherit the emulator wiring, so without this Firebase never initialises
   * and waitForUid just times out. */
  await useEmulator(pageB);
  await pageB.goto("/");
  const uidB = await waitForUid(pageB);
  expect(uidB, "the two participants must be different users").not.toBe(uidA);

  const bucket = "h" + Math.floor(Date.now() / 3600000);
  const victim = `rateLimits/uid/${uidA}/${bucket}`;

  // A establishes their own counter — the ALLOW leg.
  expect(await tryWrite(page, victim, 1)).toBe("ALLOWED");

  // B may not touch it, in either direction.
  const peerWrite = await tryWrite(pageB, victim, 2);
  expect(peerWrite, "a peer must not be able to inflate someone else's counter")
    .not.toBe("ALLOWED");
  expect(String(peerWrite)).toMatch(/PERMISSION_DENIED|permission_denied|denied/i);
  expect(await tryWrite(pageB, victim, 0),
    "…nor reset it").not.toBe("ALLOWED");

  // B's OWN counter still works, so the denial is about ownership, not about
  // the node being unwritable.
  expect(await tryWrite(pageB, `rateLimits/uid/${uidB}/${bucket}`, 1)).toBe("ALLOWED");

  await ctx.close();
});

test("rules: the session counter needs a roomOf claim in THAT session", async ({ page }) => {
  await page.goto("/");
  const uid = await waitForUid(page);
  const code = "rl-" + Date.now().toString(36) + Math.floor(Math.random() * 1e4);
  const bucket = "h" + Math.floor(Date.now() / 3600000);
  const p = `rateLimits/session/${code}/${bucket}`;

  // DENY before joining: knowing a session code is not membership.
  expect(await tryWrite(page, p, 1),
    "a non-member must not write a session counter").not.toBe("ALLOWED");

  expect(await tryWrite(page, `sessions/${code}/members/${uid}`, { at: Date.now() }))
    .toBe("ALLOWED");
  await claimRoom(page, `sessions/${code}`, "Room 1", uid);

  // ALLOW after joining — the positive control.
  expect(await tryWrite(page, p, 1),
    "a member of the session must be able to meter it").toBe("ALLOWED");
  expect(await tryWrite(page, p, 2)).toBe("ALLOWED");
  // …and it is still increment-only here.
  expect(await tryWrite(page, p, 0)).not.toBe("ALLOWED");
});

test("rules: withdrawal is possible AFTER the session closes, and only by its owner", async ({ page, browser }) => {
  /* GDPR Art. 7(3), Annex VI G12. THE POINT OF THIS TEST is the closed-session
   * leg. Every other participant-writable path is `!closed`-guarded, and a
   * future edit "making withdrawals consistent" with them would make the right
   * unexercisable exactly when it is used — after the session ends. Structural
   * inspection cannot prove a rule ALLOWS something; only the emulator can. */
  await page.goto("/");
  const uidA = await waitForUid(page);
  const code = "WD" + Date.now().toString(36).slice(-5).toUpperCase();

  // Close the session first, so every write below is against a CLOSED one.
  await adminPut(`sessions/${code}/created`, { at: Date.now(), by: "t" });
  await adminPut(`sessions/${code}/closed`, { at: Date.now() });

  const mine = `withdrawals/${code}/${uidA}`;

  // ALLOW — the leg that matters. A positive control, not only denials.
  expect(await tryWrite(page, mine, { research: false, at: Date.now() }),
    "withdrawal must be allowed on a CLOSED session").toBe("ALLOWED");
  expect(await dbReadAsOwner(`${mine}/research`)).toBe(false);

  // ALLOW — with the optional erasure request alongside.
  expect(await tryWrite(page, mine,
    { research: false, at: Date.now(), erasure: true })).toBe("ALLOWED");

  // DENY — the node may never ASSERT consent, or it becomes a forging channel.
  expect(await tryWrite(page, mine, { research: true, at: Date.now() }),
    "research:true must be denied").not.toBe("ALLOWED");

  // DENY — unknown keys, and a future timestamp.
  expect(await tryWrite(page, mine,
    { research: false, at: Date.now(), sneaky: 1 })).not.toBe("ALLOWED");
  expect(await tryWrite(page, mine,
    { research: false, at: Date.now() + 3600000 })).not.toBe("ALLOWED");
  expect(await tryWrite(page, mine, { at: Date.now() }),
    "a record without `research` must be denied").not.toBe("ALLOWED");

  // The stored value is still the good one — the denials changed nothing.
  expect(await dbReadAsOwner(`${mine}/erasure`)).toBe(true);

  // DENY — a peer cannot withdraw on someone else's behalf. A second CONTEXT,
  // because a second page would reuse this anonymous session and prove nothing.
  const ctx = await browser.newContext();
  const p2 = await ctx.newPage();
  /* useEmulator() BEFORE the first navigation — a fresh context does not
     inherit the emulator wiring, and without it Firebase never initialises and
     waitForUid simply times out. */
  await useEmulator(p2);
  await p2.goto("/");
  const uidB = await waitForUid(p2);
  expect(uidB, "the second context must be a different user").not.toBe(uidA);
  expect(await tryWrite(p2, mine, { research: false, at: Date.now() }),
    "withdrawing for another participant must be denied").not.toBe("ALLOWED");
  // ...and B withdrawing for THEMSELVES still works, so the denial above is
  // about ownership and not about the node being unwritable.
  expect(await tryWrite(p2, `withdrawals/${code}/${uidB}`,
    { research: false, at: Date.now() })).toBe("ALLOWED");
  await ctx.close();
});

test("rules: `orgs` cannot be used as a session code", async ({ page }) => {
  /* Outside `sessions/`, every per-session tree keeps organisation sessions
   * under a literal `orgs` child — adminSecrets/orgs/<slug>/<code>, roomChat/
   * orgs/…, certIds/orgs/…, withdrawals/orgs/… — so the paths of a default-tree
   * session CODED `orgs` are the roots of every organisation's data, and the
   * nightly purge deletes a session's paths. Nothing reserved the key: this
   * page is an anonymous visitor, and until 2026-10-07 its one write below was
   * accepted (tests/reserved-session-key.test.js runs the purge that followed).
   *
   * Each denial is the SAME payload that is allowed under an ordinary code. */
  await page.goto("/");
  const uid = await waitForUid(page);
  const stamp = Date.now().toString(36).slice(-5).toUpperCase();
  const OTHER = "RK" + stamp;
  const slug = "rk-" + stamp.toLowerCase();
  const denied = (r) => expect(String(r)).toMatch(/permission[_ ]denied/i);
  const member = () => ({ at: Date.now() });

  denied(await tryWrite(page, `sessions/orgs/members/${uid}`, member()));
  expect(await dbReadAsOwner("sessions/orgs"), "the denied write must have left nothing").toBeNull();
  expect(await tryWrite(page, `sessions/${OTHER}/members/${uid}`, member()),
    "the same row under an ordinary code").toBe("ALLOWED");

  // Another participant-writable child, so this is the session node's rule
  // and not something particular to `members`.
  denied(await tryWrite(page, `sessions/orgs/clientMapping/c${stamp}`, uid));
  expect(await tryWrite(page, `sessions/${OTHER}/clientMapping/c${stamp}`, uid)).toBe("ALLOWED");

  // Creating it outright is refused too — by the same rule, with the gate open.
  denied(await tryWrite(page, "sessions/orgs/created", { by: "x", at: Date.now() }));
  expect(await tryWrite(page, `sessions/${OTHER}/created`, { by: "x", at: Date.now() })).toBe("ALLOWED");
  expect(await dbReadAsOwner("sessions/orgs")).toBeNull();

  // The organisation tree refuses the key as well (it collides with nothing
  // there; the two session subtrees are kept the same shape).
  denied(await tryWrite(page, `orgs/${slug}/sessions/orgs/members/${uid}`, member()));
  expect(await tryWrite(page, `orgs/${slug}/sessions/${OTHER}/members/${uid}`, member())).toBe("ALLOWED");
});

/* THE SWITCH on the withdrawal rule: `ops/purgedMarkersBackfilledAt`, written
 * by scripts/backfill-purged-markers.js on a confirmed run and by nothing
 * else. Absent, a withdrawal needs nothing but the writer's own uid — what the
 * rule asked before 2026-10-07; present, it needs a session or a purge marker.
 *
 * ⚠️ IT IS GLOBAL, AND THIS SUITE SHARES ONE DATABASE ACROSS EVERY SPEC. A test
 * that leaves it set turns the strict rule on for every test after it —
 * including account-delete.spec.js's "a withdrawal made from the front page
 * for a purged session", which is production's state until an operator has run
 * the backfill. So: only the two blocks below touch it, each puts it back in a
 * hook or a `finally`, and the file clears it once more when it ends. */
const BACKFILL_SWITCH = "ops/purgedMarkersBackfilledAt";
test.afterAll(async () => { await adminPut(BACKFILL_SWITCH, null); });

test("rules: until the marker backfill has run a withdrawal needs no session, and no client can flip the switch", async ({ page }) => {
  /* Sessions purged before the purge wrote markers have none. A rule that
   * required one from the day it shipped would have refused their
   * participants' withdrawals — which were accepted the day before — until an
   * operator ran the backfill, and for a session purged more than 90 days
   * earlier, for good. So the requirement waits for the switch.
   *
   * Every denial here has an ALLOW of the SAME payload at the SAME path by
   * the same account: the one thing that differs between them is the switch,
   * or the marker, or the session's `created`. */
  await page.goto("/");
  const uid = await waitForUid(page);
  const stamp = Date.now().toString(36).slice(-5).toUpperCase();
  const slug = "ws-" + stamp.toLowerCase();
  const denied = (r) => expect(String(r)).toMatch(/permission[_ ]denied/i);
  const request = () => ({ research: false, erasure: true, at: Date.now() });
  const trees = [
    { label: "default",
      record: (c) => `withdrawals/${c}/${uid}`,
      session: (c) => `sessions/${c}`,
      marker: (c) => `purgedSessions/${c}` },
    { label: "orgs",
      record: (c) => `withdrawals/orgs/${slug}/${c}/${uid}`,
      session: (c) => `orgs/${slug}/sessions/${c}`,
      marker: (c) => `purgedSessions/orgs/${slug}/${c}` },
  ];
  const NOTHING = "WX" + stamp, MARKED = "WM" + stamp, LIVE = "WV" + stamp, LATER = "WZ" + stamp;

  await adminPut(BACKFILL_SWITCH, null);            // this test owns the switch from here
  try {
    // ---- OFF: as before this change --------------------------------------
    expect(await dbReadAsOwner(BACKFILL_SWITCH)).toBeNull();
    for (const t of trees) {
      expect(await dbReadAsOwner(t.session(NOTHING)), t.label).toBeNull();
      expect(await dbReadAsOwner(t.marker(NOTHING)), t.label).toBeNull();
      expect(await tryWrite(page, t.record(NOTHING), request()),
        `${t.label}: with the switch off, a code with no session and no marker is accepted`).toBe("ALLOWED");
      expect(await dbReadAsOwner(`${t.record(NOTHING)}/erasure`)).toBe(true);
      /* What is NOT behind the switch: the date window, and whose record it is. */
      denied(await tryWrite(page, t.record(NOTHING), { research: false, erasure: true, at: 1 }));
      denied(await tryWrite(page, t.record(NOTHING).replace(uid, "someone-else"), request()));
    }

    // ---- no client can read it, set it or remove it ------------------------
    denied(await tryWrite(page, BACKFILL_SWITCH, Date.now()));
    expect(await dbReadAsOwner(BACKFILL_SWITCH), "a client turned the strict rule on").toBeNull();
    expect((await tryRead(page, BACKFILL_SWITCH)).ok, "a client could read the switch").toBe(false);
    /* The allow for that write: the same value at the same path, by the one
       identity that may put it there — what the backfill does with the Admin SDK. */
    await adminPut(BACKFILL_SWITCH, Date.now());
    expect(typeof (await dbReadAsOwner(BACKFILL_SWITCH))).toBe("number");
    denied(await tryWrite(page, BACKFILL_SWITCH, null));
    expect(typeof (await dbReadAsOwner(BACKFILL_SWITCH)), "a client turned the strict rule off").toBe("number");

    // ---- ON: the same payload at the same path is now refused… -------------
    for (const t of trees) {
      denied(await tryWrite(page, t.record(NOTHING), request()));
      // …and accepted for a code the purge left a marker for,
      await adminPut(t.marker(MARKED), Date.now() - 40 * 86400000);
      expect(await dbReadAsOwner(t.session(MARKED)), t.label).toBeNull();
      expect(await tryWrite(page, t.record(MARKED), request()),
        `${t.label}: switch on, purge marker`).toBe("ALLOWED");
      // …and for a session that is in the database.
      await adminPut(`${t.session(LIVE)}/created`, { at: Date.now(), by: "t" });
      expect(await tryWrite(page, t.record(LIVE), request()),
        `${t.label}: switch on, session created`).toBe("ALLOWED");
    }

    // ---- OFF again: it is the switch, and nothing else, that refused -------
    await adminPut(BACKFILL_SWITCH, null);
    for (const t of trees) {
      expect(await tryWrite(page, t.record(NOTHING), request()),
        `${t.label}: the write refused a moment ago, with the switch removed`).toBe("ALLOWED");
      expect(await tryWrite(page, t.record(LATER), request())).toBe("ALLOWED");
    }
  } finally {
    await adminPut(BACKFILL_SWITCH, null);
  }
});

test.describe("with the marker backfill done (the strict withdrawal rule on)", () => {
test.beforeAll(async () => { await adminPut(BACKFILL_SWITCH, Date.now()); });
test.afterAll(async () => { await adminPut(BACKFILL_SWITCH, null); });

test("rules: a withdrawal can only name a session that was created or was purged, and cannot be back-dated", async ({ page }) => {
  /* DPA Annex VI G12. Until 2026-10-07 the write looked at the uid and nothing
   * else: any signed-in visitor — this page is an ANONYMOUS one — could record
   * an erasure request for a code that never existed, with whatever date it
   * liked, and the daily data-rights monitor counted it. One write with `at: 1`
   * turned that job red on its next run.
   *
   * ONCE THE MARKER BACKFILL HAS RUN — the `describe` around this test puts
   * the switch on; the test above shows the rule with it off — the rule wants
   * the session in the database, or the marker the nightly
   * purge leaves when it removes one (`purgedSessions/<code>`, Admin-written).
   * Every denial below is paired with an ALLOW of the SAME payload, so a denial
   * cannot be the node being unwritable, the payload being malformed, or the
   * clock: the only thing that changes between the two is the fact under test. */
  await page.goto("/");
  const uid = await waitForUid(page);
  const stamp = Date.now().toString(36).slice(-5).toUpperCase();
  const LIVE = "WL" + stamp, PURGED = "WP" + stamp, NEVER = "WN" + stamp;
  const slug = "wd-" + stamp.toLowerCase();
  const denied = (r) => expect(String(r)).toMatch(/permission[_ ]denied/i);
  const request = () => ({ research: false, erasure: true, at: Date.now() });

  // ---- default tree ------------------------------------------------------
  await adminPut(`sessions/${LIVE}/created`, { at: Date.now(), by: "t" });
  await adminPut(`purgedSessions/${PURGED}`, Date.now() - 40 * 86400000);
  expect(await dbReadAsOwner(`sessions/${PURGED}`), "the purged session must really be absent").toBeNull();
  expect(await dbReadAsOwner(`sessions/${NEVER}`)).toBeNull();
  expect(await dbReadAsOwner(`purgedSessions/${NEVER}`)).toBeNull();

  denied(await tryWrite(page, `withdrawals/${NEVER}/${uid}`, request()));
  expect(await dbReadAsOwner(`withdrawals/${NEVER}`), "the denied write must have left nothing").toBeNull();
  expect(await tryWrite(page, `withdrawals/${LIVE}/${uid}`, request()),
    "the same payload, for a session that exists").toBe("ALLOWED");
  expect(await tryWrite(page, `withdrawals/${PURGED}/${uid}`, request()),
    "the same payload, for a session that was purged — the route the account dialog's history row is for")
    .toBe("ALLOWED");
  expect(await dbReadAsOwner(`withdrawals/${PURGED}/${uid}/erasure`)).toBe(true);

  // The marker is the permission, so no client may touch it — or read it.
  denied(await tryWrite(page, `purgedSessions/${NEVER}`, Date.now()));
  expect(await dbReadAsOwner(`purgedSessions/${NEVER}`)).toBeNull();
  denied(await tryWrite(page, `purgedSessions/${PURGED}`, null));
  expect(typeof (await dbReadAsOwner(`purgedSessions/${PURGED}`)),
    "a client deleted the marker").toBe("number");
  const peek = await tryRead(page, `purgedSessions/${PURGED}`);
  expect(peek.ok, "a client could read the list of purged sessions").toBe(false);

  /* `users/<uid>/history/<code>` is NOT evidence, and must not become the
     rule's evidence: it is writable by its owner. Shown rather than assumed —
     the row is accepted, and the withdrawal it would "justify" is still denied. */
  expect(await tryWrite(page, `users/${uid}/history/${NEVER}`, { code: NEVER, joinedAt: Date.now() }))
    .toBe("ALLOWED");
  denied(await tryWrite(page, `withdrawals/${NEVER}/${uid}`, request()));

  /* Nor is "something exists under this code". The first version of the rule
     tested the session node itself — and any signed-in visitor can write their
     own membership row under ANY code, created or not. That write is accepted
     here (so the next denial is not the node being unwritable), the node now
     exists, and the withdrawal is still refused: the rule looks at `created`. */
  expect(await tryWrite(page, `sessions/${NEVER}/members/${uid}`, { at: Date.now() }))
    .toBe("ALLOWED");
  expect(await dbReadAsOwner(`sessions/${NEVER}`), "the code now has something under it").not.toBeNull();
  expect(await dbReadAsOwner(`sessions/${NEVER}/created`)).toBeNull();
  denied(await tryWrite(page, `withdrawals/${NEVER}/${uid}`, request()));
  expect(await dbReadAsOwner(`withdrawals/${NEVER}`)).toBeNull();

  // ---- the date ----------------------------------------------------------
  const backdated = (ms) => ({ research: false, erasure: true, at: Date.now() - ms });
  denied(await tryWrite(page, `withdrawals/${LIVE}/${uid}`, { research: false, erasure: true, at: 1 }));
  denied(await tryWrite(page, `withdrawals/${LIVE}/${uid}`, backdated(2 * 86400000)));
  expect(await tryWrite(page, `withdrawals/${LIVE}/${uid}`, backdated(60000)),
    "a device clock a minute slow must still be able to withdraw").toBe("ALLOWED");
  /* ...and one a couple of seconds FAST. The rule said `<= now` with no
     tolerance, alone among the timestamp rules, so this write was refused and
     the participant was told the withdrawal could not be recorded. */
  expect(await tryWrite(page, `withdrawals/${LIVE}/${uid}`, backdated(-2000)),
    "a device clock two seconds fast must still be able to withdraw").toBe("ALLOWED");
  denied(await tryWrite(page, `withdrawals/${LIVE}/${uid}`, backdated(-3600000)));
  /* The date cannot be removed on its own either: the record needs both
     fields, and a write to one child is judged against the whole record. */
  denied(await tryWrite(page, `withdrawals/${LIVE}/${uid}/at`, null));
  denied(await tryWrite(page, `withdrawals/${LIVE}/${uid}/at`, 1));
  /* The allow for those two: the same child, written with a date the rule
     accepts — so they were refused for the value, not because one field of the
     record cannot be written on its own. */
  expect(await tryWrite(page, `withdrawals/${LIVE}/${uid}/at`, Date.now())).toBe("ALLOWED");
  const stored = await dbReadAsOwner(`withdrawals/${LIVE}/${uid}/at`);
  expect(Math.abs(Date.now() - stored), "the stored date is the last ALLOWED one, not a refused one")
    .toBeLessThan(10 * 60000);

  // ---- org tree: the same four facts, and the trees do not vouch for each other
  const orgRecord = (code) => `withdrawals/orgs/${slug}/${code}/${uid}`;
  denied(await tryWrite(page, orgRecord(NEVER), request()));
  // The membership row is no more a session here than in the default tree.
  expect(await tryWrite(page, `orgs/${slug}/sessions/${NEVER}/members/${uid}`, { at: Date.now() }))
    .toBe("ALLOWED");
  denied(await tryWrite(page, orgRecord(NEVER), request()));
  /* The default tree HAS this session and this marker. If the org rule read
     either, these would be allowed — a mis-copied prefix fails OPEN. */
  denied(await tryWrite(page, orgRecord(LIVE), request()));
  denied(await tryWrite(page, orgRecord(PURGED), request()));

  await adminPut(`orgs/${slug}/sessions/${LIVE}/created`, { at: Date.now(), by: "t" });
  await adminPut(`purgedSessions/orgs/${slug}/${PURGED}`, Date.now() - 40 * 86400000);
  expect(await tryWrite(page, orgRecord(LIVE), request())).toBe("ALLOWED");
  expect(await tryWrite(page, orgRecord(PURGED), request())).toBe("ALLOWED");
  denied(await tryWrite(page, orgRecord(LIVE), { research: false, erasure: true, at: 1 }));
  denied(await tryWrite(page, orgRecord(NEVER), request()));

  /* ...and the other way round: an ORG marker opens nothing in the default tree. */
  const ORG_ONLY = "WO" + stamp;
  await adminPut(`purgedSessions/orgs/${slug}/${ORG_ONLY}`, Date.now());
  denied(await tryWrite(page, `withdrawals/${ORG_ONLY}/${uid}`, request()));
  expect(await tryWrite(page, orgRecord(ORG_ONLY), request())).toBe("ALLOWED");
});
});   // end: with the marker backfill done

test("rules: an old withdrawal cannot be turned into a request that is already overdue", async ({ page }) => {
  /* Review finding B2 on #437. The window on `at` (a day back, five seconds
   * ahead) sat on the `at` child alone, and a `.validate` runs for the node
   * written and its ancestors — never for a sibling. So `…/erasure = true`,
   * written on its own, was judged without anyone looking at the date: a bare
   * withdrawal from day 0, which the monitor ignores, became on day 40 an
   * erasure request that was 40 days old the first time it could be seen. One
   * write, and the monitor is red for a request that was never open.
   *
   * The window is now on the record. The old record is SEEDED by the owner —
   * the rule rightly refuses a client that date, which is the whole point —
   * and everything after it goes through the page and the real rules. Each
   * denial is followed by an ALLOW of the same payload at the same child of a
   * record that differs in one thing: its date. */
  await page.goto("/");
  const uid = await waitForUid(page);
  const stamp = Date.now().toString(36).slice(-5).toUpperCase();
  const OLD = "WB" + stamp, FRESH = "WF" + stamp;
  const slug = "wb-" + stamp.toLowerCase();
  const DAY = 86400000;
  const denied = (r) => expect(String(r)).toMatch(/permission[_ ]denied/i);
  const trees = [
    { label: "default", session: (c) => `sessions/${c}`, record: (c) => `withdrawals/${c}/${uid}` },
    { label: "orgs", session: (c) => `orgs/${slug}/sessions/${c}`, record: (c) => `withdrawals/orgs/${slug}/${c}/${uid}` },
  ];

  for (const t of trees) {
    await adminPut(`${t.session(OLD)}/created`, { at: Date.now(), by: "t" });
    await adminPut(`${t.session(FRESH)}/created`, { at: Date.now(), by: "t" });
    const oldAt = Date.now() - 40 * DAY;
    await adminPut(t.record(OLD), { research: false, at: oldAt });

    // One field, on its own, on the old record.
    denied(await tryWrite(page, `${t.record(OLD)}/erasure`, true));
    expect(await dbReadAsOwner(t.record(OLD)), `${t.label}: the denied write must have changed nothing`)
      .toEqual({ research: false, at: oldAt });

    // The same field, the same value, on a record that carries today's date.
    expect(await tryWrite(page, t.record(FRESH), { research: false, at: Date.now() }),
      `${t.label}: a bare withdrawal, as the client writes it`).toBe("ALLOWED");
    expect(await tryWrite(page, `${t.record(FRESH)}/erasure`, true),
      `${t.label}: the same one-field write, on a record dated today`).toBe("ALLOWED");
    expect(await dbReadAsOwner(`${t.record(FRESH)}/erasure`)).toBe(true);

    // No other single field gets past the old date either.
    denied(await tryWrite(page, `${t.record(OLD)}/research`, false));
    expect(await tryWrite(page, `${t.record(FRESH)}/research`, false)).toBe("ALLOWED");

    /* And the old record is not stuck. What the client really does — the whole
       record, dated now — is accepted, and the request then starts its 30 days
       today, which is when it was made. */
    expect(await tryWrite(page, t.record(OLD), { research: false, erasure: true, at: Date.now() }),
      `${t.label}: asking for erasure on an old withdrawal, the way the client does`).toBe("ALLOWED");
    const after = await dbReadAsOwner(t.record(OLD));
    expect(after.erasure).toBe(true);
    expect(Math.abs(Date.now() - after.at), `${t.label}: the request is dated when it was made`)
      .toBeLessThan(10 * 60000);
  }
});

test("rules: a listing of integer keys is still a listing (what ?shallow=true returns)", async ({ page }) => {
  /* The retention purge, the data-rights monitor and the marker backfill list
   * sessions over REST with `?shallow=true`, and the reader threw on anything
   * but an object. RTDB renders a node keyed 0, 1, 2… as an ARRAY over REST;
   * whether a shallow listing does too was not established when #437 was
   * reviewed. If it does, one write by any signed-in visitor — the membership
   * row below — stopped all three jobs until somebody removed the node.
   *
   * This asserts what matters, and it holds for either shape: the reader the
   * jobs use gets the keys. The shape itself is printed, because that is the
   * open question — and note what it answers: what the EMULATOR does. The
   * production REST API is not reachable from here. */
  const { shallowKeysOf } = require("../../scripts/lib/session-trees");
  await page.goto("/");
  const uid = await waitForUid(page);
  const slug = "sk-" + Date.now().toString(36).slice(-5);
  const listing = async (path, shallow) => {
    const res = await fetch(`${EMU_DB_REST}/${path}.json?ns=${EMU_NS}${shallow ? "&shallow=true" : ""}`,
      { headers: { "Authorization": "Bearer owner" } });
    if (!res.ok) throw new Error(`listing -> ${res.status}`);
    return res.json();
  };
  const shape = (v) => (Array.isArray(v) ? "array" : v === null ? "null" : typeof v);

  // The visitor's one write: their own membership row, under a code they chose.
  const dense = `orgs/${slug}/sessions`;
  expect(await tryWrite(page, `${dense}/0/members/${uid}`, { at: Date.now() })).toBe("ALLOWED");
  const one = await listing(dense, true);
  expect(shallowKeysOf(one, dense)).toEqual(["0"]);

  await adminPut(`${dense}/1/created`, { at: Date.now(), by: "t" });
  await adminPut(`${dense}/2/created`, { at: Date.now(), by: "t" });
  const three = await listing(dense, true);
  expect(shallowKeysOf(three, dense).sort()).toEqual(["0", "1", "2"]);

  // With a gap: the shape an array would need a null for.
  const gapped = `orgs/${slug}-g/sessions`;
  await adminPut(`${gapped}/0/created`, { at: Date.now(), by: "t" });
  await adminPut(`${gapped}/2/created`, { at: Date.now(), by: "t" });
  const two = await listing(gapped, true);
  expect(shallowKeysOf(two, gapped).sort()).toEqual(["0", "2"]);

  /* The slug level is listed the same way, and a slug can be an integer too. */
  const slugs = shallowKeysOf(await listing("orgs", true), "orgs");
  expect(slugs).toContain(slug);

  const deep = await listing(dense, false);
  const line = `shallow listing of integer keys: one key -> ${shape(one)}, three keys -> ${shape(three)}, ` +
    `gapped -> ${shape(two)}; the same node read whole -> ${shape(deep)}`;
  test.info().annotations.push({ type: "emulator-shallow-shape", description: line });
  console.log(line);
});

test("rules: the roomChat author index records who spoke and is unreadable by everyone", async ({ page, browser }) => {
  /* Annex VI G12's roomChat limb. Two properties, and they pull against each
   * other — which is why the index is a separate tree rather than a field on
   * the turn:
   *   (a) the author is RECORDED, so a participant's chat can be erased;
   *   (b) NO CLIENT CAN READ IT, so recording it does not tell the room who
   *       said what. roomChat itself is room-readable and RTDB .read cascades,
   *       so a uid on the turn would have been visible to every roommate.
   * (b) cannot be shown by inspecting the rules — an absent .read is a denial
   * only if the root really is .read:false, which is what this proves. */
  await page.goto("/");
  const uidA = await waitForUid(page);
  const code = "RCA" + Date.now().toString(36).slice(-4).toUpperCase();
  const room = "Room 1";
  const turn = "t" + Date.now().toString(36);
  const authorPath = `roomChatAuthors/${code}/${room}/${turn}`;

  // ALLOW — a participant records themselves as the author. Positive control.
  expect(await tryWrite(page, authorPath, uidA),
    "writing one's own uid as the author must be allowed").toBe("ALLOWED");
  expect(await dbReadAsOwner(authorPath)).toBe(uidA);

  // DENY — the reads. Not even the writer may read it back.
  expect(await tryRead(page, authorPath),
    "the author of a turn must not be readable, even by its own author")
    .not.toBe("ALLOWED");
  expect(await tryRead(page, `roomChatAuthors/${code}/${room}`),
    "the room's author map must not be readable").not.toBe("ALLOWED");

  // DENY — write-once, so an author cannot be reassigned after the fact.
  expect(await tryWrite(page, authorPath, uidA),
    "overwriting an author row must be denied").not.toBe("ALLOWED");

  // DENY — attributing a turn to somebody else.
  const ctx = await browser.newContext();
  const p2 = await ctx.newPage();
  await useEmulator(p2);
  await p2.goto("/");
  const uidB = await waitForUid(p2);
  expect(uidB, "the second context must be a different user").not.toBe(uidA);
  expect(await tryWrite(p2, `roomChatAuthors/${code}/${room}/other`, uidA),
    "claiming a turn was written by someone else must be denied").not.toBe("ALLOWED");
  // ...while B attributing a turn to THEMSELVES still works, so the denial
  // above is about the forged uid and not about the path being unwritable.
  expect(await tryWrite(p2, `roomChatAuthors/${code}/${room}/mine`, uidB)).toBe("ALLOWED");
  await ctx.close();
});

test("rules: a participant cannot claim a room they were not assigned to (B1)", async ({ page, browser }) => {
  /* THE FIX FOR DPIA RISK B1, and the reason it needed a functional test: the
   * old rule was `auth.uid == $uid && !data.exists()` and nothing checked the
   * claimant had been PUT in that room. A participant who knew a session code
   * could claim any room and then read its simulated-patient chat, because
   * roomChat's own .read is expressed in terms of this claim.
   *
   * Structural inspection cannot show that the new predicate actually binds —
   * only that it mentions `pool`. So this drives both legs against the engine. */
  await page.goto("/");
  const uidA = await waitForUid(page);
  const code = "B1" + Date.now().toString(36).slice(-5).toUpperCase();
  const cidA = "cid-" + uidA.slice(0, 8);

  await adminPut(`sessions/${code}/created`, { at: Date.now(), by: "t" });
  await adminPut(`sessions/${code}/members/${uidA}`, true);
  await adminPut(`sessions/${code}/clientMapping/${cidA}`, uidA);
  await adminPut(`sessions/${code}/pool/${cidA}`, {
    name: "A", university: "Caen", year: 4, english: "B2", at: Date.now(),
    room: "Room 1",
  });

  const claim = `sessions/${code}/roomOf/${uidA}`;

  // DENY — the whole point. Assigned to Room 1, claiming Room 2.
  expect(await tryWrite(page, claim, { room: "Room 2", cid: cidA }),
    "claiming a room you were not assigned to must be denied").not.toBe("ALLOWED");

  // DENY — claiming with a clientId that is not yours, even for the right room.
  await adminPut(`sessions/${code}/clientMapping/cid-someone-else`, "uid-OTHER");
  await adminPut(`sessions/${code}/pool/cid-someone-else`, {
    name: "B", university: "Caen", year: 4, english: "B2", at: Date.now(),
    room: "Room 2",
  });
  expect(await tryWrite(page, claim, { room: "Room 2", cid: "cid-someone-else" }),
    "claiming via somebody else's clientId must be denied").not.toBe("ALLOWED");

  // ALLOW — the room they were actually put in. A positive control: without it
  // every denial above could be explained by the node being unwritable.
  expect(await tryWrite(page, claim, { room: "Room 1", cid: cidA }),
    "claiming your OWN assigned room must be allowed").toBe("ALLOWED");
  expect(await dbReadAsOwner(`${claim}/room`)).toBe("Room 1");

  // DENY — still write-once, so the claim cannot be moved afterwards.
  await adminPut(`sessions/${code}/pool/${cidA}/room`, "Room 2");
  expect(await tryWrite(page, claim, { room: "Room 2", cid: cidA }),
    "a claim must stay write-once even after the pool moves").not.toBe("ALLOWED");
});

/* ── G9: the last three session-only nodes, mirrored into the org tree ──
 *
 * `poll`, `rooms/$roomId/answerReplies` and `rooms/$roomId/observers` existed
 * only under `sessions/`. In the org tree they had no rule at all, so every
 * write to them failed CLOSED — a denial, not a hole, which is exactly why it
 * survived three separate hand audits without being noticed: an org-scoped
 * session simply lost the feature, silently.
 *
 * THE ALLOW LEGS ARE THE POINT HERE, not the denials. The bug was that nothing
 * could be written; a test that only asserted denials would have passed before
 * this change as well as after it. Each denial below is still paired with an
 * allow of the SAME payload, per the standing rule.
 */
test("rules: poll, answerReplies and observers work in the org tree (G9 parity)", async ({ page, browser }) => {
  const slug = "org" + Math.floor(Math.random() * 1e6);
  const sid = "s" + Math.floor(Math.random() * 1e6);
  const base = `orgs/${slug}/sessions/${sid}`;
  const room = "Room 1";

  await page.goto("/");
  const uidA = await waitForUid(page);
  expect(await tryWrite(page, `${base}/creatorUid`, uidA)).toBe("ALLOWED");
  const cidA = await claimRoom(page, base, room, uidA);

  const now = Date.now();
  const poll = { hardest: "the differential", feeling: "ok", by: "A", at: now };
  const observer = { at: now };
  const reply = { text: "a reply", by: "A", cid: cidA, at: now };

  // ── ALLOW: the owner can write all three. Before the mirror, every one of
  //    these was PERMISSION_DENIED for want of any rule.
  expect(await tryWrite(page, `${base}/poll/${cidA}`, poll),
    "org poll must be writable by its owner").toBe("ALLOWED");
  expect(await tryWrite(page, `${base}/rooms/${room}/observers/${cidA}`, observer),
    "org observers must be writable by its owner").toBe("ALLOWED");
  expect(await tryWrite(page, `${base}/rooms/${room}/answerReplies/e1/r1`, reply),
    "org answerReplies must be writable by a member").toBe("ALLOWED");

  // …and they really landed, read back with the owner bypass (OBSERVATION only).
  expect((await dbReadAsOwner(`${base}/poll/${cidA}`)).feeling).toBe("ok");
  expect((await dbReadAsOwner(`${base}/rooms/${room}/answerReplies/e1/r1`)).text).toBe("a reply");

  // ── DENY: a peer cannot write to another participant's cid-keyed slots.
  const ctxB = await browser.newContext();
  const tabB = await ctxB.newPage();
  await useEmulator(tabB);
  await tabB.goto("/");
  const uidB = await waitForUid(tabB);
  expect(uidB).not.toBe(uidA);

  const spoofPoll = await tryWrite(tabB, `${base}/poll/${cidA}`, { ...poll, feeling: "bad" });
  expect(spoofPoll, "a peer must not overwrite another participant's org poll answer")
    .not.toBe("ALLOWED");
  expect(String(spoofPoll)).toMatch(/PERMISSION_DENIED|permission_denied|denied/i);

  const spoofObs = await tryWrite(tabB, `${base}/rooms/${room}/observers/${cidA}`, observer);
  expect(spoofObs, "a peer must not write another participant's org observer mark")
    .not.toBe("ALLOWED");

  // The payload B was denied is valid — A lands it. Without this the two
  // denials above would also pass on an unsatisfiable rule.
  expect(await tryWrite(page, `${base}/poll/${cidA}`, { ...poll, feeling: "bad" }),
    "the owner lands the payload the peer was denied").toBe("ALLOWED");

  /* answerReplies. When this parity test was written the node had no gate at
     all — `auth != null && !closed` — and the line here asserted that a peer
     who had joined nothing COULD write one, "rather than glossed over". Since
     2026-10-14 it carries the room condition, or the facilitator's title, in
     BOTH trees (room-writes-room-bound.spec.js has the whole of it). B has
     joined nothing in this session: refused. */
  /* It names A's client id: the payload has to be one A can land, below, and
     a reply is accepted only under an id its writer owns. For B the id makes
     no difference here — B is refused for having no claim. */
  const peerReply = { text: "peer reply", by: "B", cid: cidA, at: Date.now() };
  const outsideReply = await tryWrite(tabB, `${base}/rooms/${room}/answerReplies/e1/r2`, peerReply);
  expect(outsideReply, "a user with no claim on this room must not write a reply in it")
    .not.toBe("ALLOWED");
  expect(String(outsideReply)).toMatch(/PERMISSION_DENIED|permission_denied|denied/i);
  expect(await dbReadAsOwner(`${base}/rooms/${room}/answerReplies/e1/r2`),
    "the refused reply did not land").toBeNull();
  // The payload B was denied is valid — A, a member of the room, lands it.
  expect(await tryWrite(page, `${base}/rooms/${room}/answerReplies/e1/r2`, peerReply),
    "a member of the room lands the payload the outsider was denied").toBe("ALLOWED");

  /* OWNERSHIP — what this node lacked until replies became owner-bound, and
     what the last lines of this test used to record as open ("If the last two
     lines now deny, replies have become owner-bound: update them, do not
     delete them"). Once B has joined the room — three writes, which the
     session code is enough for — B can write a reply under B's OWN client id,
     and can no longer write one under A's, nor rewrite or delete A's. The
     whole of it, in both trees: room-entries-author-bound.spec.js. */
  const cidB = await claimRoom(tabB, base, room, uidB);
  expect(cidB).not.toBe(cidA);
  expect(await tryWrite(tabB, `${base}/rooms/${room}/answerReplies/e1/r3`, { ...peerReply, cid: cidB }),
    "the same user, now a participant of the room, under their own client id").toBe("ALLOWED");
  const forged = await tryWrite(tabB, `${base}/rooms/${room}/answerReplies/e1/r4`, peerReply);
  expect(forged, "…but not under A's client id").not.toBe("ALLOWED");
  expect(String(forged)).toMatch(/PERMISSION_DENIED|permission_denied|denied/i);
  const rewritten = await tryWrite(tabB, `${base}/rooms/${room}/answerReplies/e1/r1`, { ...reply, text: "rewritten by B" });
  expect(rewritten, "a reply is its author's: a roommate can no longer rewrite it").not.toBe("ALLOWED");
  expect(String(rewritten)).toMatch(/PERMISSION_DENIED|permission_denied|denied/i);
  expect((await dbReadAsOwner(`${base}/rooms/${room}/answerReplies/e1/r1`)).text).toBe("a reply");
  // The allow leg: the same rewrite, by the reply's author.
  expect(await tryWrite(page, `${base}/rooms/${room}/answerReplies/e1/r1`, { ...reply, text: "rewritten by A" }),
    "the author rewrites their own reply").toBe("ALLOWED");

  await ctxB.close();
});
