/* lti-status.test.js
 *
 * What a participant who came from their course's LMS is told
 * (lti-status.js, a lazy chunk):
 *
 *   1. on the join screen, one sentence saying they came from their course and
 *      whether a completion mark will be sent (arrivalKind);
 *   2. after the post-test, whether the mark was sent: sending, sent, or not
 *      sent with a reason they can act on, and a Retry where a retry can help
 *      (reasonOf + next, the state machine).
 *
 * The gateway answers { ok, status } (lti/src/complete.mjs, handleComplete):
 *
 *   200 reported        the LMS has the mark                         -> sent
 *   400/401/403/413     refused: bad or expired grant (12 h), caller
 *       refused         not in the session, cid not theirs, foreign
 *                       origin, wrong content type, body too large   -> refused
 *   409 not-complete    post-test record without completedAt, OR the
 *                       facilitator has not started the session or
 *                       moved the room to stage >= 2                 -> not-ready
 *   502 lms-unavailable the LMS token or score endpoint failed       -> lms
 *   502/503/500         database down, completion not configured,
 *       unavailable     unhandled                                    -> service
 *
 * and the browser adds three of its own: the request did not get through
 * (network), there was no sign-in token to send (signin), and the platform has
 * no gateway configured (off).
 *
 * Why these words: "refused" is final for the reporter (ltiCompletionStep in
 * lib.js drops the grant), so its message points to the one thing that can
 * work — opening the activity again from the course, which brings a new grant
 * — and offers no Retry. A 409 is most often a facilitator who has not yet
 * moved the group on, which the student can see and wait for; a Retry then
 * helps. The LMS and the service are outages a Retry a few minutes later can
 * clear. The mapping must never call a refusal retryable nor anything but a
 * 200 "reported" sent: that split is pinned against ltiCompletionStep below.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const PLATFORM = path.join(__dirname, "..", "docs", "Third_session", "PBL_platform");
const read = (f) => fs.readFileSync(path.join(PLATFORM, f), "utf8");
const lib = require(path.join(PLATFORM, "lib.js"));
const S = require(path.join(PLATFORM, "lti-status.js"));

/* ------------------------------------------------------- reason mapping */

test("each gateway answer maps to the reason the student is given", () => {
  const r = (http, status) => S.reasonOf({ http, status });
  assert.strictEqual(r(200, "reported"), "sent");
  for (const http of [400, 401, 403, 413]) assert.strictEqual(r(http, "refused"), "refused", "HTTP " + http);
  assert.strictEqual(r(409, "not-complete"), "not-ready");
  assert.strictEqual(r(502, "lms-unavailable"), "lms");
  for (const http of [500, 502, 503]) assert.strictEqual(r(http, "unavailable"), "service", "HTTP " + http);
  assert.strictEqual(S.reasonOf({ kind: "network" }), "network");
  assert.strictEqual(S.reasonOf({ kind: "signin" }), "signin");
  assert.strictEqual(S.reasonOf({ kind: "off" }), "off");
  /* An answer whose body is not JSON (a proxy's HTML 413 or 502 page): the
     reporter retries it whatever its code, keeps the grant and stores no "0",
     so it must not be worded as a refusal. lti-complete.js reports it as
     { kind: "service" } (pinned in lti-completion.test.js). */
  assert.strictEqual(S.reasonOf({ kind: "service" }), "service");
});

test("answers outside the contract are an outage, never success, never a refusal", () => {
  const r = (http, status) => S.reasonOf({ http, status });
  assert.strictEqual(r(200, "not-complete"), "service");
  assert.strictEqual(r(200, undefined), "service");
  assert.strictEqual(r(204, "reported"), "service");
  assert.strictEqual(r(503, "reported"), "service");
  assert.strictEqual(r(404, "refused"), "service");
  assert.strictEqual(r(429, undefined), "service");
  assert.strictEqual(r("403", "refused"), "service");
  assert.strictEqual(S.reasonOf(null), "service");
  assert.strictEqual(S.reasonOf({ kind: "elsewhere" }), "service");
});

test("the words agree with what the reporter does: sent = reported, refused = no retry", () => {
  const statuses = ["reported", "refused", "not-complete", "lms-unavailable", "unavailable", undefined];
  for (let http = 100; http < 600; http++) {
    for (const status of statuses) {
      const step = lib.ltiCompletionStep(http, status);
      const s = S.next({ state: "sending" }, { type: "result", http, status });
      const what = "HTTP " + http + " " + status;
      if (step === "reported") assert.strictEqual(s.state, "sent", what);
      else assert.strictEqual(s.state, "notsent", what);
      if (step === "refused") assert.strictEqual(s.retry, false, what + ": the grant is gone, Retry cannot help");
      if (step === "retry") assert.strictEqual(s.retry, true, what + ": the grant is kept, Retry can help");
    }
  }
  /* Non-JSON bodies: the reporter's step is "retry" for every code (its
     res.json() rejects; see the reporter test), and the words agree. */
  const nonJson = S.next({ state: "sending" }, { type: "result", kind: "service" });
  assert.deepStrictEqual(nonJson, { state: "notsent", reason: "service", retry: true });
});

/* ------------------------------------------------------- state machine */

test("state machine: sending, then sent or not sent", () => {
  let s = S.next(undefined, { type: "send" });
  assert.deepStrictEqual(s, { state: "sending" });
  assert.deepStrictEqual(S.next(s, { type: "result", http: 200, status: "reported" }), { state: "sent" });
  assert.deepStrictEqual(S.next(s, { type: "result", http: 409, status: "not-complete" }),
    { state: "notsent", reason: "not-ready", retry: true });
  assert.deepStrictEqual(S.next(s, { type: "result", http: 403, status: "refused" }),
    { state: "notsent", reason: "refused", retry: false });
});

test("state machine: Retry only from a retryable not-sent", () => {
  const retryable = { state: "notsent", reason: "lms", retry: true };
  const final = { state: "notsent", reason: "refused", retry: false };
  assert.deepStrictEqual(S.next(retryable, { type: "retry" }), { state: "sending", prev: retryable });
  assert.strictEqual(S.next(final, { type: "retry" }), final);
  assert.deepStrictEqual(S.next({ state: "idle" }, { type: "retry" }), { state: "idle" });
  assert.deepStrictEqual(S.next({ state: "sending" }, { type: "retry" }), { state: "sending" });
});

test("state machine: a Retry whose run ends without a result goes back, never stays on sending", () => {
  /* ltiCompleteRetry() sends "back" when the run it started told nothing
     (another run busy, no room, no grant, post-test unreadable): the card
     returns to the not-sent message it left, with its Retry. */
  const net = { state: "notsent", reason: "network", retry: true };
  const sending = S.next(net, { type: "retry" });
  assert.strictEqual(S.next(sending, { type: "back" }), net);
  /* The run's own "send" keeps where it came from. */
  const sent2 = S.next(sending, { type: "send" });
  assert.deepStrictEqual(sent2, { state: "sending", prev: net });
  assert.strictEqual(S.next(sent2, { type: "back" }), net);
  /* "back" after a result changes nothing; nor from idle or a first send. */
  const after = S.next(sending, { type: "result", http: 200, status: "reported" });
  assert.deepStrictEqual(S.next(after, { type: "back" }), { state: "sent" });
  assert.deepStrictEqual(S.next({ state: "idle" }, { type: "back" }), { state: "idle" });
  assert.deepStrictEqual(S.next({ state: "sending" }, { type: "back" }), { state: "sending" });
});

test("state machine: sent is final until the participant leaves the session", () => {
  const sent = { state: "sent" };
  for (const ev of [{ type: "send" }, { type: "retry" }, { type: "result", http: 403, status: "refused" },
    { type: "past", done: "0" }, { type: "result", kind: "network" }]) {
    assert.strictEqual(S.next(sent, ev), sent, JSON.stringify(ev));
  }
  assert.deepStrictEqual(S.next(sent, { type: "reset" }), { state: "idle" });
});

test("state machine: a reload restores the outcome kept for the tab", () => {
  assert.deepStrictEqual(S.next(undefined, { type: "past", done: "1" }), { state: "sent" });
  assert.deepStrictEqual(S.next(undefined, { type: "past", done: "0" }),
    { state: "notsent", reason: "refused", retry: false });
  for (const done of [undefined, null, "", "2", 1]) {
    assert.deepStrictEqual(S.next(undefined, { type: "past", done }), { state: "idle" }, String(done));
  }
});

test("state machine: unknown events change nothing", () => {
  const s = { state: "notsent", reason: "lms", retry: true };
  for (const ev of [undefined, null, {}, { type: "nope" }]) assert.strictEqual(S.next(s, ev), s);
});

/* ------------------------------------------------------- the words */

const REASONS = ["not-ready", "refused", "lms", "service", "network", "signin", "off"];
const RETRYABLE = ["not-ready", "lms", "service", "network", "signin"];

test("every state has a message, and only retryable reasons mention Retry", () => {
  assert.strictEqual(S.textOf({ state: "idle" }), "");
  assert.match(S.textOf({ state: "sending" }), /^Sending your completion mark/);
  assert.match(S.textOf({ state: "sent" }), /^Completion mark sent/);
  for (const reason of REASONS) {
    const retry = RETRYABLE.includes(reason);
    const t = S.textOf({ state: "notsent", reason, retry });
    assert.match(t, /^Completion mark not sent/, reason);
    assert.strictEqual(/Retry sending/.test(t), retry, reason + ": names the Retry button only when it is shown");
  }
  assert.match(read("index.html"), /id="lti-retry"[^>]*>Retry sending</, "the button's label is the one the messages name");
});

test("the messages are plain: no protocol words, no status codes", () => {
  const all = Object.values(S.STATUS).concat(Object.values(S.ARRIVAL));
  for (const t of all) {
    assert.ok(!/\b(LTI|LMS|grant|token|HTTP|gateway|\d{3})\b/.test(t), "jargon in: " + t);
    assert.ok(t.length < 330, "too long to read at a glance: " + t);
  }
  assert.match(S.STATUS.refused, /open the activity again from your course page/i,
    "a refusal says the one thing that can work");
  assert.match(S.STATUS.refused, /12 hours/, "the pass lifetime, as lti/README.md states it");
  /* The gateway answers the same 401 "refused" for a bad pass and for a
     Firebase ID token that fails verification (lti/src/complete.mjs, run),
     and 403 for a caller not in the session: the client cannot tell them
     apart, so the one message names all three. */
  assert.match(S.STATUS.refused, /course link, your sign-in or your place in this session/);
  const complete = fs.readFileSync(path.join(__dirname, "..", "lti", "src", "complete.mjs"), "utf8");
  assert.match(complete, /new Refusal\(401, "refused", "idToken: "/, "the sign-in failure is still a 401 refused");
  assert.match(complete, /new Refusal\(403, "refused", "caller is not in the session"\)/);
  assert.match(S.STATUS["not-ready"], /facilitator/);
});

test("the arrival sentence follows what the launch carried", () => {
  const hint = { role: "student", name: "" };
  assert.strictEqual(S.arrivalKind({ hint, grant: "g", problem: "" }, true), "mark");
  assert.strictEqual(S.arrivalKind({ hint: null, grant: "g", problem: "" }, true), "mark",
    "a grant alone (the ticket dropped by a fast clock) still sends a mark");
  assert.strictEqual(S.arrivalKind({ hint, grant: "g", problem: "" }, false), "nomark",
    "no gateway configured: no promise of a mark");
  assert.strictEqual(S.arrivalKind({ hint, grant: "", problem: "" }, true), "nomark",
    "the course offered no score service");
  assert.strictEqual(S.arrivalKind({ hint: { role: "facilitator", name: "" }, grant: "g", problem: "" }, true), "teacher");
  assert.strictEqual(S.arrivalKind({ hint, grant: "", problem: "expired" }, true), "expired");
  assert.strictEqual(S.arrivalKind({ hint: null, grant: "", problem: "unreadable" }, true), "unreadable");
  assert.strictEqual(S.arrivalKind({ hint: null, grant: "", problem: "anything" }, true), "unreadable");
  assert.strictEqual(S.arrivalKind(null, true), "");
  assert.match(S.ARRIVAL.mark, /completion mark/);
  for (const k of ["expired", "unreadable"]) {
    assert.match(S.ARRIVAL[k], /still join with the session code/, k + ": an ordinary join stays open");
  }
});

/* ------------------------------------------------------- wiring */

test("the chunk is lazy: registered in the loader, precached, never on the splash", () => {
  const loader = read("script-loader.js");
  assert.match(loader, /function ensureLtiStatus\(\)\s*\{\s*return loadScript\(v\("lti-status\.js"\)\);\s*\}/);
  assert.match(loader, /^\s*ensureLtiStatus,\s*$/m);
  assert.match(read("sw.js"), /^\s*"\/lti-status\.js",\s*$/m);
  assert.ok(!/lti-status\.js\?v=/.test(read("index.html")), "index.html must not load it eagerly");
  const script = read("script.js");
  assert.ok(!/Completion mark|learning platform/.test(script), "script.js keeps no copy of the words");
});

test("script.js shows the arrival for every launch it read, and forgets it on leaving", () => {
  const script = read("script.js");
  /* captureLtiHandoff keeps whatever was read when there is a ?s= code, so an
     unusable launch reaches the join screen with its problem. */
  assert.match(script, /if \(code\) _ltiHandoff = Object\.assign\(read, \{ code: ltiCanonCode\(code\) \}\);/);
  const apply = script.slice(script.indexOf("\nfunction applyLtiHandoff("));
  assert.match(apply.slice(0, apply.indexOf("\n}")),
    /if \(!h \|\| h\.code !== ltiCanonCode\(code\)\) return false;\s*ltiUi\("arrival", h\);/);
  /* clearLtiGrants resets the notice and the status when the chunk is there;
     when it is not, the call throws inside the existing try and nothing is
     fetched (a participant who never came from an LMS never loads it). */
  const clear = script.slice(script.indexOf("\nfunction clearLtiGrants("));
  assert.match(clear.slice(0, clear.indexOf("\n}")),
    /delete document\.body\.dataset\.ltiCompletion;\s*window\.CanamedLtiStatus\.reset\(\);\s*\} catch \(e\) \{\}/);
  assert.match(script, /function ltiUi\(fn, arg\) \{\s*const l = window\.CanamedLoader;\s*if \(l && l\.ensureLtiStatus\) l\.ensureLtiStatus\(\)\.then\(\(\) => window\.CanamedLtiStatus\[fn\]\(arg\)\)\.catch\(\(\) => \{\}\);/);
});

test("the status is a polite live region outside the post-test body, and no alert() is used", () => {
  const html = read("index.html");
  const tag = /<p [^>]*id="lti-status"[^>]*>/.exec(html);
  assert.ok(tag, "index.html has no #lti-status");
  assert.match(tag[0], /role="status"/);
  assert.match(tag[0], /aria-live="polite"/);
  assert.ok(!/hidden/.test(tag[0]), "a live region must be in the page before its text arrives");
  const card = html.slice(html.indexOf('id="posttest-card"'), html.indexOf('id="survey-card"'));
  assert.ok(card.includes('id="lti-status"') && card.includes('id="lti-retry"'), "in the post-test card");
  assert.ok(card.indexOf('id="posttest-body"') < card.indexOf('id="lti-status"'),
    "after #posttest-body, whose innerHTML is rebuilt on every question");
  assert.match(html, /<p class="lti-note" id="lti-arrival" hidden><\/p>/);
  for (const f of ["lti-status.js", "lti-complete.js"]) {
    assert.ok(!/\balert\(|\bconfirm\(/.test(read(f)), f + " uses a native dialog");
  }
  assert.ok(!/console\./.test(read("lti-status.js")));
});

test("the admin guide quotes the student's words as lti-status.js has them", () => {
  const guide = fs.readFileSync(path.join(__dirname, "..", "docs", "LTI_ADMIN_GUIDE.md"), "utf8");
  const quoted = [...guide.matchAll(/^\| "…([^"]+)" \| /gm)].map((m) => m[1]);
  assert.strictEqual(quoted.length, 7, "the guide's status table was not read");
  const all = Object.values(S.STATUS).join("\n");
  for (const q of quoted) assert.ok(all.includes(q), "lti-status.js no longer says: " + q);
  const flat = guide.replace(/\s+/g, " ");
  for (const t of [S.STATUS.sending, S.STATUS.sent]) assert.ok(flat.includes(t), "the guide does not quote: " + t);
});
