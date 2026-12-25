"use strict";
/* tests/call-before-claim.test.js
 *
 * The call button's writes wait for the participant's room claim.
 *
 * Since #457 the call for help — and the `help` entry the button writes to the
 * room's event log — need a room claim. startRoom() issues the claim as the
 * room appears (a read, then a write), and the button is live before it lands:
 * a press in that moment was refused, silently. Reproduced on the emulator by
 * holding the claim's write in transit (tests-e2e/emulator/call-before-claim.spec.js,
 * red before this change). Now every participant write of the button goes
 * through `_afterClaim()`, which waits for `roomClaimSettled`; startRoom()
 * settles it on every outcome of the claim, and after ten seconds whatever
 * happens, so a stuck claim never holds a call for good.
 *
 * This file pins the text; the emulator spec is the behaviour.
 */

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const P = path.join(__dirname, "..", "docs", "Third_session", "PBL_platform");
const SCRIPT = fs.readFileSync(path.join(P, "script.js"), "utf8").replace(/\r\n/g, "\n");

function bodyOf(src, name) {
  const start = src.indexOf("\nfunction " + name + "(");
  assert.notStrictEqual(start, -1, name + "() not found");
  const end = src.indexOf("\nfunction ", start + 1);
  return src.slice(start, end === -1 ? undefined : end);
}
const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'])\/\/.*$/gm, "$1");

/* The spans of every `_afterClaim( … )` call, by bracket matching. */
function afterClaimSpans(src) {
  const spans = [];
  let i = src.indexOf("_afterClaim(");
  while (i !== -1) {
    let depth = 0, j = i + "_afterClaim".length;
    for (; j < src.length; j++) {
      if (src[j] === "(") depth++;
      else if (src[j] === ")" && --depth === 0) break;
    }
    spans.push([i, j]);
    i = src.indexOf("_afterClaim(", j);
  }
  return spans;
}
function writesOutside(src, re) {
  const spans = afterClaimSpans(src);
  const out = [];
  for (const m of src.matchAll(re)) {
    if (!spans.some(([a, b]) => m.index > a && m.index < b)) out.push(m[0]);
  }
  return out;
}

test("the helper waits for the claim", () => {
  assert.match(code(SCRIPT), /const _afterClaim = \(write\) => roomClaimSettled\.then\(write\);/);
  assert.match(code(SCRIPT), /\nlet roomClaimSettled = Promise\.resolve\(\);/,
    "roomClaimSettled must exist, already settled, for LOCAL mode and before any room");
});

test("every participant write of the call button waits for the claim", () => {
  for (const name of ["initCallProf", "_callFacilitatorToAdvance"]) {
    const body = code(bodyOf(SCRIPT, name));
    /* The facilitator's "Resolve call" is not a participant write: the rule's
       facilitator half admits it with or without a claim. */
    const participant = body.replace("if (isRoomAdmin) { refCallForHelp.remove(); return; }", "");
    const writes = [...participant.matchAll(/refCallForHelp\.(set|remove|update)\(|logEvent\(myRoom, "help"/g)];
    assert.ok(writes.length >= (name === "initCallProf" ? 5 : 2), `${name}(): writes not found — the check would pass on nothing`);
    assert.deepStrictEqual(writesOutside(participant, /refCallForHelp\.(set|remove|update)\(|logEvent\(myRoom, "help"/g), [],
      `${name}() writes the call (or its help event) without waiting for the room claim`);
  }
  /* The matcher itself must see a write outside a span. */
  assert.deepStrictEqual(writesOutside("a(); refCallForHelp.set(x); _afterClaim(() => refCallForHelp.remove());",
    /refCallForHelp\.(set|remove)\(/g), ["refCallForHelp.set("]);
});

test("startRoom settles the claim on every outcome, and after ten seconds regardless", () => {
  const body = code(bodyOf(SCRIPT, "startRoom"));
  assert.match(body, /roomClaimSettled = Promise\.resolve\(\);/, "a room entered without a claim attempt must not wait");
  assert.match(body, /roomClaimSettled = new Promise\(\(r\) => \{ _settle = r; setTimeout\(r, 10000\); \}\);/,
    "the claim's promise, with its ten-second cap");
  const claim = body.slice(body.indexOf("const _claimRoomOf"), body.indexOf("_claimRoomOf(true);"));
  assert.ok(claim.length > 200, "_claimRoomOf not captured");
  /* landed or found; re-read after a denial; given up */
  assert.match(claim, /: ref\.set\(\{ room: myRoom, cid: clientId \}\)\)\)\n\s*\.then\(_settle\)/);
  assert.match(claim, /_notConfirmed\)\.then\(_settle, _settle\);/);
  assert.match(claim, /_notConfirmed\(\);\n\s*_settle\(\);/);
});

test("a reveal and a team-name save wait for the claim too", () => {
  /* Both need a claim on THIS room (#457) and raced it the same way: measured
     on the emulator (the second and third tests of call-before-claim.spec.js,
     red before this change). reveal() is also what the LLM chat's unlocks
     call. */
  const reveal = code(bodyOf(SCRIPT, "reveal"));
  assert.match(reveal, /revealedRef\.child\(id\)\.transaction\(/, "reveal() no longer writes by transaction");
  assert.deepStrictEqual(writesOutside(reveal, /(refRevealed|revealedRef)\.child\(id\)\.transaction\(|logEvent\([a-zA-Z]+, "reveal"/g), [],
    "reveal() writes before the room claim has settled");
  /* …and writes where it was CLICKED. refRevealed follows the stage, so it is
     captured before the wait (a reveal clicked in section 1 landed in section
     2's list when the room moved on meanwhile — red on the emulator, #464
     review). A move to another room drops the write. */
  const wait = reveal.indexOf("_afterClaim(");
  const capture = reveal.indexOf("const revealedRef = refRevealed, room = myRoom;");
  assert.ok(capture !== -1 && capture < wait, "reveal() must capture its list and room before waiting");
  assert.match(reveal.slice(wait), /if \(myRoom !== room\) return;/);
  assert.match(reveal.slice(wait), /logEvent\(room, "reveal"/);
  const team = code(bodyOf(SCRIPT, "initTeamName"));
  assert.match(team, /refTeamName\.set\(v\)/, "initTeamName() no longer sets the name");
  assert.deepStrictEqual(writesOutside(team, /refTeamName\.(set|update|remove|transaction)\(/g), [],
    "the team-name save writes before the room claim has settled");
  /* The name typed in one room is not written into another after a move. */
  const tWait = team.indexOf("_afterClaim(");
  const tCapture = team.indexOf("const room = myRoom;");
  assert.ok(tCapture !== -1 && tCapture < tWait, "the team-name save must capture its room before waiting");
  assert.match(team.slice(tWait), /refTeamName && myRoom === room \? refTeamName\.set\(v\)/);
});

test("the patient chat is mounted at once, for the room still open, and reads after the claim", () => {
  /* Its listener READS roomChat/, which the rules open to the claim holder:
     attached earlier it is refused and dropped. Behaviour:
     tests-e2e/emulator/chat-first-entry.spec.js. */
  const body = code(bodyOf(SCRIPT, "startRoom"));
  const chain = body.slice(body.indexOf("const entered = refStage;"));
  assert.ok(chain.length > 100 && chain.length < body.length, "the chat's start was not found in startRoom()");
  const guard = chain.indexOf("if (!myRoom || refStage !== entered) return;");
  const start = chain.indexOf("window.modALLMInit(roomClaimSettled);");
  assert.ok(guard > 0 && start > guard, "the room check, then the chat, given the claim's promise");
  assert.ok(!chain.slice(0, start).includes("return roomClaimSettled"), "the panel itself does not wait for the claim");
  assert.strictEqual(code(SCRIPT).split("window.modALLMInit(").length - 1, 1, "the chat is started in one place only");
});

test("the chat listens after the claim, listens again when refused, and stops with the room", () => {
  const init = code(fs.readFileSync(path.join(P, "modA-llm-init.js"), "utf8").replace(/\r\n/g, "\n"));
  assert.match(init, /claimSettled\.then\(_listenToChat\);\n\s*else _listenToChat\(\);/);
  assert.strictEqual(init.split('refs.chat.on("child_added"').length - 1, 1, "one listener, inside _listenToChat()");
  const refused = init.slice(init.indexOf("function _onChatRefused("), init.indexOf("function _listenToChat("));
  assert.match(refused, /if \(destroyed\) return;/);
  assert.match(refused, /setTimeout\(_listenToChat, /);
  assert.doesNotMatch(refused, /turns\.length = 0|_rebuildForSlot/, "what was read stays on screen");
  assert.match(init, /if \(turns\.some\(function \(x\) \{ return x\.__key === snap\.key; \}\)\) return;/, "a replayed turn is not shown twice");
  const submit = init.slice(init.indexOf("function _onSubmit("), init.indexOf("bridge.submit(text)"));
  assert.match(submit, /if \(!readable\) \{ _holdQuestion\(\); return; \}\n\s*inputEl\.value = "";/, "a question the rules would refuse is held, not lost");
  const destroy = init.slice(init.indexOf("function destroy("), init.indexOf("window.modALLMRuntime = {"));
  assert.match(destroy, /destroyed = true;\s*clearTimeout\(relistenTimer\);/);
});
