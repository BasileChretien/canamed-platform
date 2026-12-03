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
 * else is tried again, three attempts in all, and then left for the next load.
 * Those three attempts are all a page load gets for a session: once they are
 * spent, or the report is in, later triggers in the same load send nothing
 * (the score panel is redrawn, and its completion saved again, on every
 * language change).
 *
 * DORMANT BY DEFAULT. Nothing is sent unless all of these hold:
 *   - window.CANAMED_LTI_GATEWAY names an https URL (firebase-config.js; null
 *     as shipped, and its origin must be in connect-src in both CSPs:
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
 * The attribute is absent until a grant is held. It then stays, also after
 * `reported` or a refusal has removed the grant, until the participant leaves
 * or switches session (clearLtiGrants() in script.js removes it). An answer
 * that arrives after that writes nothing.
 *
 * Loaded via CanamedLoader.ensureLtiComplete() from ltiReportCompletion() in
 * script.js, and only when a grant exists: a participant who did not come
 * from an LMS never fetches it. A CLASSIC script, like takehome.js and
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

/* One POST. Resolves to "reported" | "refused" | "retry", or "none" when
   there is no token to send. Never rejects. */
function _ltiPost(url, grant) {
  return Promise.resolve().then(_ltiIdToken).then((idToken) => {
    if (typeof idToken !== "string" || !idToken) return "none";
    return fetch(url + "/complete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ grant: grant, idToken: idToken, cid: clientId }),
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer"
    }).then((res) => res.json().then(
      (answer) => ltiCompletionStep(res.status, answer && answer.status),
      () => "retry"));
  }).catch(() => "retry");
}

/* The report for `code` is over for this page load: say so, and remember it. */
function _ltiSettle(code, state) {
  _ltiSettled[code] = state;
  _ltiState(state);
}

function _ltiAttempt(url, code, key, grant, i) {
  return _ltiPost(url, grant).then((step) => {
    // The participant left or switched session while the request was out:
    // clearLtiGrants() has already forgotten the grant and the state, and
    // nothing about the session they left is written back.
    if (sessionNum !== code) return;
    if (step === "none") return;
    if (step === "reported") {
      _ltiSet(LTI_DONE_PREFIX + code, "1");
      _ltiDrop(key);
      _ltiSettle(code, "reported");
      return;
    }
    if (step === "refused") {
      _ltiDrop(key);
      _ltiSettle(code, "failed");
      return;
    }
    if (i + 1 >= LTI_ATTEMPTS) {
      _ltiSettle(code, "failed");              // the grant stays for the next load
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
    const url = _ltiGatewayUrl();
    if (!grant || !url || !myRoom) return Promise.resolve();
    if (_ltiSettled[code]) {                   // this load's attempts are spent
      _ltiState(_ltiSettled[code]);            // (the caller had marked it pending)
      return Promise.resolve();
    }
    if (_ltiGet(LTI_DONE_PREFIX + code)) {     // already reported from this tab
      _ltiDrop(key);
      _ltiSettle(code, "reported");
      return Promise.resolve();
    }
    _ltiBusy = true;
    return Promise.resolve().then(() => _loadTestStatus("post")).then((rec) => {
      if (!rec || typeof rec.completedAt !== "number") return;
      return _ltiAttempt(url, code, key, grant, 0);
    }).catch(() => {}).then(() => { _ltiBusy = false; });
  } catch (e) {
    _ltiBusy = false;
    return Promise.resolve();
  }
}
