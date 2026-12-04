/* lti-complete.js — report a finished post-test to the LTI gateway (lazy chunk)
 *
 * A participant who arrived through an LMS launch holds a completion grant in
 * sessionStorage (see keepLtiGrant() in script.js). Once THEIR post-test is
 * finished, this tells the gateway, which checks it in the database with the
 * participant's own token and passes the completion on to the LMS:
 *
 *   POST <CANAMED_LTI_GATEWAY.url>/complete      Content-Type: application/json
 *   { "grant": <the ltig token>, "idToken": <Firebase ID token>, "cid": <client id> }
 *
 * Answers are JSON { ok, status }; ltiCompletionStep() in lib.js says what each
 * one means. In short: `reported` ends it; `refused` drops the grant; anything
 * else is tried again, three attempts in all, and then left for the next load
 * (or for the participant's Retry, ltiCompleteRetry()).
 *
 * What the participant sees is lti-status.js: this file tells it when a report
 * starts and how it ended (_ltiUi). How it ended is also kept for the tab, so
 * a reload shows it without sending again: canamed_lti_done:<code> is "1"
 * once reported, "0" once refused (a newer grant, from a new launch, clears
 * the "0").
 * Those three attempts are all a page load gets for a session: once they are
 * spent, or the report is in, later triggers in the same load send nothing
 * (the score panel is redrawn, and its completion saved again, on every
 * language change).
 *
 * Nothing is sent unless all of these hold:
 *   - window.CANAMED_LTI_GATEWAY names an https URL (firebase-config.js; null
 *     is off, and its origin must be in connect-src in both CSPs:
 *     tests/lti-completion.test.js pins the three to each other)
 *   - this tab holds a grant for the session it is in
 *   - the participant is in a room and the database shows their post-test with
 *     a numeric completedAt. That alone means "taken and finished": a skip
 *     writes `skipped: true` and no completedAt, and finishing later writes
 *     completedAt without clearing the flag, so `skipped` is not consulted
 *   - there is a real Firebase user to mint an ID token (never in LOCAL mode)
 *
 * It never blocks the page, never throws into the post-test flow and never
 * logs: the grant and the ID token are credentials. The state is exposed, for
 * tests and a later UI, as document.body.dataset.ltiCompletion:
 *   pending   a grant is held and nothing has been reported yet
 *   reported  the gateway confirmed
 *   failed    the gateway refused, or three attempts did not get through
 * It is absent until a grant or an outcome kept for the tab is found (after a
 * reload, a kept "1" alone sets `reported`, a kept "0" `failed`). It then
 * stays until the participant leaves or switches session (clearLtiGrants() in
 * script.js removes it). An answer that arrives after that writes nothing.
 *
 * Loaded via CanamedLoader.ensureLtiComplete() from ltiReportCompletion() in
 * script.js, and only when a grant or a kept outcome exists: a participant who
 * did not come from an LMS never fetches it. A CLASSIC script, like takehome.js and
 * data-rights.js, so the script.js top-level bindings it reads by bare name
 * (sessionNum, myRoom, clientId, auth, MODE, _loadTestStatus) and lib.js's
 * ltiGrantKey / ltiCompletionStep resolve as they do there.
 */
const LTI_DONE_PREFIX = "canamed_lti_done:";   // + session code, in sessionStorage
const LTI_ATTEMPTS = 3;
const LTI_RETRY_MS = [2000, 6000];             // before the 2nd and the 3rd attempt
const LTI_RETRY_CAP_MS = 15000;

let _ltiBusy = false;                          // one report at a time
const _ltiSettled = Object.create(null);       // session code -> final state, this page load

/* The configured gateway, or "": https only, no query, no trailing slash. */
function _ltiGatewayUrl() {
  const cfg = window.CANAMED_LTI_GATEWAY;
  const url = cfg && cfg.url;
  return (typeof url === "string" &&
    /^https:\/\/[^\s/?#]+(\/[^\s?#]*[^\s/?#])?$/.test(url)) ? url : "";
}

/* `retryMs` in the config overrides the pauses (the e2e spec shortens them). */
function _ltiRetryMs(i) {
  const cfg = window.CANAMED_LTI_GATEWAY;
  const own = cfg && cfg.retryMs;
  const ms = (Array.isArray(own) && typeof own[i] === "number" && own[i] >= 0)
    ? own[i] : LTI_RETRY_MS[i];
  return Math.min(ms, LTI_RETRY_CAP_MS);
}

function _ltiGet(key) {
  try { return sessionStorage.getItem(key); } catch (e) { return null; }
}
function _ltiSet(key, value) {
  try { sessionStorage.setItem(key, value); } catch (e) { /* blocked: nothing to keep */ }
}
function _ltiDrop(key) {
  try { sessionStorage.removeItem(key); } catch (e) { /* blocked: nothing stored */ }
}
function _ltiState(state) {
  try { document.body.dataset.ltiCompletion = state; } catch (e) { /* no body */ }
}

let _ltiEnded = 0;                             // results told, this page load

/* Tell lti-status.js (loaded on demand); never throws, never waits. */
function _ltiUi(ev) {
  if (ev.type === "result" || ev.type === "past") _ltiEnded++;
  try {
    const l = window.CanamedLoader;
    if (l && l.ensureLtiStatus) {
      l.ensureLtiStatus().then(() => window.CanamedLtiStatus.show(ev)).catch(() => {});
    }
  } catch (e) { /* no loader: nothing to show */ }
}

/* The participant's own ID token, or null when there is no real Firebase user.
   LOCAL mode has none, so nothing is sent there; the e2e spec supplies one
   through window._test_ltiIdToken, which nothing in the product sets. */
function _ltiIdToken() {
  if (MODE === "shared") {
    return (auth && auth.currentUser) ? auth.currentUser.getIdToken() : null;
  }
  const hook = window._test_ltiIdToken;
  return (typeof hook === "function") ? hook() : null;
}

/* One POST. Resolves to { step, report }: step is "reported" | "refused" |
   "retry", or "none" when there is no token to send; report is what
   lti-status.js words: { http, status } from the gateway, or { kind }:
   "signin" if the token failed; "network" if the request, or the reading of
   its body, was cut off; "service" if the body was not JSON (retried, whatever
   its HTTP code). Never rejects. */
function _ltiPost(url, grant) {
  let report = { kind: "signin" };
  return Promise.resolve().then(_ltiIdToken).then((idToken) => {
    if (typeof idToken !== "string" || !idToken) return { step: "none", report: report };
    report = { kind: "network" };
    return fetch(url + "/complete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ grant: grant, idToken: idToken, cid: clientId }),
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer"
    }).then((res) => res.json().then((answer) => {
      report = { http: res.status, status: answer && answer.status };
      return { step: ltiCompletionStep(report.http, report.status), report: report };
    }, (e) => {
      // The body: cut off while read (network), or not JSON (service).
      const cut = e && (e.name === "TypeError" || e.name === "AbortError");
      return { step: "retry", report: { kind: cut ? "network" : "service" } };
    }));
  }).catch(() => ({ step: "retry", report: report }));
}

/* The report for `code` is over for this page load: say so, and remember it. */
function _ltiSettle(code, state) {
  _ltiSettled[code] = state;
  _ltiState(state);
}

function _ltiAttempt(url, code, key, grant, i) {
  return _ltiPost(url, grant).then((r) => {
    const step = r.step;
    const result = Object.assign({ type: "result" }, r.report);
    // The participant left or switched session while the request was out:
    // clearLtiGrants() has already forgotten the grant and the state, and
    // nothing about the session they left is written back.
    if (sessionNum !== code) return;
    if (step === "none") {                     // not settled: Retry may mint one
      _ltiUi(result);
      return;
    }
    if (step === "reported") {
      _ltiSet(LTI_DONE_PREFIX + code, "1");
      _ltiDrop(key);
      _ltiSettle(code, "reported");
      _ltiUi(result);
      return;
    }
    if (step === "refused") {
      _ltiDrop(key);
      _ltiSet(LTI_DONE_PREFIX + code, "0");
      _ltiSettle(code, "failed");
      _ltiUi(result);
      return;
    }
    if (i + 1 >= LTI_ATTEMPTS) {
      _ltiSettle(code, "failed");              // the grant stays for the next load
      _ltiUi(result);
      return;
    }
    return new Promise((resolve) => setTimeout(resolve, _ltiRetryMs(i))).then(() => {
      // Only while this tab is still in that session with that grant.
      if (sessionNum !== code || _ltiGet(key) !== grant) return;
      return _ltiAttempt(url, code, key, grant, i + 1);
    });
  });
}

/* Report this participant's post-test if it is complete and not yet reported.
   Safe to call at any time and any number of times. Never rejects. */
function ltiCompleteRun() {
  try {
    if (_ltiBusy) return Promise.resolve();
    const code = sessionNum;
    const key = ltiGrantKey(code);
    const grant = key ? _ltiGet(key) : null;
    const done = _ltiGet(LTI_DONE_PREFIX + code);
    const url = _ltiGatewayUrl();
    if (!myRoom) return Promise.resolve();
    if (done === "1") {                        // already reported from this tab
      if (grant) _ltiDrop(key);
      _ltiSettle(code, "reported");
      _ltiUi({ type: "past", done: "1" });
      return Promise.resolve();
    }
    if (!grant) {                              // refused earlier: say so again
      if (done === "0") {
        _ltiState("failed");
        _ltiUi({ type: "past", done: "0" });
      }
      return Promise.resolve();
    }
    if (done) _ltiDrop(LTI_DONE_PREFIX + code); // this grant is newer than the refusal
    if (_ltiSettled[code]) {                   // this load's attempts are spent
      _ltiState(_ltiSettled[code]);            // (the caller had marked it pending)
      return Promise.resolve();
    }
    _ltiBusy = true;
    return Promise.resolve().then(() => _loadTestStatus("post")).then((rec) => {
      if (!rec || typeof rec.completedAt !== "number") return;
      if (!url) return _ltiUi({ type: "result", kind: "off" });
      _ltiUi({ type: "send" });
      return _ltiAttempt(url, code, key, grant, 0);
    }).catch(() => {}).then(() => { _ltiBusy = false; });
  } catch (e) {
    _ltiBusy = false;
    return Promise.resolve();
  }
}

/* The participant's Retry (lti-status.js): a fresh budget of attempts for
   this session in this load. A run that ends without a result (busy, no room,
   no grant, post-test unreadable) sends "back", so the card leaves "Sending…".
   Never rejects. */
function ltiCompleteRetry() {
  const before = _ltiEnded;
  try { delete _ltiSettled[sessionNum]; } catch (e) { /* nothing settled */ }
  return ltiCompleteRun().then(() => {
    if (_ltiEnded === before) _ltiUi({ type: "back" });
  });
}
