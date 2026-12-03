/* tests-e2e/emulator/answer-history.spec.js
 *
 * Point 4 (research integrity): editing an answer used to overwrite `text`
 * in place, losing the wording history. editAnswer now snapshots the
 * superseded text into an append-only `edits/$editId` log under the entry.
 *
 * Exercises the REAL database.rules.json via the emulator:
 *   - a participant can create an answer entry and append an edit snapshot
 *   - the snapshot shape is bounded by .validate (an over-long body is
 *     rejected even though the entry's write rule cascades to its author)
 *   - the snapshot is readable back by a session member
 */

// @ts-check
const { test, expect, useEmulator, claimRoom } = require("./fixtures.js");

async function waitForUid(page) {
  await page.waitForFunction(() => {
    try { return !!(window.firebase && firebase.auth && firebase.auth().currentUser); }
    catch (_) { return false; }
  }, { timeout: 20_000 });
  return page.evaluate(() => firebase.auth().currentUser.uid);
}

function tryWrite(page, path, value) {
  return page.evaluate(async ({ p, v }) => {
    try { await firebase.database().ref(p).set(v); return "ALLOWED"; }
    catch (e) { return (e && (e.code || e.message)) || "DENIED"; }
  }, { p: path, v: value });
}

test("rules: answer edit history is appended + bounded (point 4)", async ({ page }) => {
  const code = "ans-" + Date.now().toString(36) + Math.floor(Math.random() * 1e4);
  const entry = `sessions/${code}/rooms/Room 1/answers/moduleA/e1`;

  await page.goto("/");
  const uid = await waitForUid(page);

  // Join as a member so the membership-gated session .read lets us read back.
  expect(await tryWrite(page, `sessions/${code}/members/${uid}`, { at: Date.now() }))
    .toBe("ALLOWED");
  /* …and claim ROOM membership, which answers/moduleA now requires (2026-07-31:
     it was the last participant-writable node with no room gate). This is not a
     workaround — it mirrors the client, which claims
     `rooms/<roomId>/uidMembers/<uid>` on room entry BEFORE any gameplay write,
     exactly as hypotheses / scoring / votes already required. Without it this
     spec was proving that a NON-member of the room could write answers. */
  /* The client id is kept: an answer is accepted only under an id its writer
     owns (addAnswer() sends the tab's own), and only its author appends to its
     history or overwrites its text — which is what editAnswer() does. */
  const cid = await claimRoom(page, `sessions/${code}`, "Room 1", uid);

  // Create the answer, then append a snapshot of the superseded text.
  expect(await tryWrite(page, entry, { text: "v0", by: "A", cid, at: Date.now() }))
    .toBe("ALLOWED");
  expect(await tryWrite(page, `${entry}/edits/ed1`, { text: "v0", by: "A", at: Date.now() }))
    .toBe("ALLOWED");

  // Overwrite the live text in place — the current value still moves forward.
  expect(await tryWrite(page, `${entry}/text`, "v1")).toBe("ALLOWED");

  // The .validate cap holds even though write authority cascades from the
  // entry rule to its author: an over-long snapshot body is rejected.
  const tooLong = await tryWrite(page, `${entry}/edits/ed2`,
    { text: "x".repeat(1001), by: "A", at: Date.now() });
  expect(tooLong).not.toBe("ALLOWED");
  expect(String(tooLong)).toMatch(/PERMISSION_DENIED|permission_denied|denied/i);

  // The superseded version is recoverable by a member.
  const recovered = await page.evaluate(async (p) => {
    const snap = await firebase.database().ref(p + "/edits/ed1/text").get();
    return snap.val();
  }, entry);
  expect(recovered).toBe("v0");
});

test("rules: deleted answer body is retained append-only in answersDeleted", async ({ page }) => {
  const code = "del-" + Date.now().toString(36) + Math.floor(Math.random() * 1e4);
  const room = "Room 1";
  const delPath = `sessions/${code}/rooms/${room}/answersDeleted/d1`;

  await page.goto("/");
  const uid = await waitForUid(page);
  expect(await tryWrite(page, `sessions/${code}/members/${uid}`, { at: Date.now() }))
    .toBe("ALLOWED");
  /* Claim ROOM membership, which answersDeleted now requires (2026-07-31). As
     with the edit-history test above this mirrors the client — deleteAnswer()
     only ever runs from inside a room the participant has entered, and entry
     claims uidMembers before any gameplay write. Without it this spec was
     demonstrating that a non-member of the room could archive a body here. */
  await claimRoom(page, `sessions/${code}`, room, uid);

  // A withdrawn point's body is archived here before the live entry is removed.
  expect(await tryWrite(page, delPath,
    { text: "a withdrawn clinical point", by: "A", module: "moduleA", at: Date.now() }))
    .toBe("ALLOWED");

  // Append-only: a second write to the SAME id is denied (history can't be rewritten).
  const rewrite = await tryWrite(page, delPath,
    { text: "tampered", by: "A", module: "moduleA", at: Date.now() });
  expect(rewrite).not.toBe("ALLOWED");
  expect(String(rewrite)).toMatch(/PERMISSION_DENIED|permission_denied|denied/i);

  // Over-long body is rejected by .validate.
  const tooLong = await tryWrite(page, `sessions/${code}/rooms/${room}/answersDeleted/d2`,
    { text: "x".repeat(1001), by: "A", module: "moduleA", at: Date.now() });
  expect(tooLong).not.toBe("ALLOWED");

  // The archived body is recoverable by a member.
  const body = await page.evaluate(async (p) => {
    const snap = await firebase.database().ref(p + "/text").get();
    return snap.val();
  }, delPath);
  expect(body).toBe("a withdrawn clinical point");
});
