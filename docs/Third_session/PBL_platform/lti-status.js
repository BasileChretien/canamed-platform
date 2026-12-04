/* lti-status.js — what a participant who came from an LMS (LTI 1.3 launch)
 * is told: on the join screen, that they came from their course; after the
 * post-test, whether the completion mark was sent (lazy chunk).
 *
 * Loaded only for LMS arrivals: by ltiUi() in script.js when a launch is read,
 * and by lti-complete.js when it reports. English only (owner's decision).
 * reasonOf() and next() are pure; tests/lti-status.test.js drives them.
 */
(function (root) {
  "use strict";

  const ARRIVAL = {
    mark: "You came here from your course's learning platform: when you finish the quiz " +
      "at the end of the workshop, CaNaMED will send your course a completion mark.",
    nomark: "You came here from your course's learning platform, which filled in the " +
      "session code; this link does not send a completion mark to your course.",
    teacher: "You came here from your course's learning platform as a teacher: enter the " +
      "session password below to run this session.",
    expired: "Your link from your course's learning platform has expired, so it cannot send " +
      "a completion mark. You can still join with the session code shown here; for a " +
      "completion mark, open the activity again from your course page.",
    unreadable: "Your link from your course's learning platform could not be read, so it " +
      "cannot send a completion mark. You can still join with the session code shown here; " +
      "for a completion mark, open the activity again from your course page."
  };

  const NOT_SENT = "Completion mark not sent: ";
  const STATUS = {
    sending: "Sending your completion mark to your course…",
    sent: "Completion mark sent: your course has received it.",
    "not-ready": "Completion mark not sent yet: CaNaMED cannot yet confirm that your group " +
      "has reached the wrap-up. When your facilitator has moved your group on, press Retry sending.",
    refused: NOT_SENT + "CaNaMED could not confirm your course link, your sign-in or your " +
      "place in this session. A course link lasts 12 hours: open the activity again from " +
      "your course page and join this session again; CaNaMED will then try again.",
    lms: NOT_SENT + "your course's learning platform did not accept it just now. " +
      "Press Retry sending in a few minutes.",
    service: NOT_SENT + "CaNaMED's connection to your course is not working just now. " +
      "Press Retry sending in a few minutes; if it keeps failing, tell your facilitator.",
    network: NOT_SENT + "your device could not reach CaNaMED's course connection. " +
      "Check that you are online, then press Retry sending.",
    signin: NOT_SENT + "CaNaMED could not confirm your sign-in. Press Retry sending; " +
      "if that fails, reload the page.",
    off: NOT_SENT + "this CaNaMED site is not set up to send completion marks. " +
      "Tell your facilitator."
  };

  /* Reasons a Retry can change. */
  const RETRY = { "not-ready": 1, lms: 1, service: 1, network: 1, signin: 1 };

  /* One finished report, as lti-complete.js saw it: { http, status } from the
     gateway, or { kind: "network" | "signin" | "off" | "service" } ("service":
     an answer that was not JSON). Same split as ltiCompletionStep() in lib.js:
     200 "reported" is sent, 400/401/403/413 refuse, anything else may be
     tried again. */
  function reasonOf(r) {
    if (!r || typeof r !== "object") return "service";
    if (r.kind === "network" || r.kind === "signin" || r.kind === "off" || r.kind === "service") return r.kind;
    if (r.http === 200 && r.status === "reported") return "sent";
    if (r.http === 400 || r.http === 401 || r.http === 403 || r.http === 413) return "refused";
    if (r.http === 409) return "not-ready";
    if (r.status === "lms-unavailable") return "lms";
    return "service";
  }

  /* The status: idle | sending | sent | notsent (+ reason, retry). Events:
     send, result (a report as above), past ({ done: "1" sent | "0" refused,
     as stored before a reload}), retry, back (a Retry's run ended with no
     result: return to the not-sent state it left), reset. Sent is final
     until reset. "sending" remembers, as prev, the not-sent state it came from. */
  function next(cur, ev) {
    const c = cur || { state: "idle" };
    const type = ev && ev.type;
    if (type === "reset") return { state: "idle" };
    if (c.state === "sent") return c;
    if (type === "send") {
      const prev = c.state === "sending" ? c.prev : (c.state === "notsent" ? c : null);
      return prev ? { state: "sending", prev: prev } : { state: "sending" };
    }
    if (type === "retry") return (c.state === "notsent" && c.retry) ? { state: "sending", prev: c } : c;
    if (type === "back") return (c.state === "sending" && c.prev) ? c.prev : c;
    let reason = null;
    if (type === "result") reason = reasonOf(ev);
    if (type === "past" && (ev.done === "1" || ev.done === "0")) reason = ev.done === "1" ? "sent" : "refused";
    if (!reason) return c;
    return reason === "sent" ? { state: "sent" }
      : { state: "notsent", reason: reason, retry: !!RETRY[reason] };
  }

  function textOf(s) {
    if (s.state === "sending" || s.state === "sent") return STATUS[s.state];
    return s.state === "notsent" ? STATUS[s.reason] : "";
  }

  /* Which arrival sentence a launch gets (h: the hand-off script.js read). */
  function arrivalKind(h, gatewayOn) {
    if (!h) return "";
    if (h.problem) return h.problem === "expired" ? "expired" : "unreadable";
    if (h.hint && h.hint.role === "facilitator") return "teacher";
    return (h.grant && gatewayOn) ? "mark" : "nomark";
  }

  const api = { reasonOf: reasonOf, next: next, textOf: textOf, arrivalKind: arrivalKind,
    ARRIVAL: ARRIVAL, STATUS: STATUS };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof document === "undefined") return;

  /* ---------------------------------------------------------------- DOM */
  let current = { state: "idle" };
  const $ = (id) => document.getElementById(id);

  function gatewayOn() {
    const cfg = root.CANAMED_LTI_GATEWAY;
    return !!(cfg && typeof cfg.url === "string" && /^https:\/\//.test(cfg.url));
  }

  api.arrival = function (h) {
    const p = $("lti-arrival");
    const kind = arrivalKind(h, gatewayOn());
    if (!p || !kind) return;
    p.textContent = ARRIVAL[kind];
    p.dataset.kind = kind;
    p.hidden = false;
  };

  function render() {
    const box = $("lti-status");
    const btn = $("lti-retry");
    if (!box) return;
    box.dataset.state = current.state;
    box.dataset.reason = current.reason || "";
    box.textContent = textOf(current);
    if (!btn) return;
    const show = current.state === "notsent" && !!current.retry;
    // A focused button that disappears would drop focus on <body>.
    if (!show && document.activeElement === btn) box.focus();
    btn.hidden = !show;
    if (!btn.dataset.bound) {
      btn.dataset.bound = "1";
      btn.addEventListener("click", function () {
        const before = current;
        api.show({ type: "retry" });
        if (current !== before && current.state === "sending" &&
            typeof root.ltiCompleteRetry === "function") root.ltiCompleteRetry();
      });
    }
  }

  api.show = function (ev) {
    current = next(current, ev);
    render();
    return current;
  };

  api.reset = function () {
    current = { state: "idle" };
    const p = $("lti-arrival");
    if (p) { p.hidden = true; p.textContent = ""; delete p.dataset.kind; }
    render();
  };

  root.CanamedLtiStatus = api;
})(typeof window !== "undefined" ? window : this);
