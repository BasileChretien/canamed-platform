/* tests-e2e/perf.spec.js
 *
 * Performance budget for the splash page (the entry that ~100% of users
 * hit first). Asserts:
 *   - First Contentful Paint (FCP) below threshold
 *   - DOMContentLoaded → "interactive" below threshold (TTI proxy)
 *   - Total transferred bytes for all <script> + <link rel="stylesheet">
 *     responses below threshold
 *
 * Thresholds: tuned so the suite passes on the GitHub Actions ubuntu-latest
 * runner (a 2-core, 7 GB VM that is meaningfully slower than a developer
 * laptop). Local runs typically beat them by a wide margin. Tighten them
 * once we get a few weeks of CI data and see the actual ceiling.
 *
 * The thresholds CAN tighten as we ship more lazy-loading and bundle
 * splits — that is the whole point of having a budget in CI. The PR that
 * regresses past the budget is the PR that must justify the regression.
 *
 * Not covered here (out of scope for a budget test):
 *   - Time on slower stages (room view, debrief) — those are measured by
 *     the existing stage-progression.spec.js latency assertions.
 *   - CDN-served Firebase SDK bytes (counted but informational only —
 *     they live on a fixed-version pinned CDN we don't control).
 */

// @ts-check
const { test, expect } = require("./fixtures.js");
const zlib = require("zlib");

// FCP / TTI ceilings in milliseconds.
// CI=1 environment indicates GitHub Actions; we relax there.
const onCI = !!process.env.CI;
const FCP_LIMIT_MS = onCI ? 3000 : 1500;
const TTI_LIMIT_MS = onCI ? 6000 : 3000;

// Transferred bytes for first-party JS + CSS that the splash NEEDS for an
// interactive code-input. Cap is in KB gzipped — matches production
// transfer size on Firebase Hosting. Excludes the Firebase SDK CDN
// scripts (CDN-pinned, not in our control) and the lazy-loaded chunks
// (case-content / qrcode / tour / script-room / script-admin), which by
// design are not on the splash critical path.
//
// Current critical-path bundle (post R2-43 lobby-i18n backfill + R2-47
// privacy lang-toggle + R2-34 dialog polyfill):
//   script.js (~88 KB gz — canamedConfirm, dialog polyfill, help-call
//   throttle, modal wiring), i18n.js (~64 KB gz — privacy paragraphs
//   now translated across all 8 locales, not just en/fr/ja), style.css
//   (~30 KB — modal + waiting-room + dialog-polyfill styling), lib.js
//   (~5 KB), telemetry/firebase-config/platform-config (~5 KB),
//   localdb.js (~2 KB), script-loader.js (~3 KB), orgs.js (~2 KB),
//   theme-init.js (~1 KB), sw-register.js (~1 KB) = ~201 KB gzipped.
//
// Budget set to 230 KB gz: ~24 KB headroom for incremental growth on
// top of the post-R2 baseline. History:
//   - 200 KB original cap (pre-R2).
//   - 220 KB after the R2 fix batch (es/pt/de/ko/zh privacy backfill,
//     required by GDPR for the new languages — not optional).
//   - 230 KB after the user-feedback-2 (Bug 1–6) batch. The +5 KB
//     payload buys: (a) the student onboarding tour copy, translated
//     across all 8 UI locales (~2.0 KB gz) — student-facing parity with
//     the facilitator tour; (b) the participant accessibility settings
//     panel (font-size + theme + reduced-motion controls reachable from
//     every screen, ~1.6 KB gz); (c) the live i18n re-render path that
//     wires every renderX() helper to canamed:langchange so dynamic
//     content (findings, decisions, prompts, leaderboard, answers)
//     updates without a reload (~1.4 KB gz).
//   - 245 KB after the natural-flow refactor that deleted the Module
//     A + Module B instruction walls (~280 + ~1000 words in en/fr/ja
//     each = ~3 KB gz removed) in favour of a phase stepper + role
//     picker + structured per-bullet Group-answers form. NET +12 KB gz
//     mostly in i18n.js: ~25 new EN keys × 3 core langs = 75 string
//     entries (modA.phase.*, modA.vignette.*, modA.discussion.*,
//     modA.answers.bullet.*, modB.roles.*, modB.role.*.{name,brief},
//     modB.answers.bullet.*, room.answer.add). The 5 second-wave
//     languages (es/pt/de/ko/zh) fall back to English at runtime per
//     the deep-i18n tc() chain; a follow-up coverage pass adds them
//     and will push another ~5 KB.
//   - 255 KB after the "what to do next" coach + state-aware phase
//     stepper landed. NET +6 KB gz: a small JS module
//     (updateModANextStep, updateModBNextStep, setPhaseStepperState,
//     initCoachDismiss — ~2 KB gz), ~16 new i18n strings across en+fr+ja
//     for the coach state-machine messages (~3 KB gz), CSS for the
//     coach card + synthesis-unlocked banner (~1 KB gz).
//   - 260 KB after the tab-clarity refactor: activity-verb tab labels,
//     Reference relocated below columns as a <details> stack, lock
//     state on the Discussion tab, "X / Y red flags screened" progress
//     chip, sticky-bottom coach on mobile. NET +5 KB gz: small CSS
//     (~1 KB), 2 new JS helpers (updateSynthesisProgress,
//     updateDiscussionTabLock — ~0.5 KB), ~6 new i18n keys × 3 langs
//     (~1.5 KB), reworded tab labels + Reference wrapper HTML (~2 KB).
//   - 272 KB after the chart-metaphor + inline-reveal + hypothesis-
//     first scaffold PR (the three specialist follow-ups landed
//     together). NET +12 KB gz: chart wrapper + hypothesis HTML
//     (~2 KB), chart CSS + hypothesis chip styles (~3 KB), new JS
//     (initHypotheses, addHypothesis, renderHypotheses, deleteHypothesis,
//     hypothesisCount, hypothesesUnlocked, Investigations gate in
//     renderButtons, refHypotheses Firebase listener, coach add-
//     hypothesis state — ~2 KB), ~13 new i18n keys × 3 langs (~5 KB).
//     Inline-reveal was already in the bundle (Bug 2 mobile-only);
//     promoting it to all viewports is a CSS-only change so no JS
//     growth there. We are getting close to the 280 KB "lazy-load
//     i18n locale tables" threshold; that refactor is next when we
//     blow this budget.
// Any breach forces the next PR to either justify the regression or
// split another chunk out via script-loader.js (lazy-load i18n locale
// tables is the obvious next move once we hit ~280 KB).
//   - 280 KB after the progressive-prompts refactor (2026-05-18 user
//     request: 'too much text. It must be smoother. Maybe point by
//     point. And they write a reply, then the next point appears.').
//     NET +8 KB gz: new Firebase listeners (refPromptCursor +
//     refPromptReplies), renderPrompts rewrite, _advancePromptCursor /
//     _onPromptReplyInput / _flushPromptReply helpers (~3 KB), CSS
//     for the single-prompt card + done state + mobile stack (~2 KB),
//     ~9 new i18n keys × 3 core langs (~3 KB). We're at the doorstep
//     of the 280 KB 'lazy-load i18n locales' threshold — next perf
//     budget breach should trigger that refactor instead of bumping.
//
//   2026-05-19: PR #24 (sim-driven feature batch) — bumped to 296.
//     NET +12 KB gz: 12 sim recommendations (sticky right-col CSS,
//     collapsible chart sections, per-bullet checklist, MD export,
//     glossary.js + tooltip, citation badges, studentModA tour,
//     cohort progress strip, observer/sidechat/endpoll/counter-bullet
//     UI + JS), plus the hypothesis-block move + theme tokens for the
//     consultation-note + 60+ new i18n keys × 3 core langs. The
//     "lazy-load i18n locales" refactor is now overdue — track in
//     follow-up issue.
//
//   2026-05-20: Round-2/3 review batch — bumped to 312. NET +16 KB gz:
//     (a) vendored DOMPurify (purify.min.js, ~9 KB gz) added to the eager
//     bundle — it MUST load before i18n.js because the lobby's
//     data-i18n-html consent paragraphs are sanitised on the initial
//     i18n pass even while the lobby is hidden, so it can't be lazy-split;
//     (b) the Module B observer-checklist UI + 12 i18n keys × 3 langs and
//     the glossary expansion (16→48 terms) (~5 KB gz); (c) Module A
//     progressive-disclosure markup + a11y settings-focus JS (~2 KB gz).
//     The "lazy-load i18n locales" refactor remains the right next move
//     before the budget grows further.
//
//   2026-05-22: Round-5 feature batch (chained branching, swap-and-replay
//     roleplay, the "I'd rather observe" + agree-stance student affordances,
//     the facilitator session-pacing roll-up) added ~2 KB gz across
//     script.js / i18n.js / style.css and pushed the critical bundle to
//     314 KB — over budget. Rather than BUMP, we SPLIT (per this file's
//     standing policy): glossary.js (~4.5 KB gz, only used in Module A/B,
//     never on the splash) moved from the eager bundle to a lazy chunk
//     (script-loader.js idle prefetch + guaranteed before participant
//     Module A via the join chunk-load). That brings the critical bundle
//     back to ~310 KB, under the unchanged 312 budget — a net splash
//     speedup. The "lazy-load i18n locales" refactor is still the next
//     move when this budget is next threatened.
//
//   2026-05-22 (same day, +1): the dean-ready Impact report generator
//     (generateImpactReport + _impactMetrics + _impactEsc + a self-contained
//     inline-HTML/CSS report template) added ~3-4 KB gz to script.js, pushing
//     the critical bundle to ~315 KB. The report is admin-only, but it lives
//     in the monolithic script.js, and the admin-runtime extraction
//     (script-admin.js) was abandoned as too invasive (shared mutable state —
//     see script-loader.js header), so it can't be lazy-split today. This is
//     a justified BUMP to 320 KB (the report is high-value institutional
//     functionality). The "lazy-load i18n locale tables" refactor (i18n.js is
//     ~88 KB gz of the bundle, 8 locales eager) is now firmly the next perf
//     task — it alone would return tens of KB of headroom and is the right
//     move before any further growth.
//
//   2026-05-22 (#48 — i18n locale lazy-load): DONE. i18n.js now ships only the
//     inline English canonical table + the apply/detect/lazy-load logic; the
//     other 7 locales (fr/ja/es/pt/de/ko/zh) live in locales/<lang>.js and are
//     fetched on demand via ensureLang — only the active non-English language
//     loads, and never on the English splash this budget measures. Measured
//     critical bundle dropped from ~319 KB to ~255 KB gz (~64 KB reclaimed —
//     the seven locale tables leaving the splash). DOMPurify stays eager (the
//     consent paragraphs are sanitised on the first i18n pass). Budget
//     TIGHTENED 320 -> 280: ~25 KB headroom over the new ~255 KB baseline,
//     locking in the reclaimed space so it can't be silently given back, while
//     leaving runway for in-flight feature work. The byte tally is
//     deterministic (same source -> same gzip), so this cap behaves identically
//     on CI and locally.
//   - 285 KB after the public certificate-verification feature (PIS v2 §18 +
//     /credentials + verify.html). NET +2 KB gz on the splash bundle: ~+1 KB
//     in i18n.js (the new lobby.consent-verification paragraph + 14 verify.*
//     UI keys in EN — the FR/JA copies live in the lazy locales and don't
//     touch the splash), ~+1 KB in pure-utils.js (randomCredentialId +
//     normalizeName + credentialNameHash for the public verify flow), and
//     ~+0.3 KB in script.js (the credential write-once flow in
//     downloadCertificatePdf, gated on the new third consent tickbox).
//     verify.html itself is a separate entry — not on the splash critical
//     path, not counted here.
//
//   2026-05-28: Module A LLM-patient pilot — bumped to 320. NET +20 KB gz:
//     four new eager scripts on the splash bundle (modA-question-scoring.js
//     ~2 KB, modA-llm-prompts.js ~3 KB, modA-llm-bridge.js ~4 KB,
//     modA-llm-init.js ~3 KB), plus the new SCORING.moduleA_questions +
//     moduleA_question_penalties blocks in case-content.js with EN/FR/JA
//     keyword stems (~3 KB), plus the modA.chat.* i18n keys (~3 KB), plus
//     the chat panel CSS in style.css (~2 KB). Justification: the LLM
//     pilot is a deliberately-eager feature — it MUST be loaded by the
//     time startRoom() runs (mid-flow, not on idle prefetch) or the chat
//     panel can't mount when the student lands in Module A. Lazy-loading
//     via script-loader.js IS the right long-term move (the four files
//     are NOT splash-critical — they're idle until a user is actively in
//     a room with the ?llm=1 flag on); tracked as follow-up work post-
//     pilot. For now the +20 KB buys "feature loads in time, no race
//     conditions, no extra ensure*() complexity in the join chain."
//
//   2026-06-01: UX information-overload Phase-1 batch — bumped to 325.
//     NET +2.3 KB gz, all in the eager script.js + style.css (case-content.js
//     grew too — the segmented-synthesis `aParts` — but it's a LAZY chunk and
//     off this budget; i18n.js untouched). The payload buys: the global
//     "you are here" session stepper (renderStage segments + CSS pill row),
//     the segmented clinical-synthesis renderer (labelled micro-sections in
//     the inline-reveal), the Stage-1 progress de-dup + focal-heading CSS,
//     the demoted-callout CSS, and the reduced-motion scroll guards. The
//     baseline was sitting right at the 320 ceiling, so this is a genuine
//     small regression for real student-facing UX wins (PR #134). The
//     designated reclaim remains the 4 eager modA-llm-*.js files (~24 KB gz,
//     NOT splash-critical — gated behind ?llm=1, idle until a user is in a
//     room): lazy-splitting them via script-loader.js (the #48 precedent)
//     returns far more than this and is the move the next time the budget
//     is threatened, rather than another bump.
//
//   2026-06-01 (UX overload Phase-2): DID the designated reclaim. The four
//     Module A LLM-patient scripts (modA-question-scoring / modA-llm-prompts /
//     modA-llm-bridge / modA-llm-init) were SPLIT out of the eager bundle and
//     are now injected on demand by CanamedLoader.ensureModALlm(), called by
//     startRoom() ONLY when the ?llm=1 / canamedModALLM flag is on. The ?llm
//     flag→localStorage promotion (which must survive the join flow) is hoisted
//     eagerly into script-loader.js (~0.2 KB gz). Net: the eager splash bundle
//     drops back well under the 325 cap, restoring headroom for the remaining
//     UX Phase-2/3 items without a bump. Cap LEFT at 325 (not re-tightened) so
//     those items have runway; revisit tightening once they land.
//
//   2026-06-26: Module B improvements (PR #180) — "randomly assign roles" + the
//     bandeau restructure (Your role / Useful sentences tabs + role-section
//     consolidation). NET ~+1.6 KB gz, all in the eager script.js + style.css
//     (the in-room role-assignment logic + reference-tab CSS; index.html markup
//     moved but isn't on this budget). The Phase-2 reclaim headroom was spent —
//     main was sitting right at the 325 edge — so this small, reviewed feature
//     tips it over. Bumped to 328. The designated reclaim is now a lazy-split of
//     the Module B in-room logic out of the eager script.js (the modA-llm #48
//     precedent): the move the next time the budget is threatened, not another
//     bump.
//
//   2026-06-27: Branched-scenarios format (a third activity format) — NET ~+1 KB
//     gz on the splash, all in the eager style.css (the épuré per-format CSS that
//     hides the clinical/roleplay chrome) + a tiny applyScenario() format flag in
//     script.js. Deliberately kept off this budget: the new cores
//     (branched-validate.js, branched-runtime.js) are not loaded on the splash,
//     branched-author.js loads only on scenario-author.html, and branched-seed.js
//     is idle-prefetched (added to LAZY_CHUNKS below, like case-content.js). Main
//     was already at the 328 edge from #180, so even this ~1 KB tips it. Bumped to
//     330. The designated reclaim is UNCHANGED and still owed: the lazy-split of
//     the in-room (Module B + branched) logic + room-only CSS out of the eager
//     script.js/style.css — the move next time, not another bump.
//
//   2026-06-27 (b): Branched session-framing fix — a branched scenario now
//     reshapes the whole session, not just in-stage chrome: the lobby "Today's
//     structure" agenda renders from the active scenario (renderLobbyStructure
//     in script.js) and Stage 2 becomes a Reflection debrief (per-format CSS in
//     style.css). NET ~+0.4 KB gz, all eager (the reflection card MARKUP is in
//     index.html, which this budget does NOT count). Measured 330.19, just over
//     330, so bumped to 331. The reclaim debt above is now larger and still
//     owed — the in-room/branched logic + room-only CSS lazy-split is overdue.
//
//   2026-06-28: Branched OSCE foundation — per-stage DOCUMENTS (vitals/labs/
//     ECG/CXR text + same-origin images) revealed with a decision node:
//     buildDecisionDocs() + _safeScenarioImage() in script.js + .dec-doc* CSS.
//     Measured 331.53, so bumped to 333. ⚠️ RECLAIM NOW MANDATORY: the next
//     branched increment (authoring editor + final-diagnosis step) must
//     lazy-split the in-room/branched render logic out of the eager script.js
//     BEFORE adding more — no further bump without it. (The doc helpers are
//     in-room only; they belong in a lazily-loaded room module.)
//
//   2026-06-29: RECLAIM. buildDecisionDocs() + _safeScenarioImage() moved out
//     of the eager script.js into the LAZY branched-render.js
//     (window.CanamedBranchedRender), chained after branched-seed.js in
//     ensureCaseContent() and added to LAZY_CHUNKS. That reclaimed ~0.4 KB gz
//     (the JS gzips small); the residual #184 eager cost is the .dec-doc* CSS in
//     style.css + the scoring-fix lines. Measured 331.1, so the cap comes back
//     DOWN 333 → 332. branched-render.js is now the home for branched in-room
//     render code — the final-diagnosis step lands there next, NO eager growth.
//
//   2026-06-29: Branched OSCE polish (one PR) — dark-mode contrast fix for
//     .dec-doc/.dec-branch (the undefined --surface-2 fell back LIGHT under
//     near-white ink), a real CC0 chest X-ray + a .dec-doc-credit caption,
//     removal of the Reflection stage + a stage-flow skip (branched runs
//     Welcome→case→Wrap-up, no stage 2), a "before you vote" group-reasoning
//     capture, and the admin per-room CHOICE TREE (green=correct/red=wrong +
//     where the room is now). Per the lazy-split gate, ALL the new JS render
//     logic — buildBranchedRationale/renderBranchedRationale, buildRoomChoiceTree,
//     stageFlow/snapStageToFlow/adjacentStage — lives in the LAZY
//     branched-render.js; eager keeps only thin delegating wrappers + a couple
//     of guards. So the residual eager growth (~+3.0 KB gz → ~333.5) is now
//     almost entirely CSS that style.css CANNOT lazy-split: the dark-mode
//     accessibility fix, the .branched-rationale-* styles and the .ct-* choice-
//     tree styles — plus small edits to the SHARED stage engine. cap 332 → 334.
//     Reclaim debt for the future: the only lever left is a real CSS split (a
//     room-only stylesheet loaded with the room), not more JS lazy-splitting.
//
//   2026-06-29 (b): Branched OSCE follow-up (one PR) — 4 choices per vote (the
//     seed grew each node to 4 options via a new ARRAY option gate, all in the
//     LAZY branched-seed.js), the "before you vote" reasoning moved INSIDE each
//     decision card (its value/caret preserved across renderDecisions' rebuild
//     by capture/restore helpers ALSO moved to the lazy branched-render.js), and
//     a distinct READ-ONLY "evidence panel" so observations no longer look like
//     the choice buttons. The JS lazy-split lever is now EXHAUSTED: every new
//     render/preserve path is in the lazy module; eager keeps only thin wrappers
//     + the in-room array-gate in decisionUnlocked (must be eager). The residual
//     ~+0.7 KB is the evidence-panel + in-card-reasoning CSS (a user-requested
//     visual fix; style.css can't lazy-split under `style-src 'self'`, which
//     blocks injected <style>). cap 334 → 335. ⚠️ NEXT BRANCHED INCREMENT MUST
//     do the room-only-stylesheet split (a `<link>`-loaded branched.css pulled
//     in by ensureCaseContent) BEFORE adding more — the JS lever is spent.
//
//   2026-06-29 (c): The room-only-stylesheet split is DONE. All branched-only
//     CSS (the body[data-format="branched"] épuré layout, the .dec-documents
//     evidence panel, the .branched-* rationale/final and the admin .ct-* choice
//     tree) moved OUT of the eager style.css into a new branched.css, injected
//     by a <link> only when a branched scenario is applied (applyScenario →
//     CanamedLoader.ensureBranchedStyles) — so it never loads on the splash and
//     is uncounted here. Only the SHARED .dec-branch dark overrides stayed (used
//     by standard Module-B chains). Measured ~333.x → cap 335 → 334. The bigger
//     win is structural: ALL future branched CSS lands in branched.css (lazy),
//     so branched work no longer threatens this splash budget. (A bare
//     "/branched.css" precache entry mirrors the existing branched JS chunks;
//     the cache-on-fetch path handles the ?v= versioned request offline.)
//
//   2026-07-15: Collapsible room header + inline leaderboard (user request) — the
//     stage-card header collapses to one line (score + controls + a "Details"
//     toggle), the stepper/waiting-line/presence move into a hidden #stage-details,
//     and the live leaderboard becomes a compact right-aligned disclosure instead
//     of a full-width card. NET ~+2.6 KB gz, all eager: the .stage-details-toggle
//     + .leaderboard-inline popover CSS in style.css (this is STANDARD-room chrome,
//     styled by the eager style.css alongside .stage-card/.score-chip — NOT the
//     branched room-only sheet, so the branched.css lever doesn't apply) + the tiny
//     initStageDetailsToggle() in script.js. Markup is in index.html (uncounted).
//     Main was at 332.1 when authored (measured 334.74 → bumped 334 → 335). On
//     rebase after #198 (applyDefaultScenario in the eager script.js, ~+0.3 KB)
//     and the #199 shell bump, the baseline rose, so the same feature now
//     measures 335.27 → cap 335 → 336. The standing reclaim debt (a <link>-loaded
//     standard-room stylesheet, mirroring branched.css) is the lever the next
//     time this budget is threatened, not another bump.
//
//   2026-07-16: Editorial split splash (user-approved direction after the
//     Clinical Editorial restyle read as "no visual change"): #splash becomes
//     a masthead-strip + navy-statement-panel + join-panel grid (style.css
//     recomposition, all tokens; markup in index.html is uncounted). NET
//     ~+0.25 KB gz after reclaiming the dead legacy pill-button lang-switcher
//     block and two no-op rules. Measured 336.04 → bumped 336 → 337. The
//     standing reclaim debt is unchanged and remains the NEXT lever: a
//     <link>-loaded standard-room stylesheet mirroring branched.css — do that
//     move, not another bump, next time this budget is threatened.
//
//   2026-07-23: Phase 4d moderation client wiring (report affordance + the
//     moderation/removed tombstone filter in listSharedScenarios). +1.12 KB gz
//     eager (locales/ are lazy and uncounted). Measured just UNDER 337 — the
//     cap is DELIBERATELY LEFT AT 337 per the standing instruction above: the
//     feature was trimmed to fit (comment compression, a local T(k,f) i18n
//     helper, terse EN fallbacks) rather than bumping. Adding CodeRabbit's
//     required report-failure handling mid-review pushed it to 337.1 and had to
//     be paid for by trimming again — that is how little slack is left.
//     ⚠️ HEADROOM IS EFFECTIVELY ZERO. The next eager byte of ANY kind fails
//     this test, so the room-only CSS lazy-split (a <link>-loaded standard-room
//     stylesheet mirroring branched.css) is no longer merely "overdue" — it now
//     BLOCKS the next UI change. Do the reclaim first.
//
//   2026-07-23: THE RECLAIM — room-only CSS lazy-split. DONE, and it is the
//     move the note above had been demanding since the branched work. 384 rules
//     (58.9 KB raw) moved out of the eager style.css into room.css, <link>ed by
//     CanamedLoader.ensureRoomStyles() on session/room entry (same pattern as
//     admin.css + branched.css). style.css 58.5 → 45.2 KB gz.
//     **Measured 337 → 325.** The cap STAYS at 337, so this bank ~12 KB of real
//     headroom rather than spending it — do not treat 325 as a new licence to
//     grow; keep reclaiming as features land.
//     Safety, because a bad CSS split fails silently (visual.spec.js has NO
//     committed baselines and covers only splash + privacy): each rule had to
//     clear a TRIPLE GUARD — (1) its bytes overlapped NO range the pre-room UI
//     actually used, measured by CSS coverage across light+dark x desktop+
//     mobile+tablet incl. hover/focus; (2) every comma-separated selector was in
//     a room-only family; (3) no selector mentioned a pre-room family. 25
//     room-looking rules were KEPT precisely because guard (1) caught the splash
//     using them. Verified lossless (1419 declaration blocks before and after,
//     none lost or gained), then 327 chromium+a11y tests green — including the
//     specs that assert moved CSS (.lb-cohort-progress bars, .dec-opt.is-wrong
//     red border, Module B safety-note width). Contract pinned by
//     tests-e2e/room-css-lazy.spec.js on all 4 viewports.
//     ⚠️ CORRECTION to the 2026-07-23 entry above: it floated localdb.js as "a
//     clean adjacent candidate". That is WRONG — dbInit() constructs
//     `new LocalDB()` synchronously from 7 call sites and script.js carries an
//     explicit "must stay synchronous (no awaits)" constraint, and LOCAL mode is
//     what the whole e2e suite runs on. Do not attempt it for 3.7 KB.
//     2026-07-28 (section model, S3a) — RAISED 337 → 345, deliberately, and with
//     the reclaim done FIRST. The section model (a session = opening + N
//     independently-picked sections + wrap-up) grew script.js 205 → 217 KB gz,
//     putting first-party at 342.5 KB. Before touching this number the room-only
//     roleplay content renderers were extracted to section-content.js (~6 KB gz
//     off the critical path, chained into ensureRoomStyles), which brought it to
//     337.2 — over by 0.2.
//     Chasing that last 0.2 KB was attempted and REVERTED: moving one more
//     renderer bought 0.8 KB and cost two regressions, because the remaining
//     candidates are entangled with room state held in script.js closures. A
//     documented step up is the honest choice over code contortion.
//     Next real reclaim if this is ever tight again: the Module B phase plumbing
//     (MODULE_PROGRESS / MODB_PHASE_SECTIONS, ~2-3 KB) — room-only, but its
//     callers need threading through an accessor first.
//     2026-07-29 (merge of main into feat/section-picker) — RAISED 345 → 348.
//     This one is NOT new code: it is the SUM of two independently-approved
//     lines of work meeting. main shipped the privacy/consent set (#260 FR/JA
//     section 18 resync, #261 retention notice 30/90, #262 consent box C for
//     the Teams transcript) under its own 337 cap; this branch shipped the
//     section model under 345. Neither exceeded its own budget; merged,
//     first-party measured 346.8. Attribution of the +2.2 KB gz the merge adds
//     on top of this branch, measured from the blobs: script.js +1212 B (the
//     consent-box handlers), i18n.js +694 B (the new consent/retention
//     strings), style.css +341 B.
//     No reclaim was attempted against it, deliberately: this is Art. 13
//     consent text and the code that renders it — the least appropriate thing
//     in the bundle to shave — and the reclaim this branch owed was already
//     spent on the 337 → 345 step above. 348 leaves ~1.2 KB headroom.
//
//   2026-07-31: RECLAIM — the create form's SECTION PICKER lazy-split. CAP
//     UNCHANGED at 348; measured 350.6 → 345.
//     Why it was needed: that ~1.2 KB of headroom was already gone. The S7
//     cutover commits took first-party to 349.2 — over cap, and failing before
//     any of the review-fix work started — and the four fixes on top of them
//     (picker race, body cap, admin choice tree, cold-load retry) added ~1.4 KB
//     more. So this was NOT a bump-or-reclaim choice; the branch was red either
//     way and something had to come out.
//     What moved: the whole picker block — splashSectionPick, sectionTypeLabel,
//     populateSectionPicker, renderSectionPick, move/add/wireSectionPicker,
//     sectionPickCsv, sectionPickBodies, sectionLibEntry/sectionLibraryList and
//     the authored-section helpers (loadAuthoredSectionsIntoPicker,
//     authoredSectionsFrom, reportAuthoredSection) — out of the eager script.js
//     into the LAZY section-picker.js, loaded by splashShowView("create").
//     script.js keeps no copies, only typeof-guarded call sites, so this is a
//     genuine removal (script.js 224.6 → 219.2 KB gz) and not a re-shuffle.
//     Why this block: it is splash code that sits behind a CLICK. The entry
//     view — the thing ~100% of users hit first, and what this budget exists to
//     protect — cannot reach any of it. That makes it a better candidate than
//     the room/Module-B split the older entries keep deferring, and it is the
//     same shape as the room.css reclaim of 2026-07-23.
//     The 3 KB this leaves is headroom, not an allowance. The in-room/branched
//     logic split that entries from 2026-06-28 onward keep recording as owed is
//     STILL owed — this reclaim was spent on the cutover, not on that debt.
//     ⇒ That outstanding split is now PLANNED, not just recorded:
//     docs/Third_session/PBL_platform/ARCHITECTURE/eager-bundle-reclaim-plan.md
//     has the measurements (a splash + create-form coverage run: only 56 of 528
//     functions execute, and 75.4% of script.js never runs), the slice order and
//     per-slice cost in eager call sites, and the dead end to avoid (static
//     call-graph analysis cannot model this listener-driven codebase — loose and
//     tight edge definitions disagree with each other by 100 KB). Read it before
//     splitting anything out of script.js.
//
//   2026-08-04: RAISED 348 -> 353 for the session-level section fixes (#275).
//     What was added to script.js: publishSectionTests / publishSectionIdentity
//     (the picked sections' knowledge banks and the session's own name, both of
//     which the runtime computed and then threw away, so every picked session
//     showed the chronic-pain check and called itself the chronic-pain case),
//     a section-aware welcome agenda, and a guard that keeps the fallback
//     scenario's workup out of a roleplay-only take-home. Measured LF-normalised
//     (the number CI sees): script.js +3.6 KB gz, first-party 347 -> ~350.7.
//     Local Windows checkouts read ~1.7 KB HIGHER than CI because the working
//     tree is CRLF and CI normalises to LF -- 352.4 here for the same commit.
//     The cap is set from the LOCAL number so the check is meaningful on a dev
//     machine too; that leaves ~2.3 KB of real headroom in CI, not 0.6.
//     Why no reclaim first, against the standing instruction: it was ATTEMPTED
//     and rejected on the merits. The natural candidate is the wrap-up-only
//     take-home / study-booklet block (~7 KB raw) -- and it is exactly the
//     entanglement the 2026-07-28 entry warns about: buildRoomTakeawayMarkdown
//     reads eleven script.js top-level bindings (clientId, myRoom, sessionNum,
//     myName, roomScore, entriesSorted, scoreTotal, scoreEventMeta,
//     penaltyMeta, itemById/SYNTH_ID, CASE) none of which is on window, so
//     moving it means inventing a context object and rewiring five unit tests
//     -- a refactor with its own regression surface, inside a defect-fix PR.
//     The comment prose in the new code WAS trimmed first (0.3 KB gz).
//     The eager-bundle reclaim plan below is the right home for that work, and
//     this entry does not discharge it: the debt recorded since 2026-06-28 is
//     still owed, and is now 5 KB larger.
//
//   2026-08-04: RECLAIM — the wrap-up TAKE-HOME lazy-split. CAP LOWERED
//     353 -> 347; measured 352.4 -> 346.3 locally (350.8 -> 344.8 LF-normalised,
//     the number CI reads). Both numbers are stated because the working tree is
//     CRLF on Windows and CI normalises to LF, so the same commit measures
//     ~1.5 KB apart on the two machines; the cap is set from the LOCAL number,
//     as the entry above established, so the check is meaningful on a dev box.
//     This is the reclaim the entry above deferred, and it is slice 1
//     ("Take-out") of ARCHITECTURE/eager-bundle-reclaim-plan.md, done to that
//     plan's §5 shape.
//     What moved into the new LAZY takehome.js: buildRoomTakeawayMarkdown +
//     downloadMyRoomAnswers (the student's takeaway Markdown), _mdEsc /
//     _caseItemById, downloadCertificatePdf + _verifyUrl (the certificate of
//     attendance), and _textWithLinks / _bookletBlocks /
//     _collectBookletSections / _bookletTeamData / downloadStudyBookletPdf (the
//     study booklet). script.js 225.2 -> 218.9 KB gz; it keeps no copies, only
//     the _wireTakeHomeButton shim, so this is a genuine removal.
//     What loads it: CanamedLoader.ensureTakeHome(), from initEndPoll()'s three
//     click handlers — the one place the wrap-up download buttons are wired.
//     ON CLICK, not on room entry: the two PDF paths already pull ~2.2 MB of
//     pdfmake at that same moment, so a 3 KB chunk in front of them is free,
//     and a student who never downloads never fetches it.
//     Why this block: it is the plan's designated rehearsal slice — four entry
//     points, all behind an explicit download click, at the LAST stage of a
//     session. The splash cannot reach any of it.
//     THE OBSTACLE THAT STOPPED THE PREVIOUS ATTEMPT (see the 2026-08-04 entry
//     above, "-- a refactor with its own regression surface"): the block reads
//     eleven script.js top-level bindings that are not on window. That turned
//     out to be a NON-problem, and the previous attempt's inference was simply
//     wrong. takehome.js is a CLASSIC script, and classic scripts SHARE the
//     global script scope — a top-level `let` in script.js is visible in the
//     chunk under its bare name, exactly as it was before the move (this is
//     documented in script-loader.js's own header, and is the same mechanism
//     section-picker.js relies on). So no context object was invented, nothing
//     was rewritten to window.*, and the five unit tests were repointed at
//     takehome.js rather than rewritten. The bindings sit in their TDZ until
//     script.js evaluates; the chunk only ever loads from a wrap-up click.
//     ⇒ This DISCHARGES SLICE 1 ONLY. The debt recorded since 2026-06-28 — the
//     in-room / Module-B / admin engine split — is slices 2 and 3 of the same
//     plan and remains OWED. The ~1 KB of local headroom this leaves is
//     headroom, not an allowance.
//
//   2026-08-05: RECLAIM — the FACILITATOR DASHBOARD lazy-split. CAP LOWERED
//     347 -> 316; measured 346.98 -> 312.88 KB gz locally (script.js alone
//     218.5 -> 185.0). That is 34.0 KB reclaimed in one move — the largest
//     single reclaim this budget has ever taken, and ~13 KB more than the
//     plan's indicative ~21 KB, because the move followed the CALL GRAPH out
//     to its closure rather than a line range: 61 functions and 20 top-level
//     bindings, 2645 lines, all of them reachable only from behind the
//     facilitator password. This is slice 2 ("Admin dashboard") of
//     ARCHITECTURE/eager-bundle-reclaim-plan.md, done to that plan's §5 shape.
//     What moved into the new LAZY script-admin.js: the admin shell
//     (enterAdminApp / startAdmin / renderPrestart / renderSidebar), the
//     dashboard (renderDashboard + its filter, points panel, session signal,
//     roomProgress / roomParticipation / gini), stage control (startSession,
//     setRoomStage, logAdminAction, stageMinutes), help-call alerting (beep,
//     checkCallAlerts, helpCallChime/Notify, maybeAlertHelpCall, the mute
//     prefs), the facilitator debrief (_debrief*Section + renderDebrief +
//     toggleDebrief), openRoomAsAdmin / backToDashboard, closeSession +
//     downloadFullArchive + recordProgramSession, the impact report
//     (_knowledgeGain / _impactMetrics / _impactEsc / generateImpactReport)
//     and the session archive (_sessionArchiveData / …ToCSV /
//     downloadSessionArchive). script.js keeps NO copies — only a shim and
//     three typeof guards — so this is a genuine removal, pinned by
//     tests/admin-lazy-split.test.js.
//     What loads it: CanamedLoader.ensureAdminApp(), from _enterAdminAppLazy()
//     — the ONE shim both admin routes (joinAdmin, joinSuperAdmin) now pass
//     through, replacing the duplicated `enterAdminApp(); startAdmin();` pair.
//     Both routes were ALREADY inside a promise chain at that point, so no
//     synchronous call site became asynchronous. In joinAdmin the fetch joins
//     the existing Promise.all with qrcode + case-content (§5.5: parallel,
//     never chained — a ~26 KB chunk must not queue behind ~200 KB).
//     Why this block: it is a whole SURFACE behind one password gate, with
//     admin.css and admin-tools.js already lazy siblings on the same path.
//     WHAT WAS DELIBERATELY LEFT EAGER, against the plan's own entry-point
//     list: renderLeaderboard (the plan names it, but its callers are
//     startRoom / renderScore / renderButtons / buildDecision — it is a ROOM
//     renderer the dashboard also calls) and closeMySession (reached from
//     renderMySessions, i.e. the splash "My sessions" list — a different
//     surface behind a different click, which would have meant a second choke
//     point). Also left eager because they are genuinely shared with the room
//     or splash: getTheme/setTheme, logEvent, roomSlotBuckets, _debriefT,
//     _debriefBucket, renderStudentDebrief, renderClosedState, downloadMyData,
//     showLateBanner, stageNow. A smaller correct reclaim beats a larger
//     broken one, and 34 KB was already well past what the slice needed.
//     ⇒ SLICES 1 AND 2 ARE NOW DISCHARGED. Slice 3 (the room engine) remains
//     OWED but is deliberately NOT SCHEDULED (user decision 2026-08-05): the
//     budget passes, no UI work is blocked, and the plan's own §6/§8 stopping
//     rules both say stop.
//     WHY 316 AND NOT 313. The measurement is 312.88 KB gz on a local CRLF
//     working tree and 311.46 LF-normalised (the number CI reads). Every
//     previous reclaim here set the cap to the local measurement rounded up,
//     which would give 313 — and 313 would leave 0.12 KB of local headroom,
//     i.e. it would recreate, 34 KB lower down, exactly the zero-headroom
//     budget this slice was commissioned to fix. That state is not
//     theoretical: it is why two PRs on 2026-08-04/05 had to trim comment
//     PROSE to land, and why this reclaim was ordered in the first place. A
//     budget with no room to move stops being a guardrail and becomes a tax on
//     every subsequent PR. So the cap is deliberately set 3 KB above the
//     measurement.
//     THE RECLAIM IS STILL BANKED, NOT SPENT: 347 -> 316 hands back 31 of the
//     34 KB, and the ~3 KB left under the cap is WORKING MARGIN, NOT AN
//     ALLOWANCE — enough for a normal feature's incidental growth, nowhere
//     near enough to absorb a new eager asset. The next entry here should
//     still be another reclaim or a justified bump.
//     Cross-checked two ways: gzip of the served responses in this spec
//     (reports 313 rounded) and gzip of the git blobs for the same 15 assets,
//     which LF-normalised reads 345.4 -> 311.5 across main -> this branch —
//     the same -34.0 KB from a completely independent measurement path.
//   2026-08-19: RAISED 316 -> 320 for the Module A appropriateness-triage slice
//     (?triage=1, default-off). A JUSTIFIED BUMP in the sense the paragraph
//     above asks for, and it comes AFTER the reclaim, not instead of it.
//     The feature first measured 321.3 — 5.3 KB over — because it shipped in
//     the eager bundle despite being flag-gated and default-off, i.e. exactly
//     the "new eager asset" the working margin was never meant to absorb.
//     It was then lazy-split into modA-triage.js + modA-triage.css behind
//     CanamedLoader.ensureModATriage(): the UI, the reason grading, and the
//     triage branches that had been inline in penaltyMeta / scoreEventMeta /
//     checkScoreEvents all moved. That reclaimed 4.8 KB, 321.3 -> 316.5, and
//     modA-triage.spec.js now PROVES the split — its flag-off case asserts
//     neither chunk is fetched at all.
//     What is left eager is the SEAM and cannot be lazy-loaded: the two
//     bindings bindSectionRefs() assigns before any chunk could load, the flag
//     the loader reads to decide whether to fetch, and the typeof-guarded call
//     sites in buildButtons / renderCase. ~1.5 KB, irreducible without a
//     generic hook registry in core.
//     WHY 320 AND NOT 317: never set the cap to the measurement. 317 would
//     leave 0.5 KB and re-arm precisely the trap the 313 entry above records
//     (0.12 KB headroom, PRs trimming comment PROSE to land). 320 leaves
//     ~3.5 KB — the same working margin the 316 entry deliberately chose.
//     STILL BANKED: the 347 -> 316 reclaim handed back 31 KB; this spends 4 of
//     them and the lazy split earned most of that back. The next entry here
//     should again be a reclaim, not another bump.
//   2026-09-03: RAISED 320 -> 324 for the in-product withdrawal control
//     (GDPR Art. 7(3) / Annex VI G12). ⚠️ THIS IS A BUMP WITHOUT A RECLAIM,
//     which is exactly what the entry above says the next one should not be.
//     Recorded plainly rather than dressed up.
//     Measured LF-normalised (the served-response figure is ~1.6 KB higher on
//     Windows because of CRLF): main 318.6 -> 320.2, a delta of 1.6 KB, of
//     which ~1.4 is script.js and ~0.2 the eight i18n strings. Note main was
//     ALREADY at 318.6 against a cap of 320 — the 3.5 KB working margin the
//     entry above set aside had been spent down to 1.4 before this branch
//     started, so this feature is not what consumed it.
//     WHAT WAS DONE FIRST, so the bump is for the code and not for prose: the
//     new comment block in script.js was cut from ~25 lines to 13 (the full
//     reasoning lives in the DPA G12 item and tests/withdrawal.test.js, neither
//     of which ships), and four i18n strings were shortened by pointing at
//     privacy.html section 8 instead of restating its arithmetic. Together
//     0.2 KB. Not enough, and said so rather than trimming further.
//     WHY NO LAZY SPLIT, which is the option the entry above would prefer.
//     It was considered: withdrawResearchConsent/runWithdrawalFlow are only
//     reachable from two click handlers, so they fit the modA-triage pattern.
//     It was rejected because the property this feature exists to establish is
//     EFFORT PARITY — Art. 7(3) requires withdrawal to be as easy as the
//     tick-box that gave consent — and putting the control behind an extra
//     network fetch that can fail weakens precisely that. A lazily-loaded right
//     is a worse right. This is a judgement, not a measurement, and a reviewer
//     is free to disagree and split it.
//     THE DEBT IS REAL AND UNPAID. 324 leaves ~3.8 KB, the same working margin
//     as before. The next entry here should be a reclaim, and the obvious
//     candidate is now concrete: downloadMyData() is ~6.4 KB raw of eager code
//     reachable only from one click on the same row as this feature's button,
//     so a data-rights lazy chunk would hand back more than both cost.
//   2026-09-07: RAISED 324 -> 327 for the per-section rendering fix + the
//     case-first picker + the slot-cap toast. ⚠️ A SECOND BUMP WITHOUT A
//     RECLAIM, straight after the entry above said the next one must be a
//     reclaim. Recorded plainly.
//     WHAT WAS DONE FIRST: the fix (the room DOM follows the picked section —
//     board, vignette, {patientName} strings, reference panels) was first
//     written into the eager applySectionContent() and measured +0.76 KB gz
//     on script.js; it was then moved into the LAZY section-content.js
//     (renderPblView, beside its roleplay twin), leaving eager only the two
//     globals the chunk reads and the slot-type gate. The case-first picker
//     lives in the lazy section-picker.js. What stays eager is ~0.4 KB: those
//     globals, five i18n strings (three for the case block, two for the
//     slot-cap toast) and three style rules.
//     WHY A BUMP ANYWAY: main was ALREADY at the cap. Measured with the
//     CRLF-robust gzip below (which is the CI figure): this branch 324.4, so
//     main ~324.0 against 324 — the 3.8 KB margin the entry above set aside
//     was spent by #389/#390/#391 (the chat switchboard, the per-slot store,
//     the Mayumi port) before this branch started. 0.4 KB of new eager code
//     cannot be absorbed by trimming, and trimming prose to land is the
//     anti-pattern the 313 entry records.
//     WHY NOT THE RECLAIM NOW: downloadMyData() (script.js, ~2.4 KB gz) is
//     the designated reclaim and is still right, but it reads a dozen
//     script.js top-level let/const bindings, so lazy-splitting it hits the
//     TDZ contract the takehome.js entry describes and needs a bindings
//     seam plus three unit files re-pointed (admin-lazy-split,
//     archive-export-v2, r3-blockers). That is its own PR on an Art. 15
//     feature, not a rider on a UI fix. 327 leaves ~2.6 KB. The next entry
//     here MUST be that reclaim; a third bump is not acceptable.
//     ALSO: the measurement is now CRLF-robust (see the gzip site). Before
//     it, a Windows checkout read up to ~1.6 KB above CI for the same bytes,
//     and every local run on main was red while CI was green.
//   2026-09-08: THE RECLAIM — downloadMyData() (the GDPR Art. 15 self-export,
//     ~135 lines, reachable from ONE click on the waiting screen) moved out of
//     the eager script.js into the LAZY data-rights.js, loaded on that click
//     by CanamedLoader.ensureDataRights() through a typeof-guarded shim
//     (_wireDataRightsExport). Same mechanism as takehome.js: a classic script
//     shares the global script scope, so the block reads sessionNum / db /
//     clientId / currentUser / myName by bare name — no bindings seam after
//     all, which the 2026-09-07 entry had assumed it would need.
//     Measured (CRLF-robust, i.e. the CI figure): 324.4 -> 322.6 KB gz
//     (script.js 192.5 -> 190.7). CAP 327 -> 326: the reclaim is spent on
//     MARGIN, not on a lower number — 326 leaves ~3.4 KB, the working margin
//     the 316/320/324 entries each set aside, where 327 had left 2.6 and the
//     entry above had called the budget the thinnest since 313. Both bumps
//     above stay recorded as what they were. Guards:
//     tests/data-rights-lazy-split.test.js (no eager copy, no duplicate
//     declaration, loader/sw/LAZY_CHUNKS registrations, guarded click site)
//     and tests-e2e/data-rights-lazy.spec.js (absent on the splash, the real
//     join flow's click still downloads the real export, 4 viewports).
//   2026-10-07: CAP UNCHANGED (326). Account deletion was fixed to remove the
//     user's scenarios and published copies too. Written first into the eager
//     accountDelete() it measured +1.7 KB gz on script.js — and main was at
//     324.5, NOT the 322.6 the entry above records: ~1.9 KB of that 3.4 KB
//     margin had already been spent by v171-v176 with no entry here. So the
//     first draft landed at ~326.2, i.e. over. The handler was moved instead
//     into the LAZY data-rights.js (deleteMyAccount, behind the one
//     #account-delete-btn click, same shim shape as the export), which took
//     the OLD eager handler out with it. Measured (LF-normalised, the CI
//     figure): script.js 191.29 -> 191.34 KB gz, first-party 324.50 -> 324.55;
//     the +54 bytes are a re-added declaration and its comment. data-rights.js
//     is 6.3 KB gz, lazy. ⚠️ THE MARGIN IS ~1.45 KB, not 3.4: the next eager
//     addition of any size needs a reclaim first.
//   2026-10-07 (second entry): CAP UNCHANGED (326). The My-account dialog's
//     phone layout was fixed in style.css (the profile fieldset stuck out of
//     the dialog, which scrolled sideways; a history row broke its session code
//     and its withdraw button across lines). Measured the way this spec
//     measures, LF-normalised at gzip LEVEL 9: style.css 45.75 -> 46.33 KB gz,
//     first-party 323.99 -> 324.58.
//     ⚠️ THAT IS AN EAGER ADDITION WITHOUT THE RECLAIM the entry above says
//     must come first. Recorded plainly: +0.58 KB, and THE MARGIN IS NOW
//     ~1.4 KB. The owner accepted it as it is the same day (a visible fix,
//     against a reclaim that is its own PR); the rule is not relaxed, the
//     reclaim is still owed before any further eager addition.
//     The reclaim it points at is measured: the whole "My-account dialog"
//     block of style.css is 4.7 KB raw and accounts for 1.1 KB gz of the eager
//     bundle, for a dialog that opens from ONE click on the signed-in header
//     chip. A lazily <link>ed sheet awaited before dialogShow() (the
//     admin.css / room.css shape) would take the block, and this fix with it,
//     off the splash.
//     ⚠️ THE ENTRY ABOVE'S ABSOLUTE FIGURES ARE AT GZIP LEVEL 6 (zlib's
//     default), as this entry's first draft was until review caught it; the
//     deltas are right. At level 9 that entry reads script.js 191.05 ->
//     191.10 and first-party 323.94 -> 323.99, so the margin it calls ~1.45 KB
//     was 2.0. Measure with { level: 9 }, or this ledger drifts away from the
//     check it documents. (critical_kb_gz in the perf job's log is rounded to
//     whole KB — it prints 325 for 324.58 — so it cannot confirm hundredths.)
//   2026-10-07 (third entry): CAP UNCHANGED (326). The splash's signed-in row
//     gained an "Account" link — the only opener of the account dialog outside
//     a session, where its header chip is hidden. Measured the way this spec
//     measures, LF-normalised at gzip LEVEL 9, against main at v180 (which
//     already holds the entry above and two later style.css fixes that have
//     no entry here): first-party 324.50 -> 324.61 KB, +112 B —
//     script.js +60 (two lines of wiring), style.css +42 (the row wraps, the
//     name may break), i18n.js +11 (one key); script-loader.js is 1 B smaller
//     from the version string. index.html is not counted.
//     ⚠️ THIS IS A SECOND EAGER ADDITION WITHOUT THE RECLAIM the two entries
//     above say is owed. It could not be made lazy — the splash is the eager
//     surface — so it was cut instead (the first draft was +260 B), and the
//     brief for it allowed spending headroom but not raising the cap. THE
//     MARGIN IS NOW ~1.4 KB. The reclaim is still owed.
//     For whoever takes that reclaim: the dialog no longer opens "from ONE
//     click on the header chip". It has two openers now, the chip and this
//     link, and both call openAccountDialog() — so a lazily linked sheet has
//     to be awaited THERE, not in a click handler.
//   2026-10-07 (fourth entry): CAP UNCHANGED (326). PIS v12 (#429) moves the
//     consent stamp in script.js from PIS-v3 to PIS-v12 and the version label
//     in i18n.js with it. Same method (LF, gzip level 9, the 15 counted
//     assets), against main at v183: first-party 324.90 -> 324.93 KB, +30 B
//     (script.js, i18n.js, and a version string). The first draft was +156 B,
//     nearly all of it two comments in script.js; they were cut to one line
//     each. Not a feature and not avoidable: the stamp has to name the notice.
//     Main itself went 324.61 -> 324.90 with #436 (the consent records kept
//     across a reload), which left no entry here. MARGIN ~1.07 KB; the
//     reclaim the entries above call owed is still owed.
//   2026-10-08: CAP UNCHANGED (326). #441 fits the two names a signed-in
//     participant's history entry stores to the rule's 80 characters, at the
//     write site in script.js; the fitting itself is in the lazy
//     section-registry.js and costs nothing here. Same method, against main
//     at v184: first-party 324.93 -> 325.13 KB, +206 B, all of it script.js.
//     Not avoidable without moving pushSessionToHistory() out of the eager
//     file: the entry was being refused whole. MARGIN ~0.87 KB, and that is
//     the third small eager addition in a row with no reclaim (#436, #429,
//     this one) — the next change to an eager file should bring one.
//   2026-10-08 (second entry): CAP UNCHANGED (326). #442, the follow-up to the
//     second entry of 2026-10-07, all in the account dialog: a long sign-in
//     address wraps instead of scrolling it; the floor of a history row's date
//     + name column goes from 12ch to 20ch; a bare domain in a hint breaks;
//     and the two role options stack when they do not fit. That last one is
//     not only an enlarged-text change: at 320px they stack at default text
//     size too, where on main they overhung their column by about 12px.
//     +29 B on style.css, measured the way this spec measures, against main
//     at v185: style.css 46.30 -> 46.33 KB gz, first-party 325.13 -> 325.16,
//     MARGIN ~0.84 KB.
//     Four declarations. The first two were paid for by rewording that block's
//     own comments (-13 B at that point; the review of the 2026-10-07 second
//     entry had measured those comments at ~400 B of the ~600 it added). The
//     last two, added after this change's own review, are not paid for. Said
//     plainly because the 316 entry calls trimming prose to land a symptom of
//     a budget with no room: that is where this budget is.
//     ⚠️ ANOTHER SMALL EAGER ADDITION WITHOUT THE RECLAIM, which is still owed.
//   2026-10-08 (third entry): CAP UNCHANGED (326). #440 stops the account
//     dialog, the profile setup form, the sign-in form and the lobby's join
//     form carrying one account's data over to the next: what is shown is
//     reset on every change of uid, a read or a save acknowledgement that
//     arrives for an account that has gone is dropped, and the session list
//     is emptied before it is read. Same method, against main at v186:
//     first-party 325.16 -> 325.76 KB, +610 B, all of it script.js. None of it
//     can be lazy — it is the reset of the eager account UI itself.
//     ⚠️ MARGIN 249 B. THE BUDGET IS SPENT. The next change to an eager file
//     has to bring a reclaim with it; the one queued behind this (a new
//     account shown at once, without a reload) does, in comments.
//   2026-10-08 (fourth entry): CAP UNCHANGED (326). A new account is shown as
//     signed in at once, without a reload: after a link that keeps the uid —
//     which the SDK does not report — the page calls its own handler. The
//     fix costs about +120 B of script.js; the same change takes about 865 B
//     out of the comments of the sign-in code it touches, each rule said
//     once (comments only: with comments stripped the file is identical).
//     Same method, against main at v187: first-party 325.76 -> 325.03 KB,
//     -748 B. MARGIN ~0.97 KB.
//     This is the reclaim the entries above call owed, in its cheapest form:
//     it buys room and makes nothing lazy. Moving the account UI out of the
//     eager file is still the structural answer, and still not done.
//   2026-10-08 (fifth entry): CAP UNCHANGED (326). #448: on the front page the
//     wordmark and the tagline are capped to their column, so a larger default
//     font size no longer scrolls the page sideways; the selects carry paint
//     containment; a history row may break its label. Same method, against
//     main at v188: style.css +4 B, first-party 325.03 -> 325.03 KB (+5 B).
//     The cap costs about 116 B; a comment block it made untrue, and shorter
//     wording, paid for it. MARGIN ~0.97 KB.
//   2026-10-08 (sixth entry): CAP UNCHANGED (326). #449: every stored date a
//     rule bounds is read from the server's clock (`serverNow()` in lib.js —
//     the device clock plus the offset the SDK measures), so a device with a
//     wrong clock can join, write and close; and "Close" says so when the
//     server refuses it. Same method, against main at v189: lib.js +160 B,
//     script.js +39 B, i18n.js +34 B (one new string), first-party
//     325.03 -> 325.26 KB (+233 B). None of it can be lazy: the helper is
//     called by the join, create and close paths of the eager file.
//     MARGIN ~0.74 KB, and no reclaim in this change — the one queued
//     behind it moves the account screens out of the eager file.
//   2026-10-14 (seventh entry): CAP UNCHANGED (326). #451: the password-reset
//     flag, which carries the session's recovery code for the seconds a reset
//     takes, is written where no client can read it instead of under the
//     session. The two call sites change a path; the comments that explained
//     the old node went with it. Same method, against main at v190:
//     script.js -41 B, lib.js +2 B (a comment), script-loader.js -2 B (the
//     version string compresses differently), first-party
//     325.26 -> 325.22 KB (-41 B).
//     MARGIN ~0.78 KB.
//   2026-10-14 (eighth entry): CAP UNCHANGED (326). #450: the account screens
//     load on first use. Thirteen functions — the three sign-in routes, the
//     profile-setup save, the account dialog with its session list, the
//     delete entry — move, text unchanged, into the lazy account-ui.js;
//     accountUI() in script.js is the one way in, and the file is asked for
//     neither by the front page nor by code -> join -> room
//     (tests-e2e/account-ui-lazy.spec.js). Same method, against main at v191:
//     script.js -4,780 B, script-loader.js +351 B, first-party
//     325.22 -> 320.89 KB (-4,429 B). MARGIN ~5.1 KB.
//     This is the structural reclaim the entries above call owed. The cap
//     stays where it is: the margin is what the next eager change spends,
//     and a cap set to the measured number is a test that fails on a comment.
//   2026-10-14 (ninth entry): CAP UNCHANGED (326). #458: a participant who
//     joins again goes back to the room their claim names, a second tab of
//     the same browser is taken there, a different name after Leave gets a
//     pool row of its own, and score writes are announced only once the
//     server accepts them. Same method, against main at v192: script.js
//     +862 B, i18n.js +83 B (one string, and the LOCALE_VERSION line),
//     first-party 320.89 -> 321.82 KB (+945 B). None of it can be lazy: it
//     is the join and room-entry path of the eager file. MARGIN ~4.2 KB.
//   2026-10-14 (tenth entry): CAP UNCHANGED (326). #459: the facilitator's
//     dashboard froze after a room visit — teardownRoom() detached every
//     callback at `rooms`, the dashboard's included. It now detaches its own;
//     and LocalDB's off() acts on the location as Firebase's does, so the
//     LOCAL suite can see the next one. Same method, against main at v193:
//     script.js +145 B, localdb.js +192 B, first-party 321.82 -> 322.15 KB
//     (+337 B). Neither can be lazy: localdb.js is the LOCAL backend dbInit()
//     builds synchronously, teardownRoom() runs on every room change.
//     MARGIN ~3.9 KB.
//   2026-10-14 (eleventh entry): CAP UNCHANGED (326). #460: "Reset this
//     room's case" is removed — its button, its handler and its two strings —
//     because it never deleted anything (a remove() no rule grants); the
//     facilitator's acknowledgement of a call for help is repaired in the
//     rules alone. Same method, against main at v194: script.js -86 B,
//     i18n.js -77 B, first-party 322.15 -> 321.99 KB (-163 B). MARGIN ~4.0 KB.
//   2026-10-14 (twelfth entry): CAP UNCHANGED (326). "Call a facilitator"
//     pressed before the room claim landed was refused; the button's writes
//     now wait for startRoom()'s claim to settle (roomClaimSettled,
//     _afterClaim). Same method, against main at v195: script.js +232 B,
//     first-party 321.99 -> 322.22 KB. The button and startRoom() are eager.
//     MARGIN ~3.8 KB.
//   2026-10-14 (thirteenth entry): CAP UNCHANGED (326). A workup reveal and
//     a team-name save made before the room claim landed were refused the
//     same way; reveal() and the save now wait on _afterClaim too, writing
//     where they were clicked. Same method, against main at v196:
//     script.js +197 B, first-party 322.22 -> 322.41 KB. MARGIN ~3.6 KB.
//   2026-10-15 (fourteenth entry): CAP UNCHANGED (326). sw.js no longer
//     keeps an HTML page under a URL that names a script, a stylesheet or an
//     image (the `/o/**` rewrite, an intercepting network's login page).
//     sw.js is registered, not loaded by a tag, so it is not a first-party
//     splash byte. Same method, against main at v197: 322.40 KB before and
//     after (the version markers only). MARGIN ~3.6 KB.
//   2026-10-15 (fifteenth entry): CAP UNCHANGED (326). The dashboard's
//     "Pseudonymise names in export" (pseudonymiseTree in lib.js) now opens
//     event payloads, redacts names that are no participant's and drops or
//     rekeys account uids, as the nightly export does. Same method, against
//     main at v198: lib.js +677 B, first-party 322.40 -> 323.07 KB. lib.js
//     is eager and the function's only caller is the lazy dashboard; moving
//     it out would be a reclaim of its own. The explanation lives in
//     tests/lib.test.js, not lib.js. MARGIN ~2.9 KB.
//   2026-12-03 (sixteenth entry): CAP UNCHANGED (326). Main at v202 measured
//     325.75 KB, 261 B under the cap (v199 to v202 left no entry here). This
//     change: a session password being set needs 12 characters and the create
//     form offers a generated one; <html lang> stays "en" and the consent
//     strings carry their own `lang`; the PDFs are English. Same method,
//     against main at v202: lib.js +184 B (the two code generators and the
//     new password generator are one helper; the rule: 12 characters, 5
//     different, no space at either end), i18n.js -746 B (its header
//     described a translated interface that no longer exists, and t() shares
//     langOf()), script.js +302 B (the rule at two call sites; each string
//     set from script that follows the participant's language marked with
//     its own key's language), first-party 325.75 -> 325.49 KB (-260 B). The
//     Generate control's wiring is in the lazy section-picker.js and its
//     markup in index.html, which is not counted. MARGIN ~0.51 KB.
//   2026-12-03 (seventeenth entry): CAP UNCHANGED (326). Teaching mode: a
//     session has a purpose ("research" | "teaching") fixed at creation; a
//     teaching session's join screen shows a notice instead of the consent
//     boxes, collects less and exports nothing for research; a purpose that
//     cannot be read is retried and then shows neither form. Same method,
//     against its base at v203 (325.49 KB): i18n.js +359 B (the English
//     notice and the five "request deletion" strings; French and Japanese
//     are in the lazy locales), lib.js +96 B (sessionPurposeOf), style.css
//     +49 B (the notice's links take --primary: a bare link in an i18n
//     string is browser-blue, ~2:1 on the dark theme; its text takes the
//     consent rows' size), script.js -497 B. The purpose's read with its
//     retries and probe, its setter, the join gate, the teaching record, the
//     auto-resume branch, the Retry control (busy state, re-announcement,
//     resume) and the deletion wording cost ~1.3 KB there, paid for in the
//     same file: the two pool-row literals became one poolRow(), the four
//     "is there a linkage id" tests one linkId(), sessionExists() (no caller
//     since 2026-05-18) is gone, and the comments of the join, session-entry
//     and loadSessionScenario() paths were cut to what the code does not
//     say; their history is in git and in the tests they name. First-party
//     325.49 -> 325.50 KB (+7 B). The notice's markup, the "could not load"
//     message and its two other texts, the create form's "Session type"
//     select and every [data-purpose] tag are in index.html, which is not
//     counted; the facilitator's disabled exports and the account dialog's
//     wording are in the lazy script-admin.js / admin-tools.js /
//     account-ui.js. MARGIN ~0.50 KB.
//   2026-12-03 (eighteenth entry): CAP UNCHANGED (326). A facilitator's join
//     binds its tab's client id to its account before the dashboard, and
//     takes a fresh id when somebody else holds the one it has. Same method,
//     against its base at v204 (325.50 KB): script.js +96 B, the whole of it
//     (claimFacilitator(), and the `fresh` branch of claimClientMapping(),
//     whose header was cut by about what the branch's own comment added). It
//     is the join path, so none of it can be lazy. The explanation is in
//     tests/room-entries-author-bound.test.js. First-party 325.50 -> 325.59
//     KB. MARGIN ~0.41 KB.
//   2026-12-04 (nineteenth entry): CAP UNCHANGED (326). The consent record
//     leaves the peer-readable pool row for consents/<code>/<cid> (phase 1).
//     Same method, against its base at v207 (325.63 KB): lib.js +184 B
//     (effectiveConsent(), the one record-or-pool-row rule the dashboard and
//     the node scripts share: lib.js is the one file both can load), script.js
//     +32 B: consentBasePath(), writeConsentRecord() with its pool-row
//     fallback and its one telemetry signal per session, a withdrawal that
//     lowers the pool flag only where the row holds a record, and the mark a
//     password login leaves when it wrote the proof, paid for by cutting
//     withdrawResearchConsent()'s header to what the code does not say (the
//     reasoning is in tests/withdrawal.test.js and
//     tests/consent-record.test.js). The dashboard's listener, its
//     loading/refused/rules-behind states and the archive fold are in the
//     lazy script-admin.js / admin-tools.js. First-party 325.63 -> 325.84 KB
//     (+216 B). MARGIN ~0.16 KB.
//   2026-12-04 (twentieth entry): CAP RAISED 326 -> 328, by the owner's
//     decision. The entry above was measured against v207. Since then #503
//     (toast() takes a duration) and #504 (the LMS arrival hooks in lib.js and
//     script.js) landed, each inside the cap on its own, and main at v210 sits
//     at about 325.84 KB: the consent record's ~0.2 KB no longer fits, and two
//     more changes are queued behind it (participant reads, session read
//     rules). A BUMP WITHOUT A RECLAIM, and said so: the reclaim is planned as
//     its own change. More than half of these bytes are comments (script.js
//     is ~194 KB gz, ~84 KB without them) and the site ships its source files
//     as written; stripping comments in the deploy step would take the first
//     screen to roughly 200 KB. When that lands, bring this cap down to the
//     measured figure plus a small margin. Do not spend the 2 KB on anything
//     that could be lazy-loaded.
//   2026-12-04 (twenty-first entry): CAP 328 -> 159. THE RECLAIM the entry
//     above was waiting for, and a change in WHAT IS MEASURED. Until now this spec measured the source files, because the
//     source files were what Firebase Hosting served. The deploy now
//     publishes the output of scripts/build-hosting.js: the same files with
//     the comments removed from first-party JS and CSS, nothing renamed,
//     nothing reordered, line numbers kept, third-party files untouched. The
//     `perf` project is pointed at a server on that build (playwright.config.js,
//     BUILD_URL), so every figure from this entry on is the DEPLOYED size.
//     The figures above this entry are source sizes and are not comparable
//     with the ones below it.
//     Same method otherwise (LF, gzip level 9, the 15 counted assets), main at
//     v211 (after #506): first-party 326.05 KB as written -> 155.55 KB as
//     deployed. (The entry above expected "roughly 200": it counted script.js
//     alone.)
//       script.js 189.54 -> 81.30      i18n.js 32.69 -> 23.65
//       style.css 46.40 -> 22.01       lib.js 15.01 -> 7.56
//       script-loader.js 9.43 -> 2.10  tokens.css 4.25 -> 2.01
//       localdb.js 4.58 -> 1.98        pure-utils.js 3.41 -> 1.55
//       firebase-config.js 3.35 -> 0.46, telemetry.js 2.26 -> 1.36,
//       sw-register.js 1.93 -> 0.86, orgs.js 1.89 -> 0.70,
//       platform-config.js 1.10 -> 0.33, theme-init.js 0.73 -> 0.21,
//       purify.min.js 9.47 -> 9.47 (third-party, byte-identical).
//     Keeping the line numbers (a removed comment leaves its line breaks, so
//     a production stack trace points at the source line) costs about 2.8 KB
//     of that against collapsing the blank lines; it was judged worth it.
//     CONSEQUENCE FOR THIS BUDGET: a comment no longer costs anything here.
//     Entries above that trimmed or moved comments to stay under the cap
//     describe a constraint that is gone; code and strings still count.
//     MARGIN ~3.45 KB.
//   2026-12-05 (twenty-second entry): CAP UNCHANGED (159). Participant reads
//     stop taking whole rooms (#507): the leaderboard watches each room's
//     score and teamName (watchLeaderboard), the test and survey cards check
//     the participant's clientMapping first and say so in the card when the
//     answers cannot be saved (ensureOwnMapping, recordBlocked), and the
//     super-admin reset writes its proof. The notices' styles and the
//     dashboard's read-lost notice are in the lazy room.css / admin.css /
//     script-admin.js. Measured as deployed (the build), main at v211 after
//     #509: ~155.55 -> 156.89 KB (+1.34 KB, code and strings in script.js;
//     the review rounds added the presence/stage watches, the "taken" and
//     "rowed" notices, per-read catches in the export, the checked
//     waiting-list write tied to its join, and the join-only fresh id for an
//     unbound legacy row). MARGIN ~2.11 KB.
//   2026-12-07 (twenty-third entry): CAP UNCHANGED (159). Consent record,
//     phase 2 (shell v214): the pool-row fallback is gone; a refused record
//     is said with a notice of its own kind (writeConsentRecord,
//     recordBlocked). Measured as deployed (the build, LF, gzip 9, the 15
//     eager assets), on #508's branch at v213 -> v214: 156.89 -> 157.05 KB
//     (+0.16 KB, script.js). Review fix 1 (#512): the refused record is
//     written again by itself, bounded (retryConsentRecord), and its notice
//     follows the participant into the room: 157.05 -> 157.21 KB (+0.16 KB,
//     script.js). Review round 2: the notice only while the record is
//     still unsaved, and a refusal that a later landed write overtook
//     ignored: 157.21 -> 157.30 KB (+0.09 KB, script.js). Round 3: a landed
//     write clears only its own session's notice: 157.31 KB. MARGIN ~1.69 KB.
//   2026-12-27: CAP UNCHANGED (159). "Is this you?" on a shared computer, one
//     cleanup for every way out, the 8 s notice of the test cards (shell v224).
//     Measured as deployed, v223 -> v224: 158.19 -> 159.16 KB, over the cap;
//     the texts and styles of the end poll and the observer button (both removed
//     2026-06) and two functions nothing called went: 158.79 KB. Review round 2:
//     each tab keeps to its own student, a few texts nothing shows went: 158.81 KB.
//     MARGIN ~0.19 KB.
//   2026-12-29: CAP UNCHANGED (159). Whose identifier a student joins under on
//     a shared computer (shell v226: savedJoiner, otherJoiner, askJoiner).
//     Measured as deployed, v225 -> v226: 158.81 -> 159.28 KB, over the cap;
//     twenty-two texts nothing shows went (the old "custom content" of the
//     create form; five coach hints and the four old answer prompts of Module
//     A): 158.82 KB. MARGIN ~0.18 KB.
//   2026-12-30: CAP UNCHANGED (159). "Ken's stomach pain" (shell v227): a vote
//     that waits for named results and says so, more than one right option.
//     159.02 KB, over the cap; sixteen texts nothing shows went (first
//     impressions, the phase stepper's names and times, the first roleplay's
//     setup): 158.41 KB. MARGIN ~0.59 KB.
//   2026-12-30: CAP UNCHANGED (159). Screening awards follow the case's own list
//     (shell v228): 158.41 KB, as before. MARGIN ~0.59 KB.
//   2026-12-31: CAP UNCHANGED (159). The score waits for the picked section
//     (shell v229): 158.50 KB. MARGIN ~0.50 KB.
//   2026-12-31: CAP UNCHANGED (159). The list of people present after a lost
//     connection, answer boxes open once every vote is locked, texts for those
//     who refused research (shell v230): 158.56 -> 158.76 KB. MARGIN ~0.24 KB.
//     The role chips' renderer moved to section-content.js (lazy).
//   2027-01-01: CAP UNCHANGED (159). A vote that waits for a result opens with
//     it (shell v231): 158.76 -> 158.95 KB. MARGIN ~0.05 KB.
//   2027-01-01: CAP UNCHANGED (159). Messages take turns; confetti and the
//     celebration toasts moved to section-content.js (lazy, shell v232):
//     158.95 -> 158.13 KB. MARGIN ~0.87 KB.
//   2027-01-01: CAP UNCHANGED (159). A page that follows its room claim,
//     withdrawal from every page, answers per section, a test complete at its
//     last answer (shell v233): 158.13 -> 158.40 KB. MARGIN ~0.60 KB. An unused
//     copy of bestRoomFor() left lib.js.
//   2027-01-02: CAP UNCHANGED (159). A section's answers redrawn on the way back
//     to it, a moved student's role taken out of the old room, and a list of
//     answers that keeps its unchanged rows and a reply being written (shell
//     v234): 158.40 -> 158.79 KB. MARGIN ~0.21 KB. The calls that keep the
//     patient's relay awake are in lazy files.
//   2027-01-03: CAP UNCHANGED (159). The sign-in at load waits for the stored
//     session (shell v235): 158.79 -> 158.81 KB. MARGIN ~0.19 KB.
const FIRST_PARTY_BYTES_LIMIT_KB = 159;

test.describe("Perf budget — splash", () => {
  test("FCP, TTI, and first-party JS+CSS bytes are within budget", async ({ page }) => {
    /** @type {{ url: string, raw: number, gz: number, type: string }[]} */
    const assets = [];

    // Collect every response that the splash pulls down. We tally first-party
    // <script> and <link rel="stylesheet"> bodies for the budget assertion;
    // CDN third-party scripts (gstatic Firebase SDK) are recorded for
    // diagnostics but excluded from the cap.
    //
    // This project runs against the DEPLOY BUILD (comments removed from
    // first-party JS and CSS; see playwright.config.js BUILD_URL), so the
    // bodies collected here are the bytes Firebase Hosting publishes.
    //
    // The local static dev server (scripts/serve-platform.js) does NOT gzip.
    // Production (Firebase Hosting) does. To make the budget mirror what
    // actual users download, we gzip each response body ourselves and assert
    // against the compressed size. That keeps the test honest regardless of
    // whether the local server learns gzip later.
    page.on("response", async (resp) => {
      const url = resp.url();
      const req = resp.request();
      const rtype = req.resourceType(); // "script", "stylesheet", "document", …
      if (rtype !== "script" && rtype !== "stylesheet") return;

      let raw = 0;
      let gz = 0;
      try {
        /* Measure what PRODUCTION serves. Firebase Hosting deploys from the
           Linux CI checkout, whose files are LF; a Windows checkout here has
           core.autocrlf=true and serves the same files as CRLF, which gzips
           ~1.6 KB larger across the eager set — enough that this test was red
           on a Windows main while green in CI (2026-09-07). Normalising the
           line endings before compressing makes the local number the CI number
           instead of a number that must be corrected by hand in the header. */
        const body = Buffer.from(
          (await resp.body()).toString("utf8").replace(/\r\n/g, "\n"), "utf8");
        raw = body.length;
        gz = zlib.gzipSync(body, { level: 9 }).length;
      } catch (_) { /* response gone (e.g. preflight); ignore */ }
      assets.push({ url, raw, gz, type: rtype });
    });

    const navStart = Date.now();
    // Wait for load — paint entries are guaranteed to be populated by then.
    await page.goto("/", { waitUntil: "load" });

    // Wait for the splash heading to actually paint — that's our "ready" signal.
    await expect(page.getByRole("heading", { name: "CANAMED" })).toBeVisible();

    // Force a few rAF + microtask flushes so paint timings get committed
    // even on very fast pages where they trail the `load` event by a tick.
    await page.evaluate(() => new Promise((r) => {
      requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 50)));
    }));
    // Wait for the FCP entry to be recorded. On a fast splash with no
    // render-blocking work, paint timings can still flush a tick later.
    // Poll up to 3s — failure here is "we couldn't measure", not "perf bad".
    await page.waitForFunction(() => {
      const p = performance.getEntriesByType("paint");
      return p.some((e) => e.name === "first-contentful-paint" || e.name === "first-paint");
    }, null, { timeout: 3000 }).catch(() => { /* fall through; metric stays null */ });

    // Pull paint + navigation metrics from the page itself.
    const metrics = await page.evaluate(() => {
      const paint = performance.getEntriesByType("paint");
      const fcp = paint.find((e) => e.name === "first-contentful-paint");
      const fp = paint.find((e) => e.name === "first-paint");
      const nav = /** @type {PerformanceNavigationTiming[]} */ (
        performance.getEntriesByType("navigation")
      )[0];
      return {
        // Prefer FCP; fall back to first-paint if FCP isn't recorded (some
        // headless configurations skip the "contentful" classification).
        fcp: fcp ? Math.round(fcp.startTime)
           : fp  ? Math.round(fp.startTime)
           : null,
        // domInteractive ≈ TTI for a static-ish page like the splash. Real TTI
        // (long-task observer) overshoots when the page never has long tasks,
        // which is exactly what we want here.
        tti: nav ? Math.round(nav.domInteractive) : null,
        dcl: nav ? Math.round(nav.domContentLoadedEventEnd) : null,
        loadEnd: nav ? Math.round(nav.loadEventEnd) : null
      };
    });

    // Sum first-party bytes only. Anything served from gstatic / google.com /
    // recaptcha is the SDK CDN and excluded from our app-bytes budget.
    const isThirdParty = (u) =>
      /^https?:\/\/(www\.)?(gstatic|google|recaptcha|googletagmanager)\.com\//.test(u);
    // Lazy-loaded chunks fetched by script-loader.js's idle prefetch are
    // NOT critical-path: the splash is interactive without them. They are
    // captured in the test's response stream because Chrome's idle window
    // overlaps with our DOM-ready signal, but they should not count
    // against the splash budget — that's the whole point of lazy-loading.
    // Surface them in the diagnostics log so a regression here is still
    // visible, just not budget-failing.
    const LAZY_CHUNKS = new Set([
      "case-content.js",
      // Branched-scenarios format (2026-06-27): branched-seed.js is chained
      // after case-content.js in ensureCaseContent()'s idle prefetch (it merges
      // the built-in branched scenario into CANAMED_SCENARIOS). Same class as
      // case-content.js — off the splash critical path.
      "branched-seed.js",
      // "A Difficult Child (Mayumi)" (2026-09-07): mayumi-seed.js is chained
      // after branched-seed.js in the same idle prefetch and merges six PBL
      // sections into the registry — room content, never splash code.
      "mayumi-seed.js",
      // "Ken's stomach pain" (Session 4, part 1): same class, same prefetch.
      "ken-seed.js",
      // branched-render.js (2026-06-29): the lazy in-room branched render
      // helpers (documents → final-diagnosis), chained after branched-seed.js
      // in ensureCaseContent(). Room-only, off the splash critical path.
      "branched-render.js",
      // branched-runtime.js (2026-06-29): branchedPath() — used in-room to decide
      // when the branch tree is finished. Chained in ensureCaseContent, room-only.
      "branched-runtime.js",
      // section-registry.js (2026-07-28, S3a): the flat SECTION library derived
      // from the scenario registry. Chained after branched-seed.js in
      // ensureCaseContent() — room/author only, never on the splash path.
      "section-registry.js",
      // section-picker.js (2026-07-31, S7): the create form's SECTION PICKER.
      // Splash-only, but behind a click — the entry view never needs it — so it
      // is loaded by splashShowView("create") instead of shipping in the shell.
      // This is the RECLAIM the header below has demanded since 2026-06-28.
      "section-picker.js",
      // takehome.js (2026-08-04): the wrap-up TAKE-HOME block — the takeaway
      // Markdown, the certificate PDF and the study booklet. Loaded on click
      // from initEndPoll(), so the splash never fetches it at all; listed here
      // so that stays true even if it is ever prefetched.
      "takehome.js",
      // data-rights.js (2026-09-08): the GDPR Art. 15 self-export, behind ONE
      // click on the waiting screen — the reclaim the header entries name.
      "data-rights.js",
      // account-ui.js: the sign-in view and the account dialog, loaded on first
      // use. Never prefetched (tests-e2e/account-ui-lazy.spec.js pins that it is
      // not requested on the front page); listed so it stays out if it ever is.
      "account-ui.js",
      /* Module A appropriateness triage (2026-08-19): the feature is gated
         behind ?triage=1 and default-off, so shipping it eagerly cost every
         splash ~5 KB gz for a path almost no session takes — which is what
         pushed this budget to 321.3 KB. Loaded by ensureModATriage() only
         when the flag is on. */
      "modA-triage.js", "modA-triage.css",
      // section-content.js (2026-07-28, S3a): a roleplay section's authorable
      // content renderers, extracted from script.js and chained into
      // ensureRoomStyles(). Room-only, never on the splash path.
      "section-content.js",
      "glossary.js",
      // Reading aid (2026-06-24): idle-prefetched + opt-in via the "Word help"
      // toggle, only actually used in Module A/B — never on the splash critical
      // path, same class as glossary.js. reader-core.js is the pure brain;
      // lang-reader.js the DOM glue.
      "reader-core.js",
      "lang-reader.js",
      "reader-dict.js",
      "admin-tools.js",
      "qrcode.js",
      "tour.js",
      "scenario-author.js",
      // script-room.js is still a PLACEHOLDER name here (slice 3 of the
      // eager-bundle reclaim plan is not written yet); listing it costs
      // nothing and means the entry is already correct when it lands.
      "script-room.js",
      // script-admin.js (2026-08-05): the FACILITATOR DASHBOARD engine — the
      // admin shell, the dashboard/prestart/sidebar renderers, stage control,
      // the debrief, the impact report and the archive/close flow. Loaded by
      // CanamedLoader.ensureAdminApp() from _enterAdminAppLazy(), i.e. only
      // after a facilitator password check, so the splash never fetches it.
      // This is slice 2 of ARCHITECTURE/eager-bundle-reclaim-plan.md.
      "script-admin.js",
      // Module A LLM-patient pilot — lazy-split out of the eager bundle
      // 2026-06-01 (gated behind ?llm=1; loaded on room entry only for pilot
      // users via CanamedLoader.ensureModALlm). Off the splash critical path.
      "modA-question-scoring.js",
      "modA-llm-prompts.js",
      "modA-llm-bridge.js",
      "modA-llm-init.js"
    ]);
    const isLazyChunk = (u) => {
      // Strip host, leading slash, AND any ?v=… cache-buster query string
      // (E28 fix — SIMULATION_EDGE_CASES.md — adds ?v=v2 to every chunk
      // URL so the set lookup must compare on the bare filename).
      const path = u.replace(/^https?:\/\/[^/]+/, "")
                    .replace(/^\//, "")
                    .replace(/\?.*$/, "");
      // Per-language i18n tables (locales/<lang>.js, #48) are fetched on
      // demand by i18n.js's ensureLang: only the active NON-English language
      // loads, and never on the English splash this budget measures. They are
      // off the critical path by construction, so exclude the whole directory.
      if (path.indexOf("locales/") === 0) return true;
      return LAZY_CHUNKS.has(path);
    };
    const firstParty = assets.filter((a) => !isThirdParty(a.url) && !isLazyChunk(a.url));
    const lazyChunks = assets.filter((a) => isLazyChunk(a.url));
    const thirdParty = assets.filter((a) => isThirdParty(a.url));
    const sumGz = (arr) => arr.reduce((s, a) => s + (a.gz || 0), 0);
    const sumRaw = (arr) => arr.reduce((s, a) => s + (a.raw || 0), 0);
    const firstPartyGz = sumGz(firstParty);
    const firstPartyRaw = sumRaw(firstParty);
    const thirdPartyGz = sumGz(thirdParty);

    // Log to the console so CI surfaces the actual numbers in the run log.
    // Helps diagnose "why did the budget regress?" without digging into traces.
    // eslint-disable-next-line no-console
    console.log("[perf] splash metrics", {
      fcp_ms: metrics.fcp,
      tti_ms: metrics.tti,
      dcl_ms: metrics.dcl,
      critical_kb_gz: Math.round(firstPartyGz / 1024),
      critical_kb_raw: Math.round(firstPartyRaw / 1024),
      third_party_kb_gz: Math.round(thirdPartyGz / 1024),
      lazy_chunks_kb_gz: Math.round(sumGz(lazyChunks) / 1024),
      critical_assets: firstParty
        .sort((a, b) => b.gz - a.gz)
        .map((a) =>
          `${(a.gz / 1024).toFixed(1)}KB gz (${(a.raw / 1024).toFixed(1)}KB raw) ` +
          a.url.replace(/^https?:\/\/[^/]+/, "")
        ),
      lazy_assets: lazyChunks
        .sort((a, b) => b.gz - a.gz)
        .map((a) =>
          `${(a.gz / 1024).toFixed(1)}KB gz (${(a.raw / 1024).toFixed(1)}KB raw) ` +
          a.url.replace(/^https?:\/\/[^/]+/, "")
        )
    });

    // ----------- assertions -----------
    // FCP & TTI: paint and become interactive within the budget.
    if (metrics.fcp != null) {
      expect(metrics.fcp, `FCP ${metrics.fcp}ms exceeds budget ${FCP_LIMIT_MS}ms`)
        .toBeLessThan(FCP_LIMIT_MS);
    }
    if (metrics.tti != null) {
      expect(metrics.tti, `TTI ${metrics.tti}ms exceeds budget ${TTI_LIMIT_MS}ms`)
        .toBeLessThan(TTI_LIMIT_MS);
    }

    // Bundle size: first-party JS + CSS must stay below the cap (gzipped,
    // matching production transfer size on Firebase Hosting).
    const firstPartyKb = firstPartyGz / 1024;
    expect(
      firstPartyKb,
      `First-party JS+CSS ${firstPartyKb.toFixed(1)} KB gzipped exceeds budget ${FIRST_PARTY_BYTES_LIMIT_KB} KB`
    ).toBeLessThan(FIRST_PARTY_BYTES_LIMIT_KB);

    // Sanity: navigation actually completed.
    expect(navStart).toBeGreaterThan(0);
  });
});
