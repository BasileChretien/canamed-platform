/* script-loader.js — bundle splitter for CaNaMED platform.
 *
 * Strategy: keep the splash boot lean by deferring heavy sibling scripts
 * (case-content, qrcode, tour, scenario-author) until they're actually
 * needed.
 *
 * Initial-load bundle (sent on splash GET /):
 *   - theme-init.js               (synchronous; 1.6 KB — needs to run pre-paint)
 *   - Firebase SDK (CDN)
 *   - firebase-config.js, platform-config.js, telemetry.js
 *   - i18n.js, localdb.js, lib.js
 *   - script.js                   (deferred — boot, splash, auth, session lifecycle)
 *
 * Lazy-loaded:
 *   - case-content.js             (loaded BEFORE a session is joined or admin enters)
 *   - qrcode.js                   (loaded when an admin enters the dashboard)
 *   - script-admin.js             (the facilitator dashboard engine, on admin login)
 *   - tour.js                     (loaded after splash is interactive, idle window)
 *   - scenario-author.js          (loaded when scenario-author form opens)
 *   - account-ui.js               (the sign-in view + account dialog, on first use)
 *
 * Previously planned but dropped (R2-01 — SIMULATION_ROUND2.md), and the
 * half of it that has since been DONE:
 *   - script-room.js / script-admin.js were empty placeholder files paired
 *     with ensureRoomRuntime() / ensureAdminRuntime() helpers. The intended
 *     migration of room-/admin-only code out of script.js never landed
 *     because the shared mutable state (`pool`, `allRooms`, `roomStage`, …)
 *     made the extraction invasive. The placeholders + their loader entries
 *     were removed to cut a redundant HTTP round-trip per join and reduce
 *     maintenance burden. Re-introducing them is fine if/when the actual
 *     extraction PR is ready — see ARCHITECTURE/script-js-map.md.
 *   - ⇒ script-admin.js IS that extraction, landed 2026-08-05 (slice 2 of
 *     ARCHITECTURE/eager-bundle-reclaim-plan.md): a real ~26 KB gz chunk, not
 *     a placeholder, loaded by ensureAdminApp(). The "shared mutable state"
 *     objection turned out to need no plumbing at all — see the invariant
 *     below about classic scripts sharing the global script-scope.
 *     script-room.js remains unwritten (that is slice 3).
 *
 * Globals exposed by this file (under window.CanamedLoader):
 *   loadScript(src)               → Promise<void>, idempotent (de-duped by src)
 *   ensureCaseContent()           → Promise<void>
 *   ensureQrcode()                → Promise<void>
 *   ensureTour()                  → Promise<void>
 *   ensureScenarioAuthor()        → Promise<void>
 *   ensureAdminApp()              → Promise<void>  (facilitator dashboard)
 *
 * Cleanliness invariants:
 *   - Each script loads at most once, even under concurrent ensure*() calls
 *     (the in-flight Promise is cached and re-used).
 *   - Order matters for case-content: it MUST resolve before any code that
 *     touches the CASE / SCORING / DECISIONS / PENALTIES globals runs. The
 *     boot path calls ensureCaseContent() before populating scenario pickers
 *     and before joinParticipant() actually writes to the pool.
 *   - All loaded scripts use type="text/javascript" (classic), NOT module —
 *     classic scripts share the global script-scope so the existing
 *     function/let/const declarations remain reachable cross-file. (Modules
 *     would isolate scopes and break the platform.)
 *   - Append to <head> with `async`-style insertion (no defer needed since
 *     we await readiness via the load event).
 *
 * CSP: script-src 'self' permits these injections. No nonces required.
 */

(function () {
  "use strict";

  /** @type {Map<string, Promise<void>>} */
  const inflight = new Map();

  function loadScript(src) {
    if (inflight.has(src)) return inflight.get(src);
    const p = new Promise((resolve, reject) => {
      // If a script tag for this src already exists (e.g. HTML wrote it
      // synchronously), assume it loaded. The lazy path is then a no-op.
      const existing = document.querySelector(
        'script[src="' + src.replace(/"/g, '\\"') + '"]'
      );
      if (existing && (/** @type {any} */ (existing)).dataset.loaded === "1") {
        return resolve();
      }
      const tag = document.createElement("script");
      tag.src = src;
      // Don't set async/defer here — appendChild to <head> on an idle page
      // is treated as a parser-inserted script with default ordering, which
      // is fine because each lazy chunk is independent of the others.
      tag.addEventListener("load", () => {
        tag.dataset.loaded = "1";
        resolve();
      });
      tag.addEventListener("error", (e) => {
        // Surface load failures in telemetry so a CDN outage / 404 doesn't
        // produce a silent dead page.
        try {
          if (window.CanamedTelemetry && window.CanamedTelemetry.record) {
            window.CanamedTelemetry.record("lazy-script-error", { src });
          }
        } catch (_) { /* telemetry might not be loaded yet */ }
        reject(new Error("Failed to load script: " + src));
      });
      document.head.appendChild(tag);
    });
    inflight.set(src, p);
    return p;
  }

  // Convenience wrappers for the individual chunks. The names match the
  // contract documented in ARCHITECTURE/script-js-map.md so future devs
  // searching for "where is the X bundle loaded" find both ends.
  //
  // Cache-busting (E28 — SIMULATION_EDGE_CASES.md): each lazy chunk URL
  // carries the same SHELL_VERSION suffix as the eager scripts in
  // index.html, so a deploy that bumps the version forces every chunk
  // to be re-fetched. The constant must be updated in lockstep with the
  // ?v= strings in index.html AND sw.js SHELL_VERSION.
  var SHELL_VERSION = "v235";
  // ROOT-ABSOLUTE, and the leading "/" is load-bearing (2026-08-06).
  // firebase.json rewrites `/o/**` -> /index.html for the multi-tenant org
  // entry point, so on a page served at /o/<slug>/ a BARE filename resolves to
  // /o/<slug>/<chunk> — which that same rewrite answers with index.html.
  // `X-Content-Type-Options: nosniff` then refuses to execute the HTML as a
  // script, so the chunk silently never loads. Measured on the live deploy
  // 2026-08-05: GET /o/caen-nagoya/theme-init.js -> 200 text/html, 221 781 B.
  // This ONE function addresses every lazy chunk (~30 of them: case-content,
  // script-admin, takehome, section-*, branched-*, modA-llm-*, reader-*,
  // admin.css, room.css, branched.css …), none of which index.html mentions —
  // so fixing index.html alone would leave the whole lazy half broken.
  // Pinned by tests-e2e/org-session-e2e.spec.js, whose lazy-chunk assertion
  // fails on its own if this "/" is dropped.
  function v(src) { return "/" + src + "?v=" + SHELL_VERSION; }
  // case-content.js builds window.CANAMED_SCENARIOS; branched-seed.js then
  // merges the branched-format scenario into it. Chained (not parallel) so the
  // merge always runs after the registry exists.
  function ensureCaseContent() {
    return loadScript(v("case-content.js")).then(function () {
      // branched-seed.js (registers the built-in branched scenario) and
      // branched-render.js (the lazy documents/in-room renderer) are OPTIONAL
      // augmentations that BOTH degrade gracefully when absent — the registry
      // simply lacks the branched scenario, and buildDecision renders no docs.
      // So load them in parallel AFTER case-content and SWALLOW their failures:
      // a hiccup fetching either must never reject ensureCaseContent and break
      // the room load (case-content is the only critical chunk here).
      return Promise.all([
        loadScript(v("branched-seed.js")).catch(function () {}),
        loadScript(v("branched-render.js")).catch(function () {}),
        // branched-runtime.js — branchedPath(): used in-room to decide when the
        // branch tree is FINISHED (the committed path reached an ending), so the
        // final-diagnosis card never appears early. Optional + non-fatal.
        loadScript(v("branched-runtime.js")).catch(function () {}),
        /* section-registry.js (S3a): derives the flat SECTION library from the
           scenario registry, so the picker and the per-slot engine can resolve a
           section id. It reads window.CANAMED_SCENARIOS, so it MUST come after
           case-content.js — and after branched-seed.js for the branched section
           to exist, which the Promise.all does not guarantee. Chained onto the
           seed for that reason rather than sitting alongside it. Optional +
           non-fatal like its siblings: without it sectionSlots() falls back to
           the module-derived slots. */
        loadScript(v("branched-seed.js"))
          /* mayumi-seed.js registers the six "A Difficult Child" PBL sections
             the same way; it must precede the registry for them to exist. */
          .then(function () { return loadScript(v("mayumi-seed.js")); })
          /* ken-seed.js: "Ken's stomach pain", Session 4 part 1. Same rule. */
          .then(function () { return loadScript(v("ken-seed.js")); })
          .then(function () { return loadScript(v("section-registry.js")); })
          .then(function () {
            if (typeof window.buildSectionRegistry === "function") {
              /* Over what is there: this runs again at every call, and the
                 session's own cases (registerSectionBodies) must stay. */
              window.CANAMED_SECTIONS = Object.assign({}, window.CANAMED_SECTIONS,
                window.buildSectionRegistry(window.CANAMED_SCENARIOS || {}));
            }
          })
          .catch(function () {})
      ]);
    });
  }
  function ensureQrcode()      { return loadScript(v("qrcode.js")); }
  function ensureTour()        { return loadScript(v("tour.js")); }
  function ensureScenarioAuthor() { return loadScript(v("scenario-author.js")); }
  // glossary.js (clinical term tooltips) — only used in Module A/B, never on
  // the splash, so it is lazy. Idempotent; the consumer
  // (_annotateButtonWithGlossary) no-ops gracefully until window.CANAMED_GLOSSARY
  // exists and re-annotates on the next button render.
  function ensureGlossary()    { return loadScript(v("glossary.js")); }
  // lang-reader.js + reader-core.js — the in-page reading aid (hover/tap a word
  // → a short native-language gloss, fully client-side). Lazy + idle-prefetched
  // like glossary; pulled in immediately if "Word help" was left on from a prior
  // visit. reader-core (the pure brain) MUST resolve before lang-reader (which
  // calls it). reader-dict.js (Phase 2) loads the bundled general dictionaries
  // on demand; it reads CanamedLoader.SHELL_VERSION to cache-bust the dict
  // files in lockstep, so it must load after this namespace exists (it does —
  // the whole chain is lazy, long after this IIFE runs).
  function ensureLangReader() {
    return loadScript(v("reader-core.js"))
      .then(function () { return loadScript(v("reader-dict.js")); })
      .then(function () { return loadScript(v("lang-reader.js")); });
  }
  // admin-tools.js — facilitator/decision-maker reports (accreditation
  // evidence, research export, attestations, program rollup). Lazy: only an
  // admin who opens the dashboard needs it, never the student splash.
  function ensureAdminTools() { return loadScript(v("admin-tools.js")); }
  // pdfmake — client-side PDF, ~2.2 MB, only needed when a participant
  // downloads a PDF at wrap-up. Lazy, and deliberately NOT version-suffixed:
  // the vendored bundle is immutable, so the browser caches it across deploys
  // (a ?v= bump would force a pointless 2 MB re-download). vfs_fonts.js MUST
  // load after pdfmake.min.js (it assigns window.pdfMake.vfs).
  // Root-absolute like every other chunk (2026-08-06) — these two bypass v(),
  // so they need their own leading "/" or they break on `/o/<slug>/` exactly
  // as the versioned chunks did. They still carry NO ?v=, which is the point
  // of the exemption; the slash is about WHERE, the suffix about WHEN.
  function ensurePdfmake() {
    return loadScript("/pdfmake.min.js").then(function () { return loadScript("/vfs_fonts.js"); });
  }
  // student-pdf.js — our certificate + study-booklet generators. Version-
  // suffixed (it changes with deploys). Caller must ensurePdfmake() first.
  function ensureStudentPdf() { return loadScript(v("student-pdf.js")); }
  /* takehome.js (2026-08-04) — the wrap-up take-home block: the takeaway
     Markdown builder + its download, the certificate PDF and the study
     booklet. Split out of the eager script.js because all of it sits at the
     wrap-up stage behind a download click, so the splash can never reach it.
     Loaded from initEndPoll()'s three click handlers, NOT on room entry: the
     two PDF paths already pull ~2.2 MB of pdfmake on click, so a 3 KB chunk in
     front of them is free, and a student who never downloads never fetches it.
     Classic script — see its header for why that matters (it reads script.js
     top-level `let`s under their bare names). */
  function ensureTakeHome() { return loadScript(v("takehome.js")); }
  /* data-rights.js (2026-09-08) — the GDPR Art. 15 self-export, behind the one
     #gdpr-export-btn click on the waiting screen. Same shape as takehome.js:
     loaded ON CLICK from _wireDataRightsExport(), never on the splash. */
  function ensureDataRights() { return loadScript(v("data-rights.js")); }
  function ensureLtiComplete() { return loadScript(v("lti-complete.js")); }
  function ensureLtiStatus() { return loadScript(v("lti-status.js")); }
  /* account-ui.js — the sign-in view, the account dialog and the profile-setup
     save, behind accountUI() in script.js. A fetch that failed, or that brought
     something else than the file, is forgotten and its <script> taken out, so
     the PAGE asks again on the next click. Under the service worker a 200 that
     was not the file is already in its cache and answers that retry (sw.js
     stores any ok response — true of every ?v= file; not fixed here). */
  function ensureAccountUI() {
    var src = v("account-ui.js");
    return loadScript(src).then(function () {
      if (typeof wireAccountChunk !== "function") throw new Error("account-ui.js arrived and declared nothing");
    }).catch(function (e) {
      inflight.delete(src);
      document.querySelectorAll('script[src="' + src + '"]').forEach(function (t) { t.remove(); });
      throw e;
    });
  }
  /* modA-triage.js + .css — the ?triage=1 slice, LAZY because the feature is
     default-off and cost ~5 KB gz on every splash. Resolves only when BOTH are
     in (ensureRoomStyles shape). No-ops when the flag is off. */
  function triageFlagOn() {
    try {
      var p = new URLSearchParams(location.search);
      if (p.get("triage") === "1") { localStorage.setItem("canamedModATriage", "1"); return true; }
      if (p.get("triage") === "0") { localStorage.removeItem("canamedModATriage"); return false; }
      return localStorage.getItem("canamedModATriage") === "1";
    } catch (e) { return false; }
  }
  function ensureModATriage() {
    if (!triageFlagOn()) return Promise.resolve();
    return Promise.all([loadScript(v("modA-triage.js")), _triageCss()]).then(function () {});
  }
  function _triageCss() {
    if (typeof document === "undefined") return Promise.resolve();
    var link = document.getElementById("moda-triage-css");
    if (!link) {
      link = document.createElement("link");
      link.id = "moda-triage-css";
      link.rel = "stylesheet";
      link.href = v("modA-triage.css");
      (document.head || document.documentElement).appendChild(link);
    }
    if (link.sheet) return Promise.resolve();
    return new Promise(function (resolve) {
      link.addEventListener("load", function () { resolve(); }, { once: true });
      link.addEventListener("error", function () {
        /* A dead <link> never re-fires, so drop it and let a retry be fresh.
           Resolve rather than reject: an unstyled rule-out control is far
           better than a room that will not open. */
        try { link.remove(); } catch (e) {}
        resolve();
      }, { once: true });
    });
  }
  /* script-admin.js (2026-08-05) — the FACILITATOR DASHBOARD engine, split out
     of the eager script.js as slice 2 of
     ARCHITECTURE/eager-bundle-reclaim-plan.md. This is the extraction the
     R2-01 note above deferred ("Re-introducing them is fine if/when the actual
     extraction PR is ready"); what made it tractable is that the shared mutable
     state R2-01 balked at needs NO plumbing — a classic script shares the
     global script scope, so `pool` / `allRooms` / `roomStage` are visible in
     the chunk under their bare names, exactly as before the move.
     Loaded from _enterAdminAppLazy() in script.js, the single shim both admin
     routes pass through, and IN PARALLEL with the qrcode/case-content fetch
     rather than chained behind it. A student never fetches it. */
  function ensureAdminApp() { return loadScript(v("script-admin.js")); }

  // Module A LLM-patient pilot scripts (2026-05-28). LAZY-SPLIT out of the
  // eager splash bundle (2026-06-01) to reclaim critical-path JS: the four
  // files are gated behind ?llm=1 and are dead weight for the ~all non-pilot
  // users. startRoom() calls ensureModALlm() only when modALLMFlagOn() — so a
  // normal student never fetches them.
  //
  // The ?llm flag itself, however, MUST be resolved EAGERLY on first page-load:
  // the join flow (splash → lobby → session → room) strips the query string
  // before startRoom() runs, so we persist ?llm=1 to localStorage now. This is
  // the same promotion modA-llm-init.js does inside its IIFE — hoisted here so
  // it still happens when that file is no longer eagerly loaded.
  // DEFAULT-ON (2026-06-02): the LLM patient chat IS Module A's history-taking
  // interface — no `?llm=1` needed any more. We now persist only the OPT-OUT
  // (`?llm=0`) to localStorage so a facilitator demo of the legacy click-button
  // workup survives the multi-step join flow; `?llm=1` clears the opt-out (back
  // to default). The server-side `MODA_LLM_ENABLED` flag + the bridge's stub
  // fallback remain the real kill-switch for the HF backend.
  try {
    var _llmParams = new URLSearchParams(location.search);
    if (window.localStorage) {
      if (_llmParams.get("llm") === "0") localStorage.setItem("canamedModALLM", "0");
      else if (_llmParams.get("llm") === "1") localStorage.removeItem("canamedModALLM");
    }
  } catch (_) { /* private mode — the URL-only check in modALLMFlagOn still works */ }
  function modALLMFlagOn() {
    try {
      var q = new URLSearchParams(location.search).get("llm");
      if (q === "0") return false;                                          // explicit opt-out
      if (q === "1") return true;                                           // explicit opt-in
      if (window.localStorage && localStorage.getItem("canamedModALLM") === "0") return false; // sticky opt-out
    } catch (_) { /* locked-down env — fall through to the default */ }
    return true;   // default ON
  }
  // The four scripts must run in document order — init wires the others:
  // scoring → prompts → bridge → init. loadScript de-dupes, so re-calls are
  // cheap; chain to preserve ordering.
  function ensureModALlm() {
    return loadScript(v("modA-question-scoring.js"))
      .then(function () { return loadScript(v("modA-llm-prompts.js")); })
      .then(function () { return loadScript(v("modA-llm-bridge.js")); })
      .then(function () { return loadScript(v("modA-llm-init.js")); });
  }

  // Branched-format stylesheet. The room-only branched CSS (the épuré layout,
  // the .dec-documents evidence panel, .branched-* rationale/final and the
  // admin .ct-* choice tree) lives in branched.css and is injected ONLY when a
  // branched scenario is applied (see applyScenario) — so it never loads on the
  // splash and stays out of the eager first-party CSS budget. Same ?v= cache-
  // bust as the other shell assets; precached by sw.js. Idempotent.
  // Returns a Promise that resolves once the stylesheet is applied (or
  // immediately if already loaded). Production calls it fire-and-forget from
  // applyScenario (the room paints later, after the lobby), so the async load
  // has time; tests can `await` it before asserting computed branched styles.
  // Facilitator-dashboard-only stylesheet (admin.css) — same lazy pattern as
  // branched.css, split from the eager style.css per the perf-budget
  // changelog's standing reclaim mandate (the splash never renders admin UI).
  function ensureAdminStyles() {
    if (typeof document === "undefined") return Promise.resolve();
    var link = document.getElementById("admin-css");
    if (!link) {
      link = document.createElement("link");
      link.id = "admin-css";
      link.rel = "stylesheet";
      link.href = v("admin.css");
      (document.head || document.documentElement).appendChild(link);
    }
    if (link.sheet) return Promise.resolve();
    return new Promise(function (resolve, reject) {
      link.addEventListener("load", function () { resolve(); }, { once: true });
      link.addEventListener("error", function () {
        // A dead <link> never re-fires load/error, so a later call that
        // reused it would hang forever — drop it so the retry is fresh.
        try { link.remove(); } catch (e) {}
        reject(new Error("admin.css failed to load"));
      }, { once: true });
    });
  }

  // Room-only stylesheet (room.css) — the stage / decision / leaderboard /
  // debrief / wrap-up CSS, split out of the eager style.css per the perf-budget
  // changelog's standing reclaim mandate (the splash never renders room UI).
  // Same lazy pattern as admin.css and branched.css: injected on room entry, so
  // it costs the splash nothing. Every rule in it was verified UNUSED by the
  // splash / create / join / account surfaces across light+dark themes and
  // desktop+mobile+tablet viewports (incl. hover/focus) before being moved.
  /* section-content.js (S3a): a roleplay section's authorable content
     renderers. Room-only, so it rides the room dependency that room entry
     already awaits rather than sitting in the shell — see the file header for
     why (the splash byte budget). Chained here, not in ensureCaseContent, so it
     is guaranteed present BEFORE the room is revealed. */
  function ensureSectionContent() { return loadScript(v("section-content.js")); }
  /* section-picker.js (S7): the create form's SECTION PICKER. Splash-only but
     behind a click — the entry view never needs it — so it is loaded when the
     create view opens rather than shipped in the shell. It needs the section
     LIBRARY to have anything to list, so chain ensureCaseContent() (which pulls
     section-registry.js) ahead of it; the picker has its own bounded retry too,
     but resolving in the right order means the add-list is filled on the first
     pass instead of the second. */
  function ensureSectionPicker() {
    /* IN PARALLEL, not chained. Chaining made the picker wait for the whole
       case-content bundle (~200 KB gz) before its own ~5 KB chunk even started
       fetching, which on a mobile connection pushed the authored/shared
       sections far enough out that they looked absent. The picker needs the
       section LIBRARY to list anything, so resolve on BOTH — but overlap the
       two fetches rather than serialising them. case-content failure is
       swallowed: the picker still lists whatever it can. */
    return Promise.all([
      ensureCaseContent().catch(function () {}),
      loadScript(v("section-picker.js"))
    ]);
  }
  function ensureRoomStyles() {
    /* Resolves when BOTH the room stylesheet and the room-only section-content
       chunk are in. Room entry awaits this before revealing the app, so every
       renderer in that chunk is present under its bare name in-room. The script
       failure is swallowed: a hiccup fetching it must not block the room, and
       the applyScenario() call sites degrade gracefully without it. */
    return Promise.all([_roomCss(), ensureSectionContent().catch(function () {})])
      .then(function () {});
  }
  function _roomCss() {
    if (typeof document === "undefined") return Promise.resolve();
    var link = document.getElementById("room-css");
    if (!link) {
      link = document.createElement("link");
      link.id = "room-css";
      link.rel = "stylesheet";
      link.href = v("room.css");
      (document.head || document.documentElement).appendChild(link);
    }
    if (link.sheet) return Promise.resolve();
    return new Promise(function (resolve, reject) {
      link.addEventListener("load", function () { resolve(); }, { once: true });
      link.addEventListener("error", function () {
        // A dead <link> never re-fires load/error, so a later call that
        // reused it would hang forever — drop it so the retry is fresh.
        try { link.remove(); } catch (e) {}
        reject(new Error("room.css failed to load"));
      }, { once: true });
    });
  }

  function ensureBranchedStyles() {
    if (typeof document === "undefined") return Promise.resolve();
    var link = document.getElementById("branched-css");
    if (!link) {
      link = document.createElement("link");
      link.id = "branched-css";
      link.rel = "stylesheet";
      link.href = v("branched.css");
      (document.head || document.documentElement).appendChild(link);
    }
    if (link.sheet) return Promise.resolve(); // already parsed + applied
    return new Promise(function (resolve, reject) {
      // REJECT on error so an awaiting caller (and the e2e) gets a real signal
      // rather than proceeding with an unstyled branched UI. The production
      // call site (applyScenario) is fire-and-forget with a .catch(), so a
      // 404/CSP/offline miss degrades gracefully there instead of throwing.
      link.addEventListener("load", function () { resolve(); }, { once: true });
      link.addEventListener("error", function () {
        // A dead <link> never re-fires load/error, so a later call that
        // reused it would hang forever — drop it so the retry is fresh.
        try { link.remove(); } catch (e) {}
        reject(new Error("Failed to load stylesheet: " + link.href));
      }, { once: true });
    });
  }

  // Public namespace. Single object so the rest of script.js can do
  // `window.CanamedLoader.ensureX()` without polluting the global namespace
  // with several free functions.
  window.CanamedLoader = {
    SHELL_VERSION: SHELL_VERSION,
    loadScript,
    ensureBranchedStyles,
    ensureAdminStyles,
    ensureRoomStyles,
    ensureSectionContent,
    ensureSectionPicker,
    ensureCaseContent,
    ensureQrcode,
    ensureTour,
    ensureScenarioAuthor,
    ensureGlossary,
    ensureLangReader,
    ensureAdminTools,
    ensurePdfmake,
    ensureStudentPdf,
    ensureTakeHome,
    ensureDataRights,
    ensureLtiComplete,
    ensureLtiStatus,
    ensureAccountUI,
    ensureModATriage,
    triageFlagOn,
    ensureAdminApp,
    modALLMFlagOn,
    ensureModALlm
  };

  // After the splash is interactive, prefetch tour.js + case-content.js in
  // the background. By the time the user actually clicks "Enter session"
  // they're already cached. This costs nothing if the user closes the tab
  // before joining (browser cancels in-flight requests).
  function prefetchAfterIdle() {
    const fire = () => {
      ensureCaseContent().catch(() => { /* will retry on actual join */ });
      ensureTour().catch(() => { /* tour is optional */ });
      ensureGlossary().catch(() => { /* tooltips are optional, degrade gracefully */ });
      ensureLangReader().catch(() => { /* reading aid is optional, degrade gracefully */ });
    };
    if (typeof window.requestIdleCallback === "function") {
      window.requestIdleCallback(fire, { timeout: 2000 });
    } else {
      // Safari < 17 + iOS — fall back to a generous timeout.
      setTimeout(fire, 1500);
    }
  }
  // Don't start prefetching until the page has actually rendered the splash;
  // otherwise we're competing with critical render-blocking work.
  if (document.readyState === "complete" || document.readyState === "interactive") {
    prefetchAfterIdle();
  } else {
    document.addEventListener("DOMContentLoaded", prefetchAfterIdle, { once: true });
  }
})();
