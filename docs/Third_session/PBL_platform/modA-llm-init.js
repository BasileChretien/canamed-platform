/* modA-llm-init.js — wires modALLMBridge into the live Firebase + DOM stack.
 *
 * Loaded after script.js (which exposes `db`, `sPath`, `refRevealed`,
 * `reveal`, `revealed`, `toast`, `_curLang`, etc. as module-globals). The
 * bridge itself stays Firebase-agnostic — the hooks defined here are the
 * single integration point.
 *
 * Activation gate (all must be true):
 *   1. The LLM chat is NOT opted out — i.e. NOT `?llm=0` and
 *      localStorage.canamedModALLM !== "0". It is ON by default (2026-06-02):
 *      the chat is Module A's history-taking interface for every session.
 *   2. window.modALLMBridge / modAQuestionScoring / modALLMPrompts loaded
 *   3. startRoom() has populated refRevealed (i.e. we are in a real room)
 *   4. The room is in Module A (stage === 1)
 *
 * The HF backend still degrades gracefully: if the `hfPatient` function is
 * disabled (`MODA_LLM_ENABLED=false`) or errors, the bridge falls back to a
 * canned stub patient, so the chat never leaves Module A dead.
 *
 * SWITCHBOARD (scenario-characters design, slice 2 — 2026-09-04). A section
 * may declare several Module A characters (a patient, a parent, a colleague).
 * The panel then shows one chip per character above the transcript; the
 * student picks who they are speaking to, and each character has its OWN
 * thread — its own bubbles on screen and its own conversation at the model.
 * A section with a single character (every pre-switchboard scenario) shows no
 * chips and behaves exactly as before. Turns persisted to roomChat carry a
 * `character` id only when the cast has more than one member, so existing
 * transcripts stay byte-identical; a turn with no id is the index patient's.
 *
 * PER-SLOT (section model, 2026-09-07). The panel is mounted ONCE per room and
 * borrows the PBL view for EVERY PBL section, while the room has ONE roomChat
 * tree. So every turn carries the `slot` it was spoken in, the panel shows
 * only the active slot's turns (rebuilt when script.js announces
 * `canamed:slotchange`), the bridge keeps its threads per slot, and the
 * once-only award map lives at rooms/$room/sections/$slot/scoring/awarded —
 * the per-slot node S2a added — so the same scoring family can fire once in
 * each section. A turn with no slot belongs to the session's FIRST PBL slot:
 * every transcript written before this change.
 */

(function () {
  "use strict";

  /* A shell cached before serverNow() existed can still load this chunk: there,
     dates come from the device clock, as they did before. */
  if (typeof serverNow !== "function") window.serverNow = function () { return Date.now(); };

  /* Region of the hfPatient callable. MUST stay in lockstep with
     `region:` in functions/index.js — see the note at the httpsCallable
     call site for why a mismatch fails silently rather than loudly. */
  var HF_FUNCTIONS_REGION = "europe-west1";
  /* Client-side deadline for ONE self-hosted proxy turn: ID token, request and
     response body together. Replies were measured live at 7–19 s (2026-09-11).
     It MUST stay above the proxy's own upstream budget (TOTAL_BUDGET_MS in
     proxy/src/handler.js, 45 s): the proxy verifies the token, reads the room
     claim and bumps the rate-limit counters BEFORE that budget starts, so a
     client deadline at or under it would abandon replies the proxy was still
     entitled to send. tests/modA-chat-wait-feedback.test.js pins the order. */
  var PROXY_TIMEOUT_MS = 50000;
  if (typeof window === "undefined") return;

  // Auto-promote ?llm=1 to localStorage as soon as this script loads.
  // Reason: the platform's join flow (splash → lobby → session → room) is a
  // multi-step internal navigation. The original URL's query string gets
  // stripped along the way, so by the time startRoom() calls modALLMInit(),
  // ?llm=1 is gone and the flag check fails. Persisting to localStorage on
  // FIRST page-load makes the flag survive the entire flow.
  // Default-ON (2026-06-02): persist only the OPT-OUT so it survives the
  // multi-step join flow (which strips the query string). `?llm=0` → sticky
  // off (facilitator demo / debug); `?llm=1` → clear the opt-out (back to
  // default). Mirrors modALLMFlagOn() in script-loader.js.
  try {
    var _initialParams = new URLSearchParams(location.search);
    if (window.localStorage) {
      if (_initialParams.get("llm") === "0") localStorage.setItem("canamedModALLM", "0");
      else if (_initialParams.get("llm") === "1") localStorage.removeItem("canamedModALLM");
    }
  } catch (_) { /* private mode / locked-down env — fall back to URL-only check */ }

  function _flagOn() {
    try {
      var q = new URLSearchParams(location.search).get("llm");
      if (q === "0") return false;                                          // explicit opt-out
      if (q === "1") return true;                                           // explicit opt-in
      if (window.localStorage && localStorage.getItem("canamedModALLM") === "0") return false; // sticky opt-out
    } catch (_) { /* SSR / locked-down env — fall through to the default */ }
    return true;   // default ON
  }

  function _$(id) { return document.getElementById(id); }

  /* DOM-safe element factory. Uses setAttribute/textContent so user-controlled
   * strings (placeholder text, button labels) never run as HTML. Mirrors the
   * bridge's private _ce helper; kept here so this file doesn't depend on
   * bridge internals. */
  function _ce(tag, attrs, text) {
    var el = document.createElement(tag);
    if (attrs) {
      for (var k in attrs) if (Object.prototype.hasOwnProperty.call(attrs, k)) {
        if (k === "class") el.className = attrs[k];
        else el.setAttribute(k, attrs[k]);
      }
    }
    if (text != null) el.textContent = String(text);
    return el;
  }

  function _curLang() {
    if (typeof window.getLang === "function") return window.getLang();
    return "en";
  }

  /* The Module A simulated patient speaks ONE language for the whole room — the
   * session language — NOT each participant's browser/UI language. Pinned to
   * English (session 1 fix, 2026-06-23): before this, setLang(_curLang()) made
   * Mr. Lefebvre answer a French-browser student in French and a Japanese-
   * browser student in Japanese inside a single shared English consultation, so
   * teammates saw the patient reply in three different languages. The chat
   * CHROME (placeholder, disclosure, status) stays localised per participant via
   * _t()/_curLang(); only the PATIENT'S OWN REPLIES are pinned here. A non-
   * English cohort can override with window.CANAMED_MODA_LLM_LANG = "fr"|"ja". */
  function _patientLang() {
    var override = (typeof window !== "undefined") && window.CANAMED_MODA_LLM_LANG;
    var L = String(override || "en").toLowerCase().slice(0, 2);
    return (L === "fr" || L === "ja") ? L : "en";
  }

  function _t(key, fallback) {
    // i18n.js exposes window.t(key) — returns the active-language string
    // or "" if the key is missing. Fall back to the inline English copy
    // so the chat panel is still readable if i18n hasn't initialised.
    try {
      if (typeof window.t === "function") {
        var v = window.t(key);
        if (v) return v;
      }
    } catch (_) { /* fall through */ }
    return fallback;
  }

  /* ------------- DOM: build (or reveal) the chat panel ------------- */

  /* DOM-safe panel construction — no innerHTML interpolation of i18n strings
   * anywhere user-controlled content lands. The disclosure carries a single
   * <a href="privacy.html"> link (operator-controlled i18n), so we set its
   * innerHTML once with the trusted translation; everything else is
   * createElement + textContent. (M1 from the 2026-05-28 review.) */
  /* The beta disclosure names the patient the model voices. It interpolates
     {patientName} at RENDER time, so it must be re-rendered whenever the cast
     changes (a picked section landed) — the placeholder and the "thinking" line
     already follow the cast; this did not, and on the first six-section session
     the notice kept naming the DEFAULT case's patient for the whole afternoon
     (seen live 2026-09-08). _renderCast() calls it on every cast change.
     The string carries <strong> / <a> from the translation table, but now also
     interpolates {patientName} from the scenario — which a facilitator authors.
     Sanitise before innerHTML, mirroring i18n.js _setHTML; without DOMPurify,
     degrade to textContent rather than trust the name. */
  function _renderDisclosure(notice) {
    if (!notice) return;
    var disclosure = _t("modA.chat.disclosure",
      "Beta: a language model voices the patient. Your typed questions are sent to Scaleway (Paris, France), our processor, which runs the model. Do not type names, contact details, or anything personal.");
    if (window.DOMPurify && typeof window.DOMPurify.sanitize === "function") {
      notice.innerHTML = window.DOMPurify.sanitize(disclosure, {
        ALLOWED_TAGS: ["strong", "em", "b", "i", "a", "br", "span"],
        ALLOWED_ATTR: ["href", "target", "rel", "data-i18n-href"]
      });
      /* The translation ships `<a href="privacy.html" data-i18n-href="privacy">`
       * and DOMPurify is told to KEEP data-i18n-href — but this node is built by
       * hand, so applyI18n() never walked it and the attribute did nothing. Run
       * the href pass over it now. Two things follow: the link becomes
       * language-aware like every other privacy link (it never was), and it
       * becomes ROOT-ABSOLUTE — without which, on `/o/<slug>/`, it would resolve
       * to /o/<slug>/privacy.html, which firebase.json answers with index.html.
       * Guarded: i18n.js is a separate chunk and this must not throw if the
       * disclosure renders before it. */
      try {
        if (window.CanamedI18n && typeof window.CanamedI18n.applyI18n === "function") {
          window.CanamedI18n.applyI18n(notice);
        }
      } catch (_) { /* the notice text still renders; only the href stays raw */ }
    } else {
      notice.textContent = disclosure.replace(/<[^>]*>/g, "");
    }
  }

  function _hasConsent() {
    try { return localStorage.getItem("canamedModALLMConsent") === "1"; }
    catch (_) { return false; }
  }
  function _mountChatUI(host) {
    if (host.querySelector("#modA-chat-panel")) return host.querySelector("#modA-chat-panel");

    var panel  = _ce("div", { id: "modA-chat-panel", "class": "moda-chat-panel" });
    var notice = _ce("div", { "class": "moda-chat-disclosure", role: "note" });
    _renderDisclosure(notice);

    var consentRow = _ce("div", { "class": "moda-chat-consent", id: "modA-chat-consent" });
    var consentBtn = _ce("button", { type: "button", "class": "moda-chat-consent-btn", id: "modA-chat-consent-btn" },
                         _t("modA.chat.consentCta", "I understand — start the consultation"));
    consentRow.appendChild(consentBtn);

    // The switchboard's character chips. Filled by init()'s _renderCast() and
    // kept hidden while the cast has fewer than two members, so a single-
    // patient scenario renders no new chrome at all.
    var cast = _ce("div", {
      "class": "moda-chat-cast", id: "modA-chat-cast", role: "group",
      "aria-label": _t("modA.chat.castLabel", "Who are you speaking to?")
    });
    cast.hidden = true;

    var transcript = _ce("div", {
      "class": "moda-chat-transcript", id: "modA-chat-transcript",
      "aria-live": "polite", "aria-busy": "false"
    });
    var form  = _ce("form", { "class": "moda-chat-form", id: "modA-chat-form", autocomplete: "off" });
    var input = _ce("textarea", {
      id: "modA-chat-input", rows: "2", maxlength: "500",
      placeholder: _t("modA.chat.placeholder", "Ask the patient a question…")
    });
    var send  = _ce("button", { type: "submit", id: "modA-chat-send" },
                    _t("modA.chat.send", "Send"));
    form.appendChild(input);
    form.appendChild(send);

    var status = _ce("div", {
      "class": "moda-chat-status", id: "modA-chat-status", "aria-live": "polite"
    });

    panel.appendChild(notice);
    panel.appendChild(consentRow);
    panel.appendChild(cast);
    panel.appendChild(transcript);
    panel.appendChild(form);
    panel.appendChild(status);
    host.appendChild(panel);

    // Gate input behind one-time consent (H5 from the 2026-05-28 review).
    // Re-shown until acknowledged this session; persisted in localStorage so
    // repeat-joiners don't see it again.
    function _setConsent() {
      try { localStorage.setItem("canamedModALLMConsent", "1"); } catch (_) { /* private mode */ }
    }
    function _applyConsentState() {
      var ok = _hasConsent();
      consentRow.style.display = ok ? "none" : "";
      input.disabled = !ok;
      send.disabled = !ok;
      if (!ok) input.setAttribute("placeholder",
        _t("modA.chat.consentRequired", "Please confirm the notice above before sending."));
    }
    consentBtn.addEventListener("click", function () {
      _setConsent();
      _applyConsentState();
      input.setAttribute("placeholder", _t("modA.chat.placeholder", "Ask the patient a question…"));
      input.focus();
    });
    _applyConsentState();

    return panel;
  }

  /* Append one bubble to a thread (or, pre-switchboard, straight into the
   * transcript). The SCROLL container is the transcript, so scroll whichever
   * ancestor is the transcript rather than the thread itself. */
  function _scrollHost(el) {
    if (!el) return null;
    if (el.classList && el.classList.contains("moda-chat-transcript")) return el;
    var host = (typeof el.closest === "function") ? el.closest(".moda-chat-transcript") : null;
    return host || el;
  }

  /* Word-by-word reveal of a NEW reply (user request, 2026-09-07: "we shall see
     the AI writing word by word, not suddenly a block of text"). The reply
     arrives WHOLE from the proxy — this is a reveal after arrival, not token
     streaming — so it adds at most TYPE_MAX_MS on top of the model's latency,
     scaling the words-per-tick so a long reply never drags. Replayed turns (a
     re-entry, another slot) and reduced-motion users get the text at once. */
  var TYPE_MS_PER_TICK = 35;
  var TYPE_MAX_MS = 2500;
  function _reducedMotion() {
    try { return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches); }
    catch (_) { return false; }
  }
  function _typewrite(bub, text, host) {
    var tokens = String(text).split(/(\s+)/).filter(Boolean);   // words AND their separators
    var words = 0;
    for (var k = 0; k < tokens.length; k++) if (!/^\s+$/.test(tokens[k])) words++;
    var perTick = Math.max(1, Math.ceil(words * TYPE_MS_PER_TICK / TYPE_MAX_MS));
    var i = 0;
    bub.textContent = "";
    bub.classList.add("is-typing");
    function tick() {
      var n = 0;
      while (i < tokens.length && n < perTick) {
        var tok = tokens[i++];
        bub.textContent += tok;
        if (!/^\s+$/.test(tok)) n++;
      }
      if (host) host.scrollTop = host.scrollHeight;
      if (i < tokens.length) setTimeout(tick, TYPE_MS_PER_TICK);
      else bub.classList.remove("is-typing");
    }
    tick();
  }

  /* While a turn is pending — 7–19 s through the proxy, measured 2026-09-11 —
     the thread shows three "typing" dots and, once the wait is long enough to
     wonder about, the status line counts the seconds. The count waits for
     WAIT_HINT_AFTER_MS so a quick reply never flashes a number.
     window.CANAMED_CHAT_WAIT_HINT_MS overrides that threshold (read per turn):
     tests-e2e/modA-chat-wait.spec.js sets 0 rather than sleep on every device. */
  var WAIT_HINT_AFTER_MS = 5000;
  var WAIT_TICK_MS = 1000;
  function _waitHintAfterMs() {
    var raw = window.CANAMED_CHAT_WAIT_HINT_MS;
    var n = Number(raw);
    return (raw != null && raw !== "" && isFinite(n) && n >= 0) ? n : WAIT_HINT_AFTER_MS;
  }

  function _renderTurn(threadEl, role, content, animate) {
    if (!threadEl) return;
    var bub = document.createElement("div");
    bub.className = "moda-chat-bub moda-chat-bub-" + role;
    threadEl.appendChild(bub);
    var host = _scrollHost(threadEl);
    if (animate && role === "assistant" && !_reducedMotion()) {
      _typewrite(bub, content, host);
    } else {
      bub.textContent = content;
      host.scrollTop = host.scrollHeight;
    }
    return bub;
  }

  /* Tag a rendered turn with its store key, so a turn the store takes back
     (child_removed — a rules-refused write reverted by the SDK) can be found
     and taken off the screen. */
  function _tagTurn(bub, key) {
    if (bub && key) bub.setAttribute("data-turn-key", String(key));
    return bub;
  }

  function _setStatus(el, text, kind) {
    if (!el) return;
    el.textContent = text || "";
    el.dataset.kind = kind || "";
  }

  /* ------------- Dialogue tab "new reply" badge (2026-06-25) ------------- *
   * The chat now lives in the "Dialogue" tab alongside Examination and
   * Investigations (the workup tab strip — script.js initChartTabs). When the
   * student switches to another tab while Mr Lefebvre is "thinking", his reply
   * lands in a hidden panel. Dot the Dialogue tab + bump a count so they know
   * to switch back; switchChartTab() clears it on return. No-op when the
   * Dialogue panel is the visible tab (incl. the initial transcript replay,
   * since Dialogue is active on entry). */
  function _flagDialogueUnread() {
    var panel = _$("chart-section-history");
    if (!panel || !panel.hasAttribute("hidden")) return false;   // Dialogue is visible — nothing to flag
    var badge = _$("chart-tab-badge-dialogue");
    if (badge) {
      var n = (parseInt(badge.dataset.count || "0", 10) || 0) + 1;
      badge.dataset.count = String(n);
      badge.textContent = String(n);
      badge.hidden = false;
    }
    var tab = _$("chart-tab-dialogue");
    if (tab) tab.classList.add("has-attention");
    return true;
  }
  /* Undo ONE flag: a flagged reply the store took back (child_removed — a
     rules-refused write the SDK reverted). Never below zero; at zero the badge
     and the tab's attention cue go, as when the student opens Dialogue. */
  function _unflagDialogueUnread() {
    var badge = _$("chart-tab-badge-dialogue");
    var n = badge ? Math.max(0, (parseInt(badge.dataset.count || "0", 10) || 0) - 1) : 0;
    if (badge) {
      badge.dataset.count = String(n);
      badge.textContent = n ? String(n) : "";
      badge.hidden = !n;
    }
    if (!n) {
      var tab = _$("chart-tab-dialogue");
      if (tab) tab.classList.remove("has-attention");
    }
  }

  /* ------------- points-scored feedback (2026-06-02) ------------- *
   * The scoring engine already AWARDS/penalises a typed question (the bridge
   * calls onAward/onPenalty synchronously at submit time, and the right-column
   * score sidebar updates). What was missing was point-of-action feedback so
   * students SEE that a question scored (or cost) points. We render two
   * surfaces per newly-scored family: a floating toast (green gain / amber
   * loss, reusing script.js toast()) and an inline chip under the chat. The
   * chip is aria-hidden because the toast (role=status) + the sidebar already
   * announce the change to screen readers. */
  function _scoreLabel(fam) {
    if (!fam) return "";
    var lbl = fam.label;
    if (lbl && typeof lbl === "object") {
      var lang = _curLang();
      return lbl[lang] || lbl.en || "";
    }
    return lbl ? String(lbl) : "";
  }

  function _renderScoreChip(threadEl, kind, points, label) {
    if (!threadEl) return;
    var chip = _ce("div", {
      "class": "moda-chat-score " + (kind === "award" ? "is-award" : "is-penalty"),
      "aria-hidden": "true"
    });
    var pts = _ce("span", { "class": "moda-chat-score-pts" },
      (kind === "award" ? "✓ +" : "✗ −") + points);
    var lab = _ce("span", { "class": "moda-chat-score-label" }, label);
    chip.appendChild(pts);
    chip.appendChild(lab);
    threadEl.appendChild(chip);
    var host = _scrollHost(threadEl);
    host.scrollTop = host.scrollHeight;
  }

  /* The chat-scoring families as they stand NOW, as an id lookup. Captured at
     submit — the moment the bridge scores the question — because a section
     change REPLACES SCORING.moduleA_questions (applySectionContent) before the
     reply settles, and the toast must name what was earned in the ASKED
     section (looked up live it read "+0 ✓ " with a blank label). */
  function _familiesNow() {
    var SC = window.SCORING;
    var lists = SC ? [SC.moduleA_questions || [], SC.moduleA_question_penalties || []] : [];
    return function (id) {
      for (var i = 0; i < lists.length; i++) {
        for (var j = 0; j < lists[i].length; j++) {
          if (lists[i][j] && lists[i][j].id === id) return lists[i][j];
        }
      }
      return null;
    };
  }

  function _showScoreFeedback(res, transcriptEl, lookup) {
    if (!res || !res.score) return;
    var SC = window.modAQuestionScoring;
    var byId = lookup || ((SC && typeof SC.familyById === "function")
      ? SC.familyById : function () { return null; });
    // In turn (script.js): a result or the reason of a vote may be on screen.
    var doToast = (typeof window.toast === "function") && function (msg, sub, kind) {
      window.toastInTurn(function () { window.toast(msg, sub, kind); });
    };
    (res.score.award || []).forEach(function (id) {
      var fam = byId(id);
      var pts = (fam && fam.points) || 0;
      var label = _scoreLabel(fam);
      _renderScoreChip(transcriptEl, "award", pts, label);
      if (doToast) {
        doToast("+" + pts + " ✓ " + label,
          _t("modA.chat.score.awardSub", "Good question — points added to your team."), "gain");
      }
    });
    (res.score.penalty || []).forEach(function (id) {
      var fam = byId(id);
      var pts = (fam && fam.points) || 0;
      var label = _scoreLabel(fam);
      _renderScoreChip(transcriptEl, "penalty", pts, label);
      if (doToast) {
        doToast("−" + pts + " — " + label,
          _t("modA.chat.score.penaltySub", "That cost your team points — see why in the score panel."), "loss");
      }
    });
  }

  /* ------------- Firebase wiring ------------- */

  function _refs() {
    var db = window.db;
    var sPath = window.sPath;
    if (!db || typeof sPath !== "function" || !window.myRoom) return null;
    var roomBase  = sPath("rooms/" + window.myRoom);
    var scoreBase = roomBase + "/score";
    // The chat is deliberately NOT under the room subtree. Every member of the
    // session can read room children, whether the rules grant that on the
    // session (RTDB .read CASCADES) or child by child, so a room-scoped rule
    // down there would restrict nothing. The chat lives in the top-level
    // roomChat/ tree, which has its
    // own per-room .read (plus the facilitator, for debrief). See
    // roomChatPath() in script.js.
    var chatPath = (typeof window.roomChatPath === "function")
      ? window.roomChatPath(window.sessionNum, window.myRoom)
      : null;
    if (!chatPath) return null;
    // Author index for erasure — a separate, client-unreadable tree, so
    // recording who spoke does not tell the room. See roomChatAuthorsPath().
    var authorPath = (typeof window.roomChatAuthorsPath === "function")
      ? window.roomChatAuthorsPath(window.sessionNum, window.myRoom)
      : null;
    return {
      chat:           db.ref(chatPath),
      chatPath:       chatPath,
      authorPath:     authorPath,
      // The once-only award map is PER SLOT (rooms/$room/sections/$slot/…):
      // the module-literal moduleA/scoring/awarded node is no longer read, like
      // every other module-literal room node since S2b-2.
      awardedFor:     function (slot) { return db.ref(roomBase + "/sections/" + slot + "/scoring/awarded"); },
      // ALSO write to the platform-wide score subtree so:
      //   - the existing scoreTotal() helper sums chat points into the room total
      //   - the existing refScore listener fires → renderScore() → renderObjectives()
      //     and the new awards show up in the right-column scoring sidebar
      //     alongside the existing concept rows (SCORE_AUTO + SCORING.moduleA)
      scoreAuto:      db.ref(scoreBase + "/auto"),
      scorePenalties: db.ref(scoreBase + "/penalties")
    };
  }

  /* ------------- public init() ------------- */

  /* `claimSettled` (optional): a promise to wait for before the conversation is
     read. Only the reading waits; the panel is mounted and wired at once. */
  function init(claimSettled) {
    if (!_flagOn()) return false;
    if (!window.modALLMBridge || !window.modAQuestionScoring || !window.modALLMPrompts) {
      return false;
    }
    var host = _$("chart-section-history");
    var btnGroup = _$("group-history");
    if (!host) return false;

    var refs = _refs();
    if (!refs) return false;

    // Idempotency (session 1 fix, 2026-06-23). enterRoom() → modALLMInit() can
    // run more than once for the same browser: an admin switching rooms, a
    // participant re-entering, a reconnect. The panel is REUSED across runs, but
    // each run used to attach a FRESH child_added / value / submit / keydown /
    // langchange listener while teardownRoom() never detached them — so every
    // chat turn rendered twice (or N×). Tear down the previous wiring before we
    // re-wire, so exactly one set of listeners is ever live.
    if (window.modALLMRuntime && typeof window.modALLMRuntime.destroy === "function") {
      try { window.modALLMRuntime.destroy(); } catch (_) { /* defensive */ }
    }
    window.modALLMRuntime = null;

    // Chat-only mode (user request 2026-05-28): the legacy click-button
    // workup (Ask the patient / Examine / Investigations / Synthesis) is
    // entirely replaced by the chat. We add a body class so the CSS
    // selector hides ALL four button groups uniformly — buildButtons()
    // re-creates them after this runs, so a one-shot `.hidden = true`
    // gets blown away on the next render. A CSS class on <body> is
    // robust against any DOM rebuild.
    document.body.classList.add("moda-llm-active");
    var panel = _mountChatUI(host);
    var transcriptEl = panel.querySelector("#modA-chat-transcript");
    var castEl = panel.querySelector("#modA-chat-cast");
    var inputEl = panel.querySelector("#modA-chat-input");
    var sendEl = panel.querySelector("#modA-chat-send");
    var statusEl = panel.querySelector("#modA-chat-status");
    var formEl = panel.querySelector("#modA-chat-form");
    var consentBtnEl = panel.querySelector("#modA-chat-consent-btn");

    /* ── Switchboard state ──────────────────────────────────────────────── */
    var prompts = window.modALLMPrompts;
    function _defaultId() {
      try { return String(prompts.defaultCharacterId() || "patient"); } catch (_) { return "patient"; }
    }
    function _cast() {
      try { return prompts.moduleACharacters() || []; } catch (_) { return []; }
    }
    function _isMulti() { return _cast().length > 1; }
    function _nameFor(id) {
      try { return prompts.characterName(_curLang(), id); } catch (_) { return ""; }
    }
    var activeId = _defaultId();

    /* ── Per-slot state ─────────────────────────────────────────────────── */
    /* script.js publishes the slot on screen and the session's first PBL slot
       (refreshActiveSlotState). Absent — a room mounted outside the stage
       machine, as the LOCAL specs do — everything is slot 1. */
    function _firstPblSlot() {
      var n = Number(window.CANAMED_FIRST_PBL_SLOT);
      return (n >= 1) ? Math.floor(n) : 1;
    }
    function _currentSlot() {
      var n = Number(window.CANAMED_ACTIVE_SLOT);
      return (n >= 1) ? Math.floor(n) : _firstPblSlot();
    }
    /* A turn with no `slot` was written before slots existed: first PBL slot. */
    function _slotOf(t) {
      var n = Number(t && t.slot);
      return (n >= 1) ? Math.floor(n) : _firstPblSlot();
    }
    var activeSlotId = _currentSlot();
    var _scoreEventId = (typeof window.chatScoreEventId === "function")
      ? window.chatScoreEventId : function (slot, famId) { return "chatA_s" + slot + "_" + famId; };
    var _penaltyEventId = (typeof window.chatPenaltyEventId === "function")
      ? window.chatPenaltyEventId : function (slot, famId) { return "s" + slot + "_" + famId; };

    /* i18n substitutes the INDEX patient's name into these two strings. For any
       other character, swap that name for theirs; a locale whose string does
       not carry the patient's name keeps the substituted copy. */
    function _forCharacter(key, fallback, id) {
      var base = _t(key, fallback);
      if (!id || id === _defaultId()) return base;
      var patient = _nameFor(_defaultId());
      var mine = _nameFor(id);
      if (!patient || !mine || base.indexOf(patient) < 0) return base;
      return base.split(patient).join(mine);
    }
    function _placeholderFor(id) { return _forCharacter("modA.chat.placeholder", "Ask the patient a question…", id); }
    function _thinkingFor(id)    { return _forCharacter("modA.chat.thinking", "The patient is thinking…", id); }

    /* One thread element per character inside the transcript, created on first
       use. Only the active character's thread is visible. */
    function _threadEl(id) {
      var el = null;
      var kids = transcriptEl.children;
      for (var i = 0; i < kids.length; i++) {
        if (kids[i].getAttribute && kids[i].getAttribute("data-character") === id) { el = kids[i]; break; }
      }
      if (!el) {
        el = _ce("div", { "class": "moda-chat-thread", "data-character": id });
        el.hidden = (id !== activeId);
        transcriptEl.appendChild(el);
      }
      return el;
    }

    /* ── Waiting feedback ───────────────────────────────────────────────── */
    /* At most one pending turn: the input stays disabled until it settles.
       The dots live in the thread the question was ASKED in, not whichever
       chip is pressed later, so switching character mid-wait hides them with
       that thread (and shows them again on the way back) rather than putting
       a "typing" cue on someone who was not asked. They carry no bubble class,
       so nothing that counts .moda-chat-bub counts them. */
    var waiting = null;   // { bubble, askedId, slot, startedAt, hintAfter, timer }
    function _startWaiting(id) {
      _stopWaiting();
      var bubble = _ce("div", { "class": "moda-chat-typing", "aria-hidden": "true" });
      for (var i = 0; i < 3; i++) bubble.appendChild(_ce("span", { "class": "moda-chat-typing-dot" }));
      var thread = _threadEl(id);
      thread.appendChild(bubble);
      var host = _scrollHost(thread);
      host.scrollTop = host.scrollHeight;
      /* askedId + slot: a section change rebuilds the transcript, and the dots
         must come back only in the section — and thread — they were asked in. */
      var w = { bubble: bubble, askedId: id, slot: activeSlotId, startedAt: Date.now(), hintAfter: _waitHintAfterMs(), timer: null };
      w.timer = setInterval(function () { _tickWaiting(w); }, WAIT_TICK_MS);
      waiting = w;
    }
    function _tickWaiting(w) {
      if (waiting !== w) return;
      var ms = Date.now() - w.startedAt;
      /* Only while the line still says "thinking": a refused write or the
         session closing mid-wait takes the line over, and must not get a
         counter appended to it. */
      if (ms < w.hintAfter || statusEl.dataset.kind !== "pending") return;
      var el = statusEl.querySelector(".moda-chat-elapsed");
      if (!el) {
        /* aria-hidden: the status line is a polite live region, and a number
           that changes every second would be re-announced every second. */
        el = _ce("span", { "class": "moda-chat-elapsed", "aria-hidden": "true" });
        statusEl.appendChild(el);
      }
      el.textContent = " " + Math.floor(ms / 1000) + " s";
    }
    /* Idempotent: stops the count and takes the dots and the number down. Runs
       on settle, just before this client writes the reply (a local write
       renders it at once through child_added, so the two never show together),
       and from destroy(). The status TEXT belongs to whoever settles the turn. */
    function _stopWaiting() {
      var w = waiting;
      if (!w) return;
      waiting = null;
      clearInterval(w.timer);
      if (w.bubble.parentNode) w.bubble.parentNode.removeChild(w.bubble);
      var el = statusEl.querySelector(".moda-chat-elapsed");
      if (el && el.parentNode) el.parentNode.removeChild(el);
    }
    /* A teammate's turn landing in the thread we are waiting on must not push
       the dots above it. */
    function _keepWaitingLast(threadEl) {
      if (waiting && waiting.bubble.parentNode === threadEl) threadEl.appendChild(waiting.bubble);
    }

    function _chipFor(id) {
      var chips = castEl.querySelectorAll(".moda-chat-chip");
      for (var i = 0; i < chips.length; i++) {
        if (chips[i].getAttribute("data-character") === id) return chips[i];
      }
      return null;
    }
    function _bumpChipBadge(id) {
      var chip = _chipFor(id);
      if (!chip) return false;
      var badge = chip.querySelector(".moda-chat-chip-badge");
      if (!badge) return false;
      var n = (parseInt(badge.dataset.count || "0", 10) || 0) + 1;
      badge.dataset.count = String(n);
      badge.textContent = String(n);
      badge.hidden = false;
      return true;
    }
    /* Undo ONE bump (a reply the store took back). Never below zero. */
    function _unbumpChipBadge(id) {
      var chip = _chipFor(id);
      var badge = chip && chip.querySelector(".moda-chat-chip-badge");
      if (!badge) return;
      var n = Math.max(0, (parseInt(badge.dataset.count || "0", 10) || 0) - 1);
      badge.dataset.count = String(n);
      badge.textContent = n ? String(n) : "";
      badge.hidden = !n;
    }
    function _clearChipBadge(id) {
      var chip = _chipFor(id);
      var badge = chip && chip.querySelector(".moda-chat-chip-badge");
      if (!badge) return;
      badge.dataset.count = "0";
      badge.textContent = "";
      badge.hidden = true;
    }

    /* Address the chat to `id`: the bridge's next submit(), the visible thread,
       the pressed chip and the input placeholder all follow. */
    function _activate(id, focus) {
      id = (id == null || id === "") ? _defaultId() : String(id);
      activeId = id;
      bridge.setCharacter(id);
      var threads = transcriptEl.querySelectorAll(".moda-chat-thread");
      for (var i = 0; i < threads.length; i++) {
        threads[i].hidden = (threads[i].getAttribute("data-character") !== id);
      }
      _threadEl(id).hidden = false;
      var chips = castEl.querySelectorAll(".moda-chat-chip");
      for (var j = 0; j < chips.length; j++) {
        var on = chips[j].getAttribute("data-character") === id;
        chips[j].setAttribute("aria-pressed", on ? "true" : "false");
        chips[j].classList.toggle("is-active", on);
      }
      _clearChipBadge(id);
      // A question was waiting for someone else: it goes back to the student.
      if (held && (held.id !== id || held.slot !== activeSlotId)) _releaseQuestion();
      if (!inputEl.disabled) inputEl.setAttribute("placeholder", _placeholderFor(id));
      var host = _scrollHost(transcriptEl);
      host.scrollTop = host.scrollHeight;
      if (focus) { try { inputEl.focus(); } catch (_) { /* hidden tab */ } }
    }

    /* (Re)build the chip row from the live cast. Hidden below two members. A
       cast change (the session moved to another section) that drops the
       active character falls back to that section's index patient. */
    function _renderCast() {
      var list = _cast();
      // The disclosure names the index patient; a cast change means a new one.
      _renderDisclosure(panel.querySelector(".moda-chat-disclosure"));
      while (castEl.firstChild) castEl.removeChild(castEl.firstChild);
      if (list.length < 2) {
        castEl.hidden = true;
        _activate(_defaultId(), false);
        return;
      }
      var stillThere = false;
      for (var i = 0; i < list.length; i++) {
        var c = list[i];
        var id = String(c.id);
        if (id === activeId) stillThere = true;
        var chip = _ce("button", {
          type: "button", "class": "moda-chat-chip", "data-character": id,
          "aria-pressed": "false"
        });
        var label = _ce("span", { "class": "moda-chat-chip-name" }, _nameFor(id));
        chip.appendChild(label);
        var blurb = c.blurb;
        if (blurb && typeof blurb === "object") blurb = blurb[_curLang()] || blurb.en || "";
        if (blurb) chip.setAttribute("title", String(blurb));
        var badge = _ce("span", { "class": "moda-chat-chip-badge", "aria-hidden": "true" });
        badge.hidden = true;
        chip.appendChild(badge);
        chip.addEventListener("click", _onChipClick);
        castEl.appendChild(chip);
      }
      castEl.hidden = false;
      /* Fall back to the section's index patient — unless she is not OFFERED
         (declared `present:"onCue"`, e.g. a step the parents attend alone), in
         which case address the first character who is. */
      var offered = list.map(function (c) { return String(c.id); });
      var fallback = offered.indexOf(_defaultId()) >= 0 ? _defaultId() : offered[0];
      _activate(stillThere ? activeId : fallback, false);
    }
    function _onChipClick(ev) {
      var id = ev.currentTarget && ev.currentTarget.getAttribute("data-character");
      if (id) _activate(id, true);
    }
    function _onCastChange() { _renderCast(); }

    // Local cache of the awarded maps, ONE PER SLOT (mirrors RTDB; the bridge
    // reads it synchronously). A slot's subscription is opened the first time
    // it is shown and kept until destroy(), so walking Back into a section
    // keeps its dedupe state without a re-read.
    var awardedBySlot = {};
    var awardedSubs = {};
    function _awardedFor(slot) {
      var k = String(slot);
      if (!awardedBySlot[k]) awardedBySlot[k] = {};
      return awardedBySlot[k];
    }
    function _watchAwarded(slot) {
      var k = String(slot);
      if (awardedSubs[k]) return;
      var ref = refs.awardedFor(slot);
      var handler = function (snap) { awardedBySlot[k] = snap.val() || {}; };
      ref.on("value", handler);
      awardedSubs[k] = { ref: ref, handler: handler };
    }
    _watchAwarded(activeSlotId);

    // Replay existing transcript when a teammate refreshes mid-session.
    // init() can re-run (e.g. re-entering Module A), which re-subscribes and
    // replays EVERY existing turn. Only flag turns created AFTER this init
    // started as "new" — otherwise a re-init while the student is away from
    // Dialogue would inflate the badge to the whole transcript's history.
    var initStartedAt = serverNow();
    // Every turn of the room, all slots, in arrival order — the source the
    // panel is rebuilt from when the student moves to another section.
    var turns = [];
    function _onChatChild(snap) {
      var t = snap.val();
      if (!t || !t.role || !t.content) return;
      // Already here: a listener that was refused later on is replayed whole.
      if (turns.some(function (x) { return x.__key === snap.key; })) return;
      t.__key = snap.key;   // so child_removed can take it out of this cache
      turns.push(t);
      // Another section's conversation: kept for when the student walks there,
      // not shown now, and not flagged — a reply there is not "unread" here.
      if (_slotOf(t) !== activeSlotId) return;
      // A turn with no `character` is the index patient's — every transcript
      // written before the switchboard, and every single-cast section since.
      var who = t.character ? String(t.character) : _defaultId();
      // Only a reply that is NEW (not a replay) and in the VISIBLE thread is
      // typed out; everything else renders whole.
      var fresh = t.role === "assistant" && Number(t.at || 0) >= initStartedAt;
      _tagTurn(_renderTurn(_threadEl(who), t.role, t.content, fresh && who === activeId), t.__key);
      _keepWaitingLast(_threadEl(who));
      // If the patient answered while the student is on the Examination /
      // Investigations tab, dot the Dialogue tab so the reply isn't missed.
      if (t.role === "assistant" && Number(t.at || 0) >= initStartedAt) {
        // …and if they were speaking to someone ELSE, dot that character's chip.
        // What this turn raised is recorded ON it, so a turn the store takes
        // back (child_removed) takes exactly that back down.
        t.__unread = { dialogue: _flagDialogueUnread(), chip: (who !== activeId && _bumpChipBadge(who)) ? who : null };
      }
      // Seed the local context ring lazily — bridge has its own copy.
    }
    /* A turn the store takes back. In production that is a write the rules
       REFUSED: the SDK applies it locally (child_added, so it rendered) and
       reverts it when the server says no (child_removed). This client's
       update() and its fallback set() are two refused writes, so without this
       a reply refused after "End session" showed TWICE and never left. Drop it
       from the replay cache (or a section rebuild brings it back) and from the
       screen. Matched by attribute VALUE — never a selector built from a key. */
    function _onChatRemoved(snap) {
      var key = snap && snap.key;
      if (!key) return;
      for (var i = turns.length - 1; i >= 0; i--) {
        var t = turns[i];
        if (!t || t.__key !== key) continue;
        // …and the unread cues it raised, or the Dialogue tab points at nothing.
        if (t.__unread) {
          if (t.__unread.dialogue) _unflagDialogueUnread();
          if (t.__unread.chip) _unbumpChipBadge(t.__unread.chip);
        }
        turns.splice(i, 1);
      }
      var tagged = transcriptEl.querySelectorAll("[data-turn-key]");
      for (var j = 0; j < tagged.length; j++) {
        var el = tagged[j];
        if (el.getAttribute("data-turn-key") === key && el.parentNode) el.parentNode.removeChild(el);
      }
    }
    /* The rules open roomChat/ to the holder of the room claim (and the
       facilitator). A listener attached before the claim exists is REFUSED, and
       the SDK drops it for good: turns were saved and nobody saw one until they
       reloaded. So wait for the claim, and because that wait gives up after ten
       seconds (startRoom), listen again when refused. The retries end after
       nearly five minutes, and the chat then says so. What is on screen stays:
       a replayed turn is recognised by its key (_onChatChild).

       A question waits too. The rules and the model's proxy refuse it for as
       long as they refuse the read, and it would be lost: it stays in the box
       and goes once the conversation has been read. */
    var LISTEN_RETRY_MS = 1000, LISTEN_RETRY_MAX_MS = 5000, LISTEN_TRIES = 60;
    var destroyed = false, relistenTimer = null, listenTries = 0;
    var readable = false;
    var held = null;   // { id, slot }: who the waiting question is for
    var pending = false;   // a question is out, and the box locked until it settles
    function _onChatRefused(err) {
      if (destroyed) return;
      readable = false;
      refs.chat.off("child_removed", _onChatRemoved);
      listenTries += 1;
      if (listenTries >= LISTEN_TRIES) {
        console.warn("[modA LLM] the conversation cannot be read:", (err && err.code) || err);
        _releaseQuestion();
        _sayUnreadable();
        return;
      }
      relistenTimer = setTimeout(_listenToChat, Math.min(LISTEN_RETRY_MS * listenTries, LISTEN_RETRY_MAX_MS));
    }
    function _listenToChat() {
      if (destroyed) return;
      refs.chat.on("child_added", _onChatChild, _onChatRefused);
      refs.chat.on("child_removed", _onChatRemoved);
      // Answered from the listener above; a refusal reaches _onChatRefused.
      refs.chat.once("value").then(_onChatReadable, function () {});
    }
    function _onChatReadable(snap) {
      if (destroyed) return;
      readable = true;
      listenTries = 0;
      // Taken back or removed while nothing listened: off the screen too.
      var stored = snap.val() || {};
      turns.slice().forEach(function (t) {
        if (!Object.prototype.hasOwnProperty.call(stored, t.__key)) _onChatRemoved({ key: t.__key });
      });
      if (_releaseQuestion()) _onSubmit();
    }
    function _sayUnreadable() {
      if (window.CANAMED_SESSION_CLOSED) return;   // the chat already says why
      _setStatus(statusEl, _t("modA.chat.unreadable",
        "This conversation could not be loaded. Reload the page to see it."), "error");
    }
    function _holdQuestion() {
      if (listenTries >= LISTEN_TRIES) { _sayUnreadable(); return; }
      held = { id: activeId, slot: activeSlotId };
      inputEl.disabled = true;
      sendEl.disabled = true;
      _setStatus(statusEl, _t("modA.chat.connecting",
        "Connecting… Your question will be sent in a moment."), "pending");
    }
    /* Unlocks the box, the question still in it. True when one was waiting. */
    function _releaseQuestion() {
      var was = held;
      held = null;
      if (!was || window.CANAMED_SESSION_CLOSED) return false;
      inputEl.disabled = false;
      sendEl.disabled = false;
      _setStatus(statusEl, "", "");
      return true;
    }
    if (claimSettled && typeof claimSettled.then === "function") claimSettled.then(_listenToChat);
    else _listenToChat();

    /* Show another slot's conversations: drop every thread and badge, replay
       that slot's cached turns (no badges — a replay is not news), and let the
       cast re-render for whatever section is now on screen. */
    function _rebuildForSlot() {
      try { transcriptEl.textContent = ""; } catch (_) {}
      for (var i = 0; i < turns.length; i++) {
        var t = turns[i];
        if (_slotOf(t) !== activeSlotId) continue;
        var who = t.character ? String(t.character) : _defaultId();
        _tagTurn(_renderTurn(_threadEl(who), t.role, t.content), t.__key);
      }
      /* Emptying the transcript took a pending turn's dots with it. They belong
         to the section the question was ASKED in: back below that question
         when the student returns there, and nowhere else. */
      if (waiting && waiting.slot === activeSlotId) _threadEl(waiting.askedId).appendChild(waiting.bubble);
      _renderCast();
    }
    function _onSlotChange() {
      var next = _currentSlot();
      if (next === activeSlotId) return;
      activeSlotId = next;
      bridge.setSlot(next);
      _watchAwarded(next);
      /* A new section opens on ITS default addressee (the index patient when
         she is offered, else the first character who is), not on whoever the
         student was speaking to in the previous one. A cast change WITHIN a
         section keeps the addressee; only a slot change resets it. */
      activeId = _defaultId();
      _rebuildForSlot();
    }

    var bridge = window.modALLMBridge.create({
      getAwarded: function (slot) { return _awardedFor(slot || activeSlotId); },
      onAward: function (famId, fam, slot) {
        // Once-only guard at RTDB level via write-with-condition. We mirror
        // the value locally + write the family id; rules enforce write-once
        // PER SLOT, so a family fires once in each section it belongs to.
        var sl = slot || activeSlotId;
        var awarded = _awardedFor(sl);
        if (awarded[famId]) return;
        awarded[famId] = true;
        var pts = (fam && fam.points) || 0;
        var now = serverNow();
        // 1. Fine-grained inspection log (one record per family, with at + points)
        refs.awardedFor(sl).child(famId).transaction(function (cur) {
          return cur == null ? { at: now, points: pts } : undefined;
        });
        // 2. Platform-wide score path: makes the chat award count toward the
        //    team total via the existing scoreTotal() helper, AND triggers
        //    renderObjectives() so the row shows up in the right-column sidebar.
        //    The event id is namespaced per slot (chatScoreEventId in
        //    script.js): score/auto is per ROOM and write-once, so two sections
        //    sharing a family id would otherwise collide on the second award.
        refs.scoreAuto.child(_scoreEventId(sl, famId)).transaction(function (cur) {
          return cur == null ? { points: pts, at: now } : undefined;
        }, undefined, false);   // toast only what the server accepted (scoreTx in script.js)
      },
      onPenalty: function (famId, fam, slot) {
        var sl = slot || activeSlotId;
        var awarded = _awardedFor(sl);
        if (awarded[famId]) return;
        awarded[famId] = true;
        var pts = (fam && fam.points) || 0;
        var now = serverNow();
        // 1. Fine-grained inspection log (negative points to mark it as penalty)
        refs.awardedFor(sl).child(famId).transaction(function (cur) {
          return cur == null ? { at: now, points: -pts } : undefined;
        });
        // 2. Platform-wide penalty path: scoreTotal() subtracts the sum of
        //    score/penalties from the team total. Stored as a POSITIVE value
        //    (the math is `auto + min(manual,cap) - pen`). penaltyMeta() strips
        //    the per-slot prefix before looking the family up.
        refs.scorePenalties.child(_penaltyEventId(sl, famId)).transaction(function (cur) {
          return cur == null ? { points: pts, at: now } : undefined;
        }, undefined, false);
      },
      onUnlock: function (legacyId) {
        // The chat's red-flag questions still reveal their legacy history items
        // (e.g. history:1) via the first-write-wins path, so SYNTH_PREREQS /
        // prereqsMet() and the red-flag SCORING stay deterministic.
        if (typeof window.reveal === "function") {
          try { window.reveal(legacyId); } catch (_) { /* defensive */ }
        }
        // NB (2026-06-02): the chat no longer AUTO-reveals the synthesis. The
        // on-screen Clinical synthesis section was removed entirely — its model
        // write-up now ships only in the stage-4 take-home (downloadMyRoomAnswers).
        // The ≥1-hypothesis phase gate (phaseGateOpen) drives the Debate reveal;
        // the red-flag screen is scoring-only now, not a gate.
      },
      persistTurn: function (role, content, characterId, slot) {
        if (role === "assistant") _stopWaiting();   // before the write renders the reply
        var turn = { role: role, content: content, at: serverNow() };
        /* Only a plural cast tags its turns with a character: a single-patient
           section keeps the shape it always wrote, and the rules accept both. */
        if (characterId && _isMulti()) turn.character = String(characterId);
        /* Every turn carries the section it was spoken in, so a teammate's
           client (and a later re-entry) files it under the right slot. */
        turn.slot = slot || activeSlotId;
        var uid = null;
        try {
          uid = (window.firebase && firebase.auth && firebase.auth().currentUser)
            ? firebase.auth().currentUser.uid : null;
        } catch (_) { uid = null; }
        /* ONE multi-path update, not two pushes. If the turn landed and the
           author row did not, that turn would be permanently unerasable and
           nothing would say so — the exact defect this change exists to fix,
           recreated intermittently. Either both land or neither does.
           Falls back to the plain push when there is no uid or no author path
           (solo/LOCAL mode has no auth at all), because dropping the message
           itself would be a worse failure than an unattributed one. */
        if (!uid || !refs.authorPath || !window.db) {
          refs.chat.push(turn);
          return;
        }
        var key = refs.chat.push().key;
        var updates = {};
        updates[refs.chatPath + "/" + key] = turn;
        updates[refs.authorPath + "/" + key] = uid;
        window.db.ref().update(updates)["catch"](function () {
          /* A denied author write must not cost the student their message. */
          var p = null;
          try { p = refs.chat.child(key).set(turn); } catch (_) { /* defensive */ }
          /* And a refused TURN must not vanish silently: the rules deny it in a
             closed session (and for a uid with no room claim), and until now the
             only trace was an SDK warning in the console — the student saw
             "…is thinking" and then nothing. Say so where they are looking. */
          if (p && typeof p["catch"] === "function") {
            p["catch"](function () {
              /* Refused because the session HAS ended (a reply that landed
                 after "End session"): say that, not "may have ended". */
              if (window.CANAMED_SESSION_CLOSED) { _applyClosedState(); return; }
              _setStatus(statusEl, _t("modA.chat.save-failed",
                "Your message could not be saved — this session may have ended. Reload to check."), "error");
            });
          }
        });
      },
      logError: function (err) {
        if (window.CanamedTelemetry && window.CanamedTelemetry.record) {
          try { window.CanamedTelemetry.record("modA-llm-error", { msg: String(err && err.message || err) }); }
          catch (_) { /* telemetry optional */ }
        }
      }
    });

    // Pin the patient's reply language to the session language (English), NOT
    // each participant's browser language — see _patientLang(). The chat chrome
    // stays localised; only Mr. Lefebvre's replies are pinned.
    bridge.setLang(_patientLang());

    // Switchboard: chips for a plural cast, and follow the cast when the
    // session moves to another section (script.js applySectionContent()).
    bridge.setSlot(activeSlotId);
    _renderCast();
    window.addEventListener("canamed:castchange", _onCastChange);
    window.addEventListener("canamed:slotchange", _onSlotChange);
    /* A closed session locks the chat and SAYS so. The rules refuse every
       roomChat write once `closed` exists, so without this a question typed
       after "End session" is relayed to the model, the reply comes back, and
       neither is ever rendered — "…is thinking", then nothing, input still
       open (seen live 2026-09-09). script.js publishes the flag and the event
       from renderClosedState(); the chat may mount before or after it. */
    function _applyClosedState() {
      if (!window.CANAMED_SESSION_CLOSED) return;
      /* A turn may be out when the session ends. Its reply can no longer be
         saved (the rules refuse roomChat writes once `closed` exists), so the
         typing cue would otherwise animate under this message until the turn
         settles — up to the 50 s deadline. Take it down now. */
      if (waiting) { _stopWaiting(); transcriptEl.setAttribute("aria-busy", "false"); }
      var msg = _t("modA.chat.closed", "This session has ended — the chat is closed.");
      inputEl.disabled = true;
      sendEl.disabled = true;
      inputEl.setAttribute("placeholder", msg);
      var consent = panel.querySelector("#modA-chat-consent");
      if (consent) consent.style.display = "none";
      _setStatus(statusEl, msg, "warn");
    }
    window.addEventListener("canamed:sessionclosed", _applyClosedState);
    _applyClosedState();
    // The consent click resets the placeholder to the index patient's; keep
    // it addressed to whoever is active. Registered after mount's own handler,
    // so it runs second.
    function _onConsentClick() { inputEl.setAttribute("placeholder", _placeholderFor(activeId)); }
    if (consentBtnEl) consentBtnEl.addEventListener("click", _onConsentClick);
    var _wakeRelay = null;   // set below when a relay is configured

    // Wire the patient endpoint. Priority order:
    //   1. Self-hosted proxy via window.CANAMED_LLM_PROXY. Takes precedence
    //      when configured — see the block below for why.
    //   2. Firebase HTTPS callable (when the SDK + the deployed function
    //      are present). App Check token injected automatically, HF token
    //      never leaves the server, `moda.llm` flag controls activation.
    //   3. Local stub (no network) — what unit-tests and offline demos use.
    var fb = window.firebase;
    var proxyCfg = window.CANAMED_LLM_PROXY;

    /* ── SELF-HOSTED PROXY (2026-08-31) ──────────────────────────────────
     * Cloud Functions v2 need a Blaze plan. This project's billing trial
     * closed 2026-08-27 and was not renewed, so hfPatient returns a 500 with
     * no application logs and the chat degrades — SILENTLY — to the stub
     * patient on every turn, which reads as an incoherent patient rather
     * than an outage. proxy/ in this repo is the same handler, hosted free.
     *
     * ⚠ IT MUST TAKE PRECEDENCE OVER THE CALLABLE, and that is the whole
     * reason this is not the pre-existing `else if` branch. The Functions
     * SDK is still loaded and `fb.functions` is still a function — the SDK
     * being present says nothing about whether the FUNCTION is deployed. So
     * the old ordering could never reach the proxy: it would always pick the
     * callable, call a dead endpoint, and fall back to the stub.
     *
     * Wired through setCallable(), NOT setEndpoint(), for two concrete
     * reasons that are easy to miss:
     *   - setEndpoint()'s body carries only { messages, lang, characterName }.
     *     The proxy needs roomCode/roomId/orgSlug to check the roomOf claim;
     *     without them every call is correctly refused as "not a member".
     *   - setEndpoint()'s headers are captured ONCE. A Firebase ID token
     *     expires after an hour, so a static Authorization header would work
     *     for the first session and 401 every one after it. getIdToken() is
     *     therefore called PER TURN; the SDK serves it from cache and only
     *     hits the network when it is genuinely near expiry.
     *
     * ⚠ NO APP CHECK on this path — raw fetch cannot mint the token, and the
     * proxy is off Google's platform so it could not verify one anyway. That
     * is why acknowledgeUnsafe is still required. It costs nothing TODAY
     * (App Check is in Monitor, and reCAPTCHA is consent-gated off since
     * shell v148, so no client mints a token at all), but it must stay a
     * conscious choice rather than a silent downgrade. The real defences are
     * unchanged and all still enforced server-side: Firebase Auth required,
     * the roomOf membership check, per-uid/per-session/global rate limits,
     * and the HF token never reaching the browser.
     */
    /* ⚠ `fb.apps.length` — NOT just `typeof fb.auth === "function"`.
     *
     * In LOCAL mode the Firebase compat SDK is still loaded from the page, so
     * `firebase.auth` IS a function, but `initializeApp()` is never called.
     * Calling `fb.auth()` then THROWS SYNCHRONOUSLY with "No Firebase App
     * '[DEFAULT]' has been created" — and a synchronous throw inside the
     * callable escapes the bridge's promise chain entirely, so its
     * stub-patient `.catch` never runs and the room gets NO reply at all
     * rather than a degraded one. Caught by
     * tests-e2e/modA-chat-controls.spec.js, which is the only place that
     * exercises the real send path. `firebase.apps` is the compat SDK's own
     * record of initialised apps, so a non-empty array is the honest test for
     * "there is an app to authenticate against". */
    var fbAppReady = !!(fb && typeof fb.auth === "function" &&
      fb.apps && fb.apps.length > 0);
    if (proxyCfg && proxyCfg.url && proxyCfg.acknowledgeUnsafe === true && fbAppReady) {
      var proxyUrl = String(proxyCfg.url);
      bridge.setCallable(function (body) {
        /* EVERYTHING here must reject rather than throw. The bridge turns a
         * rejected promise into the stub patient (its .catch), but a
         * synchronous throw bypasses that chain and leaves the turn with no
         * reply at all. The guard above should make fb.auth() safe; this
         * makes the whole wrapper safe regardless of what else changes. */
        try {
          return _proxyCall(body);
        } catch (e) {
          return Promise.reject(e);
        }
      });

      /* The first question of a page waited for the connection, and sometimes
       * for the relay itself to start (see wakePatient in script-admin.js).
       * So open both while the question is being typed. Nothing is in the call,
       * and none goes out before the notice above the chat is accepted in this
       * browser. After that, one goes out each time the chat is set up. */
      _wakeRelay = function () {
        if (!_hasConsent()) return;
        fetch(proxyUrl, { method: "OPTIONS" }).catch(function () { /* the question will say so */ });
      };
      _wakeRelay();
      if (consentBtnEl) consentBtnEl.addEventListener("click", _wakeRelay);

      function _proxyCall(body) {
        var user = fb.auth().currentUser;
        if (!user) return Promise.reject(new Error("not signed in"));
        /* The WHOLE turn runs under one deadline — token, request and body.
         * Without it a stalled request left "…is thinking" on screen and the
         * input disabled for as long as the browser held the socket open. A
         * timeout REJECTS and aborts the fetch, so the bridge serves the stub
         * patient and the existing "endpoint unavailable" notice says so. */
        return window.modALLMBridge.withDeadline(function (signal) {
          return _proxyRequest(user, body, signal);
        }, PROXY_TIMEOUT_MS);
      }

      function _proxyRequest(user, body, signal) {
        return user.getIdToken().then(function (idToken) {
          var payload = Object.assign({}, body, {
            roomCode: String(window.sessionNum || ""),
            roomId: String(window.myRoom || "")
          });
          if (window.CANAMED_ORG_SLUG) payload.orgSlug = String(window.CANAMED_ORG_SLUG);
          return fetch(proxyUrl, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Authorization": "Bearer " + idToken
            },
            body: JSON.stringify({ data: payload }),
            // Aborted at the deadline, so a stalled request frees its socket.
            signal: signal || undefined
          });
        }).then(function (r) {
          // Parse before checking r.ok: the proxy returns its error detail in
          // the body, and throwing on status alone would discard the reason.
          return r.json().catch(function () { return null; }).then(function (j) {
            if (j && j.error) throw new Error(j.error.message || "proxy error");
            if (!r.ok) throw new Error("HTTP " + r.status);
            // Callable WIRE format is { result: … }; the bridge understands
            // the SDK's { data: … }. Translate so both paths look identical
            // downstream — including the state:"disabled" stub fallback.
            return { data: (j && j.result) ? j.result : j };
          });
        });
      }
    } else if (fb && typeof fb.functions === "function") {
      try {
        // REGION MUST MATCH functions/index.js. `fb.functions()` with no
        // argument resolves to us-central1, so an unqualified call would 404
        // against a europe-west1 function and fall back to the stub patient on
        // every message — silently, because the bridge treats any failure as
        // "backend unavailable" (same symptom as the 2026-06-03 App Check
        // incident). hfPatient was moved to europe-west1 on 2026-07-24 to keep
        // participants' free text inside the EEA: the data is EEA-resident
        // everywhere else (RTDB, Storage), and routing the chat
        // through a US region added a transfer to a country that is NOT on
        // Japan's APPI Art. 28 equivalent-protection list, for no benefit.
        // `fb.app` is standard in the v8 namespaced SDK. If it is somehow
        // absent we FAIL CLOSED — throw (caught below → stub patient) rather
        // than fall back to `fb.functions()`, which resolves to us-central1
        // and would silently route participants' chat text to a non-EEA
        // region (the exact data-residency leak this move closes).
        if (typeof fb.app !== "function") {
          throw new Error("firebase app() unavailable — cannot target " + HF_FUNCTIONS_REGION);
        }
        var raw = fb.app().functions(HF_FUNCTIONS_REGION).httpsCallable("hfPatient");
        // Wrap the callable so every request carries the verified room
        // context. The server (functions/index.js _verifyMembership) checks
        // rooms/<id>/uidMembers/<uid>; without these fields the call is
        // rejected as permission-denied, closing the "any authed anon can
        // spend HF tokens" hole flagged in the 2026-05-28 security review.
        var sessionCode = String(window.sessionNum || "");
        var orgSlug = window.CANAMED_ORG_SLUG ? String(window.CANAMED_ORG_SLUG) : "";
        var roomId = String(window.myRoom || "");
        bridge.setCallable(function (body) {
          var payload = Object.assign({}, body, {
            roomCode: sessionCode,
            roomId: roomId
          });
          if (orgSlug) payload.orgSlug = orgSlug;
          return raw(payload);
        });
      } catch (e) { /* SDK present but not configured — fall through */ }
    } else if (window.CANAMED_LLM_ENDPOINT && window.CANAMED_LLM_ENDPOINT.url) {
      // Escape-hatch fetch endpoint (e.g. a Cloudflare Worker proxy). This
      // bypasses Firebase App Check enforcement, so we REQUIRE an explicit
      // acknowledgeUnsafe:true flag (L1 from the 2026-05-28 review). Without
      // it the bridge stays in stub mode rather than silently leaving App
      // Check off for a real-user pilot.
      var ep = window.CANAMED_LLM_ENDPOINT;
      if (ep.acknowledgeUnsafe === true) {
        bridge.setEndpoint(ep.url, ep.headers || null);
      } else if (typeof console !== "undefined") {
        console.warn("[modA LLM] CANAMED_LLM_ENDPOINT ignored: missing acknowledgeUnsafe:true (App Check bypass)");
      }
    }

    // Re-assert the (fixed) patient language if the global lang switcher fires.
    // The patient does NOT follow the participant's UI language — see
    // _patientLang(). Named so destroy() can detach it.
    function _onLangChange() { bridge.setLang(_patientLang()); }
    window.addEventListener("canamed:langchange", _onLangChange);

    // Track consecutive fallbacks so we can escalate the facilitator banner
    // when the LLM endpoint is dead for the whole room, not just one turn.
    // (M6 from the 2026-05-28 review.)
    var _fallbackStreak = 0;
    var FALLBACK_STREAK_BANNER = 3;

    function _onSubmit(ev) {
      if (ev && ev.preventDefault) ev.preventDefault();
      if (window.CANAMED_SESSION_CLOSED) { _applyClosedState(); return; }
      var text = (inputEl.value || "").trim();
      if (!text) return;
      if (!readable) { _holdQuestion(); return; }
      inputEl.value = "";
      inputEl.disabled = true;
      sendEl.disabled = true;
      var askedId = activeId;
      var askedSlot = activeSlotId;
      _setStatus(statusEl, _thinkingFor(askedId), "pending");
      transcriptEl.setAttribute("aria-busy", "true");

      pending = true;

      var askedFamilies = _familiesNow();   // what submit() scores against — see _familiesNow
      var turn = bridge.submit(text);
      // AFTER submit(): it persists the question synchronously, so the
      // question's bubble is already in the thread and the dots go below it.
      _startWaiting(askedId);
      // destroyed: the panel is another run's by now (the bridge saves the reply).
      turn.then(function (res) {
        _stopWaiting();
        if (destroyed) return;
        if (res && res.fallback) {
          _fallbackStreak += 1;
          var msg = _t("modA.chat.fallbackNotice",
            "Patient endpoint unavailable — using a stub reply so the team can keep going.");
          if (_fallbackStreak >= FALLBACK_STREAK_BANNER) {
            msg += " (" + _fallbackStreak + " turns in a row — ask your facilitator to check the endpoint.)";
          }
          _setStatus(statusEl, msg, "warn");
        } else {
          _fallbackStreak = 0;
          _setStatus(statusEl, "", "");
        }
        // Point-of-action feedback for any points the question just scored
        // (or cost). Runs on the fallback path too — scoring is local + already
        // applied, so the team still earns the points even if the LLM was down.
        // The chip goes in the thread of the character who was ASKED, and only
        // while the student is still on the section it was asked in: the thread
        // on screen after a section change belongs to another section (and the
        // next rebuild would drop the chip anyway). The toast still reports it.
        _showScoreFeedback(res, activeSlotId === askedSlot ? _threadEl((res && res.character) || askedId) : null, askedFamilies);
      }).catch(function (err) {
        _stopWaiting();
        if (destroyed) return;
        _setStatus(statusEl, _t("modA.chat.error",
          "Something went wrong — try a different question."), "error");
        if (typeof window.toast === "function") {
          window.toast(_t("modA.chat.error", "Chat error"), String(err && err.message || err));
        }
      }).then(function () {
        if (destroyed) return;
        pending = false;
        transcriptEl.setAttribute("aria-busy", "false");
        /* The session may have closed while the turn was out. Whatever the
           settle path above just wrote, a closed chat stays locked and keeps
           saying so — never re-opened under a stale status. */
        if (window.CANAMED_SESSION_CLOSED) { _applyClosedState(); return; }
        inputEl.disabled = false;
        sendEl.disabled = false;
        inputEl.setAttribute("placeholder", _placeholderFor(activeId));   // they may have turned to another character
        inputEl.focus();
      });
    }

    formEl.addEventListener("submit", _onSubmit);
    // Enter submits, Shift+Enter adds a newline (familiar chat ergonomics)
    function _onKeydown(e) {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        _onSubmit(e);
      }
    }
    inputEl.addEventListener("keydown", _onKeydown);

    // Detach every listener/handler this run attached, and clear the transcript
    // DOM so a later re-init's child_added replay starts from a clean panel
    // instead of stacking a second copy of every turn. Called by the next
    // modALLMInit() (idempotency, above) and by teardownRoom() on room exit.
    function destroy() {
      destroyed = true;   // a listener still waiting for the claim must not start
      clearTimeout(relistenTimer);
      // A turn may still be pending, and its ticker must not outlive the
      // wiring it writes into.
      try { _stopWaiting(); } catch (_) {}
      // The panel is reused: leave neither its input locked nor "could not be
      // loaded" over a conversation that then loads.
      _releaseQuestion();
      if (pending) {
        transcriptEl.setAttribute("aria-busy", "false");
        if (!window.CANAMED_SESSION_CLOSED) {
          inputEl.disabled = false;
          sendEl.disabled = false;
          _setStatus(statusEl, "", "");
        }
      }
      if (listenTries >= LISTEN_TRIES && !window.CANAMED_SESSION_CLOSED) _setStatus(statusEl, "", "");
      Object.keys(awardedSubs).forEach(function (k) {
        try { awardedSubs[k].ref.off("value", awardedSubs[k].handler); } catch (_) {}
      });
      awardedSubs = {};
      try { window.removeEventListener("canamed:slotchange", _onSlotChange); } catch (_) {}
      try { refs.chat.off("child_added", _onChatChild); } catch (_) {}
      try { refs.chat.off("child_removed", _onChatRemoved); } catch (_) {}
      try { formEl.removeEventListener("submit", _onSubmit); } catch (_) {}
      try { inputEl.removeEventListener("keydown", _onKeydown); } catch (_) {}
      try { window.removeEventListener("canamed:langchange", _onLangChange); } catch (_) {}
      try { window.removeEventListener("canamed:castchange", _onCastChange); } catch (_) {}
      try { window.removeEventListener("canamed:sessionclosed", _applyClosedState); } catch (_) {}
      try { if (consentBtnEl) consentBtnEl.removeEventListener("click", _onConsentClick); } catch (_) {}
      try { if (consentBtnEl) consentBtnEl.removeEventListener("click", _wakeRelay); } catch (_) {}
      try { if (transcriptEl) transcriptEl.textContent = ""; } catch (_) {}
      try { if (castEl) { castEl.textContent = ""; castEl.hidden = true; } } catch (_) {}
    }

    window.modALLMRuntime = {
      bridge: bridge, refs: refs, destroy: destroy,
      // Switchboard surface (tests + facilitator tooling).
      setCharacter: function (id) { _activate(id, false); },
      getCharacter: function () { return activeId; },
      getSlot: function () { return activeSlotId; },
      refreshCast: _renderCast
    };
    return true;
  }

  // Allow script.js to call this explicitly after startRoom() resolves.
  window.modALLMInit = init;
})();
