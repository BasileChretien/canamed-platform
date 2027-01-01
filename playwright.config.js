/* Playwright config for the CaNaMED PBL platform E2E suite.
 *
 * Tests run against a local static server (scripts/serve-platform.js)
 * that serves docs/Third_session/PBL_platform/ with production-equivalent
 * HTTP security headers. The platform is forced into LOCAL mode (an
 * in-browser LocalDB that survives across tabs of the same browser
 * context) via a page.addInitScript helper in the test files — so the
 * tests never touch real Firebase or the production database. Every CI
 * run is hermetic.
 *
 * To run locally:
 *   npm install
 *   npx playwright install --with-deps chromium
 *   npm run test:e2e
 *
 * To debug interactively:
 *   npm run test:e2e:ui
 */

// @ts-check
const { defineConfig, devices } = require("@playwright/test");

// 8765 by default, but overridable via PORT so the suite can dodge a port
// collision (e.g. AnkiConnect also defaults to 127.0.0.1:8765). serve-platform.js
// already honours process.env.PORT, so both sides stay in lockstep.
const PORT = parseInt(process.env.PORT || "8765", 10);
const BASE_URL = `http://127.0.0.1:${PORT}`;

/* A second server serves the DEPLOY BUILD (scripts/build-hosting.js: the
 * platform folder with comments removed from first-party JS and CSS), which
 * is what Firebase Hosting publishes. Two projects use it:
 *   - chromium-stripped runs the chromium project's specs against it, so the
 *     deployed artefact is tested and not only the source it is made from;
 *   - perf measures it, so the first-screen size cap is about what users
 *     download.
 * Every other project keeps running against the unmodified source.
 * The server builds at start-up (about five seconds) and is never reused: a
 * reused one could be serving a build of older source. BUILD_PORT defaults
 * to PORT + 1.
 *
 * It is started ONLY when one of those two projects is going to run: a run
 * of `--project=firefox` neither needs BUILD_PORT free nor fails because the
 * build did. A build that fails (a file the stripper cannot prove equivalent
 * to its source, or tools/hosting-build not installed) stops that server
 * before it listens; Playwright then ends the run and prints the server's
 * own message, which starts "DEPLOY BUILD FAILED". */
const BUILD_PORT = parseInt(process.env.BUILD_PORT || String(PORT + 1), 10);
const BUILD_URL = `http://127.0.0.1:${BUILD_PORT}`;
const { needsBuildServer } = require("./scripts/ops/playwright-build-server.js");
const SOURCE_SERVER = {
  command: "node scripts/serve-platform.js",
  port: PORT,
  timeout: 10_000,
  reuseExistingServer: !process.env.CI,
  stdout: "ignore",
  stderr: "pipe"
};
const BUILD_SERVER = {
  command: "node scripts/serve-platform.js",
  env: { PORT: String(BUILD_PORT), CANAMED_SERVE_BUILD: "1" },
  port: BUILD_PORT,
  timeout: 120_000,
  reuseExistingServer: false,
  stdout: "ignore",
  stderr: "pipe"
};

module.exports = defineConfig({
  testDir: "./tests-e2e",
  // Fail fast on CI; tolerate flakier-than-expected times for the first run
  // (anonymous-auth init + WebSocket handshake can take a couple of seconds).
  timeout: 30_000,
  expect: { timeout: 5_000 },
  fullyParallel: false,           // LocalDB syncs across same-context tabs only
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: 1,
  reporter: process.env.CI
    ? [["github"], ["html", { open: "never" }], ["list"]]
    : "list",
  use: {
    baseURL: BASE_URL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
    // Headless by default; HEADED=1 to watch the browser interactively
    headless: !process.env.HEADED
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
      testIgnore: /visual\.spec\.js$|mobile\.spec\.js$|a11y(?:-[a-z-]+)?\.spec\.js$|perf\.spec\.js$|android-findings\.spec\.js$|[\\/]emulator[\\/]/
    },
    // ---- the chromium project's specs against the DEPLOY BUILD (comments
    // removed from first-party JS and CSS), so what Firebase Hosting
    // publishes is what gets tested. See BUILD_URL above. Its testIgnore is
    // the chromium project's, kept identical by tests/build-hosting.test.js.
    {
      name: "chromium-stripped",
      use: { ...devices["Desktop Chrome"], baseURL: BUILD_URL },
      testIgnore: /visual\.spec\.js$|mobile\.spec\.js$|a11y(?:-[a-z-]+)?\.spec\.js$|perf\.spec\.js$|android-findings\.spec\.js$|[\\/]emulator[\\/]/
    },
    {
      name: "firefox",
      use: { ...devices["Desktop Firefox"] },
      // keyboard-journey runs on the chromium engine only (desktop chromium +
      // mobile-android): Tab order to links/buttons is a per-engine preference.
      testIgnore: /visual\.spec\.js$|mobile\.spec\.js$|a11y(?:-[a-z-]+)?\.spec\.js$|keyboard-journey\.spec\.js$|perf\.spec\.js$|android-findings\.spec\.js$|[\\/]emulator[\\/]/
    },
    {
      name: "webkit",
      use: { ...devices["Desktop Safari"] },
      // WebKit does not Tab to buttons and links unless the OS "full keyboard
      // access" preference is on, so the keyboard journey is not run here.
      testIgnore: /visual\.spec\.js$|mobile\.spec\.js$|a11y(?:-[a-z-]+)?\.spec\.js$|keyboard-journey\.spec\.js$|perf\.spec\.js$|android-findings\.spec\.js$|[\\/]emulator[\\/]/
    },
    // ---- perf budget — splash FCP/TTI and first-party JS+CSS bytes,
    // chromium only (Chrome's PerformanceNavigationTiming is the most
    // representative across the user base we care about). See
    // tests-e2e/perf.spec.js for the thresholds. Runs as a dedicated
    // project so a budget regression shows up as its own red dot in CI.
    // It measures the DEPLOY BUILD: the cap is about what users download.
    {
      name: "perf",
      use: { ...devices["Desktop Chrome"], baseURL: BUILD_URL },
      testMatch: /perf\.spec\.js$/
    },
    // ---- accessibility — axe-core via @axe-core/playwright, chromium only.
    // a11y.spec.js (splash, privacy, lobby, waiting room, room stages 0-2),
    // a11y-states.spec.js (in-room states, dialogs, standalone pages,
    // teaching lobby, dark room) and a11y-reduced-motion.spec.js. Asserts
    // zero serious/critical WCAG 2.1 AA violations. Moderate / minor
    // findings are surfaced as test annotations, not failures, so CI
    // doesn't go red on the long-tail issues tracked in
    // docs/Third_session/PBL_platform/ARCHITECTURE/ACCESSIBILITY_AUDIT.md.
    {
      name: "a11y",
      use: { ...devices["Desktop Chrome"] },
      testMatch: /a11y(?:-[a-z-]+)?\.spec\.js$/
    },
    // ---- visual regression snapshots — chromium only for determinism ----
    {
      name: "visual",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } },
      testMatch: /visual\.spec\.js$/
    },
    // ---- mobile / tablet device emulation pass ----
    {
      name: "mobile-iphone",
      use: { ...devices["iPhone 14 Pro"] },
      testMatch: /(?:mobile|privacy-identifier-notice|deep-link-session-override|lazy-locale-consent|survey-feedback|lobby-form-semantics|lobby-join-density|facilitator-profile|modb-role-objective|case-cluster-by-category|investigations-anytime|chart-tabs|modA-autoopen-steps|modA-rcol-progressive|modA-llm-stub|modA-triage|modA-chat-controls|modA-scenario-persona|modA-switchboard|modA-chat-per-slot|mayumi-session|ken-session|modb-phase-flow|modb-exchange-answers|student-pdf|verify-page|splash-authored-scenarios|scenario-snapshot|scenario-author-coverage|mobile-bottom-tabbar|vote-tally-access|glossary-marker-tap|lang-reader|control-row-overflow|reference-toolbar|stage-ui-fixes|modab-2026-06-02-fixes|modab-role-sections|modb-improvements|live-leaderboard|admin-toolbar-declutter|close-abandoned-sessions|user-feedback|branched-format|branched-session-framing|room-header-collapse|wrapup-consolidation|moderation-ui|room-css-lazy|section-stage-labels|section-picker|splash-overflow|mixed-session-e2e|cross-module-gate|retention-notice|consent-transcript|create-form-authoring|admin-choice-tree|author-format-split|authoring-integrity|section-row-change|roleplay-authoring|roleplay-authored-e2e|section-session-identity|takehome-lazy|admin-lazy|answers-bucket-routing|org-session-e2e|i18n-placeholder-substitution|lobby-agenda-q1-dedupe|withdraw-consent-ui|record-blocked-notice|data-rights-lazy|modA-chat-closed|modA-chat-wait|modB-observer-checklist|facilitator-leave|is-this-you|account-dialog|account-dialog-state|close-refused-message|account-ui-lazy|leave-rejoin-own-row|dashboard-after-room-visit|facilitator-answers-call|lti-launch-handoff|lti-completion-report|lti-arrival-status|session-password|teaching-mode|session-end-and-rooms).spec.js$/
    },
    {
      name: "mobile-ipad",
      use: { ...devices["iPad Pro 11"] },
      testMatch: /(?:mobile|privacy-identifier-notice|deep-link-session-override|lazy-locale-consent|survey-feedback|lobby-form-semantics|lobby-join-density|facilitator-profile|modb-role-objective|case-cluster-by-category|investigations-anytime|chart-tabs|modA-autoopen-steps|modA-rcol-progressive|modA-llm-stub|modA-triage|modA-chat-controls|modA-scenario-persona|modA-switchboard|modA-chat-per-slot|mayumi-session|ken-session|modb-phase-flow|modb-exchange-answers|student-pdf|verify-page|splash-authored-scenarios|scenario-snapshot|scenario-author-coverage|mobile-bottom-tabbar|vote-tally-access|glossary-marker-tap|lang-reader|control-row-overflow|reference-toolbar|stage-ui-fixes|modab-2026-06-02-fixes|modab-role-sections|modb-improvements|live-leaderboard|admin-toolbar-declutter|close-abandoned-sessions|user-feedback|branched-format|branched-session-framing|room-header-collapse|wrapup-consolidation|moderation-ui|room-css-lazy|section-stage-labels|section-picker|splash-overflow|mixed-session-e2e|cross-module-gate|retention-notice|consent-transcript|create-form-authoring|admin-choice-tree|author-format-split|authoring-integrity|section-row-change|roleplay-authoring|roleplay-authored-e2e|section-session-identity|takehome-lazy|admin-lazy|answers-bucket-routing|org-session-e2e|i18n-placeholder-substitution|lobby-agenda-q1-dedupe|withdraw-consent-ui|record-blocked-notice|data-rights-lazy|modA-chat-closed|modA-chat-wait|modB-observer-checklist|facilitator-leave|is-this-you|account-dialog|account-dialog-state|close-refused-message|account-ui-lazy|leave-rejoin-own-row|dashboard-after-room-visit|facilitator-answers-call|lti-launch-handoff|lti-completion-report|lti-arrival-status|session-password|teaching-mode|session-end-and-rooms).spec.js$/
    },
    // Pixel 7 (Android Chrome) emulation pass — user feedback (Bug 3)
    // reported the Module A findings reveal was invisible on Android
    // Chrome because the stacked-column mobile layout left the new
    // answer below the fold. The android-findings spec exercises the
    // reveal flow on a Pixel 7 viewport and asserts the freshly-revealed
    // answer is both in the DOM AND scrolled into the viewport.
    {
      name: "mobile-android",
      use: { ...devices["Pixel 7"] },
      testMatch: /(?:android-findings|keyboard-journey|privacy-identifier-notice|deep-link-session-override|lazy-locale-consent|survey-feedback|lobby-form-semantics|lobby-join-density|facilitator-profile|modb-role-objective|case-cluster-by-category|investigations-anytime|chart-tabs|modA-autoopen-steps|modA-rcol-progressive|modA-llm-stub|modA-triage|modA-chat-controls|modA-scenario-persona|modA-switchboard|modA-chat-per-slot|mayumi-session|ken-session|modb-phase-flow|modb-exchange-answers|student-pdf|verify-page|splash-authored-scenarios|scenario-snapshot|scenario-author-coverage|mobile-bottom-tabbar|vote-tally-access|glossary-marker-tap|lang-reader|control-row-overflow|reference-toolbar|stage-ui-fixes|modab-2026-06-02-fixes|modab-role-sections|modb-improvements|live-leaderboard|admin-toolbar-declutter|close-abandoned-sessions|user-feedback|branched-format|branched-session-framing|room-header-collapse|wrapup-consolidation|moderation-ui|room-css-lazy|section-stage-labels|section-picker|splash-overflow|mixed-session-e2e|cross-module-gate|retention-notice|consent-transcript|create-form-authoring|admin-choice-tree|author-format-split|authoring-integrity|section-row-change|roleplay-authoring|roleplay-authored-e2e|section-session-identity|takehome-lazy|admin-lazy|answers-bucket-routing|org-session-e2e|i18n-placeholder-substitution|lobby-agenda-q1-dedupe|withdraw-consent-ui|record-blocked-notice|data-rights-lazy|modA-chat-closed|modA-chat-wait|modB-observer-checklist|facilitator-leave|is-this-you|account-dialog|account-dialog-state|close-refused-message|account-ui-lazy|leave-rejoin-own-row|dashboard-after-room-visit|facilitator-answers-call|lti-launch-handoff|lti-completion-report|lti-arrival-status|session-password|teaching-mode|session-end-and-rooms).spec.js$/
    }
  ],
  // Auto-start the static server before the suite runs; auto-shut down after.
  // The second one builds and serves the deploy build, and is started only
  // when chromium-stripped or perf is going to run
  // (scripts/ops/playwright-build-server.js).
  webServer: needsBuildServer(process.argv.slice(2)) ? [SOURCE_SERVER, BUILD_SERVER] : [SOURCE_SERVER]
});
