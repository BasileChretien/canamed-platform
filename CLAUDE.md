# cnm-pp — CaNaMED PBL platform

Franco-Japanese medical-education roleplay/PBL platform (Université de Caen
Normandie × Nagoya University). Static SPA (HTML/CSS/vanilla JS) on Firebase
Hosting + Realtime Database + anonymous Auth + App Check (reCAPTCHA v3).

## Commands
- `npm run test` — unit tests (`node --test tests/*.test.js`).
- `npm run emulator` — Firebase RTDB+Auth emulator (needs Java on PATH).
- `npm run sim:emulator` — headless cross-tab persona sim against the emulator
  (`scripts/sim/sim-with-emulator.js`). If 9000/9099 are already taken it now
  **exits during preflight** naming the listener, rather than starting against
  a stale emulator; `npm run emulator:ports` names the squatter and `npm run
  emulator:free` clears it — **but read the two-sessions note under
  `test:e2e:rules` before clearing anything.** Should a run start and then fall
  back to LocalDB, the report says so — it states the backend it ACTUALLY got
  instead of claiming LOCAL unconditionally (`scripts/sim/report-mode.js`).
- `npm run test:e2e:rules` — the emulator-backed Playwright rules suite. Goes
  through `scripts/ops/run-rules-e2e.js`, which preflights the ports and, once
  its child has exited, frees the emulator that `emulators:exec` failed to reap
  (a Java grandchild on Windows). Together with `sim:emulator` these are the
  two ways `database.rules.json` is actually exercised; the LOCAL Playwright
  suite never touches it.
  - **The rules suite cannot be run by two sessions at once** — nor alongside
    `sim:emulator`. The emulators bind FIXED ports (9000/9099, hard-coded in
    `tests-e2e/emulator/fixtures.js`) that every checkout and worktree on the
    machine shares. Check first that nothing listens on 4400 (the emulator
    hub), 9000 or 9099: `node scripts/ops/emulator-ports.js check 4400 9000 9099`.
    A second run is refused by the preflight; one that slips into the seconds
    between the first run's preflight and its emulator binding fails to start,
    exits non-zero and kills nothing. It says **ANOTHER RUN HOLDS THE EMULATOR
    PORTS** whenever that can be shown — the listener was seen outside the
    run's own process tree while the run lived, or is older than the run, or
    (Windows only) hangs off a process that is — and otherwise that the
    listener *could not be shown* to be its own. Same warning either way.
    Wait for the other run to end. **Do not retry in a loop.**
  - **A held port is not necessarily a leftover.** It may be another session's
    emulator, mid-suite, and nothing can tell the two apart by port number.
    `npm run emulator:free` kills by port: it is for an operator who KNOWS the
    listener is stale. Every message that offers it now says so first.
  - **The sweep kills by LINEAGE, never by port** (corrected 2026-10-07). It
    frees a listener only when that process was shown, while the run was live,
    to descend from the child the runner spawned, and is still that process at
    the sweep (`scripts/ops/process-lineage.js`); anything else on the ports is
    reported with the command to clear it by hand. That includes the run's OWN
    leftover when it could not be shown to be so — a run that ends before the
    runner has looked, a process table that will not read: it is then left on
    the port and named, and the next preflight names it again. The runner's header used to
    call the sweep "ownership-scoped", meaning it killed every PID it had SEEN
    on the ports while its child ran. Seeing is not owning: when two sessions
    overlapped, the one that lost the race for :9000 "observed" the other's
    java.exe there and killed it in its own sweep — printing "emulators:exec
    left 1 listener(s) behind; freed them" about a live emulator — and the
    other session, retrying, did the same in return. `sim:emulator` had the
    same defect, and worse: its readiness probe succeeds against ANY listener,
    so a run that lost the race went on to run the sim against the other
    session's emulator. It now ends the run the moment its own emulator exits
    before teardown (that is what losing the race looks like from there), and
    refuses to start the sim unless, once the ports answer, EVERY listener on
    them has been shown to be its own. (Corrected 2026-10-08: it used to refuse
    only on a listener shown NOT to be its own, so one with no verdict — an
    unreadable process table — was let through, and the sim was started
    against it.)
    Still by tree, not verified one by one: the runner's Ctrl-C path and the
    sim launcher's teardown `taskkill /F /T` their own emulator CLI. Nothing
    else since 2026-10-08: the sim process and the static server are ended
    through their handles.
    **The text check that guarded this was green on the defect**
    (`onlyPids: ownedPids` reads the same whichever set it is handed). The
    real runner is now RUN, in a child process, against a real stranger on
    throwaway ports — with an ALLOW leg, so "kills nothing" cannot pass.
    `Verify:` `node --test tests/emulator-sweep-lineage.test.js tests/process-lineage.test.js`.
    The runner's signal handler and the sim launcher are run the same way:
    `node --test tests/emulator-runner-signal.test.js tests/sim-launcher-run.test.js`.
- `npx playwright test` — E2E suite (`tests-e2e/`), runs in LOCAL mode
  (hermetic, no real Firebase). Projects: chromium/firefox/webkit + perf +
  a11y + mobile-iphone/ipad/android.
  - Pass an explicit `PORT=` (e.g. `PORT=8771`): the default 8765 is
    AnkiConnect's port on this machine, and `reuseExistingServer` then latches
    onto Anki so every test fails on the splash.
  - **The three WebKit-family projects — `webkit`, `mobile-iphone`,
    `mobile-ipad` — hang at `--workers=2`. Run each with `--workers=1`.**
    (Corrected 2026-08-05: the earlier advice to single out only iPad was
    insufficient; all three hang.)

## Layout
- Platform: `docs/Third_session/PBL_platform/` (`index.html`, `script.js`,
  `style.css`, `case-content.js`, `glossary.js`, `i18n.js`, `tour.js`,
  `database.rules.json`, `firebase.json`).
- Tests: `tests/` (unit), `tests-e2e/` (Playwright).
- **What is deployed is a build, not the platform folder.** The deploy
  workflow runs `node scripts/build-hosting.js` and publishes `build/hosting/`
  (gitignored): the platform folder with comments removed from first-party
  `.js`/`.css` (`scripts/lib/strip-comments.js`; nothing renamed or reordered,
  line numbers kept), everything else byte-identical. A comment in a
  first-party `.js` or `.css` file therefore costs nothing in the download.
  A comment in an HTML page still does: HTML is NOT stripped (`index.html` is
  about 63 KB gz, roughly 26 KB of it comments). Never edit `build/`. The
  parsers live in `tools/hosting-build` (own lock, the only thing the deploy
  job installs for the build): run
  `npm ci --prefix tools/hosting-build --ignore-scripts` once per checkout;
  `npm test` does it for you. The Playwright projects `chromium-stripped` and
  `perf` run against that build (second server on `BUILD_PORT`, default
  `PORT + 1`, started only when one of those two projects runs); every other
  project and every unit test reads the source. A file the build cannot prove
  equivalent to its source fails the build and so the deploy.

## Standing instructions
- **Per-device tests for every UI change.** When touching the platform UI,
  add Playwright coverage for mobile-iphone, mobile-ipad, mobile-android, and
  desktop viewports. (Established 2026-05-18.)
- **In the emulator e2e suite, a second PAGE is not a second USER.** (Established
  2026-08-05, after `rules-smoke.spec.js`'s create→join→advance test was written
  off as flake three times by two sessions — including on unmodified `main`.)
  `context.newPage()` shares storage with the first page, so a "participant" tab
  reuses the facilitator's persisted **anonymous session** *and* its
  `localStorage`. That single artefact produced two unrelated-looking
  intermittent failures:
  **(a)** the participant carried the CREATOR's uid, so the admin-only
  `rooms/$roomId/stage` was writable from participant code — a vestigial
  `refStage.set(0)` in `startRoom()` (legal before Phase 4a / PR #223 made the
  node admin-only, never removed after) then RACED the facilitator's Advance and
  rolled the room back a stage. Tell-tale end state: `stageAt` and the `stage`
  event both record `from:0 → to:1` while `stage` itself sits at **0**, with no
  writer left to correct it. Measured margin between the two writes: **180 ms**.
  **(b)** the lobby's `canamed_name` prefill restored the FACILITATOR's name over
  the student's *after* the test typed it, so the join never reached `#waiting`.
  Use `browser.newContext()` for any second participant — the FINDING-01 test
  already did, deliberately — and **assert the two uids differ**, or the test
  quietly covers half of what it claims.
  Fixed: the participant no longer writes `stage` at all (guard:
  `tests/room-stage-single-writer.test.js`, which pins the single-writer
  invariant in the client *and* the rules).
- **Assert the DB value, then the DOM — never the DOM alone** in the emulator
  suite. `dbReadAsOwner()` (`tests-e2e/emulator/fixtures.js`) reads a node with
  the emulator's owner bypass, so a failure distinguishes "the write was
  rejected" from "it landed and was overwritten" from "it arrived and never
  rendered". All three used to surface as the same `expected Stage 2, got
  "Stage 1 of 3"`, which is precisely why the bug above read as flake. The
  bypass is for OBSERVATION only — the writes under test still go through the
  real rules; never settle an allow/deny verdict with it.
- **A conditional around an assertion is a green test that tests nothing.** The
  same test guarded its only advance assertion with `if (await adv().count())`,
  so a run where the dashboard had not yet rendered its room rows passed without
  exercising the advance at all.
- E2E runs in LOCAL mode, so it does **not** exercise the Firebase rules. The
  emulator-backed sim is the real validation for `database.rules.json`
  changes — run it locally before merging rules changes.
- **Re-verify a PR before repeating any "it's green" claim.** (Established
  2026-07-30, after a near-miss.) A PR's contents DRIFT: keep committing to its
  branch and the status you checked an hour ago describes a different
  changeset. Before recommending a merge — or repeating an earlier readiness
  claim — re-run `gh pr view <n> --json commits,statusCheckRollup,mergeStateStatus`
  and read the commit LIST, not just the checks. What happened: #263 was
  reported green and "ready to merge" while it was only the JSON-removal work;
  five cutover commits were then pushed to the same branch, and acting on the
  stale claim would have shipped a knowingly-broken branched path. The fix was
  to split the finished commits onto a fresh branch off `main` (#264) and
  retitle the original **WIP — DO NOT MERGE**. Same discipline as the
  STATUS-CLAIM RULE below, applied to PRs instead of docs.
- **A failed `gh pr merge` is NOT evidence the merge failed.** (Established
  2026-08-06 on #292.) This repo is worked through several worktrees, and `main`
  is usually checked out in one of them. `gh pr merge` merges on GitHub FIRST,
  then tries to update the local checkout — and that second half dies with
  `fatal: 'main' is already used by worktree at C:/R_git/canamed-platform-<x>`.
  The command exits non-zero having already merged. Two consequences:
  1. **Never retry on the error text.** Check the actual state first —
     `gh pr view <n> --json state,mergeCommit,mergedAt`. Retrying blind is how a
     merged PR gets re-merged or a fresh branch gets cut from a stale base.
  2. **`--delete-branch` silently does not run**, because it is part of the same
     local half. Delete it yourself: `git push origin --delete <branch>`, and
     confirm with `git ls-remote --heads origin <branch>` (empty = gone).
- **After ANY rebase, re-read the shell version against `origin/main` — not in
  place.** (Established 2026-08-06 on #292; the mechanism was already known, this
  is the second sighting.) Bump to vN, rebase onto a `main` that also bumped to
  vN, and git resolves your identical hunk as already-upstream and DROPS it. The
  markers still all read vN and `shell-csp-vendoring.spec.js` still passes —
  it only checks the three agree — so you are left with a modified `script.js`
  and NO version increment. That is undeployable-but-green: returning browsers
  keep serving the cached vN bundle, without the change. An EMPTY diff below,
  after a rebase that touched shell files, means your bump was absorbed —
  re-bump to vN+1. Then verify what actually SHIPPED against the live site, not
  the deploy's exit code (`grep SHELL_VERSION` alone only prints whatever is
  live; assert the value you expect, or it will "pass" on the stale one):

  ```bash
  git fetch origin
  P=docs/Third_session/PBL_platform
  git diff --stat origin/main...HEAD -- $P/sw.js $P/script-loader.js $P/index.html
  expected=v141   # the version THIS change ships
  curl --fail --silent --show-error https://canamed-69785.web.app/sw.js \
    | grep -F "canamed-shell-$expected"
  ```

  The paths are NOT at the repo root — everything served lives under
  `docs/Third_session/PBL_platform/`. A root-relative pathspec silently matches
  nothing, and an empty diff is exactly this check's failure signal, so getting
  it wrong reports the bug on every run.
  **Now partly GUARDED (2026-08-07):** `tests/shell-version-bump.test.js` (unit
  suite) diffs the branch against its merge base with `origin/main` and FAILS if
  any file the cache-version machinery addresses changed while `SHELL_VERSION`
  did not — the absorbed-bump state above is exactly that state. It derives the
  watched set from the enforcing sources (sw.js `SHELL_ASSETS`, every
  `v("…")` / `loadScript("/…")` in script-loader.js, every `?v=` in index.html,
  reader-dict.js's dictionaries) rather than a hand-copied list, and puts
  `LOCALE_VERSION` × `locales/*.js` under the same contract. It SKIPS when there
  is no merge base, so it is a backstop, not a replacement for the manual check
  above — and `.github/workflows/test.yml` must keep `fetch-depth: 0` or it
  skips in CI silently (a companion test asserts exactly that).
  It watches DELETIONS too — the watched set is the UNION of the derivation
  at the merge base and at HEAD, because deleting an asset also removes it
  from the manifest, and a working-tree-only derivation then cannot see it.
  And the version must move **FORWARD**, not merely differ: sw.js's
  `activate` drops every cache whose name `!== SHELL_VERSION`, so a
  re-install is triggered by the name CHANGING — a client that never saw
  v143 sees no change at all across v142 → v143 → v142 and keeps serving its
  stale v142 cache forever. Never reuse a number; a revert bumps FORWARD,
  carrying the reverted content.
- **Deleting a long-lived UI control is an AUDIT, not a deletion.** (Established
  2026-07-30, removing the create form's Scenario select.) Such a control
  accumulates side effects nobody has catalogued, so the question is not "what
  does it do" but "what STOPS happening when it is gone". That one select was
  also setting `body`/`stage` `data-format`, triggering the lazy `branched.css`
  load, standing in for the `format`/`finalStep`/`documents` that
  `applySectionContent()` never published, hosting the moderation **Report**
  button (a safety feature — PRs #227/#228), and supplying a DEFAULT selection:
  it was never empty, so merely requiring a pick broke 24 e2e specs. Each
  surfaced as a separate failing assertion AFTER removal; none was findable by
  reading the call sites. Before deleting one, grep for its id across `*.js`,
  `*.html`, `tour.js` anchors and every spec; the globals it assigns; and any
  feature whose UI hangs off its value. Expect the test suite, not the code, to
  find the remainder.

## Operational reminders — ACTION REQUIRED (cannot be done in code)

### ⛔ THE PROJECT IS BACK ON THE SPARK (FREE) PLAN — billing closed 2026-08-27

**Read this before trusting ANY status below that involves Cloud Functions or
Cloud Storage.** The Blaze trial ended and was deliberately not renewed (user
decision, 2026-08-31: "I did not want to pay anything"). The billing account
for `canamed-69785` is in state `closed`. Everything that needs billing is
therefore not merely broken but **unfixable in code**:

| surface | state |
| --- | --- |
| `hfPatient` (Module A LLM patient) | **DOWN.** 500 from the Google front end, no application logs at all — the container is never started. Last invocation logged 2026-08-27T00:16:12Z. |
| ~~`sendQueuedMail`~~ | **REMOVED from source 2026-09-24** — the platform does not send email (Basile sends the `revisit.html` link to students himself). The queue rule, `enqueueMail()` and the nodemailer/sanitize-html deps went with it. A stale copy is still DEPLOYED; delete it with `firebase functions:delete sendQueuedMail --region europe-west1` (a later `firebase deploy --only functions` otherwise stops to ask). Don't reintroduce email without asking. |
| `backup-sessions` → ~~GCS~~ **Scaleway** | ✅ **LIVE AGAIN since 2026-09-01** — destination moved to Scaleway Object Storage (`fr-par`), schedule re-enabled, first archive verified. It was disabled 2026-08-27 → 09-01 after `ApiError: The billing account for the owning project is disabled in state closed`. |
| `pseudonymise-export` → ~~GCS~~ **Scaleway** | ✅ **LIVE AGAIN since 2026-09-01**, same migration, same commit (#363). |
| Hosting, RTDB, Auth, App Check | **unaffected** — all free tier. The site serves normally, which is exactly why this went unnoticed. |

How it surfaced: five identical *Synthetic uptime probe* failure emails. The
probe reported `hfPatient status=503`, which is true and almost useless — the
cause was written verbatim in the logs of two OTHER failing jobs. Diagnosing a
red probe means reading every failing workflow, not just the one that mailed.

**What changed in the repo (2026-08-31):**
- The probe's `hfPatient` check is **gated off** (`PROBE_EXPECT_FUNCTIONS`,
  default off) and prints an explicit `[SKIP]` line. It is not deleted —
  `buildChecks()` still returns it, so its shape stays under test.
- `backup-sessions.yml` + `pseudonymise-export.yml` schedules are commented
  out; `workflow_dispatch` kept. This stops ~4 failure emails a day about a
  condition no code change can fix — the alert-fatigue state item 3 below
  already warns about.
  ⚠️ **SUPERSEDED 2026-09-01 — both schedules are LIVE again**, writing to
  Scaleway instead of GCS (#363). The bullet is kept because the *reasoning*
  still applies to any job that cannot pass; it is no longer a description of
  these two. **`pseudonymise-export.yml`'s own header went stale in exactly
  this way** — #363 uncommented the `schedule:` and left a
  "disabled" paragraph above it, so the file asserted its own inverse for a
  day and a DPA clause was drafted from the comment rather than the YAML.
  Fixed 2026-09-02 with a machine-readable `# SCHEDULE-STATE:` marker and
  `tests/dpa-export-lockstep.test.js`, which fails if the marker, the
  schedule and DPA clause 2.6 disagree.
- A **backup↔purge interlock** was added (`scripts/lib/backup-marker.js`),
  because `cleanup-stale-sessions` runs on RTDB and kept succeeding — and
  deleting — while backups failed. It is **disarmed** today on purpose: with no
  GCS, arming it would block deletion forever and turn a missing-archive
  problem into a standing retention breach. Deletion is the legal duty; the
  backup is disaster recovery.
  ⚠️ **SUPERSEDED — the gate has been ARMED since 2026-09-02**, once backups
  resumed on Scaleway (`CLEANUP_REQUIRE_BACKUP` comes from a repo variable and
  defaults to `"1"`). Re-verified 2026-10-07 from the previous night's run log:
  `Backup gate: OK — last successful backup 0.0d ago`.
  **What a BLOCKED gate stops was wrong until 2026-10-07.** The script's
  comment said "the gate stops SESSION purges only"; the code called
  `process.exit(3)` before BOTH passes, so a stale backup would also have
  stopped the hfPatient metrics pruning — which no backup covers. Latent only:
  every scheduled run since arming reported `OK`. The pass order now lives in
  `scripts/lib/cleanup-passes.js` (`runCleanupPasses`): blocked → skip the
  session pass, still prune metrics, still exit 3 (3 says the purge was
  refused, not that nothing else failed — a blocked run with metrics errors
  also exits 3; read the Summary line).
  **Why no test caught it:** the ordering lived in a `main()` nothing could
  load, so it had text checks only, and one of them REQUIRED `process.exit(3)`
  within 600 chars of `if (gate.block)` — it pinned the bug's shape, was green
  on the defect and would have gone red on the fix. Its sibling ("the gate runs
  BEFORE any deletion") compared two `indexOf()` positions and would have
  passed VACUOUSLY on the fixed script (`-1 <` anything). The real script is
  now RUN in a child process with firebase-admin swapped for an in-memory
  database (`tests/fixtures/fake-firebase-admin-preload.js`); assert on the
  complete write list, not on the text — a respelled early return
  (`const { block } = gate; if (block) return;`) sails through every text
  check and fails there.
  `Verify:` `node --test tests/cleanup-passes.test.js`.

### ✅ THE LLM PATIENT IS LIVE AGAIN (2026-09-01) — Scaleway fr-par + Llama-3.3-70B

Verified end to end from a REAL room on the live site: coherent in-character
replies in ~8 s (EN) and ~6 s (JA), `provider: "ovhcloud"` echoed back, and a
novel unscripted question answered — which no canned stub could do.

⚠️ **THE MODEL CHANGED: `Qwen/Qwen3.5-9B` → `meta-llama/Llama-3.3-70B-Instruct`.**
Qwen3.5-9B is a HYBRID-REASONING model and OVHcloud — the EEA-pinned provider —
**rejects `chat_template_kwargs` (HTTP 400)**, the only field that switches
reasoning off. Qwen's in-prompt `/no_think` did not suppress it either. Left
reasoning, it spent its entire token budget thinking and returned an empty
reply: ~28 s per turn, and every room saw the stub patient. Llama-3.3-70B is
the only NON-reasoning instruct model OVHcloud serves, so it is the single
choice satisfying both "no reasoning" and EEA residency.
⚠️ **The model is NAMED in the DPA (Annex III) and the privacy-notice draft** —
those still say Qwen3.5-9B and must be corrected before either is published.
Its Japanese is unofficial (Meta lists 8 languages, not JA) but tested natural.

⚠️ **TWO TRAPS THAT COST HOURS, both worth knowing before touching this again:**
1. **Scaleway's Settings save has a SECOND confirmation dialog.** Clicking
   "Save function settings" opens a "Save settings" modal that must ALSO be
   confirmed. Until that is clicked NOTHING is applied — the form keeps
   showing your edits, so it looks saved. Several "changed the model, still
   broken" conclusions were drawn from runs that had silently re-tested the
   ORIGINAL model. Verify a settings change by RELOADING the page, or by an
   observable behaviour change, never by the form's own contents.
2. **A plausible in-character reply is NOT proof the model answered.** The stub
   is scenario-aware, so it sounds like the patient too. Ask something
   unscripted ("if your pain were a colour…") or read the `provider` field.

`Verify:` a call now returns `upstreamStatus` on HF failure — the field that
made this diagnosable at all, since Scaleway's log tab needs Cockpit
provisioned and the handler deliberately never forwards the provider body.

### The LLM patient runs on a SELF-HOSTED PROXY now (2026-08-31)

Rather than restore billing, Module A's chat was moved off Cloud Functions.
`proxy/` is the same handler on Web-standard APIs (fetch + WebCrypto), so it
runs on Cloudflare Workers, Scaleway Functions, Deno Deploy or Vercel.

- **It is a PORT, not a rewrite.** The pure logic is IMPORTED from
  `functions/lib/hf-helpers.js`, never copied, so the server-authoritative
  prompt guard, the HF_URL allowlist and the `roomOf` comparison cannot drift
  between the two deployments. `tests/llm-proxy.test.js` fails if the proxy
  re-declares any of them.
- **What is NOT preserved: App Check.** A raw fetch cannot mint the token and a
  non-Google host cannot verify one, so the client requires an explicit
  `acknowledgeUnsafe: true`. It costs nothing today (App Check is in Monitor
  and reCAPTCHA is consent-gated off since v148, so no client mints a token at
  all), but it must stay a conscious choice.
- **No service-account key is used, deliberately.** The membership check reads
  `roomOf/<uid>` over RTDB REST with the CALLER'S OWN token. Putting a Google
  service-account key on a third-party host would be a full-database
  credential — far more dangerous than the HF token it protects. The value
  still comes from the DATABASE, so a client cannot assert its way into
  another room.
- **The rate-limit store is RTDB, and REQUIRED.** Scaleway's free tier has no
  KV and its Serverless SQL Database has no free tier at all (~€0.10/month even
  when idle), so the counters live in RTDB — already EEA, already in the DPA,
  free. With no store bound the proxy refuses to serve rather than run
  unmetered.
  **The counters are written with the CALLER'S OWN token, so the RULES are the
  security**: `rateLimits` is INCREMENT-ONLY (a write must be exactly
  `data + 1`). A participant can inflate their own counter — self-harm — but
  cannot reset it. That predicate also makes the increment ATOMIC: a concurrent
  writer's stale `N+1` is rejected and retried, where an eventually-consistent
  KV would silently lose it. Covered structurally
  (`tests/rules.test.js`) and functionally against the real emulator
  (`tests-e2e/emulator/rules-smoke.spec.js`, three cases, each with an ALLOW
  leg).
- ⚠️ **THE GLOBAL DAILY CAP IS NOT ENFORCED IN CODE ANY MORE — it moved to the
  Hugging Face account's SPEND LIMIT.** Not an omission: a cross-user counter
  written with the caller's own token is forgeable UPWARD by any participant,
  who could push it past the cap and disable the chat platform-wide for the
  rest of the day — a cost control turned into a one-caller denial of service.
  A counter only the proxy could write would need a Google service-account key
  on a third-party host, which the design refuses. **Setting the HF spend limit
  is therefore a REQUIRED deploy step**, not optional hardening; the per-uid
  limits bound one participant to 200 turns/day and nothing else bounds the
  rest. `Verify:` `grep -n "GLOBAL_DAILY_CAP" proxy/src/handler.js` returns
  only the comment explaining the move.
- ⚠️ **ENABLING IT IS TWO EDITS.** `CANAMED_LLM_PROXY` in firebase-config.js
  AND the origin in index.html's CSP `connect-src`. Miss the second and the
  browser blocks every request while the room silently gets the stub patient.
  `tests/llm-proxy-config.test.js` fails the build when they disagree.
- ✅ **DATA RESIDENCY — SETTLED: the host is Scaleway `fr-par` (Paris).**
  `proxy/scaleway/` is the deploy target; `proxy/cloudflare/` is kept for
  local development and ships DISABLED. A free Cloudflare Worker cannot be
  pinned to the EU (Regional Services / the Data Localization Suite is an
  Enterprise add-on), which would have broken the EEA commitment recorded in
  `functions/index.js` and `modA-llm-init.js` and assumed by the CER dossier.
  Scaleway is French, `fr-par` is Paris, and the free tier is 1M requests +
  400k GB-s/month. It puts the relay in the same country as the pinned
  inference provider (OVHcloud, Gravelines).
  ⚠️ Scaleway still requires a card + identity verification to open an account,
  even for free-tier use.
- ⚠️ **SCALEWAY IS A NEW SUB-PROCESSOR and the paperwork is NOT done.** Drafted
  but unsigned/unpublished: `legal/dpa-draft.md` Annex III row #7 and the
  data-flow step in `legal/facilitator-privacy-notice-template.md`. The
  PUBLISHED notice (12 surfaces, 8 languages) still names Firebase + Hugging
  Face only, and must not be shipped naming Scaleway until the DPA exists.
  The same pass corrected a now-stale claim in the DPA: Annex III row #1 said
  the language-model proxy runs in Google `europe-west1`, which stopped being
  true on 2026-08-27.
  `Verify:` `proxy/README.md` carries the deploy steps and the three
  post-deploy checks; the recorded `provider` field on a live reply is the
  only end-to-end proof the EU inference pin took effect.

⚠️ **RESTORING BLAZE IS A THREE-PART CHANGE, all in one commit** — miss one and
you get a silently half-restored system:
1. re-attach billing, then `firebase deploy --only functions` (read the
   git-ignored `functions/.env` trap under the scenario-characters section
   FIRST — a stale `.env` 404s every chat call and degrades to the stub);
2. set `PROBE_EXPECT_FUNCTIONS=1` in `synthetic-uptime.yml`;
3. uncomment both GCS schedules **and** flip `CLEANUP_REQUIRE_BACKUP` to `"1"`.
   ⚠️ **Step 3 is ALREADY DONE and no longer depends on Blaze** (checked
   2026-10-07): both schedules have been live since 2026-09-01, writing to
   Scaleway rather than GCS (#363), and the gate has been armed since
   2026-09-02. Restoring Blaze is now steps 1–2 only; do not "re-enable" either.

`Verify:` `node scripts/synthetic-uptime-check.js` prints `[SKIP] hfPatient`
while on Spark; `PROBE_EXPECT_FUNCTIONS=1 node scripts/synthetic-uptime-check.js`
must then FAIL on `hfPatient` (positive control — confirmed both directions
2026-08-31). A tokenless POST to the callable returning Google's HTML *500
Server Error* page — rather than the handler's own `auth required` — is the
signal that functions are unprovisioned.

⚠️ **This also removes the App Check enforcement signal for `hfPatient`.** Items
1 and 4 below both lean on that tokenless POST as the ONLY CLI-verifiable check
(`functions/.env` is git-ignored). It costs nothing while the function cannot
start — an undeployable function enforces nothing — but it is uncheckable
again until Blaze returns. The **RTDB** canary in item 1 is unaffected and
still runs every tick.

### Anonymous-account retention (issue #347) — SCHEDULED + ARMED with PIS v12 (2026-10); confirm a live run before quoting it

`signInAnonymously()` gives every visitor an Auth account before any consent
surface, and nothing ever removed one: retention was indefinite, by absence of
any mechanism (auto-delete is an Identity Platform feature this project lacks).
The job is `.github/workflows/cleanup-anonymous-accounts.yml` →
`scripts/cleanup-anonymous-accounts.js`. It runs nightly at 04:37 UTC and
**DELETES on schedule**; a manual dispatch is a dry run unless `confirm` is
ticked. It was scheduled in the same change that issued PIS v12, after one dry
run against production on 2026-10-07 (run 37576812113, nothing deleted): 338
accounts — 336 anonymous, 2 signed-in — of which 185 idle past the window; the
mask honoured; every anonymous account dated; 119 database paths would go.

- **What it removes.** An anonymous account idle ≥ 90 days that no LIVE session
  names (member or creator) and no allowlist names (`facilitatorGate/allow`,
  `moderators`), together with its `users/<uid>` node. Records go first, the
  account second; a failed write means no account is deleted that run.
  The live-session check is what makes "90 days" honest: a session closed on
  day 89 lives 30 more, so the real bound is ~120 days after last use.
- **What it deliberately does NOT remove.** `scenarios/<uid>`: the client only
  saves a scenario for a signed-in user, so one under an "anonymous" uid is
  treated as evidence AGAINST anonymity and spares the account.
  `reports/scenarios/<shareId>/<uid>`: a moderation report may concern content
  that is still published and unreviewed — deleting evidence on a timer is a
  product decision nobody has taken. Both stay under DPA Annex VI G8.
- **Two older gaps closed in the same pass.** (a) `users/<uid>/history` written
  for every anonymous joiner before #348 is removed for accounts that still
  exist. (b) The proxy's rate-limit counters (`rateLimits/{uid,session}/…`) are
  swept once past the TTL the proxy asks for — **nothing swept them before**,
  although `proxy/src/stores.js` said `cleanup-stale-sessions.js` did.
- **Positive evidence at every step; anything that cannot be shown is kept.**
  The first version failed OPEN twice and an independent review caught both
  before merge — do not relax these without re-reading why:
  1. *anonymous* = the account's own record lists no provider, AND the listing
     as a whole contains signed-in accounts (else the provider field is missing
     and every account looks anonymous → run refused), AND the database holds
     no `profile` / `scenarios` for that uid;
  2. *idle* = a READABLE last-refresh date that is old. A date that is absent
     or present-but-garbled is "unknown", never "old" — a returning
     participant's sign-in date never moves, so the refresh date is the only
     sign they are still here;
  3. *still so at the last moment* = every candidate is fetched again
     (`accounts:lookup`) immediately before the writes, and dropped if it
     signed in or came back since the listing.

  Orphans (a uid with records and no account) are counted and left alone unless
  `sweep_orphans` is ticked, behind a tripwire; record keys are read BEFORE the
  account listing so a new sign-up can never look like one.
- **Two phases, and neither can stop the other.** The counter sweep runs FIRST
  and is written before the account listing is requested, because the notice
  promises the counters gone in about three days and that must not hang on the
  account half (which can refuse). Participants can write under their own
  `rateLimits` node, so it is read per id, shallow, and a failure is counted
  (exit 1) rather than thrown. Exit 3 therefore means "the ACCOUNT half
  refused", not "nothing happened" — the log still carries a `Rate limits:` line.
  **And the sweep has a time budget, for its reads AND its writes:** it is one
  read per counter id and one delete path per stale bucket, and a participant
  can mint both — ids, and any number of bucket NAMES under their own (a name
  the sweep does not recognise counts as stale). Unbounded, either outlasts the
  job's 15 minutes: the run is cancelled, every night, and a cancelled run
  mails nobody. So the whole sweep gets 5 minutes (`SWEEP_BUDGET_MS`; reads may
  use the first 60%): no read and no update starts after its share, ids with
  few stale buckets are written first so that it is the flood that waits, what
  was left is counted (`OUT OF TIME, N counter(s) not read` / `N stale
  bucket(s) not deleted`, exit 1), and the next day starts elsewhere in the
  list. The first version bounded the reads only; a review showed one id with
  a million bucket names walking straight past it. What is NOT bounded the
  same way: the account half reads two nodes per live session.
- **The account half refuses if the listing has NO signed-in account** (two
  exist today). Deliberate, but if both ever go, every nightly run exits 3 and
  no anonymous account is removed until someone intervenes.
- **`CONSENT_NOTICE_VERSION` (script.js) is the TENTH notice-version surface.**
  It is stamped on every consent record and decides whether a resuming
  participant is asked again. It sat at `PIS-v3-2026-07` from v3 to v11, so
  consent records from July–October 2026 all say v3 and nobody resuming was
  re-asked. `tests/pis-version-lockstep.test.js` now ties it to the notice —
  bump it with every PIS version.
- **No e-mail address reaches the runner.** The Admin SDK's `listUsers()`
  returns whole records, so the listing goes over REST with a `fields` mask
  and then VERIFIES it: one unrequested key aborts the run. The check can only
  detect a transfer, not undo it, so the listing starts with a ONE-account
  canary — an ignored mask exposes one record, not a thousand.
- ⚠️ **THE CRON, THE ARMED `ANON_CONFIRM` AND THE NOTICE ARE ONE THING.** A
  nightly run sends account identifiers and session member uids to a US runner;
  `privacy.html` says so, and states the period, since PIS v12 (§4, §6–8, §16,
  §17, EN/FR/JA). Comment out the cron or flip the schedule back to a dry run
  and §8 promises a deletion nothing performs; change the window and it states
  the wrong number. `tests/anonymous-identifier-notice.test.js` holds the three
  together and fails on any one moving alone.
- ⚠️ **STILL OPEN, and not code:** the lawful basis for an identifier created
  before any consent (notice §3 rests on consent) — DPA Annex VI G13, for the
  controller / DPO; how long an unactioned moderation report is kept; and the
  operator's acceptance of the GitHub transfer (R9) was given for narrower
  content than this job sends.
- ⚠️ **NOTHING MONITORS THAT IT RUNS (DPA G11).** A failed run mails the repo
  owner; a workflow that never starts — disabled, secret revoked — does not,
  and §8 of the notice would then be false with no signal. The `Verify:` below
  is the only check and it is manual.
- **Two emulator divergences, both measured.** The Auth emulator ignores
  `fields` (so it serves as the positive control for the mask check), and it
  answers a deleted account's refresh with `INVALID_REFRESH_TOKEN` where Google
  documents `USER_NOT_FOUND`. Recovery is therefore proven for the NEXT PAGE
  LOAD only (the SDK clears a stored user whose reload fails); a tab left open
  across the deletion is not reachable on the emulator.

`Verify:` `gh run list --workflow=cleanup-anonymous-accounts.yml --limit 3`
shows `schedule` runs succeeding, and the newest one's log has an `Auth:` line.
That line is printed only by a LIVE run — a log that ends at `Paths: … would
delete` was a dry run, and a schedule producing those means the job has been
disarmed while the notice still promises deletion. Then
`curl -s https://canamed-69785.web.app/privacy.html | grep -c "PIS v12"` > 0.

### Round-3 security follow-ups

These are the Round-3 security follow-ups that require the Firebase / GCP
Console (a human with project access), surfaced 2026-05-20. Items 2, 3, 4, 5
are complete (see each). **✅ NO ACTION OUTSTANDING — verified in the Console
2026-07-31.** This banner previously said item 1 (switch RTDB App Check from
*Enforce* back to *Monitor*) was still owed, which contradicted item 1's own
body saying it was reverted on 2026-05-30. The contradiction is resolved:
Firebase Console → App Check → APIs shows **Realtime Database: Monitoring**, so
the revert was performed and this banner was the stale half. Also observed on
that page, and worth keeping: RTDB is running at **~5% verified / 95% unverified
requests**, so re-enabling *Enforce* today would reject the great majority of
traffic — independent evidence for staying on Monitor, on top of the
reCAPTCHA-hang reasoning in item 1.

**Re-confirmed 2026-08-12 without Console access**, using the checks each item
now carries: the RTDB canary returned `null http=200` with the paired root read
still `401 Permission denied`, and a tokenless POST to `hfPatient` returned the
handler's own `auth required`. Both surfaces are therefore still non-enforcing.
A live end-to-end run the same day passed while App Check was 403-ing and
self-throttled, so no token minted at all. Scope that honestly: it shows the
flows it exercised — anonymous sign-in, `sessionStatus()`, session create/start,
room writes, the Module A chat, session close — do not currently depend on
attestation. It is evidence about those flows, not a proof that no operation
anywhere does, and it does not by itself predict what fraction of clients
*Enforce* would break. The ~5% verified figure above is the basis for that
estimate; the two together are why Monitor stays.

> ⚠️ **STATUS-CLAIM RULE — read before reporting any item here as done /
> outstanding / dormant.** These hand-maintained labels CAN go stale: an
> operator may finish a Console/deploy step without updating this file (that
> is exactly what happened with items 4 & 5, caught 2026-05-30 only because
> the user contradicted the doc). So:
> 1. **Verify before you relay.** Never report an item's status from this file
>    alone. Confirm the real state from the code or live system first — each
>    item below carries a `Verify:` hint for this. If a label contradicts
>    reality, trust reality and fix the label in the same turn.
> 2. **Sync on completion.** Whenever you do (or learn of) work that resolves
>    an item, flip its status here in the **same commit**. A stale "ACTION
>    REQUIRED" on already-done work is itself a defect to fix.
> 3. This applies to **every** status assertion in this file (operational
>    reminders, "Known security follow-ups", inline ✅/DONE notes), not just
>    this section.

0. **⚠️ reCAPTCHA IS NOW CONSENT-GATED CLIENT-SIDE (2026-08-21, shell v148) —
   read this BEFORE touching App Check enforcement.** `initAppCheck()` returns
   unless an affirmative opt-in is recorded, and **no UI records one**, so
   reCAPTCHA is not loaded at all. That is the intended state: reCAPTCHA v3
   profiles every visitor (IP, mouse movement, keystroke timing, device signals,
   persistent cookies) and ePrivacy Art. 5(3) needs PRIOR consent for it —
   legitimate interest does not substitute, and CNIL has fined on exactly this
   (Cityscoot €125k, NS Cards France €105k). It used to run at Firebase init, on
   page load, for every visitor; the platform’s only consent block is in the
   LOBBY, reached later and only by people who join a session, and the privacy
   notice never mentioned reCAPTCHA at all.
   Gating cost nothing because App Check is in *Monitor* (canary re-verified the
   same day), so the token bought no access control. The one loss is App Check’s
   verified/unverified metrics.
   **⚠️ CONSEQUENCE FOR ITEM 1 BELOW:** with no client activation, NO client
   mints a token, so switching RTDB to *Enforce* would now reject **100%** of
   traffic rather than ~95%. Order of operations: build a consent affordance
   (call `grantAppCheckConsent()`) → confirm tokens mint → only then enforce.
   The synthetic uptime probe still runs the canary every tick, so enabling
   Enforce turns a scheduled run red.
   `Verify:` `node --test tests/appcheck-consent-gate.test.js` (7 tests,
   mutation-verified) and `grep -n "appCheckConsentGranted"
   docs/Third_session/PBL_platform/script.js`.

1. **Firebase App Check → Monitor (NOT Enforce) for RTDB — REVERTED
   2026-05-30 after an availability incident (HIGH).** App Check (reCAPTCHA
   v3) is wired client-side; enforcement is a Console setting.
   - ✅ Done 2026-05-23 — RTDB switched *Monitor* → *Enforce* (unattested
     tokens rejected at the DB).
   - ⚠️ **Reverted to *Monitor* 2026-05-30.** Enforce mode made reCAPTCHA a
     single point of failure for the *entire* database: when
     `grecaptcha.execute()` intermittently **hangs** (diagnosed live
     2026-05-30 — network to Google was fine; reCAPTCHA-internal hang), App
     Check can't mint a token, and under Enforce the RTDB rejects **all**
     access (realtime *and* REST), so every client hangs on "Checking…" then
     "Couldn't reach the session server". Symptom chain:
     `grecaptcha.execute()` hang → no App Check token → Enforce blocks DB →
     `sessionStatus()` read never resolves. For a **supervised classroom**
     (facilitator present; threat model = free-tier quota abuse via stolen
     anon tokens), availability outweighs that marginal protection, and the
     DB **rules** (auth!=null, ownership guards, unreadable `adminSecrets/`)
     remain the real security boundary — so RTDB was switched back to
     *Monitor* (SDK still sends tokens; DB observes, does not reject). The
     client-side timeout/retry fix (script.js `_clearStickyLongPollFlag` +
     `SESSION_STATUS_TIMEOUT_MS`, shipped 2026-05-30) makes the failure
     *graceful* but cannot create access while a mandatory token can't mint —
     hence the Console revert.
   - **Re-enable Enforce only after** reCAPTCHA reliability is understood
     (check reCAPTCHA admin console error rate/volume for the site key +
     Firebase App Check metrics); consider reCAPTCHA Enterprise or a longer
     App-Check token TTL / proactive refresh before re-enforcing.
   - `Verify:` **there IS a CLI signal — this is no longer Console-only
     (2026-08-07).** `credentials/$certId` is public-read by design, so an
     unauthenticated, App-Check-**tokenless** read of a non-existent id must
     return exactly `200 null`. ENFORCED rejects unattested requests at the API
     layer BEFORE rules run, so a 200 proves App Check is **NOT ENFORCING**:

     ```bash
     curl -s -w ' http=%{http_code}\n' 'https://canamed-69785-default-rtdb.europe-west1.firebasedatabase.app/credentials/appcheck-canary-not-a-real-cert-id.json'
     # null http=200        <- not enforcing (expected)
     ```

     ✅ **Re-verified 2026-08-12.** Canary `null http=200`; paired root read
     `{"error":"Permission denied"} http=401`. Both as specified, so RTDB is
     still not enforcing and the rules still deny what they should.
     Independently, the whole live test that day ran with App Check **failing**:
     the SDK logged a 403 and self-throttled for 24 h, so no token could mint —
     yet anonymous sign-in, `sessionStatus()`, session creation, room writes and
     the chat all worked. That exercises the **authenticated realtime SDK** path
     (reads *and* writes), which the public-REST canary does not touch and which
     is what actually broke in the 2026-05-30 incident.

     ⚠️ It proves exactly that and **no more**. App Check has three states —
     OFF, UNENFORCED (the Console labels it *Monitor*) and ENFORCED — and a
     tokenless read succeeds under **both** OFF and UNENFORCED, so this cannot
     tell those two apart. The Firebase Console (App Check → APIs → Realtime
     Database → *Monitored*) remains the authority on **which** non-enforcing
     state is live; the CLI check covers the transition that has actually hurt.

     Pair it with a root read, which the rules must still deny
     (`{"error":"Permission denied"} http=401`): together they show unattested
     access *reaches* the rules AND the rules then deny what they should. The
     synthetic uptime probe runs both every tick, so enabling enforcement turns
     a scheduled run red instead of silently changing a setting nobody can see
     — though an App Check enforcement change can take **up to ~15 minutes to
     propagate**, so the red run appears on the first tick after Firebase
     applies it, not the moment the Console is clicked. **This banner went
     stale for two months precisely because "Console-only" made it uncheckable
     by anyone without Console access** — the failure the STATUS-CLAIM RULE
     above exists to prevent. The `hfPatient` function's
     App Check was **also reverted to Monitor (`APP_CHECK_ENFORCE=false`)
     2026-06-03** (see item 4) — after the chat fell back to the stub on every
     message because Enforce rejected every call when no reCAPTCHA token minted.

2. **Restrict the API key (HIGH).** The Firebase web API key is necessarily
   public in the served HTML, but it should be locked down:
   - GCP Console → Credentials → the browser key → Application restrictions =
     HTTP referrers (`canamed-69785.web.app`, `*.firebaseapp.com`); API
     restrictions = only the Firebase services actually used.
   - ✅ **Done 2026-05-23** — browser key locked to HTTP referrers and scoped
     to only the Firebase services in use.
   - NB (corrected 2026-06-02): the **live platform URL is
     `https://canamed-69785.web.app`** (the project's default Hosting site) —
     NOT `canamed.web.app`, which 404s. The referrer allowlist must therefore
     include `canamed-69785.web.app` (the site works, so the real Console
     allowlist already does; this doc previously read `canamed.web.app`).
   - `Verify:` GCP Console → APIs & Services → Credentials → browser key shows
     HTTP-referrer + API restrictions (Console-only — no code signal).

3. **PII retention workflows — partly restored in this repo, two still
   blocked.** The 4 PII workflows originally lived on the private
   `BasileChretien/CANAMED` repo. **Correction (2026-05-29):** that repo's
   GitHub Actions are not merely at a free-tier minute cap — they are blocked
   by an **account billing-payment failure** ("the job was not started because
   recent account payments have failed or your spending limit needs to be
   increased"). This blocks **scheduled *and* `workflow_dispatch`** runs, so
   the earlier assumption that retention was "being honoured manually" was
   **false** — backup/cleanup/pseudonymise/cost-monitor had not run since
   ~2026-05-18 (≈11-day GDPR/APPI storage-limitation gap + no fresh backups).
   - ✅ **Durable fix (2026-05-29):** the two **no-artifact** jobs were ported
     to this public repo, whose Actions are healthy, off the broken-billing
     dependency — `.github/workflows/cleanup-stale-sessions.yml` (daily 03:17
     UTC, `CLEANUP_QUIET=1` so world-readable logs never print session codes)
     and `.github/workflows/cost-monitor.yml` (daily 02:13 UTC). The PII
     scripts and the `FIREBASE_SERVICE_ACCOUNT_CANAMED_69785` secret were
     already present here. **Leave the private repo's copies disabled** — do
     not re-enable them and double-run.
   - ⚠️ **That "disabled" was WRONG until 2026-08-17 — they were never disabled,
     and had been failing daily ever since.** Caught only because the operator
     asked about a CI failure email that turned out not to be this repo at all.
     In `BasileChretien/CANAMED` all four (`Backup sessions`, `Cleanup stale
     sessions`, `Cost monitor`, `Pseudonymised export`) were still `active` with
     live `schedule:` blocks, firing every day and failing in ~2 s with zero
     steps run: *"The job was not started because recent account payments have
     failed or your spending limit needs to be increased."* (That repo's `Unit
     tests` and `E2E tests` HAD been disabled, which is probably why the whole
     set was assumed to be.) **Now actually disabled** — all four set to
     `disabled_manually` via `gh workflow disable "<name>" --repo
     BasileChretien/CANAMED` on 2026-08-17.
     - No data was ever at risk: the public repo's copies are the live ones and
       are green. The cost was **four failure emails a day from jobs believed
       retired** — pure alert fatigue, which is exactly the condition under
       which a real failure gets ignored.
     - The private repo's `firebase-deploy.yml` is *named* "(DISABLED — see
       public repo)" while its workflow state is still `active` — that one is
       genuinely harmless: its `push:` trigger is commented out, leaving only
       `workflow_dispatch:`, so it cannot fire on its own. Left as-is.
     - `Verify:` `gh workflow list --repo BasileChretien/CANAMED --all` shows
       those four as `disabled_manually`. This is a CROSS-REPO claim — it cannot
       be checked from this repo's files, so re-verify it rather than trusting
       this line (that is what went stale last time).
   - ✅ **`backup-sessions` + `pseudonymise-export` — LIVE via private GCS
     (2026-05-30).** These produce artefacts containing identified PII (full
     `/sessions` dump; a pseudonym→name linkage table), so they must **not**
     upload GitHub artifacts on a public repo (world-downloadable). Instead
     the scripts gained a GCS-upload path (`scripts/lib/gcs-archive.js`,
     gated by `BACKUP_GCS_BUCKET` / `EXPORT_GCS_BUCKET` + a `*_REQUIRE_GCS`
     fail-loud flag), and `.github/workflows/backup-sessions.yml` +
     `pseudonymise-export.yml` run them here writing to a **private** bucket
     (job logs carry no PII). Setup completed 2026-05-30: private bucket
     `gs://canamed-pii-archive` (`europe-west1`, uniform access +
     public-access-prevention); SA
     `firebase-adminsdk-fbsvc@canamed-69785.iam.gserviceaccount.com` granted
     `roles/storage.objectAdmin` on it; lifecycle rules `backups/` +
     `pseudonymised/` = 90 d, `linkage/` = 14 d; `PII_ARCHIVE_BUCKET` repo
     variable set; both workflows dispatched green (objects verified in the
     bucket) and their daily `schedule:` blocks enabled (02:47 / 03:47 UTC).
     Re-provisioning steps live in the `backup-sessions.yml` header and
     `scripts/ops/setup-pii-bucket.sh`.
   - ⚠️ **SECOND retention gap: 2026-07-31 → 2026-08-04 (5 days) — cause
     removed 2026-08-17.** All four workflows failed on all five of those
     days, so there was no `/sessions` backup, no stale-session purge and no
     pseudonymised export in that window (a GDPR/APPI storage-limitation gap,
     the second after the ≈11-day billing-blocked one above). **Nothing in
     this repo changed** — verified by diffing the last-passing against the
     first-failing commit. All four installed with
     `npm i --no-save --no-audit --no-fund firebase-admin@13`, a *floating*
     install that pinned nothing and re-resolved the whole transitive tree on
     every run. `@firebase/database-compat` 2.1.5 (published 2026-07-30 18:29
     UTC, hours before the first failure) shipped a
     `dist/index.standalone.js` — the bundle firebase-admin loads — that
     `require()`s `@firebase/app`, which 2.1.5 declares only as a **peer**
     dependency, so npm never installed it: every run died on
     `Cannot find module '@firebase/app'`. The jobs self-healed on 2026-08-05
     purely because upstream reverted the bundle in 2.1.6 (published
     2026-08-04 22:43 UTC) — we had no control over the recovery.
     **Fix:** `firebase-admin` is now a real `devDependency` and all four
     workflows install with `npm ci`, so the lockfile pins the whole tree by
     integrity hash and an upstream regression arrives as a Dependabot PR
     that CI can reject instead of as a silent nightly outage. NB the same
     lesson had already been applied to the *test* workflows in #286
     (2026-08-05, mid-incident) — it just never reached these four.
   - ⚠️ **"that CI can reject" was an OVERCLAIM when written; true only since
     2026-08-17.** Making the dependency visible to Dependabot worked, but
     **no CI job required firebase-admin** — these four scripts run solely on
     their nightly cron, so a breaking bump would go fully green on the PR and
     fail at 03:00. Dependabot proved it inside a day: **#320** (firebase-admin
     13.10.0 → **14.2.0**) removes the namespaced accessors — measured against
     14.2.0, `admin.database` and `admin.storage` are both `undefined`, and
     `admin.initializeApp` is the only survivor — so `const db =
     admin.database()` is a TypeError on the first line of real work in all
     four scripts (and in `functions/index.js`, 4 more call sites).
     Now genuinely covered by **`tests/firebase-admin-api-surface.test.js`**,
     which derives the firebase-admin entry points the scripts import and
     asserts the installed package exports them. A root-directory `ignore` for
     firebase-admin majors was added to `dependabot.yml` as well, but **the
     test is the safety net; the ignore is only convenience.**
   - ✅ **Modular-API migration DONE (2026-08-17).** `scripts/` (5 call sites)
     and `functions/index.js` (4) now import `getDatabase` / `getStorage` from
     `firebase-admin/database` / `firebase-admin/storage` instead of the
     namespaced `admin.database()` / `admin.storage()`.
     **The key finding that shaped it: v13.10.0 ALREADY exposes the modular
     API**, identically to v14 — so the migration needed no version bump and
     was fully verifiable on the version already in production. Proven by
     running the same migrated code against real installs of both (each
     returns a working `Database` / `Storage` handle) and by loading
     `functions/index.js` under each. That turns a risky big-bang into two
     small steps, and the code is now version-agnostic across the boundary.
     The guard test was rewritten to match (it tracked `admin.*` before) —
     note its anti-vacuity sentinel is hardcoded ON PURPOSE and does **not**
     follow the scripts automatically, contrary to what its first header
     claimed; update it in the same change that moves off these entry points.
   - ✅ **firebase-admin is ON v14.2.0 (2026-08-17)** — root and
     `functions/package.json`, both lockfiles, with both `dependabot.yml`
     ignores lifted in the same change. Verified rather than assumed: a clean
     `npm ci` in `functions/` resolves admin 14.2.0 alongside firebase-functions
     7.3.2 with **no ERESOLVE** (the old stated blocker), `index.js` loads on
     v14 via the same check Functions CI runs, and
     `tests/firebase-admin-api-surface.test.js` — which **failed** on v14
     before the migration, naming every call site — now **passes** on it. That
     inversion is the whole payoff of the modular migration.
   - ⚠️ **An `ignore:` is not a pause button — it CLOSES the open PR.** This
     file previously said "#320 is deliberately left OPEN as the marker for
     that bump". That was **false within hours of being written**: the root
     firebase-admin ignore added in #324 made Dependabot close #320 at
     2026-08-17 04:51 UTC — *"Looks like firebase-admin is no longer being
     updated by Dependabot, so this is no longer needed."* The bump was
     therefore done by hand rather than by merging #320. **If you want a
     tracking marker for a held dependency, use an issue, not the bot's PR**,
     and expect any `ignore:` you add to retire matching PRs immediately.
     - Related stale label fixed in the same pass: the functions-directory
       ignore said v14 "is NOT installable — npm ci fails ERESOLVE" because
       firebase-functions peered `^11 || ^12 || ^13`. firebase-functions is
       **7.3.2** now and peers `^11.10.0 || ^12.0.0 || ^13.0.0 || ^14.0.0`, so
       that precondition is **met** — the blocker moved from the peer range to
       the code.
   - ⚠️ **"all 4 active" stopped being true 2026-08-31 — and is TRUE AGAIN
     since 2026-09-01.** `backup-sessions` and `pseudonymise-export` wrote to
     GCS, which needs billing; the Blaze trial closed 2026-08-27 and both
     failed daily until their schedules were commented out. **#363 then moved
     both to Scaleway Object Storage (`fr-par`) and re-enabled both
     schedules**, so the expectation is once again **all 4 scheduled** — do
     not restore billing on the belief that two are waiting on it. (This
     paragraph read "2 scheduled / 2 dispatch-only" until 2026-09-02: a
     one-day-old status claim that was already false, which is why the rule
     above says verify before relaying.) The `npm ci` and lockfile halves of
     the check below are unaffected and still apply.
   - `Verify:` `gh workflow list` shows **all four** active;
     `.github/workflows/*.yml` have live
     (uncommented) `schedule:` blocks — and note the archive now lives on
     **Scaleway, not GCS**, so `gcloud storage ls gs://canamed-pii-archive/`
     no longer proves anything (it will fail on closed billing whatever the
     jobs did). Check the objects with an S3 client against
     `https://s3.fr-par.scw.cloud`, or read a run's log, which prints the
     destination URI it wrote;
     `grep -EL '^[[:space:]]*run:[[:space:]]*npm ci([[:space:]]|$)' .github/workflows/{backup-sessions,cleanup-stale-sessions,cost-monitor,pseudonymise-export}.yml`
     prints nothing (any file listed there has drifted back to a floating
     install) and `grep -c firebase-admin package-lock.json` > 0. The pattern
     must anchor to the executable `run:` line: a plain `grep -L "npm ci"`
     is satisfied by the *comments* in these files, which mention `npm ci`
     by name — so it stays silent even on a file whose install step has
     fully reverted (verified). Judge it by its OUTPUT, not its exit status;
     `grep -L` does not return a usable exit code here.

5. **Email/Password sign-in provider — DONE.** The splash account view offers
   Google **and** email/password sign-in (added 2026-05-29 as the foundation
   for facilitator-owned scenarios). Code wiring lives in
   [script.js](docs/Third_session/PBL_platform/script.js)
   (`createUserWithEmailAndPassword` / `signInWithEmailAndPassword`, with the
   anonymous-uid linking flow mirroring the Google path so participants who
   later create an account keep their `users/{uid}/history`).
   - ✅ **Done 2026-05-30** — the Firebase Console **Email/Password** provider
     is enabled (Authentication → Sign-in method); Google + email/password
     both work in production.
   - `Verify:` code wiring — `grep -c signInWithEmailAndPassword
     docs/Third_session/PBL_platform/script.js` > 0. Provider toggle is
     Console-only; functional check = create an account with email/password on
     the live splash and confirm no `auth/operation-not-allowed` error.

4. **Module A LLM-patient pilot (2026-05-28) — ⛔ DOWN SINCE 2026-08-27, and
   NOT fixable in code.**
   > **⛔ CURRENT STATE (2026-08-31): the billing account is closed, so
   > `hfPatient` cannot start at all** — a tokenless POST returns Google's
   > generic HTML *500 Server Error*, and there are NO application logs after
   > 2026-08-27T00:16:12Z. Everything below about deploys, App Check
   > enforcement and `.env` describes a function that currently does not run;
   > it becomes relevant again only once Blaze is restored. See the Spark-plan
   > banner at the top of this section.
   >
   > **The student-visible effect is the dangerous part.** The bridge treats
   > any failure as "backend unavailable" and falls back to the **stub
   > patient**, which answers a DIFFERENT question than the one asked — so it
   > reads as an incoherent patient, not as an outage. Module A's chat is the
   > DEFAULT history-taking interface for every session (`?llm=0` is the only
   > opt-out), so this affects every room. Same failure mode as the 9-day
   > `uidMembers` outage below; this time the cause is billing, not code.
   >
   > ⚠️ **The `MODA_LLM_ENABLED=false` panic button below CANNOT be used** — it
   > takes effect via `firebase deploy --only functions`, and deploying
   > functions itself requires billing. The only lever available on Spark is
   > client-side: `modALLMFlagOn()` in script-loader.js and `_flagOn()` in
   > modA-llm-init.js, both currently `return true`. Flipping those to default
   > OFF would give students the legacy click-button workup instead of an
   > incoherent stub — a student-facing product decision, deliberately NOT
   > taken here, and it needs a PWA shell bump.

   <details><summary>Pre-2026-08-27 history, valid again once Blaze returns</summary>

   **Module A LLM-patient pilot (2026-05-28) — ✅ ACTIVATED 2026-05-30;
   ⚠️ was SILENTLY BROKEN 2026-08-03 → 2026-08-12, fixed in code, NEEDS A
   FUNCTIONS DEPLOY.**
   > **Outage (found by a live test 2026-08-12).** `#268` (2026-08-03) replaced
   > the per-room `uidMembers` marker with the session-level `roomOf/<uid>`
   > claim and migrated the client + the DB rules, but **not**
   > `functions/index.js`. `_verifyMembership()` kept reading a node nothing
   > writes any more, so hfPatient returned `permission-denied` on **every**
   > turn and the bridge degraded **every room** to the stub patient — which
   > answers a *different* question than the one asked, so it reads as an
   > incoherent patient rather than an outage. Nine days, green CI, unnoticed:
   > the bridge treats any error as "backend unavailable" by design.
   > **Fixed** by pointing `_verifyMembership` at `roomOf` (via
   > `hf-helpers.roomClaimPath` / `roomClaimMatches`) — **inert until
   > `firebase deploy --only functions` runs.** Guarded by
   > `tests/hf-membership-lockstep.test.js` (client↔function node lockstep +
   > "no rule/function may read `uidMembers`"), the mirror of the DB-rule guard
   > in `tests/rules.test.js` that this call site slipped past.
   > `Verify:` from a room in the browser console,
   > `firebase.app().functions('europe-west1').httpsCallable('hfPatient')({roomCode, roomId, lang:'en', messages:[{role:'user',content:'hi'}]})`
   > must NOT return `permission-denied: not a member of the claimed room`.
   > (Call it WITHOUT the region and you hit us-central1 and get a misleading
   > CORS/403 — the function lives in `europe-west1`.)

   The free-text chat with the scenario's patient (via HF Inference Providers,
   proxied by the `hfPatient` Firebase Cloud Function) is live. All activation steps
   are complete: **(a)** privacy notice updated (HF disclosed as sub-processor;
   in-product `modA.chat.disclosure` banner shown); **(b)** Blaze enabled with
   a $1 budget alert (volumes stay inside the Cloud Functions free tier);
   **(c)** `HF_TOKEN` set in Secret Manager + `functions/.env` with
   `MODA_LLM_ENABLED=true`, `HF_PROVIDER=ovhcloud`, `HF_MODEL=Qwen/Qwen3.5-9B`,
   `HF_MODEL_JA=Qwen/Qwen3.5-9B`
   > ⚠️ **DO NOT REUSE THAT MODEL IF BLAZE IS EVER RESTORED.** Proven on the
   > live proxy 2026-09-01: `Qwen/Qwen3.5-9B` does not work on `ovhcloud`. It
   > is a hybrid-reasoning model, OVHcloud rejects `chat_template_kwargs`
   > (HTTP 400) — the only field that switches reasoning off — and `/no_think`
   > does not suppress it either, so it burns its whole token budget thinking
   > and returns an empty reply. The Cloud Function's `.env.example` and
   > `functions/index.js` still name it because that function cannot deploy at
   > all right now; they are historical, not a recommendation. Use
   > `meta-llama/Llama-3.3-70B-Instruct`, as `proxy/` does.
   — **`HF_PROVIDER` is a DATA-RESIDENCY control,
   not a tuning knob** (2026-08-20): unpinned, the HF router picks a provider per
   request, so the recipient of the free-text chat varies turn to turn and cannot
   be named in the DPA; `ovhcloud` serves from Gravelines, FRANCE. **Careful with
   the claim:** this fixes the ONWARD leg only — the request still goes through
   the Hugging Face ROUTER, a separate recipient whose processing location and
   executed contract are not established, so the pin does NOT by itself make the
   chat intra-EEA. What it removes is the varying, unnameable recipient. The
   model must be one the pinned provider serves
   or every call 404s and the chat degrades **silently** to the stub — the same
   failure mode as the 9-day `uidMembers` outage. Verify with
   `curl -s 'https://huggingface.co/api/models/<org>/<model>?expand[]=inferenceProviderMapping'`.
   Qwen3.5-9B covers both languages (201 languages), replacing the old EN→Llama /
   JA→Qwen split, neither of which is served by any EEA-pinnable provider. It is a
   HYBRID-REASONING model, so replies are double-guarded against `<think>` leakage
   (request flag + `hf-helpers.stripReasoning`);
   **(d)** `firebase-functions-compat.js` added to
   [index.html](docs/Third_session/PBL_platform/index.html) after the
   app-check compat script, with its integrity hash; **(e)** deployed
   (`firebase deploy --only functions,database,hosting`). The bridge now wires
   `firebase.functions().httpsCallable("hfPatient")` at startRoom() instead of
   the local stub.
   - `Verify:` `grep -c firebase-functions-compat
     docs/Third_session/PBL_platform/index.html` > 0 (active SDK tag, not
     commented out); `firebase functions:list` shows `hfPatient`;
     `MODA_LLM_ENABLED=true` in `functions/.env`. Tag present but function
     absent (or vice-versa) ⇒ the label is wrong.
   - **Panic button:** edit `functions/.env` and flip
     `MODA_LLM_ENABLED=false`, then `firebase deploy --only functions`.
     Returns `{state:"disabled"}` within ~30s; all clients seamlessly
     fall back to the local stub patient.
   - **~~Pilot gate~~ → DEFAULT-ON (2026-06-02).** The chat is now Module A's
     standard history-taking interface for **every** session — no `?llm=1`
     needed (user request: "I want to keep only the solution with the LLM"). The
     only opt-out is `?llm=0` (sticky via `localStorage.canamedModALLM="0"`),
     which restores the legacy click-button workup for a facilitator demo/debug.
     Gate logic lives in `modALLMFlagOn()` (script-loader.js) and `_flagOn()`
     (modA-llm-init.js), both defaulting to true. The server-side
     `MODA_LLM_ENABLED` flag + the bridge's stub fallback remain the real
     kill-switch for the HF backend (see Panic button above).
     `Verify:` `grep -A6 "function modALLMFlagOn" docs/.../script-loader.js`
     ends with `return true`.
   - **App Check on hfPatient — ⚠️ still NOT ENFORCING
     (`APP_CHECK_ENFORCE=false`). RE-VERIFIED ON A FRESH DEPLOY 2026-08-12.**
     Deliberately *not* worded "Monitor": for a callable, enforcement is the
     code-level `enforceAppCheck` option, and the probe below distinguishes
     ENFORCED from not-enforcing but cannot tell *Monitor* from *Off* — so
     claiming either would assert more than the evidence supports, and would
     contradict this bullet's own caveat further down.
     The function was redeployed that day (the `roomOf`
     fix, #311), so every deploy-timestamp argument in the bullet below is now
     about a **superseded revision** — read this one instead. The deploy came
     from a checkout whose `functions/.env` has `APP_CHECK_ENFORCE=false`, and
     a live probe confirms it end-to-end:

     ```bash
     curl -s -X POST -H 'Content-Type: application/json' -d '{"data":{}}' https://europe-west1-canamed-69785.cloudfunctions.net/hfPatient
     # {"error":{"message":"auth required","status":"UNAUTHENTICATED"}}  <- handler reached
     ```

     That message is the **handler's own**, so the request got past the App
     Check layer: not enforcing (a rejection there never reaches the handler).
     Stronger still, the same day an *authenticated* call succeeded end-to-end
     while the browser's App Check was returning 403 and self-throttled for
     24 h — no token could mint at all, and the call still worked.
     ⚠️ Like the RTDB canary in item 1, this separates ENFORCED from
     not-enforcing; it cannot tell OFF from *Monitor*. The Console stays the
     authority on which of those two is live.

     Original revert **2026-06-03** (`APP_CHECK_ENFORCE=false`, redeployed):
     the chat fell back to the stub patient on *every* message — the same
     reCAPTCHA-can't-mint-a-token failure as the RTDB revert (item 1). The
     room-membership check (`_verifyMembership`: `roomCode`/`roomId` →
     `roomOf/<uid>.room`, `uidMembers` until 2026-08-12 — see the outage note
     above) remains the security boundary; re-enable (`true` + redeploy) only
     once reCAPTCHA reliability is understood. History below (enforcement was
     ON 2026-05-28 → 2026-06-03).
   - **App Check on hfPatient — was ✅ DONE & DEPLOYED (verified 2026-05-30).**
     `firebase functions:list` shows `hfPatient` live (v2 callable); its last
     deploy (`gcloud functions describe` updateTime `2026-05-28T11:38:37Z`)
     postdates the `functions/.env` change that set `APP_CHECK_ENFORCE=true`
     (mtime 20:36 JST = 11:36 UTC, ~2 min earlier) with no deploy since — so
     the live function carries the enforcement flag. The
     function enforces App Check via `enforceAppCheck: APP_CHECK_ENFORCE`
     ([functions/index.js](docs/Third_session/PBL_platform/functions/index.js)),
     and all enabling config is in place: a real reCAPTCHA v3 site key is set
     in [firebase-config.js](docs/Third_session/PBL_platform/firebase-config.js)
     (`CANAMED_RECAPTCHA_SITE_KEY`), client `initAppCheck()` activates the
     provider, and `functions/.env` has `APP_CHECK_ENFORCE=true` (the
     `.env.canamed-69785` override does not unset it). The `PROMPT_VERSION`
     redeploy marker references the `APP_CHECK_ENFORCE` param, indicating the
     deploy carrying it was made (same deploy that activated the pilot).
   - `Verify:` `grep APP_CHECK_ENFORCE docs/Third_session/PBL_platform/functions/.env`
     = `false` (since 2026-06-03); `grep CANAMED_RECAPTCHA_SITE_KEY
     .../firebase-config.js` is a real key (not empty/placeholder). Live-deploy
     confirmation is CLI-only: a tokenless POST to the `hfPatient` callable now
     returns `{"error":{"message":"auth required","status":"UNAUTHENTICATED"}}`
     (handler reached → App Check NOT enforcing). If instead it were rejected by
     the App-Check layer, Enforce would still be on. `.env` is git-ignored, so
     this label cannot be auto-checked from the repo alone.

   </details>

### Erasure requests that outlive their session (2026-10-07) — ⚠️ THE STRICT RULE IS OFF UNTIL AN OPERATOR RUNS THE BACKFILL

A participant records withdrawal plus an erasure request at
`withdrawals/<code>/<uid>` (org: `withdrawals/orgs/<slug>/<code>/<uid>`). Four
things were wrong once the session was purged; all four are fixed in code. The
full account, with what each fix does NOT close, is DPA Annex VI G12 item 2 —
read that before describing any of this as done.

- **The purge leaves a marker**, `purgedSessions/<code>` = time of the purge
  (Admin-only node; a code and a date) — only for a session that had a
  `created` or `closed` timestamp. It is the only thing in the database that
  tells a purged session from a code that never was one.
- **ONCE THE BACKFILL HAS RUN, the rule accepts a withdrawal only if the
  session's `created` record exists, or the code has a marker**, in both
  trees. That requirement sits behind a switch,
  `ops/purgedMarkersBackfilledAt` (`PURGED_MARKERS_BACKFILLED_PATH` in
  `scripts/lib/session-trees.js`), which a confirmed run of
  `scripts/backfill-purged-markers.js` writes in the same update as the
  markers and nothing else writes. **Absent — production's state after the
  merge — a withdrawal is accepted for any code, as before, and the spoofable
  monitor is still spoofable.** `ops/` has no entry in the rules, so no client
  can read or set it; a rule that opened any of `ops/` would hand over the
  switch. Whatever the switch says, `at` must be within
  24 h behind / 5 s ahead of the server clock — a window that sits on the
  RECORD (`$uid` `.validate`), so a write to one field is judged against it
  too. Before, any signed-in visitor could file a request for any code, and
  one write with `at: 1` turned the daily monitor red on its next run. (The old
  rule also allowed NO clock lead, `at <= now`, alone in the file: a device a
  little fast was refused its withdrawal. A unit test fails if the text
  `.val() <= now` appears anywhere in the rules with no tolerance after it —
  that is ALL it checks. It does not see a timestamp with no upper bound at
  all — `created/at` and `closed/at` had none when this was written (#438
  adds one); an earlier wording here claimed it covered "any timestamp
  rule".)
- **The purge keeps an erasure request nobody has answered**, with no time
  limit. It used to delete the whole branch with the session: measured on the
  real schedule (purge 03:17, monitor 04:11), a request made from about the
  session's last day onward never turned the monitor red at all.
- **The nightly job sweeps answered and request-less records of purged
  sessions** — a third pass of `runCleanupPasses()`, which a blocked backup
  gate does not stop. Only under a marker, never because a session is merely
  absent from a listing (a `research:false` record under a live session is
  what keeps that participant out of the export).
- **`scripts/erase-participant.js` answers a request for a purged session**:
  `--uid` required, and it refuses to write without `--research-copy-checked`.
  It writes nothing for a session with no marker (exit 3); `--dismiss` removes
  such a request, or one under a live session the person left nothing in.
  **The marker decides, whatever is in the database**: under a marker a
  request is answered and never dismissed, even when the code is in use again.
  Procedure: `ARCHITECTURE/OPERATOR_POLICY.md` §4.1.
- **`--reason` is a closed list** (`ERASURE_REASONS` in `scripts/lib/suppression.js`):
  it is written into `erasures/`, which is never deleted and which two daily
  jobs read in full, so it must never be something an operator typed — that
  could be a name. Older records are not rewritten; the monitor prints how
  many carry typed text. Do not add a free-text field to that ledger.

⚠️ **ACTION REQUIRED, not done, cannot be done in code — and until it is done
the rule above is OFF.** Sessions purged before this change have no marker;
they are rebuilt from the nightly snapshots, and the same confirmed run turns
the strict rule on:

```bash
node scripts/backfill-purged-markers.js --file <snapshot.json> [--file …]
BACKFILL_CONFIRM=1 node scripts/backfill-purged-markers.js --file <snapshot.json>
```

- **Local only, by hand; there is no workflow, on purpose** — the snapshots
  are identified data and must not reach a hosted runner. It needs every
  `backups/canamed-backup-YYYY-MM-DD.json` the Scaleway bucket still holds,
  and `GOOGLE_APPLICATION_CREDENTIALS_JSON` (default credentials alone stop
  it: the session listing wants a credential object).
- **Confirming it is a decision about participants, and nobody has taken it
  yet.** A session purged before the oldest snapshot given gets no marker —
  and the archive holds 90 days at most, less while it is younger (it moved
  to Scaleway on 2026-09-01; the dry run prints the oldest date) — and from then on
  its participants are refused for good ("please try again", which cannot
  work). The dry run says so and names the oldest snapshot. Do not record
  that as signed off until an operator has confirmed a run.
- **Nothing breaks while it has not been run**, which is why this change
  could merge without it. What does not work until then:
  `erase-participant.js --dismiss` refuses (it reads the switch), and a
  request for a session purged before the markers existed can be neither
  answered nor dismissed.
- Idempotent: it never overwrites a marker or the switch's date. It refuses
  (exit 2, nothing written) a file that is not the backup's — a key that is
  not a session location, or a `sessionCount` that does not match — and a
  switch that exists but is not a number.
- **Every sentence that states the session-or-marker rule must say it waits
  for the backfill.** When the switch was added, four sentences in the legal
  drafts and five comments went on stating the rule as in force; three of the
  four sat ABOVE the paragraph that said otherwise, which scoped itself to
  "nothing below". `tests/withdrawal-switch-docs.test.js` now fails on such a
  statement in `legal/dpa-draft.md` or `legal/record-of-processing.md`. It
  knows a handful of phrasings, not the meaning: write new ones with the
  switch in them.

`Verify:` not checkable from the repo. An operator's dry run printing
`Strict withdrawal rule: already ON` is the evidence that it was run; a fresh
database (and the emulator suite's default state) has it off.

**What the independent review of this change found, each of which would have
shipped — the lessons are general:**

1. **"Exists" is not "was created".** The first rule tested
   `sessions/<code>.exists()`. `sessions/<any code>/members/<own uid>` is
   writable by any signed-in visitor, so one extra write made any code "exist"
   — the same objection that had been used, in the same paragraph, to reject
   `users/<uid>/history/<code>` as the evidence. **Before a rule leans on a
   node, list who can write anything underneath it.**
2. **And `created` is only as strong as the facilitator gate.** Creating a
   session is open to any signed-in visitor while `facilitatorGate/enforce` is
   off. So this is NOT a boundary against a visitor who creates a session and
   files a request in it; it removes arbitrary codes, back-dating, and requests
   nothing can close. Do not describe it as more.
3. **`orgs` is a reserved key.** Outside `sessions/`, every per-session tree
   keeps organisation sessions under a literal `orgs` child, so a default-tree
   session CODED `orgs` has the roots of every organisation's data as its
   paths — and the purge deletes a session's paths. One anonymous write under
   `sessions/orgs/` did that (latent: no org sessions in production; older than
   this change). Now: a `.validate` on the session node in both trees, the
   enumerators skip the key, `locationFor()` throws. **A new per-session tree
   with an `orgs/` branch inherits this for free only because of those three.**
4. **`--uid` without `--session` is the person, everywhere** — every live
   session and, when it finds them in one, the whole `users/<uid>` record. The
   first operator text gave that command for answering one request. The tool
   prints `SCOPE` and rejects unknown arguments (a mistyped `--session` used
   to be ignored).
5. **A ledger that is never deleted needs to say WHICH request a record
   answers.** "Answered" first matched a record of any age, so a second
   request after an erasure was closed on arrival and deleted by the purge.
   The fix compared dates — and that compared the operator's clock with the
   participant's device, which the rule accepts a day slow, so a second
   request could still read as answered. **Never order two events by
   timestamps from two machines.** The record now carries the `at` of the
   request it answers (`requestAt`) and is matched on that.
6. **A `.validate` on a field does not run when its sibling is written.** The
   date window sat on `at`; writing `erasure: true` alone onto a 40-day-old
   bare withdrawal produced a request that was overdue the moment it became
   visible. A constraint that must hold for the record belongs on the record.
   (`tests-e2e/emulator/pool-stale-at-rules.spec.js` had already recorded the
   mechanism on another node.)
7. **A purged code can be occupied again, by anyone.** The tool looked for the
   marker only when the session was absent; one membership row under the code
   made the request unanswerable and `--dismiss` available, and the monitor
   advised it. Decide on the durable fact (the Admin-only marker), never on
   "is something there now".
8. **Two jobs that must agree need one definition, not two copies.** The purge
   marks only a session with a timestamp; the backfill marked every key in a
   snapshot, and so handed a visitor's made-up code the marker the purge had
   refused it. Both now call `hadSessionTimestamp` / `bodyWasSession`
   (`scripts/lib/session-trees.js`). Every backfill fixture had used an empty
   body, so the tests had the mistake built in — **a fixture simpler than the
   data it stands for can only confirm the simple case.**
9. **…and the same definition has to be applied to BOTH sides of a
   comparison** (review round 2). The backfill tested the snapshot's body and
   took "still in the database" from the key listing — so item 7 was back for
   every session purged before the deploy: a visitor's row under the code, no
   marker, `--dismiss`. It now reads `created/at`, `closed/at` and
   `creatorUid` of what is there and asks whether it is THAT session
   (`isSameSession`). The fixture had the mistake built in again: the "still
   here" session was in the snapshot with a different `created` than in the
   database. **Before the backfill has run once, "no purge marker" does not
   mean "never purged"** — the tool says the first, and nothing under a live
   code should be dismissed until then.
10. **A validation added to a writer is a new way for the reader's input to
    kill it** (review round 2, a regression from item 5's fix).
    `buildRecord()` demanded a whole, non-negative `requestAt`; the rule asks
    a request's `at` only to be a number, so `at: Date.now() + 0.5` made a
    request the tool died on — unanswerable, undismissable, and a `--uid` run
    aborted before erasing the person's other sessions. **When a value is
    copied from data somebody else may write, the copier must accept
    everything the rules do** — and everything they did before they were
    tightened. The unit test pinned the throw; what was missing was a test
    that RUNS THE TOOL on a request the rules accept.

**Listing sessions over REST: an array is a listing too.** `shallowKeysOf()`
threw on anything but an object, and RTDB renders a node keyed 0, 1, 2… as an
array. A session code is chosen by whoever writes under it, so if a
`?shallow=true` listing comes back that way, one visitor write stopped the
purge, the monitor and the backfill. Both shapes are now read, and the
emulator suite prints which one the EMULATOR returns ("a listing of integer
keys"). **Measured on the emulator, 2026-10-07: a shallow listing of integer
keys is an OBJECT** (one key, three keys, and with a gap), while the same node
read whole is an array — so on the emulator the old reader would not have
thrown. Production's REST API was not asked; the array branch stays as cover
for it.

⚠️ **Still open, and not this change's to settle** (all in the DPA paragraph):
the marker's lifetime is five years by a constant
(`CLEANUP_RETENTION_PURGED_MARKER_DAYS`) the Controller has not confirmed; "You
are excluded from the research dataset" is made true for a purged session by
the operator's `--research-copy-checked` and by nothing the tool can verify; a
certificate published for a purged session cannot be found from a uid;
`privacy.html` §6 lists what the daily jobs read of withdrawal and erasure
records since PIS v12 (#429), but not the two yes/no fields a record for a
purged session now holds, nor the five-year purge marker; for a session still in
the database the tool deletes the whole `users/<uid>` even with `--session`;
**a session purged before the oldest snapshot the backfill is given can never
get a marker, so once the strict rule is on its participants are refused in
the product for good and told to "try again"** — a decision that is taken
when an operator confirms the backfill, and that nobody has taken yet;
a device clock more than 5 s fast was refused its withdrawal until the client
began sending the server's time (2026-10-08 — the `created.at` entry under
"Round-3 — TRACKED hardening"; a browser on an older shell still is); and
**a session whose
`created/at` or `closed/at` was dated in the future was never purged** — found
by running the purge, and corrected by a SEPARATE change (#438:
`scripts/lib/session-retention.js` plus a bound on both dates in the rules).
If that file is not in this checkout, it is still open. Nothing here depends
on which: the tests that put a future-dated `created` under a purged code
assert only what holds either way.

**Three traps met on the way:**
1. **The ops scripts can be RUN in a test.** `tests/fixtures/run-ops-script.js`
   starts a real script in a child process against an in-memory database whose
   writes are applied and whose clock is fixed, so one job's output can be fed
   to the next (purge, then monitor; tool, then the real restore). The fake
   keeps the event loop alive like a real connection, so a path that forgets
   `process.exit()` times out — that is how `erase-participant.js` was found to
   hang after every successful live erasure, and running the real
   `restore-sessions.js` is how it was found to restore an organisation's
   session to `orgs/orgs/sessions/…`.
2. **Do not type a backslash into a Bash heredoc that writes JavaScript.** A
   `\b` meant for a regex arrived as a backspace byte in a test file, and a
   `\n` inside a string literal as a real line break. Use the Write/Edit tools
   for anything containing a backslash, and scan changed files for control
   bytes before committing.
3. **The emulator rules suite cannot be run by two sessions at once.**
   `run-rules-e2e.js` frees whatever it saw on :9000/:9099 during its own run,
   which under overlap is the OTHER session's emulator. If the hub falls back
   from port 4400 to 4401, another emulator is alive: stop, do not retry.

`Verify:` `node --test tests/purged-session-marker.test.js
tests/withdrawal-retention.test.js tests/erase-purged-session.test.js
tests/reserved-session-key.test.js tests/withdrawal.test.js
tests/data-rights.test.js tests/cleanup-passes.test.js`, and on the emulator
`npm run test:e2e:rules -- -g "session"`. Whether the backfill has been run is
NOT checkable from the repo: an operator's dry run printing `to mark: 0` and
`Strict withdrawal rule: already ON` is the evidence.

**In the emulator suite the switch is GLOBAL state**, and every spec shares one
database. A test that leaves `ops/purgedMarkersBackfilledAt` set turns the
strict rule on for every test after it — including the account-dialog case
that withdraws from a purged session with no marker, which is production's
state. Only two blocks in `rules-smoke.spec.js` touch it; each puts it back in
a hook or a `finally`. A new test that needs the strict rule goes inside the
`describe` that sets it.

## Scenario characters (facilitator-authored scenarios)

Design record: [ARCHITECTURE/scenario-characters-design.md](docs/Third_session/PBL_platform/ARCHITECTURE/scenario-characters-design.md).

- **Personas live in the scenario, not in code.** Each scenario declares
  `characters: [{ id, role, name, persona, … }]` (case-content.js `CHARACTERS*`).
  `applyScenario()` publishes them at `window.CURRENT_SCENARIO_CHARACTERS`;
  `modA-llm-prompts.js` builds the system prompt from whichever character is
  being interviewed. Exactly one character per scenario carries `role:"patient"`.
  A scenario declaring none falls back to a generic patient — it must never
  inherit the previous scenario's cast.
- **Multi-character switchboard — SHIPPED 2026-09-04 (shell v165).** A
  section declaring several Module A characters gets one chip per character
  above the chat; each character is its own thread on screen AND at the model
  (one persona per call). Persisted turns carry an optional validated
  `character` field on the existing `roomChat/…/$turnId` node (both rule
  trees); **a turn with no field is the index patient's** — that is what keeps
  every pre-existing transcript readable, so never make the field required.
  Facts route by `who`, and an item with no `who` now belongs to the index
  patient ONLY (it used to reach every character). Scoring families may carry
  `askOf: "<characterId>"|[…]`. Single-character sections are unchanged.
  **Per-slot chat store — SHIPPED 2026-09-07 (shell v166):** every turn also
  carries `slot` (optional, 1..9; a turn with none is the session's FIRST PBL
  slot), the panel shows only the active slot's turns and rebuilds on
  `canamed:slotchange`, the once-only award map is
  `rooms/$room/sections/$slot/scoring/awarded` (the module-literal
  `moduleA/scoring/awarded` is no longer read), and chat score events are
  `chatA_s<slot>_<famId>` / `s<slot>_<famId>`. See "Per-slot chat store" in
  `ARCHITECTURE/section-model-design.md`.
- **"A Difficult Child (Mayumi)" — the Nagoya PBL No. 57 as SIX PBL-only
  sections (2026-09-07, shell v167).** Content lives in `mayumi-seed.js` (a
  lazy chunk merged into `CANAMED_SCENARIOS` after `branched-seed.js`, in the
  loader, `sw.js` and `revisit.html`), registered as `mayumi-1-pbl` …
  `mayumi-6-pbl` in `section-registry.js`. Facts are CUMULATIVE per reveal and
  routed by `who` (which may now be an ARRAY of ids); Mayumi is
  `present:"onCue"` in sections 1–2, so the chat opens on the first OFFERED
  character there; a slot change resets the addressee to the new section's
  default. The clinical content is **awaiting review by Dr Branko / the Nagoya
  tutors** — checklist in `ARCHITECTURE/mayumi-pbl-content.md`. The handout
  wins over his app where they differ (escitalopram, not fluoxetine).
- **THE ROOM DOM FOLLOWS THE SECTION (fixed 2026-09-07, shell v168).** Found live
  on the first six-section session: `applySectionContent()` re-pointed CASE /
  SCORING / characters but the ROOM kept the first section's DOM — the workup
  buttons (`buildButtons()` had only ever run at room entry and on a language
  change), the "patient in front of you" card (static Lefebvre markup), the
  `{patientName}` strings (interpolated once at load) and the PBL reference
  panels (static opioid prose). Every multi-section session had this; the
  mixed-session e2e asserted the GLOBALS, never the DOM. Now
  `applySectionContent()` rebuilds the board, renders `sec.vignette || summary`
  into `#modA-vignette-text`, re-applies i18n on `#stage-1`, and publishes
  `CURRENT_SECTION_REFERENCES` (a PBL section's optional
  `references.{history,guidelines,recap}`, rendered like the roleplay panels:
  absent = shipped markup, declared = only what is declared). **Assert the
  DOM, not the globals**, when testing per-section content
  (`tests-e2e/mixed-session-e2e.spec.js` "BOARD and vignette in the DOM").
- **Picker is CASE-FIRST (2026-09-07):** a Case select (sections grouped by
  `caseId`, which a scenario may declare; a built-in case's halves and the six
  Mayumi steps share theirs), a ticked checklist of its parts, "+ Add the
  ticked parts". The flat single-section add stays below for mixing, and
  prefixes a part with its case name when the title alone is ambiguous.
- **A NEW chat reply is typed out word by word** (`_typewrite` in
  modA-llm-init.js; ≤2.5 s, replays and reduced-motion render whole). It is a
  reveal after the reply ARRIVES — the proxy still returns whole replies; true
  token streaming would be a proxy change.
- **WebKit counts a `<select>`'s LONGEST OPTION TEXT toward the page's scroll
  width, whatever the box is sized to** (measured 2026-09-07, PR #396). A
  112-char option in the create form's flat section list pushed the splash to
  ~500 px at 320 — `splash-overflow.spec` red on webkit/iPhone/iPad, green on
  chromium/Android, and green locally because only chromium had run it.
  `min-width:0`, `width:100%` and `overflow:hidden` on the containers change
  nothing. Keep option text short and disambiguate with `<optgroup>`. Run
  that spec on webkit before pushing any splash markup change.
- **"It says thinking but no reply" = a CLOSED session (fixed 2026-09-09,
  shell v171).** Once `closed` exists the rules refuse every `roomChat` write,
  but the chat kept accepting questions: the proxy answered normally (200,
  3–4 s), both turn writes were denied, the DB-driven transcript rendered
  nothing, the status cleared, the input stayed open. Only trace: an SDK
  `permission_denied` warning in the console. Now the chat locks and says
  "This session has ended" (flag `CANAMED_SESSION_CLOSED` + event
  `canamed:sessionclosed` from `renderClosedState()`), and a refused save
  surfaces a status line. **Diagnosing a "no reply" report: check `closed`
  first**, then the console for `permission_denied`, then the proxy (a
  tokenless POST returns the handler's own 401 within ~10 s when it is up).
  Two related hazards seen in the same investigation, NOT fixed: a room
  entered directly at the Welcome/Wrap-up stage has no section applied, so
  the hidden chat initialises against the DEFAULT case (the model answered as
  Mr Lefebvre in a Mayumi session); and the transcript's `child_added`
  listener has no cancel handler, so if it attaches before the room claim
  lands (fresh identity re-entering) the transcript is dead for the tab.
- **The Android "lost Send tap" is NOT a product defect** (diagnosed
  2026-09-07 with every scroll API instrumented): in the failing runs no app
  code scrolled and no submit fired; a bare scroll EVENT moved the page ~400 px
  ~200 ms after the click began — the browser's own scroll-into-view, driven
  by Playwright over CDP, animating under the settling layout, so the pointer
  landed off the button. Specs send with Enter (#395); a real finger does not
  race a programmatic scroll. Do not re-open this from a CI Android failure
  on a Send tap alone.
- **⚠ `hfPatient` needs `firebase deploy --only functions` to pick this up.**
  `SERVER_GUARD` was generalised from "simulated patient" to "simulated
  character", and the reply-prefix stripper is now driven by the character's
  name. `PROMPT_VERSION` is `modA-llm@2.5` (bumped 2026-08-20 by the EU
  data-residency pin — see the `HF_PROVIDER` note in item 4 above).

- **✅ DEPLOYED 2026-08-21 — the queue behind this deploy is now empty.** Both the
  scenario-characters `SERVER_GUARD` change and the EU provider pin are live
  (`firebase deploy --only functions`, hfPatient + sendQueuedMail updated in
  `europe-west1`).
  **⚠️ THE TRAP THAT ALMOST MADE THIS A SILENT OUTAGE, for whoever deploys next:**
  `functions/.env` is git-ignored, so NO test and NO CI check can see it — and its
  values OVERRIDE the code defaults. It still named the OLD models
  (`meta-llama/Llama-3.1-8B-Instruct` / `Qwen/Qwen2.5-7B-Instruct`) and had no
  `HF_PROVIDER` at all. Deploying as-is would have combined the old models with
  the new default provider — `meta-llama/Llama-3.1-8B-Instruct:ovhcloud`, which
  OVHcloud does not serve — so every call would have 404d and the chat would have
  degraded **silently** to the stub patient. `tests/hf-model-doc-lockstep.test.js`
  cannot catch this: it reads `.env.example`, not `.env`. **Whenever HF_MODEL,
  HF_MODEL_JA or HF_PROVIDER changes in code, open the real `functions/.env` and
  reconcile it by hand before deploying.** Also: non-interactive deploy refuses to
  run without an explicit `HF_GLOBAL_DAILY_CAP`, now pinned in `.env` to the same
  4000 the code defaults to.
  **STILL OWED — the end-to-end check (needs a real room, cannot be done from the
  CLI).** The provider pin, the `Qwen/Qwen3.5-9B` switch and the `<think>`
  stripping are **deployed**; what is not yet evidenced is that they behave as
  intended against the live endpoint. Qwen3.5-9B replaced BOTH previous models
  and no automated check covers how it talks.
  `Verify:` send one EN and one JA turn from a real room and read
  `metrics/hfPatient/events` — `promptVersion` must be `modA-llm@2.5` and the
  recorded `provider` must be `ovhcloud`. The function stores the
  `x-inference-provider` response header, so that field is the only end-to-end
  proof that the pin took effect; a stub-patient reply instead means the model
  is not served by the pinned provider.
  `Verify:` `grep PROMPT_VERSION docs/.../functions/index.js` and compare with
  the `promptVersion` field on recent `metrics/hfPatient/events` entries.
- Six i18n strings interpolate `{patientName}` (`modA.chart.title`,
  `modA.chart.team-click-warning`, `modA.chat.disclosure`,
  `modA.chat.placeholder`, `modA.chat.thinking`, `modA.coach.read-case`).
  `modA.chat.disclosure` reaches an `innerHTML` sink, so it is DOMPurify-
  sanitised in `modA-llm-init.js` — the name is scenario-authored, i.e. untrusted.

## Known security follow-ups (code, tracked)
- **A session's recovery code is purged with it (2026-10-07) — ⛔ the backlog
  sweep has only been DRY-RUN (34 records to delete); #447 makes a password
  reset need a password to reset, IN THE RULES (live only once a deploy has
  released them); and the takeover route through the reset — the recovery
  code readable by every session member while a reset was in progress — is
  CLOSED IN CODE by #451, ⛔ live only once its rules AND its
  shell have shipped, with one deliberate residual (its entry is the last
  sub-bullet below).**
  `createSession()` writes `recovery/sessions/<code>` (org:
  `recovery/orgs/<slug>/sessions/<id>` — the ROSTER's shape, not adminSecrets')
  and from 2026-05-25 until the fix of 2026-10-07 nothing deleted it: the purge
  named six out-of-cascade siblings and this was not one. It is now
  `recoveryPath` in `locationFor()` and part of the purge's atomic update.
  - **Why that list kept being one short.** adminSecrets, roomChat, certIds,
    rosters, withdrawals and now recovery were each added after someone
    noticed, and each time the test pinned the list AS IT THEN WAS.
    `tests/purge-tree-coverage.test.js` DERIVES the per-session trees from
    `database.rules.json`, runs the real purge, and fails on one declared there
    and not deleted. Every wildcard name outside the session trees has to be
    classified in that file — an unknown one fails, so a tree keyed by `$sid`
    cannot slip past on spelling — and so does every top-level tree in which
    it finds no session key (an admin-only tree with no child rules has no
    wildcard to follow, and may be keyed by session all the same). A node has
    to be deleted WHOLE unless it is listed there as decided per record. What
    it cannot see: a tree with no rules entry at all (`ops/`, `metrics/`,
    `erasures/`). Two nodes are acknowledged there with their
    reasons: `rateLimits/session/$code` (the bucket's clock) and
    `users/$uid/history/$code` (the account's).
  - **What a leftover did — measured on the emulator, not inferred**
    (`tests-e2e/emulator/recovery-purge.spec.js`). (a) The node is write-once,
    so the real client drawing that code gets `permission_denied` on its
    recovery write, shows "Could not create the session — check your connection
    and try again", and leaves `created` + `creatorUid` and no hash behind.
    (b) The old code still satisfied `_superadminReset` at that session code.
    (a) is rare by chance — leftovers / 887 503 681 (31^6) per create.
  - **⛔ The backlog.** Records left before the fix have no session to be found
    through. `scripts/sweep-orphaned-recovery.js` (dispatch-only workflow
    `sweep-orphaned-recovery.yml`; dry-run unless `confirm`; keys only; counts
    only) removes every recovery record that has no session. It reads the
    recovery lists BEFORE the session lists — the other order condemns a
    session created mid-sweep — and refuses when a tree that holds records
    lists no session. That is counted PER TREE (the default tree, each org):
    over the whole database, one junk node under any org, which a signed-in
    visitor can create, vouched for a default tree that listed nothing (found
    in review). The override is TWO boxes — `allow_empty_default_tree` and
    `allow_empty_org_trees` — and neither waives the other: an org tree in that
    state is ordinary, and a visitor can also make one, so the box for it must
    not switch off the default tree's guard (also found in review).
    **The sweep encodes its REST paths itself** (`makeSweepReader`), because the
    slug under `recovery/orgs/` is validated by no rule. ⚠️ NOT inside the
    shared reader in `session-trees.js`: the anonymous-account job hands that
    reader paths it has ALREADY encoded, and for one commit on this branch the
    reader encoded them again — `My%2520Code` for the key `My Code`, a null,
    and "no members to protect" in a job that deletes nightly. Encoding twice
    is a different node, not a no-op; each caller encodes once.
    **DRY-RUN ONLY so far.** Run 37665330573 (2026-10-07, on main at b8133a0):
    6 sessions, 40 recovery records, 6 with a session, **34 with none** (all in
    the default tree), no empty tree. Nothing was deleted; the confirmed run
    is the operator's, and until it happens those 34 records each still block
    their session code. `Verify:`
    `gh run list --workflow sweep-orphaned-recovery.yml` lists the runs; for the
    confirmed one, `gh run view <id> --log | grep -E "Mode: +LIVE|Summary:"`
    prints `Mode:        LIVE — deletions WILL happen` and
    `Summary: <n> deleted, 0 left.` A dry run after it ends in
    `Summary: nothing to sweep.`
  - **✅ CLOSED IN THE RULES BY #447 — a reset needs a password, and a
    recovery code is its creator's to write. Two predicates, both trees.
    ⛔ LIVE ONLY ONCE A DEPLOY HAS RELEASED THE RULES [released: ____ ] — they
    ship in a `continue-on-error` step, see `Verify:`. #447 left four things
    open. The first, a takeover route, has its own fix (#451) and its own entry
    directly below this one; THREE stay open and are listed here.** Before
    #447 the reset flag (then `sessions/<code>/_superadminReset`) asked only
    for a
    matching `recovery/…/code` and a session that was not closed, and the
    recovery node could be written by any signed-in user wherever there was no
    node and no password (plus the allowlist, while `facilitatorGate` is
    enforced). The hash rules' reset branch has no `data.exists()`, so a reset
    could also set a FIRST hash — round the creator binding on that rule.
    **Measured on the emulator before the change, identically in both trees**
    (`tests-e2e/emulator/reset-needs-a-password.spec.js`; its tables carry the
    BEFORE column, and it is that run, not a recollection):
    - *no password, somebody else's old recovery record* — the half-created
      session a code collision leaves: the holder of the old code opened the
      reset and set the first hash; the creator's own first-hash write was
      then refused.
    - *no password, no recovery record, a `creatorUid`* — exactly a session
      restored by `restore-sessions.js` (the archive is the session body only:
      marker stripped, no `adminSecrets`, no `recovery`): a stranger wrote a
      code of their own, opened the reset, set the first hash. Refused only
      where the session was closed.
    - *a recovery record with no session at all, under an enforced
      `facilitatorGate`*: a user off the allowlist opened the reset and set a
      hash there (`created` stayed gated).
    **(a)** the reset flag's write requires the session's
    `adminPasswordHash` to exist — a reset needs something to reset. (The flag
    has since moved — next entry — and the requirement moved with it.)
    **(b)** the recovery write requires `!creatorUid.exists() || creatorUid ==
    auth.uid`, the binding the hash rules' first write already had.
    **(a) ALONE IS NOT ENOUGH — measured, not argued.** With the rules carrying
    (a) and not (b), the stranger still PLANTED a code on the restored session
    (allowed), was refused the reset while there was no password, and reset it
    as soon as the creator had set one. (b) is what stops the plant. (b) came
    out of the independent review of #443; my first proposal was (a) alone.
    **No client change.** Both reset call sites read the marker and issue a
    reset only when it exists; `createSession()` writes the recovery code in
    the same batch as `creatorUid`, so it lands before it (none yet) or after
    it (the writer's own). `tests/reset-needs-a-password.test.js` pins both,
    and the exact shape of the rules, and that the org rules are the default
    ones re-prefixed.
    **⚠️ STILL OPEN — three, each pinned as OPEN in the spec, not implied
    closed.** (The fourth — the recovery code being readable by every member
    while a reset was in progress — is the next entry.)
    - **No `creatorUid`** (a hand-made node, or a session older than the
      field): the hash rule opens its first password to anyone, so (b) adds
      nothing there.
    - **A stale recovery record still resets the session at its code** once
      that session has a password. No rule can tell a stale record from a
      fresh one; the purge and the sweep remove them — which is why the 34 the
      dry run found matter.
    - **A restored session has no password and no recovery record.** By the
      rules only its creator can give it one again (measured) — the same
      account, or for an anonymous creator the same browser. The stock client
      does offer it: the "set or recover the password" panel on the admin join
      works without a super-admin key, and with no marker it takes the
      first-write branch (read from `joinSuperAdmin()`; the rule verdicts are
      measured, that UI path was not driven). It writes NO recovery record, so
      a session re-keyed that way has no recovery code. A facilitator who is
      not that account —
      another device, or someone who only knew the password — cannot, and
      needs the operator and the Admin SDK. The recovery code they wrote down
      works again only if its record is still in the database: the archive
      does not hold it, and the purge deletes it with the session.
      (This line used to say the old code "is dead in any case". Not so: a
      session restored while its record still stands gets its old code back as
      soon as it has a password.)
    `Verify:` `node --test tests/reset-needs-a-password.test.js`; and on the
    emulator, the three cases of `reset-needs-a-password.spec.js`
    (`PORT=8771 npm run test:e2e:rules -- reset-needs-a-password`). Those test
    the REPO. For the live system, on the first NON-SKIPPED Deploy run whose
    commit contains the merge (a skipped run has no log, and a run on an
    earlier commit prints the same string for the rules it shipped):
    `gh run view <deploy run> --log | grep -F 'released successfully'` — the
    only string that means the rules shipped (the step is `continue-on-error`,
    and `Database rules deployed` is echoed by every run, success or not).
    Until that has been seen, production still has the old rules and all of
    the BEFORE column.
    ⚠️ #443 had already removed one accidental mitigation of all this: a
    session purged BY MISTAKE and then restored used to come back beside its
    old recovery record, which blocked the stranger's write. (b) now blocks it
    on purpose.
  - **✅ CLOSED IN CODE BY #451 — THE RECOVERY CODE WAS READABLE BY EVERY SESSION
    MEMBER WHILE A RESET WAS IN PROGRESS (found by the independent review of
    #447). ⛔ LIVE ONLY ONCE BOTH HALVES HAVE SHIPPED — the rules AND the
    shell [rules released: ____ · shell: v___ ]. ⚠️ ONE RESIDUAL, DELIBERATE:
    a code that leaked before then stays valid while its session is open.**
    A reset is opened by writing a flag that carries the session's recovery
    code IN CLEAR — the rule compares it. The flag used to be
    `sessions/<code>/_superadminReset`. That node had no `.read` of its own,
    so it inherited the session's, which any member has, and membership is
    self-claimed (`members/<own uid>`). So anyone signed in who knew a session
    code joined, listened on that node, and was handed the code the next time
    a facilitator used "forgot password"; from then on, while the session was
    open, they could open a reset themselves, overwrite the hash and write
    their own proof — which is all the creator-or-proof predicates ask for.
    The record is write-once, so a code that has leaked cannot be replaced.
    **Measured on the emulator before the change, identically in both trees**
    (`tests-e2e/emulator/reset-flag-unreadable.spec.js`; its table carries the
    BEFORE column, from a run of the then-current client against #447's
    rules): the watcher's listener received the real recovery code from the
    REAL client's reset panel, and a flag in the old node naming a user
    opened the hash for that user. One more thing was measured by the
    throwaway probe that preceded the spec, the same day and under the same
    rules, and is not in that column: a user who had not even joined deleted
    the facilitator's flag, and the facilitator's hash write was then refused.
    (The spec now shows the reverse on the new node: a stranger can neither
    delete nor overwrite another user's flag.)
    **No predicate could fix it** — a read that cascades cannot be revoked at
    a deeper path, so nothing under `sessions/` would do. What changed:
    - **Rules.** The flag is `adminSecrets/<code>/reset/<uid>` (org:
      `adminSecrets/orgs/<slug>/<id>/reset/<uid>`) — a tree with no `.read`
      anywhere — and holds `{ requestedAt, code }` only: the facilitator's
      display name and the `uid` field are gone, the uid is the KEY. Every
      write to it, a delete included, must be by that uid, so nobody can
      remove or replace another user's flag. The four hash rules read
      `reset/<auth.uid>`: only the user who opened a reset can use it (the R3
      recovery-race binding, now structural rather than a field to compare).
      The old node accepts a delete and nothing else, and no rule reads it.
    - **Client.** Both call sites: `joinSuperAdmin()` in script.js and the
      change-password handler in the lazy script-admin.js. No UI change.
    - **Ops, for a flag that a failed removal left in the OLD node** (it holds
      a code): the backup strips it, the restore withholds it (an archive
      taken earlier may hold one for its 90 days), and the purge writes a null
      there for every session it keeps. BLIND, in an update of its own after
      the purge: the PURGE may read, per session, the identifiers and the two
      dates and nothing else (`tests/ops-transfer-notice.test.js`; the backup
      and the export are disclosed full copies, a different matter), so it
      does not look first — `tests/reset-flag-unreadable.test.js` RECORDS its
      reads and fails on a third. Its log line counts paths written, not
      leftovers found. A dry run writes nothing; a run the backup gate refuses
      clears nothing. The facilitator's own archive download
      (script-admin.js) strips it too — it stripped only the password marker.
      The backup, the restore and the purge take the node's name from
      `scripts/lib/reset-flag.js`, whose header also says WHEN ALL THIS CAN BE
      REMOVED: the purge's null and the backup's strip once a let-through
      purge run after the rules release has logged `cleared`; the restore's
      withholding 90 days after this change reached main, when the last
      archive taken before it has expired. A state to check, not a date to
      wait for.
    **⚠️ NOT CLOSED, by decision and not by oversight (user, 2026-10-08): no
    rotation.** A code somebody obtained before both halves were live resets
    that session for as long as it is open — a reset does not issue a new
    code, and the record is still write-once. Closing the session stops any
    NEW reset being opened (measured: refused); one opened in the seconds
    before the close keeps its 30 s, because the hash rules look at the flag
    and not at `closed` — as they always have. The exposure empties on
    the retention clock: it is over once every session that existed before the
    RULES were released has been purged — a state, not a date. (Not "before
    the deploy": a session created after the site is published and before the
    rules step succeeds can still have its code exposed by a browser on the
    old shell.)
    **⚠️ TWO HALVES. A BROWSER THAT HAS ONE OF THEM IS REFUSED RATHER THAN
    LEAKING — BUT ONLY THE RULES RELEASE ENDS NEW EXPOSURE**
    (the two mixed states measured as raw writes — cells 3 and 4 of the
    spec's table; the third bullet is `main` as it was):
    - *new rules, a browser still on the old shell* — it writes the code to
      the old node, is DENIED, and nothing is stored or delivered to a
      listener. The panel then says "That recovery code doesn't match this
      session", which is false and is the only message it has. **If a
      facilitator reports that a correct recovery code is refused just after
      this ships, have them reload twice before anything else** (runbook §10,
      rewritten in the same change — it still said a super-admin key was
      required and described an audit trail that never existed).
    - *new shell, old rules* (the gap between Hosting and the rules release,
      or a rules step that failed — it is `continue-on-error`): the old rules
      declare nothing at `adminSecrets/<code>/reset`, so the write is denied.
    - *old shell, old rules* — NOT refused. A browser still on its cached
      shell, in that same gap, completes its reset through the old node and
      hands the code to a listener exactly as before. The new shell stops
      nothing for such a browser, and every deploy passes through this state
      (Hosting first). "Either half alone refuses" was true per browser and
      false per deployment (found in review): do not date the exposure as
      ended from the Hosting deploy — only from `released successfully`.
    `Verify:` `node --test tests/reset-flag-unreadable.test.js`; on the
    emulator `PORT=8771 npm run test:e2e:rules -- reset-flag-unreadable` (four
    cases: both trees, the real client's reset panel, and the purge's update
    sent by the real Admin SDK). Those test the REPO. For the LIVE system,
    three separate things: **rules** — on the first non-skipped Deploy run
    whose commit contains the merge,
    `gh run view <deploy run> --log | grep -F 'released successfully'`;
    **client** — `curl -s https://canamed-69785.web.app/script.js | grep -c
    _superadminReset` prints **0** (`script.js` no longer names the old node —
    `lib.js` and `script-admin.js` still do, to strip it from archives, so do
    not extend the check to them; on 2026-10-08, before this shipped, it
    printed 4 — judge it by the
    number, `grep -c` exits 1 on a zero); **purge** — the first nightly run
    after the merge logs `Leftover reset flags: cleared <n> path(s)`
    (`gh run view <cleanup run> --log | grep -F 'Leftover reset flags'`).
- **Self-serve soft-launch gate `facilitatorGate` (Phase 4c, opt-in, INERT by
  default).** A top-level admin-only node (`.read:false`, `.write:false` — set
  only via the Console/admin-SDK) that can restrict who may create sessions.
  The gate guards **every first-write session-bootstrap field** — not just
  `created` (gating only `created` was bypassable: a user could bootstrap a
  session via the ownership path `creatorUid`, the password-proof path
  `adminPasswordHash` + the real `adminSecrets/<code>/hash`, OR the **recovery**
  path — seed a `recovery/…/<code>` code on a hashless session → `_superadminReset`
  → set the hash via the recovery branch — none of which need `created`). So the
  predicate `facilitatorGate/enforce != true || facilitatorGate/allow/<auth.uid>
  == true` now sits on the first-write of `created`, `creatorUid`,
  `adminPasswordHash` (initial-set), `adminSecrets` hash (initial-set), **and the
  `recovery/…/<sessionId>` code write** — in **both** the `sessions/$id` and
  `orgs/$slug/sessions/$id` trees (**10 rules**; 16 since 2026-10-08, when
  `controller`, `workshopLabel` and `sections` took the recovery record's rule —
  see "A session's configuration is its creator's to write" below). The recovery-code write is
  itself a bootstrap field (written once at creation, before any hash), so gating
  it closes the recovery-bootstrap bypass. The reset flag's write (now
  `adminSecrets/…/reset/<uid>`; it was `_superadminReset` under the session)
  and the hash rules' **recovery branch** stay deliberately ungated —
  they act on already-established sessions (whose recovery code was written by
  their allowlisted creator) and must keep working under enforcement.
  (Until #447 "already-established" was the INTENT and not what the rules
  enforced: the reset also ran on a session with no password and on a code with
  no session. It now requires the session to have a password — see the
  recovery bullet above.) **Default
  (node absent) → `enforce.val()` is null → creation unchanged** for every
  existing facilitator; nothing is gated until an operator flips it on. To
  soft-launch to a vetted allowlist: set `facilitatorGate/enforce = true` and
  `facilitatorGate/allow/<uid> = true` for each approved uid; to open back up,
  delete the node (or set `enforce=false`). This mirrors the App-Check
  Monitor→Enforce posture (reversible, opt-in). Client-side "not approved"
  messaging is a deferred follow-up (needs `script.js` + a PWA bump); until then
  a non-allowlisted create surfaces a generic permission-denied. Covered by
  `tests/rules.test.js` (structural: admin-only + opt-in shape on all 8
  establishment writes + recovery branch survives) and
  `tests-e2e/emulator/rules-smoke.spec.js` (functional: open by default,
  allowlisted uid creates, non-allowlisted uid denied on `created`/`creatorUid`/
  `adminPasswordHash`/`adminSecrets` hash/**recovery code** in **both** trees, and
  an established session's reset-flag→hash-overwrite recovery chain still
  succeeds under enforcement).
- **Shared-library moderation primitive (Phase 4d, rules — client wiring PENDING).**
  Three top-level nodes support reporting + takedown of `sharedScenarios` without
  hard-deleting: (1) `moderators/$uid` — admin-only allowlist (`.read:false`,
  `.write:false`; set via Console/admin-SDK; rules reference it via `root.child`).
  (2) `reports/scenarios/$shareId/$reporterUid` — write-OWN (`$reporterUid ==
  auth.uid`) + write-ONCE (`!data.exists()`) + must target an EXISTING scenario
  (`sharedScenarios/$shareId.exists()`, bounds the queue — no fabricated-id
  storage pollution) + `.read:false` + `$other:false` sentinel; moderators review
  reports out-of-band via the admin SDK. (3)
  `moderation/removed/$shareId` — a tombstone writable ONLY by a moderator
  (`moderators/<uid> == true`), `.read:auth!=null` so clients can filter. It lives
  OUTSIDE `sharedScenarios` on purpose, so a scenario owner re-publishing their
  scenario cannot clear a takedown. Tested: `tests/rules.test.js` (structural) +
  `tests-e2e/emulator/rules-smoke.spec.js` (functional: report write-own/once,
  peer/other-uid denied, unknown-key denied, non-moderator tombstone denied,
  moderator tombstone allowed). **✅ CLIENT WIRING DONE (2026-07-23, shell v95):**
  `listSharedScenarios()` reads `moderation/removed` alongside the list and drops
  tombstoned entries (degrades to "nothing removed" if that read fails), so a
  takedown actually removes a scenario from the picker; and a "Report this
  scenario" button (`#splash-report-scenario`) appears only when the selection is
  `__ref:shared:` — someone ELSE's scenario — confirms via `canamedConfirm`, then
  writes `reports/scenarios/<shareId>/<uid>` via `reportSharedScenario()`.
  Reporting needs auth (anonymous suffices); with none it says "sign in" instead
  of faking a Reported state — which is why the LOCAL e2e (no `auth` in LOCAL
  mode) asserts the guard, while the WRITE is covered by the emulator test.
  Coverage: `tests-e2e/moderation-ui.spec.js` on desktop + 3 mobile viewports.
  The DOMPurify half of Phase 4d was already DONE + audited clean (every authored
  string reaches the DOM via textContent/esc/DOMPurify — see the selfserve memory).
  ~~⚠️ This landed with the perf budget at 336.9 / 337 KB gz — the room-only CSS
  lazy-split now BLOCKS the next UI change.~~ **RESOLVED 2026-07-23:** that
  reclaim is DONE — 384 room-only rules (58.9 KB raw) moved into a lazily
  `<link>`ed `room.css` (`CanamedLoader.ensureRoomStyles()`, same pattern as
  admin.css/branched.css), taking the splash budget **337 → 325 KB gz**. The cap
  stayed 337 at the time, so that was ~12 KB of banked headroom, not a licence to
  grow. **⚠️ SUPERSEDED TWICE — since 2026-12-04 the cap is measured on the
  DEPLOY BUILD (comments removed), not on the source, and is 159;
  the figures in the rest of this paragraph are source sizes.** Before that
  the cap was 328 (`FIRST_PARTY_BYTES_LIMIT_KB`, `tests-e2e/perf.spec.js`):
  it rose 337 → 345 → 348 across the section-model
  work, FELL to 316 when #285 lazy-split the facilitator dashboard out of
  `script.js`, and rose 316 -> 320 on 2026-08-19 for the Module A triage slice
  — a bump taken AFTER lazy-splitting that feature (321.3 -> 316.5 KB gz), not
  instead of it; then 320 -> 324 (2026-09-03, withdrawal control) and 324 -> 327
  (2026-09-07, per-section rendering fix) — two consecutive bumps without a
  reclaim — then **the reclaim landed in the same PR (#396, 2026-09-08):**
  `downloadMyData()` moved into the lazy `data-rights.js` (−1.8 KB gz, 324.4 →
  322.6) and the cap came back to **326**, spending the reclaim on margin
  (~3.4 KB) rather than on a lower number; then 326 -> **328** (2026-12-04,
  consent record, owner's decision: a bump without a reclaim, the reclaim being
  comment stripping at deploy time); then 328 -> **159** the same day, when
  that reclaim was built and the measurement moved to the deploy build
  (326.05 KB as written, 155.55 KB as deployed). The measurement is CRLF-robust since
  2026-09-07, so a Windows checkout reads the CI figure. Each step is logged in
  that file's header. (This paragraph said
  348 until 2026-08-05 — exactly the drift it warns about, and in the more
  dangerous direction: a stale HIGH cap reads as headroom that does not exist.)
  Quote the CONSTANT, never this paragraph — a reviewer citing the stale 337
  raised a spurious budget-exceeded finding on PR #271 while the check was green.
  `Verify:` `grep FIRST_PARTY_BYTES_LIMIT_KB tests-e2e/perf.spec.js`. See the
  dated entry in `tests-e2e/perf.spec.js` for the triple guard used to make the
  split safe, and `tests-e2e/room-css-lazy.spec.js` for the contract that keeps
  room.css off the splash. **Note for CSS work:** room styles now live in
  `room.css`, so a unit test asserting a room rule must read style.css + room.css
  (that is why ~11 test files concatenate both).
- ~~`votes/ballots` is keyed by `stableId`, not `clientId`, so the clientMapping
  ownership guard (FINDING-01) does not cover it — needs a parallel stableId
  binding.~~ **Fixed:** added `stableIdMapping/$stableId → auth.uid` (write-once,
  mirrors `clientMapping`) under both `/sessions` and `/orgs`; the
  `votes/ballots/$clientId` write rule now requires ownership via either
  mapping (with a tolerant first-write branch). Client binds it in the join
  chain (`claimStableIdMapping`). Covered by `tests/rules.test.js` (structural)
  and `tests-e2e/emulator/rules-smoke.spec.js` (functional: peer overwrite
  denied, owner write + own-key first-write allowed).
- ~~Server-side admin-password verification (FINDING-07): `adminPasswordHash`
  is readable by any authenticated user (hash oracle).~~ **Fixed (free, no
  Blaze):** the real PBKDF2 hash now lives in the top-level `adminSecrets/<code>`
  tree, which has no `.read` rule (root is `.read:false`) so it is unreadable
  by every client — closing the offline oracle even for session members. Login
  verifies by a **proof-write**: the client writes its candidate hash to
  `adminSecrets/<code>/proof/<uid>` and the rule allows it only when the
  candidate equals the stored hash (compared server-side; hash never sent to a
  client). A non-secret random marker stays at `sessions/<code>/adminPasswordHash`
  so the existence-based admin-gated rules keep working. Active in `shared` mode
  for BOTH the default `sessions/` tree and org-scoped sessions
  (`adminSecrets/orgs/<slug>/<sessionId>`, added 2026-05-30); LOCAL keeps
  read-verify (no rules). See `verifyAdminPassword`,
  `useAdminSecrets`, the create/recovery flows, and `tests/rules.test.js` +
  `tests-e2e/emulator/rules-smoke.spec.js` (FINDING-07).
  - **The pre-adminSecrets fallback is still load-bearing. Do NOT remove it on a
    calendar date.** `verifyAdminPassword()` keeps a `legacyVerify()` path for
    "an older session that predates adminSecrets", and that legacy shape
    (`adminPasswordHash` present, `adminSecrets/<code>/hash` ABSENT) is exactly
    what made the null-equality admin-gate bypass exploitable (#297) — so a
    legacy session being reachable is what made that a real fix rather than
    defensive tidying.
    adminSecrets shipped **2026-05-24** (`ee9fc22`), so no session created after
    that can be legacy. But the retention arithmetic is NOT simply
    creation + 90 days, and a first pass at this got it wrong by 30 days.
    `scripts/cleanup-stale-sessions.js` branches on `closed/at` FIRST:
      - closed  → purge at `closed/at + CLEANUP_RETENTION_CLOSED_DAYS` (30)
      - else    → purge at `created/at + CLEANUP_RETENTION_OPEN_DAYS` (90)
    **Closing a session RESTARTS the clock.** A legacy session that stays open
    is gone by 2026-08-22, but one CLOSED just before that survives another 30
    days — a worst case of **2026-09-21**. And that still assumes the daily
    cleanup ran; it is a `continue-on-error`-style best effort, not a guarantee.
    `Verify:` recompute from `ee9fc22`'s date and BOTH retention constants, and
    read the branch order in `cleanup-stale-sessions.js` — the closed branch
    ignores `created/at` entirely. Do NOT query production data for this.
    **Removal condition — a state, not a date.** Remove `legacyVerify()` and its
    create/recovery branches only once it is established that no session exists
    with `adminPasswordHash` set and `adminSecrets/<code>/hash` absent (an
    operator-side check, e.g. during a scheduled cleanup run). 2026-09-21 is the
    earliest that is *possible*, not the day it becomes true. Removing it while
    one such session lives locks a real facilitator out of it.
- ~~`pool/$clientId/room` is intentionally writable by any authenticated user
  (admin room-assignment + self-assign); residual room-griefing is accepted
  until a cryptographic admin identity exists.~~ **CLOSED — Phase 4a (2026-07-22).**
  `pool/$clientId/room` is now restricted to SELF-assign (the client owns its
  `clientMapping`) OR ADMIN-assign (creator `creatorUid == auth.uid` or a fresh
  password-proof at `adminSecrets/<code>/proof/<uid>`), in both the `sessions/`
  and `orgs/` trees. Same Phase-4a pass bound 19 other admin-write nodes
  (`started`, `roomCount`, `summary`, `mail`, `score/manual`, `_adminPresence`,
  the three links, org `audit`) to that same identity predicate. Validated by
  `tests-e2e/emulator/rules-smoke.spec.js` ("admin-write nodes + pool/room are
  creator/proof-bound (Phase 4a)") + structural asserts in
  `tests/round3-clientmapping.test.js`.
  - **`rooms/$roomId/stage` + `stageAt` — now ALSO identity-bound** (completed in
    the same PR #223). `setRoomStage` was changed from an RTDB `.transaction()`
    to a read-then-`set()`: a transaction does a client-side rule pre-check
    against the local cache, and the identity predicate references the unreadable
    `adminSecrets/proof` node, so a transaction-based advance was rejected
    client-side; a `.set()` is server-evaluated (full data). PWA shell bumped
    v93→v94; LOCAL-e2e `advance-and-close.spec.js` confirms Advance still
    propagates. The from-guard survives as a best-effort read-then-set check.
  - **Stale-proof hardening (PR #223 review):** all admin predicates check
    `adminSecrets/<code>/proof/<uid>.val() == …/hash.val()` (proof equals the
    CURRENT hash), not `.exists()` — so a proof written against an old password
    auto-invalidates when a password reset rotates the hash. Fixed on the
    `closed` rule too (it previously used `.exists()`).
- Module A `scoring/awarded/<famId>` is client-writable (write-once, bounded
  points, requires uidMembers membership). A teammate with dev tools can
  still pre-award their own room — accepted because this is collaborative
  pedagogy, not assessment. The 2026-05-28 review noted that the per-room
  `uidMembers` gate closes the cross-room griefing path that existed when
  the chat first landed; only same-room self-awarding remains. Server-side
  scoring would require returning `awards: [...]` from `hfPatient` and
  writing them via admin SDK — deferred. **Revisit when:** Module A scoring
  ever becomes graded / assessment (stakes appear) — then move scoring
  server-side. Until then accepted: Module A is formative, so the incentive
  to self-award is near-zero.

### A session's configuration is its creator's to write (2026-10-08) — fixed in the rules; confirm the deploy before calling it live

Eight nodes under `sessions/$sessionId` (and the org mirror) are written once,
when a session is created: `controller`, `workshopLabel`, `scenarioId`,
`sections`, `sectionBodies/$slot`, `modules`, `scenarioCustomJson`,
`scenarioRef`. The rule on each was `auth != null && !data.exists()` — once, by
ANYONE signed in, at any time. Whatever the creator left unset belonged to the
first visitor who knew the code, and write-once then stopped the creator from
undoing it.

- **What the create form leaves unset** (run, not read): it always writes
  `controller` and `sections`, and `workshopLabel` only when one is typed. So
  on a session created by the current form `scenarioId`, `modules`,
  `scenarioCustomJson` and `scenarioRef` were open, and the label when blank.
  A session created by a shell from before 2026-09-03 has no `controller`; one
  from before the section picker (end of July 2026) has no `sections`.
- **What a stranger's write did — measured on the emulator on 2026-10-08**,
  real create form, a second browser CONTEXT that knew only the code, a
  participant already in the room at the PBL stage. (The probes are not in the
  repository; the committed spec holds the denials.)

  | written by the stranger | participant who reloads, or joins after |
  | --- | --- |
  | `modules` | nothing — the section pick takes precedence |
  | `scenarioId` (another built-in) | nothing visible; the other case's cast is ambient until a section is on screen |
  | `scenarioCustomJson` with `format:"branched"` | the PBL stage loses its left column, vignette and patient chat |
  | `scenarioCustomJson` with a malformed `case` | page error; left on Welcome while the room is on stage 1 |
  | `scenarioRef` to a scenario the stranger shared | as `scenarioCustomJson` — and the stranger can keep editing it |
  | `controller`, session with none | join screen: "‹string›, the data controller for this session, collects…" |
  | `sections` + `sectionBodies/1`, session with no pick | join screen announces the stranger's section; the stage flow becomes that one section |

  A participant who did NOT reload saw nothing in any of them: the
  configuration is read once, at load. And AT THE PBL STAGE of a session that
  has a pick, the model's persona stayed the section's own — the stranger's
  `characters` were not in the prompt (the request was captured). That was not
  measured at Welcome or Wrap-up, where the ambient cast is what the chat
  holds (the hazard recorded under "Scenario characters").
- **The rules now — two of them, both trees.** All eight: once, and only while
  the session has no password.
  - `controller`, `workshopLabel`, `sections` — **the recovery record's rule,
    word for word**: `!adminPasswordHash.exists() && (!creatorUid.exists() ||
    creatorUid == auth.uid) && <creation gate>`. The creator; or, while the
    session has no creator yet, whoever may create one.
  - `scenarioId`, `modules`, `scenarioCustomJson`, `scenarioRef`,
    `sectionBodies/$slot` — `creatorUid == auth.uid &&
    !adminPasswordHash.exists()`. The creator and nobody else.
- ⚠️ **Why two, and why script.js was NOT changed.** `createSession()` issues
  `created`, `recovery`, `creatorUid` and the form's configuration in ONE
  `Promise.all`. A rule requiring the claim to have LANDED first holds only if
  the database applies one client's writes in the order it issued them. That
  is almost certainly so, and the emulator bears it out — but it cannot be
  shown on production before the rules are live, they deploy at once, and a
  wrong guess is every facilitator unable to create a session (the #438
  lesson: list what a REFUSAL does). So the three fields that ride the batch
  do not depend on it. The other five can be creator-only with no such bet:
  the only caller passes null for four of them, and the authored bodies are
  chained after the batch has been acknowledged.
  `tests/session-config-creator-bound.test.js` pins both facts. **Bring a
  scenario back into the create batch and that test fails** — give the field
  the in-batch rule, or chain it; do not delete the assertion.
- **What a session with NO creator gets — decided, not left over.** No creator
  and no password is a code nobody has claimed: the three in-batch fields are
  the first writer's (that is what creating a session is, and the creation
  gate applies), the five others are refused to everybody until somebody holds
  the claim. No creator but a password — the shape from before `creatorUid`
  (2026-05-27) — is closed to everyone while the password marker stands. (A
  holder of that session's recovery code could remove the marker through the
  reset branch, and the code would then be anyone's to claim. Read from the
  rules; no such session should have outlived the 90-day purge.)
- **No password-proof branch, unlike the Phase 4a nodes.** Those are written
  while a session runs; these are written before it has a password, when no
  proof can exist. Nothing in the product writes them later, and
  `ARCHITECTURE/data-model.md` describes them as "not changeable by admin
  mid-session". One exception, and it is the creator's: whoever holds the
  recovery code can remove the password marker through the reset branch
  (`.validate` does not run on a delete), which reopens the window for the
  creator alone. Read from the rules, not run.
- **Why nothing caught it.** Three unit tests compared the rule with the exact
  string `auth != null && !data.exists()` — green on the defect, red on the
  fix. And every hardening pass since Phase 4a worked from a list of nodes
  somebody had thought of; "write-once" read as "safe". The unit test now
  DERIVES the list: it parses each `.write` (and the `.validate` beside it)
  into its `&&` / `||` structure and asks whether there is a way through that
  never mentions `auth.uid`. **16 writes per tree have one** (23 until
  2026-10-14, when the seven room writes were given a writer — next section),
  each listed in that file's `OPEN` map with its reason:
  - 5 that are creating a session (`created`, `adminPasswordHash`'s first
    write, and the three in-batch fields);
  - 10 that are open for a client id nobody has claimed yet (`pool`, `poll`,
    `presence`, `typing`, `ballots`, `observers`, `roleChoices`, `tests` ×2,
    `survey`) — the tolerant first-write branch. ⚠️ **What is on record as
    accepted is narrower than what the rules allow** (found in the review of
    this change). "Accepted by design" and DPA R3 describe a brief window
    before the join chain commits the mapping. But an id the writer INVENTS
    is never claimed, so these stay open for as long as the session does, to
    anyone signed in who has the code — and the eight under `rooms/` name no
    room, so in any room: a pool entry with a consent record, a ballot the
    client counts, `tests` and `survey` rows the research export reads. Read
    from the rules, not run. Nobody has decided to accept THAT; DPA G14
    item 5 puts the question to the controller;
  - `_superadminReset`, which accepts a DELETE from anyone signed in and
    nothing else. Harmless since the reset flag moved (#451): no rule reads
    this node any more and no client writes it, so all there is to delete is
    a leftover from before the move. Until that change's rules are released,
    a delete there still cancels a reset in progress.

  It answers "does every way through name the writer", not "is the tie
  enough": a first version matched ties by regex and counted the ten
  client-id nodes as bound (found in review).
- **Found by that derivation, and closed by a separate change (2026-10-14):**
  seven room writes named nobody at all — `teamName`, `roleplayRound`,
  `callForHelp`, `sections/$slot/revealed/$itemId`, `moduleA/revealed/$itemId`,
  `events/$pushId` and `answerReplies/…`. What a visitor's write to each did,
  the rule they now carry and what it does not do are the next section. (This
  bullet used to say the `roomOf` gate their neighbours have was the fix. It
  was not: the facilitator writes six of them with no claim on the room.)
- ⚠️ **What the fix does not do.**
  (a) It does not repair a session that already carries a stranger's value,
  and nothing can tell one from the creator's — these nodes record no author.
  Production was not queried. The purge bounds it: 30 days after closing, 90
  after creation.
  (b) **Seeding an unclaimed code is narrowed, not closed.** On a code with no
  creator and no password, a visitor can still write `controller`,
  `workshopLabel` or `sections`. A facilitator whose creation then draws that
  code is refused at their own write of the same field and sees "Could not
  create the session"; a field their client does NOT write — a blank label,
  or the controller from a shell older than 2026-09-03 — would be carried
  into the session. The odds are the number of seeded codes over 31^6
  (887,503,681), and the nightly purge removes a session with no dates. The
  five content fields cannot be seeded at all.
  (c) A session restored by `restore-sessions.js` comes back with its
  `creatorUid` and without its password, so its original creator can write
  its unset configuration again until it is re-keyed. Nobody else can.
  (d) The session body goes to the nightly backup whole, and the research
  export passes all eight through as written — except `ownerUid` inside
  `scenarioRef`, which the transform removes from version 2 (run on the
  transform, not on the job) — so a value written before the fix travels
  with its session.
- **Four older emulator tests wrote `modules` / `sections` / `sectionBodies`
  on a code nobody had claimed.** They now claim it first. A rules test that
  seeds a session by hand must write `creatorUid` before the five creator-only
  nodes, and every one of the eight before the password.

`Verify:` `node --test tests/session-config-creator-bound.test.js`, and on the
emulator `PORT=8791 npm run test:e2e:rules -- session-config-creator-bound`.
Those test the REPOSITORY. For the live rules: the deploy step is best-effort,
so read its log — `gh run view <deploy run> --log | grep -F 'released
successfully'` — and do not take a green Deploy as proof.

### A room's seven open writes are the room's and the facilitator's (measured 2026-10-08, fixed 2026-10-14) — in the rules; confirm the deploy before calling it live

Seven writes under `rooms/$roomId` (and the org mirror) named nobody:
`teamName`, `roleplayRound`, `callForHelp`,
`sections/$slot/revealed/$itemId`, `moduleA/revealed/$itemId`,
`events/$pushId`, `answerReplies/$entryId/$replyId`. Each `.write` was
`auth != null && !closed` (plus append-only on `events`, plus the
one-call-at-a-time clause on `callForHelp`). Sign-in is automatic and
anonymous, so the writer could be anyone who knew a session code — joined or
not. Found by the derivation in `tests/session-config-creator-bound.test.js`
(#452), which listed them as open and left them open.

- **What a stranger's write did — measured on the emulator on 2026-10-08.**
  The real client in every seat; the stranger a further browser CONTEXT that
  never entered the code (no `members` entry, no client id, no `roomOf`,
  before or after). The probes are not in the repository; the committed spec
  holds the denials.

  | written by the stranger | what followed |
  | --- | --- |
  | `revealed` — the MRI | a participant's OWN client wrote the 12-point penalty within a tenth of a second (and 4 points for a first test). The stranger then deleted the reveal: the penalty stayed, and no member can remove one. The default case has 16 such items |
  | `callForHelp` | on the dashboard, with the stranger's 200 characters and a badge in the tab title. The thirty-second limit did not apply (delete, then call again). **A real call from the room was cancelled**: the dashboard went from calling to nothing, the room's button back to "Call a facilitator" |
  | `roleplayRound` | every participant's client rotated its own role (physician → patient), showed "You've swapped seats", and rewrote its own `roleChoices`; set back to 1 and raised again, it rotated again |
  | `answerReplies` | a reply forged under a participant's name; a real one rewritten; a real one deleted; a 200,000-character `cid` accepted |
  | `teamName` | on the room's score chip and team-name field, and on the dashboard row |
  | `events` | displayed nowhere; an entry signed as the facilitator stays with the session. Append-only held: it could not be rewritten or removed |
  | `moduleA/revealed` | the dashboard's "findings 0/31" became 1/31 for a room that had found nothing. Participants saw nothing. No client writes this address any more; the dashboard and the exports read it for a room with no slot state |

  All seven go to the nightly backup with the session, and the pseudonymised
  export keeps them: a `by` is replaced by the pseudonym of whichever
  participant the string NAMES, so a forged entry is attributed to that
  participant; `text`, `msg`, `payload` and the team name pass as written
  (read from `scripts/lib/pseudonymise.js`; not run).
- **The rule now — one clause appended to each of the seven, both trees.**
  Six of them: `&& (roomOf/<auth.uid>/room == $roomId || (<the Phase 4a
  facilitator predicate>))`. **`callForHelp` asks for less:**
  `&& (roomOf/<auth.uid>.exists() || (<the same predicate>))` — a claim on
  ANY room of the session. Nothing each rule had was taken away. `script.js`
  was not changed.
  ⚠️ **Why the call for help is different — a decision, taken on 2026-10-14
  after the merge gate's review blocked the first version** (relayed to the
  session that wrote this by the coordinating session, as Basile's). With a
  claim on THIS room required, a participant the product had put in another
  room (Leave, then join again — below) lost the one control that still
  worked for them: a regression against the rules as they were. **The price,
  accepted and pinned on the emulator: somebody who has JOINED the session can
  raise or cancel a call in another room.** A visitor who has joined nothing
  still cannot. Do not "tidy" `callForHelp` back to the room claim without
  reading the last test of the spec.
- ⚠️ **Why not "the room condition their neighbours have".** That was the
  likely fix, and it would have broken the facilitator. Run before the rule
  was written:
  - `events` — every stage change from the dashboard logs one in the room it
    moves (`setRoomStage()` → `logEvent()`), by a facilitator with no claim;
  - `callForHelp` — "Resolve call" inside a room is a delete;
  - `teamName`, `answerReplies`, `revealed`, `roleplayRound` — a facilitator
    who opens a room gets "the exact student view", and none of those
    controls checks `isRoomAdmin`. All four landed for the creator; the three
    that were tried (not the round) landed for a co-facilitator.

  And a facilitator DOES hold a claim — on the FIRST room it opens
  (`startRoom()` claims for whoever enters; the claim rule's own facilitator
  branch lets it through), and never another. So the room condition alone
  would have meant: works in the first room visited, refused in every other
  — and of these controls only Save name reports a failed write (see the
  refusal table below; the handlers are the same for a facilitator).
  `tests/room-writes-room-bound.test.js` pins each of those client facts. **Add
  an `isRoomAdmin` guard to one of the four and its rule may lose the second
  half; narrow the rule first and that test says what breaks.**
- **`reveal()` is a transaction, and it commits under this rule — measured.**
  This file records two rules that could not be written by transaction once
  they read a node the client does not hold (#223 on `stage`; the room
  claim). The rule on `revealed` now reads the room claim, or a proof no
  client can read at all. On the emulator, through the real client: a
  participant's click committed, and so did a co-facilitator's whose ONLY
  title in that room was the proof (it had opened the other room first).
  Scope of that statement: this node, compat SDK 12.17.1, the emulator. The
  two older cases were not re-run.
- **What a REFUSAL does.** The only participant refused is one who is in a
  room view with no claim on that room — the claim failed, or the pool and
  the claim disagree. They are already refused answers, hypotheses, votes and
  the chat. When the claim WRITE fails they are told "We could not confirm
  your place in this room"; when a claim exists and names another room,
  nothing is attempted and nothing is said.
  ⚠️ **There is a way into that state through the product — found by the
  independent review, then measured (twice out of two).** Press Leave, join
  again in the same browser: `leaveAndReload()` keeps the anonymous account,
  and its write-once claim with it, while the room is chosen afresh by
  `bestRoomFor()` — on a tie, the first by name. A participant who left
  "Room 2" came back in "Room 1" holding a claim on "Room 2". There, BEFORE
  this change: the answer was refused, the box kept its text, and a toast
  said "+3 — First answer written"; the call for help and the reveal landed.
  AFTER, in the first version of this change: those two were refused as
  well — the review's blocking finding. AFTER, as merged: the reveal is
  refused (with the team name, the replies and the round); **the call for
  help lands**, because it asks for a claim on any room (run: the spec's last
  test, which drove Leave, the rejoin and the button — and, since the
  placement was repaired, reaches the same state through the claim rule's
  facilitator branch) — though the `help` entry the
  button also writes to that room's event log is refused, since `events`
  still asks for a claim on the room itself (read from `initCallProf()` and
  the rule; not run). The repair of the placement
  itself is in the client and came after this change: see "One room per
  participant" below. A browser still on an older shell keeps the old
  placement until it updates, which is one reason the any-room call stays.
  The six controls, measured by removing a participant's claim (owner bypass)
  and using them:

  | control | what the participant is left with |
  | --- | --- |
  | a workup button | the answer in a toast (it fires before the write); no finding logged; a console error |
  | Save name | "Could not save the team name — check your connection and try again." |
  | Call a facilitator | the button says "called", then goes back; no message |
  | the "ready to move on" call | **"Facilitator called ✓" — and nothing was written.** That toast does not wait for the write |
  | agree / disagree | the reply appears and vanishes; no message |
  | Swap roles | refused, and that participant's client rotates its OWN role twice (once optimistically, once in the catch path) while the room stays where it was |

  None of this is new code: it is what each control does on ANY failed write,
  a dropped connection included. The two call rows now apply only to a
  participant with NO claim in the session at all (the claim write failed);
  one whose claim names another room keeps the button. ⚠️ So "no participant
  loses the call for help" is NOT what this change can say: one with no claim
  at all is still refused it, where on the rules as they were the call
  landed. No route through the product into that state has been shown — the
  one that was shown, Leave-and-rejoin, leaves a claim — and the client tells
  that participant their place could not be confirmed. If a route is found,
  it is a regression of the kind the review blocked. Not changed here — it
  is a client change (shell bump, and the eager budget has under 1 KB).
- ⚠️ **What it does not do.**
  (a) **It is not a boundary against somebody who has the code.** Joining is
  three writes (`clientMapping`, `pool`, `roomOf`) and asks for nothing else.
  Measured: refused before; allowed in the room joined; refused in the other;
  and present in the facilitator's waiting list. Everything in the first table
  can still be done by such a person — in ONE room, as a participant who is
  on the facilitator's list WHEN THEY JOIN; and, having joined, they can raise
  or cancel a call for help in ANY room (the decision above). "Listed" does
  not last: the claim needs a pool entry only at the moment it is written, the
  entry's owner may then delete it (`leaveAndReload()` does), and the
  write-once claim remains — an account no longer on the dashboard's list,
  still holding everything above. Read from the two rules, not run; the
  claim itself still records the account and the client id, and the
  facilitator can read it. The spec has a test whose only purpose is to
  record the first half of this.
  (b) **No ownership inside a room.** A roommate can still rewrite or delete
  another's reply (the G9 emulator case now records that instead of the
  missing gate), take back a reveal, cancel a call, rename the team.
  (c) **Four of the seven are not sealed.** `teamName` must be a string and
  `roleplayRound` a number, so neither can carry anything else, and
  `callForHelp` is sealed since 2026-10-15 (`by`, `at`, `ack`, `msg`; next
  item); the other four have no `$other`, so extra children are accepted,
  and `answerReplies`' `cid` has no length bound. The tracked `$other` item,
  in both trees at once. (This said "no `$other` on any of the seven" until
  the review counted, then "five" until `callForHelp` was sealed.)
  (d) It does not repair a session that already carries a stranger's value,
  and nothing tells one from the room's — `by` is free text. Production was
  not queried. The purge bounds it: 30 days after closing, 90 after creation.
  (e) The ten writes open for an unclaimed client id are untouched.
- ⚠️ **Four older defects met on the way — measured the same day, NOT fixed
  here.** Each is a change of its own (each has had one since — see each). The fourth is the Leave-and-rejoin
  misplacement above: it left a participant in a room where none of their
  work was saved, whatever this change did — fixed in the client since
  ("One room per participant" below). **The first two are fixed by the
  follow-up change (2026-10-14, `tests/call-for-help-ack.test.js`) — in the
  repository; the acknowledgement works in production only once a deploy has
  released the rules (`released successfully` in the Deploy log), the removal
  once the shell carrying it is live.**
  1. **The facilitator's acknowledgement of a call was refused** — since the
     first commit (2026-05-18). `openRoomAsAdmin()` re-sends the call with
     `ack: true` and its original `at`; the one-call-at-a-time clause refused
     it (`at` had not moved by thirty seconds), whole or as the `ack` child,
     for the creator and a co-facilitator alike; past a minute — the usual
     case — the validator refused its date too. The room never saw
     "A facilitator is coming ✓". **Fixed in the RULES only**, both trees: the
     clause has a fifth way through, the facilitator's (the Phase 4a
     predicate) writing `ack == true` onto the call that stands with `at` and
     `by` unchanged and `msg` unchanged or gone; the validator takes an older
     date on any ACKNOWLEDGED record that keeps `at`, `by` and `msg` (or
     drops `msg`) — that shape, not that writer. Both edits
     only ADD a way through, and the
     rule accepts the payload the deployed client already sends, so no
     browser needs a new shell for it. **New to students:** the acknowledged
     state, and "tap to call again" from it. Still open, pinned as such: a
     participant can make a call read as acknowledged by re-dating it after
     thirty seconds — and, under the any-room claim, so can one of another
     room, who can also cancel it. **Closed since (2026-10-15), in the
     rules:** the fix first left the acknowledged record open — past the
     minute, a claim holder could rewrite its `msg` and keep the date, and
     add children of any name and size, and the participant's data download
     copies the whole record into `helpCallsByMe`. The validator's exception
     now asks for `msg` unchanged or gone, and the record is sealed (`by`,
     `at`, `ack`, `msg`; `$other` false). Live only once a deploy has
     released the rules (`released successfully`). `Verify:` `node --test
     tests/call-for-help-ack.test.js`; on the emulator `PORT=8791 npm run
     test:e2e:rules -- call-for-help-ack` (section 1b fails on the rules
     before the seal, in both trees).
  2. **"Reset this room's case" deleted nothing** — since the first commit. A
     facilitator-only `remove()` of the whole `revealed` list, which no rule
     grants; silent. **REMOVED, by decision (2026-10-14), not repaired:** a
     reset of the findings alone would leave the score, penalties, rule-outs
     and chat awards they caused, a full reset is a feature of its own, and
     either deletes a room's research record mid-session. No `.write` was
     added at the list. Its two strings went from i18n.js and fr/ja
     (`LOCALE_VERSION` bumped). `Verify:` `node --test
     tests/call-for-help-ack.test.js`; on the emulator `PORT=8791 npm run
     test:e2e:rules -- call-for-help-ack` (three tests; the product test waits
     out the minute, so it takes about two).
  3. ~~**A dashboard stops updating once its facilitator has opened a room and
     come back.**~~ **✅ FIXED IN CODE 2026-10-14** — it reaches a browser
     when that browser loads the shell carrying it (the version is assigned
     at merge: read `SHELL_VERSION` in `sw.js`). `teardownRoom()` called
     `refLeaderboard.off()`, and that ref is the SAME location as the
     dashboard's `refRooms` — `off()` with no arguments drops every listener
     there, whichever Reference attached it. Measured: after one visit the
     database held a second finding and a new call for help, and the dashboard
     showed neither; the facilitator's own Advance moved the database and not
     the row. A room switch from the sidebar froze the sidebar the same way.
     Both lines were in this repository's first commit (2026-05-18), and
     nothing ever re-subscribed. `teardownRoom()` now detaches the
     leaderboard's own callback (`off("value", onLeaderboard)`).
     **Why the LOCAL suite never saw it:** LocalDB's `off()` removed only the
     callbacks attached through the Reference it was called on, so in LOCAL
     mode the dashboard's listener survived — a LOCAL spec of this exact flow
     was green on the defect. LocalDB's `off()` now acts on the location as
     Firebase's does (`tests/localdb-off-location.test.js`); with it, the
     LOCAL spec fails on the old `script.js`. A test double that is MORE
     FORGIVING than the SDK hides this whole class of bug from every LOCAL
     spec on every device.
     The "read the dashboard BEFORE the facilitator opens a room" ordering in
     emulator specs is no longer needed.
     `Verify:` `PORT=8791 npm run test:e2e:rules -- dashboard-after-room-visit`
     and `PORT=8771 npx playwright test tests-e2e/dashboard-after-room-visit.spec.js`
     (on the device projects; the WebKit ones with `--workers=1`).
     ⚠️ The emulator twin is `…-sdk.spec.js` ON PURPOSE: the mobile projects'
     `testMatch` in `playwright.config.js` matches a basename in ANY
     directory, so an emulator spec sharing a LOCAL spec's name would run in
     LOCAL mode there.
- **A call pressed before the room claim landed was refused** (found
  2026-10-14, a consequence of this change). `startRoom()` issues the claim
  as the room appears — a read, then a write — and "Call a facilitator" is
  live before the write reaches the server; pressed in that moment, the call
  and its `help` event were refused and the button went back, silently.
  **Fixed in the client:** the button's participant writes (call, re-call,
  cancel, the advance CTAs' call, the `help` event) wait for
  `roomClaimSettled`, which `startRoom()` settles on every outcome of the
  claim and after 10 s regardless. Reproduced, not inferred: the emulator
  spec holds the claim's WebSocket frame in transit (`page.routeWebSocket`)
  and asserts the hold happened; red before the fix, green after.
  **A workup reveal and the team name raced it the same way** — measured the
  same way, red before (a reveal wrote nothing after its toast had shown the
  answer; "Save name" said "Could not save the team name"). `reveal()` (which
  the LLM chat's unlocks also call) and the team-name save now wait too;
  "Save name" shows "Saving…" while it waits. **Waiting moves WHEN a write
  happens, so it must not move WHERE** (found by #464's review, then red on
  the emulator): `refRevealed` follows the stage, and a reveal clicked in
  section 1 landed in section 2's list when the room moved on during the
  wait. The reveal now captures its list and room at the click and drops the
  write after a move to another room; the team name drops it too. Any new
  `_afterClaim` caller must capture its target before waiting.
  ⚠️ **Not fixed:** the other room writes a participant can make in that
  first moment — a reply to an answer, the roleplay round — need a claim on
  the room too and presumably race it the same way. Not measured.
  `Verify:` `node --test tests/call-before-claim.test.js`; `PORT=8791 npm run
  test:e2e:rules -- call-before-claim` (three tests: call, reveal, team name).
- **Why nothing caught it.** As in #452: every hardening pass worked from a
  list somebody had thought of. Two tests pinned the open shape —
  `tests/rules.test.js` required the `events` rule NOT to contain
  `adminPasswordHash`, and the G9 emulator case asserted that a peer who had
  joined nothing COULD write a reply (it said so, and said to update it). The
  `OPEN` map in `tests/session-config-creator-bound.test.js` is down from 23
  writes per tree to 16.
- **The room subtree is now held to parity as a whole.**
  `tests/rule-tree-parity.test.js` used to re-prefix three nodes. A session
  has two addresses — its subtree and its `adminSecrets` branch — and with
  both mapped EVERY room-level node is a pure re-prefix of its original. That
  is asserted, with a check that no org rule reads the default tree's secret.

`Verify:` `node --test tests/room-writes-room-bound.test.js
tests/rule-tree-parity.test.js tests/session-config-creator-bound.test.js`,
and on the emulator `PORT=8791 npm run test:e2e:rules -- room-writes-room-bound`
(five tests. Run against the rules as they were, the first four fail at
their first denial; run against the first version of this change, the fifth
fails where the misplaced participant's call must land). Those test the
REPOSITORY. For the live rules: the deploy step is
best-effort, so read its log — `gh run view <deploy run> --log | grep -F
'released successfully'` — and do not take a green Deploy as proof.

### 2026-05-30 multi-agent security review — outcomes

**Fixed (committed + tested):**
- **Pseudonymisation leaks (P0)** — the research export left real names in the
  "pseudonymised" file (free-text LLM chat, facilitator `by` fields, duplicate
  display names) + an unscrubbed `university` quasi-identifier. Rewritten as
  the pure, unit-tested `scripts/lib/pseudonymise.js` (drops chat + facilitator
  transient fields, redacts unknown names, collision-safe, buckets university).
  Also `cleanup-stale-sessions.js` redacts `e.message` in `CLEANUP_QUIET` mode.
  - ⚠️ **"Closed" was wrong: the export still carried REAL NAMES, account uids
    and (where a session had any) e-mail addresses — ✅ fixed in the transform
    2026-10-08 (version 2); ⛔ the files already written are NOT changed; and
    two things it still exports are decisions nobody has taken.** Found by
    RUNNING the transform and then the real export job — nothing had ever read
    the file the job writes.
    - **(a) Names, inside a string — the big one, and the 2026-05-30 review
      missed it.** `logEvent()` writes a room event as
      `{kind, by, at, payload: JSON.stringify({by: myName, university, len…})}`
      for every answer, edit, deletion and hypothesis, and for a manual score
      with the FACILITATOR's name. The walker rewrote the `by` beside it and
      never opened the string: `"by":"Student-A"` next to
      `"payload":"{\"by\":\"Ann Dupont\",…}"`. Every contributor's real name
      and university, **decliners included**, in every export since the first.
    - **(b) Auth uids outside the two mapping tables:** `creatorUid` (the
      facilitator), `scenarioRef.ownerUid` (the scenario's author; few sessions
      — the client stopped writing `scenarioRef` on 2026-07-31) and the key of
      every `roomOf/<uid>` entry (a participant's, with their clientId inside:
      the join `clientMapping` was dropped to withhold, the other way round).
      `roomOf` entered the rules 2026-08-03 (#268), after `UID_KEYED` was
      written; the erasure planner listed it (`BY_UID`), the pseudonymiser
      did not.
    - **(c) A node the rules no longer declare:** `sessions/<code>/mail/<id>`
      `{to, subject, text}`, the queue of the mail function removed
      2026-09-24. A rule being deleted does not delete what it guarded.
    - **Fix (`TRANSFORM_VERSION = 2`):** a `payload` is parsed, scrubbed by the
      same walk, re-serialised — and REMOVED if it is not what a client
      writes: over 500 chars (the client's own cut), not JSON, or JSON that is
      not an object (an array is not one). ⚠️ The first version parsed any
      length and let `walk()` throw: `events/$pushId` validates its own
      `payload` to 500 chars and nothing else, so a visitor with the code
      could write `z: { payload: "[[[[…" }` nested thousands deep, and the
      RangeError stopped the export of EVERY session, nightly (found in
      review 2026-10-14, run, fixed before it shipped). **Opening a string
      gives a walker depth the database never could (RTDB stops at 32
      levels): bound it, and never let it throw past the session.**
      ONLY `payload` is opened: `scenarioCustomJson` / `sectionBodies` are JSON
      strings too and their `name` keys are the case's characters.
      `creatorUid`, `ownerUid`, `roomOf` dropped; `mail` dropped at the ROOT
      only (a content id may be called "mail"). `roomOf` is dropped, NOT
      rekeyed like `members`: two students on one browser are two pool rows
      under ONE uid, `roomOf` is written once per uid, and rekeying put one
      student's pseudonym on the other's row — the first version of this fix
      did exactly that. `pool/<cid>/room` already says who was in which room.
      The walk now also continues beneath a rekeyed `members`.
    - **The file says which transform wrote it** (`transformVersion`; absent =
      version 1). **Never date this boundary by the calendar:** the job runs
      nightly on whatever `main` holds, so the day a fix is written, the day
      it merges and the day a file is first written by it are three days. The
      first draft of the note said "exports written before 2026-10-08" while
      the PR was still open at that day's run time.
    - **Why no test caught any of it, and what the new ones cannot see.**
      (1) Nothing RAN the job: `tests/pseudonymise-export-run.test.js` now
      does, against the in-memory database, and reads the file. (2) Every
      fixture filled `payload` with nothing or with a marker. **Fill a field
      with what the CLIENT writes there** — my own "run every field" pass put
      an opaque marker in `payload`, filed it under free text and reported the
      job clean; an independent reviewer reading `script.js` found the names.
      (3) `tests/pseudonymise.test.js` pinned the uid list AS IT THEN WAS.
      `tests/pseudonymise-uid-coverage.test.js` now DERIVES uid positions from
      the rules (a `$uid` key or any wildcard compared with `auth.uid`, a
      value compared with `auth.uid`, a field named `uid` / `…Uid`) and runs
      the function on each. It NARROWS the gap: it cannot see a field no rule
      names, a node that has left the rules, a uid under a name that says
      nothing, or a name inside a string — (a) and (c) are exactly those.
    - ⛔ **The stored exports are untouched, they hold names, and that is not
      code.** Run list: 37 successful runs to Scaleway (2026-09-02 → 10-07;
      the newest held 4 sessions, 5 participants), 85 to the Google bucket
      (2026-05-30 → 08-26). Whether the Scaleway bucket really has the 90-day
      lifecycle rule, and whether the Google bucket still exists, is NOT
      established from the repo. Deleting, rewriting or leaving them, and
      whether this is to be assessed as a breach, is the operator's decision
      as controller of the export — DPA Annex VI **R10** item 1. No tool
      rewrites a stored export.
    - ✅ **in code (`TRANSFORM_VERSION = 3`); ⛔ in no stored file until the
      first one that says `transformVersion: 3`. The export is an INCLUSION
      filter now (`scripts/lib/research-inclusion.js`).** Until version 3 a
      participant who DECLINED was not erased: what they wrote into shared
      lists went out under `REDACTED-NAME` with their `cid`; rows and records
      under an identity with NO pool row went out as written; one invented
      consenting pool row made a session exportable; and a withdrawal with no
      `clientMapping` row changed nothing yet was logged as applied (all run
      on version 2). Now a participant is INCLUDED only when the row records
      consent AND `clientMapping/<cid>` binds it AND they have not withdrawn,
      and a record naming a person is kept only when it can be SHOWN to be an
      included one's — by its container's key, its `cid`, the clientId in
      roleAssign's `by` (assignRolesRandomly writes `by: clientId`, not a
      name), or a display name held by nobody else whose pool row is bound to
      an account, nor by the facilitator (events, reveals, triage, call for
      help). The rest is removed and counted in the job's log. **Exception:**
      the name-only records (events, reveals, triage choices, calls for help)
      of a participant who is not included and is bound to no account are kept
      as an included namesake's, if one exists — the price of not letting an
      unbound row, which anyone holding the session code can write, remove an
      included participant's records (pinned as present behaviour by "an
      UNBOUND decliner's name-only records go out as an included namesake's").
      **Costs, each pinned by a test and put to the controller in
      G1:** a namesake who declined costs an included participant her
      name-only records — and that is a LEVER: any signed-in visitor holding
      the code who binds a pool row of their own under her display name
      removes them. Only BOUND rows count as namesakes; the first version
      counted every pool row, so one unbound `pool/x = {name: <hers>}` (the
      tolerant first-write branch — anyone with the code) did it for free
      (found in review) — and not counting them is what makes the exception
      above; G1 (a) puts the two prices side by side for the controller; the facilitator's events/replies/reveals go (cannot be
      told from forgeries) while `audit`/`score/manual`/`created`/`closed`
      stay; `teamName` goes (free text, no author); a reveal by someone not
      included disappears from the room's revealed set. **NOT closed:** a
      record written under an included participant's name or `cid` by somebody
      else (the rules bind neither); an included participant's reply to a
      removed entry stays. `tests/pseudonymise-consent-coverage.test.js`
      DERIVES from the rules every identity-keyed container and every record
      with `by`/`cid` and runs the function on each — add a new one to the
      lists in research-inclusion.js or that test goes red. The stock-client
      fixture is `tests/fixtures/consent-scope-session.js`; fill a new record
      kind there with what the CLIENT writes. ⚠️ **An integer-keyed node comes
      back from `.val()` as an ARRAY** — section slots (`$slot` is `[1-9]`),
      legacy reply lists, any `poll/0`. The first version of the filter
      descended into plain objects only, so in every multi-section session a
      decliner's section answers, hypotheses, reveals, triage and role
      assignments went out untouched — and every fixture, the coverage test and
      the fake admin used plain objects, so nothing caught it (review).
      Containers are now `isMap` (object OR array); the coverage test runs
      every case in both shapes (`tests/fixtures/rtdb-shape.js`). **Any walker
      over `.val()` output must take an array as an object keyed by its
      indices.** Same family, closed before version 2 shipped: a decliner's
      ballot was removed only via `stableIdMapping`; it now also goes by the
      `stableId` in their own pool row. ⚠️ **Two wrong versions of that fix
      were caught in review, both run:** (1) the row's stableId was added to
      the keys deleted at EVERY depth — `pool/<cid>/stableId` is validated
      by no rule, so `"rooms"` or a consenting participant's clientId took
      that tree with it; (2) the row was believed only when the table did not
      tie the stableId to another account — and the table is first-come, so
      a decliner's ballot stayed. Now: stableIds are removed UNDER `ballots`
      ONLY (the one node the client keys by stableId), and the row is
      believed unconditionally; the cost — a declining row naming another's
      stableId removes ALL of that participant's ballots, every vote in every
      room — is pinned by a test. **A key deleted at
      every depth must come from a source nobody else can write.** Fixed in
      version 3: a consent-less pool row keyed `rooms` removed the whole rooms
      tree (run on version 2). A clientId is now removed only from containers
      keyed by clientId; only account UIDs are still deleted at every depth,
      because a `clientMapping` value must equal the writer's `auth.uid`.
    - ⚠️ **`stableId` is still exported as written — do NOT describe this
      export as free of cross-session identifiers, and do NOT repeat that the
      join needs it.** For a signed-in participant it IS the auth uid. I first
      wrote that rewriting it "breaks the pre ↔ post ↔ questionnaire join";
      the review showed that is false: `tests/<cid>/{pre,post}` and
      `survey/<cid>` are in ONE session, so a stand-in per distinct stableId
      per session keeps them all (prototyped on the output: one signed-in
      participant, two tabs → one stand-in everywhere, no uid left). The only
      join it would break is the PLANNED one to an external questionnaire via
      a printed code (`study_protocol_SAP.md` §9, unticked in §15) that the
      client does not show. Not changed: it is the study's join key, so it is
      Basile's call (R8, R10 item 3). The coverage test lists every place it
      is carried so the list cannot grow unnoticed.
    - **Fixed in a separate change (2026-10-15): the dashboard's "Pseudonymise
      names in export"** (`pseudonymiseTree()` in `lib.js`) had the SAME name
      leak in event payloads and removed no uid at all (run). It now does
      what version 2 does about names and uids: payloads opened (≤ 500
      chars, a JSON object, else removed), a `by` / `name` that is no
      participant's → `REDACTED-NAME` (`system` and `Admin` kept),
      `creatorUid` / `ownerUid` / `roomOf` / both mapping tables dropped at
      any depth, root `mail` dropped, `members` / `uidMembers` rekeyed by
      pseudonym (a `roleAssign` `by` is a clientId, and kept). NOT done,
      deliberately: a consent filter (it is the facilitator's own archive),
      `university` buckets, `stableId`, and free text — `controller` and
      `workshopLabel` often carry the facilitator's name. Live
      with the shell that carries it. `Verify:` `node --test tests/lib.test.js`.
    - **Also seen, not changed:** `members` is keyed by a uid's LAST pool
      row's pseudonym while names keep the FIRST, so one account behind two
      rows with one name is `Student-A` in the pool and `Student-B` in
      `members` (run). Free text that passes is longer than DPA R7 listed; R7
      now has the measured list, the three links included.
    - `Verify:` `node --test tests/pseudonymise.test.js
      tests/pseudonymise-uid-coverage.test.js
      tests/pseudonymise-export-run.test.js`. That tests the REPO. The live
      job checks out `main` when it runs:
      `gh run list --workflow pseudonymise-export.yml --limit 1 --json headSha,conclusion,createdAt`
      — `headSha` at or after the merge commit means that run's file is
      version 2. The file itself is the authority: `"transformVersion": 2`
      near its top.
- **Per-room write gating (P1)** — added the `uidMembers` gate to
  `score/auto`, `score/penalties`, `moduleA/hypotheses`, `moduleA/promptReplies`,
  `moduleB/exchangeReplies`, `votes/committed` (sessions + orgs) so a member of
  one room can't tamper with another's. Validated by the emulator suite (new
  cross-room denial test) + the cross-tab sim.
- **Client/auth (P3)** — scenario-author sign-up now enforces the main app's
  8-char + 3-class password policy (was 6); removed the unused `html:` innerHTML
  footgun in scenario-author `el()`; `showOrgNotFoundSplash` escapes `> " '`;
  `authErrorMessage` no longer surfaces raw SDK messages.
- **hfPatient (P2) — ⚠ REQUIRES `firebase deploy --only functions` to activate:**
  server now prepends an authoritative system guard the client can't override
  (stops persona replacement / prompt extraction); `HF_URL` locked to
  huggingface.co (no token exfil to arbitrary hosts); HF error body no longer
  forwarded to the client; `lang` allowlisted. PROMPT_VERSION bumped to 2.2.

### 2026-07-23 Phase-4e legal fact-check — FOUR COMPLIANCE GAPS — ✅ ALL FOUR FIXED (re-verified 2026-08-19)

> **STATUS (re-verified against the code 2026-08-19):** all four gaps below are
> CLOSED. Gaps 2 and 3 were corrected in place earlier (2026-07-29 / 2026-07-31);
> gaps 1 and 4 stayed labelled OPEN here long after their fixes had landed, and
> that stale labelling is what this entry corrects. Trust each gap's own
> `Verify:` line, not this banner.
>
> ⚠️ **One sub-claim is still OPEN** — a certificate is still minted *and published*
> on the download click with no separate prompt. See the "Also" paragraph after
> gap 4. That, not these four, is the remaining blocker on the consent/DPA text.

Drafting the facilitator-as-controller legal pack forced every privacy claim to be
checked against the code. Four were wrong in the CODE, not the prose — the legal
text could not be made truthful until they were fixed. The gap text below is kept
as the historical record of what was wrong.
1. ~~**Research export ignores consent entirely (HIGHEST).**~~ **✅ FIXED — label was
   stale, corrected 2026-08-19.** The gap was real when written; the research export
   now gates on consent. `pseudonymise-export.js` imports `sessionHasConsent` /
   `hasResearchConsent` from `scripts/lib/pseudonymise.js`, filters to
   `consentedCodes`, and reports how many sessions and participants were excluded;
   the gate comment names this gap by number.
   **Scope note (do not over-read the fix):** `backup-sessions.js` is deliberately
   NOT consent-gated. It is operational disaster recovery — it archives a snapshot
   before the retention purge so a database bug or malicious wipe stays recoverable —
   which is a different lawful basis from research reuse; gating it on consent would
   defeat the backup. The consent text may therefore say research *reuse* is
   optional, but must not imply that no copy of the data exists.
   `Verify:` `grep -c -i consent scripts/pseudonymise-export.js` > 0 (15 on
   2026-08-19) and `grep -n "RESEARCH CONSENT gate" scripts/pseudonymise-export.js`
   hits; `grep -c -i consent scripts/backup-sessions.js` = 0 **by design**.
2. ~~**Org-scoped sessions have ZERO retention coverage.**~~ **✅ FIXED — label was stale,
   corrected 2026-07-29.** The gap was real when written (all three retention jobs were
   hard-scoped to `db.ref("sessions")`), but has since been closed: all three now walk
   BOTH trees via the shared `scripts/lib/session-trees.js` helper
   (`readSessionLocations`), and `cleanup-stale-sessions.js` also purges the session's
   `adminSecrets/…` entry, which lives outside the session subtree. `Verify:`
   `grep -c orgs scripts/{cleanup-stale-sessions,backup-sessions,pseudonymise-export}.js`
   = 2/2/2 (was 0/0/0), and all three appear in
   `grep -ln session-trees scripts/*.js`.
3. ~~**`moduleA/chat` is NOT room-private — UNDECIDED.**~~ **✅ FIXED — label
   corrected 2026-07-31 after checking the code.** The decision recorded below as
   open was in fact taken, and it was option (b): the chat moved OUT of the
   `sessions/$sessionId` read-cascade into a top-level `roomChat/$sessionId/$roomId`
   tree whose own `.read` is granted per ROOM (plus the facilitator, for debrief),
   mirroring `adminSecretPath()`. `Verify:` `rules.roomChat` exists in
   `database.rules.json` and `rooms/$roomId/moduleA/chat` no longer does;
   `roomChatPath()` is in script.js; the emulator suite carries "roomChat is
   room-private — a session member in another room cannot read it (gap 3)".
   The analysis below is KEPT because its reasoning still governs every future
   node (RTDB `.read` cascades and cannot be revoked at a deeper path, so a
   deeper `.read` is additive only) — but the gap itself is closed, and the
   consent text may now rely on the chat being room-private.

   <details><summary>Original entry, superseded</summary>

   **`moduleA/chat` is NOT room-private — UNDECIDED, do NOT treat as accepted.**
   RTDB `.read` **cascades and cannot be revoked at a deeper path**.
   `database.rules.json:93` grants `.read` on the whole `sessions/$sessionId`
   subtree to any session member, so the room-scoped rule on
   `rooms/$roomId/moduleA/chat` (~line 309, requiring `uidMembers/$uid`) is
   **additive only** — it restricts nothing. **A participant's free-text chat with
   the LLM character is readable by EVERY member of the session, not just their
   room.** (This corrects a claim previously filed under "Accepted by design" that
   read "Only `moduleA/chat` is per-room read-gated" — that claim was FALSE; the
   draft consent text had been built on it.) Verified directly against the rules.
   **Open decision, pending product + legal sign-off:** either (a) accept it and
   say so honestly in the privacy notice + in-product disclosure, or (b) actually
   restrict it, which needs the chat moved OUT of the `sessions/$sessionId`
   read-cascade (e.g. a sibling top-level `roomChat/$sessionId/$roomId` tree with
   its own `.read`) — a deeper `.read` alone can never fix this. Only after that
   decision is made may this move to an "accepted" or "fixed" heading.

   </details>

4. ~~**`canamed_stable_id` survives sign-out**~~ **✅ FIXED — label was stale,
   corrected 2026-08-19.** `accountSignOut()` now drops the persisted stableId
   instead of clearing nothing: the comment "The signed-in uid was persisted as the
   stableId; drop it so the next…" sits immediately above a `resetStableId()` call,
   so a signed-out account's uid no longer lingers as a linkage key. (The old line
   reference "script.js ~14342" was stale too — `accountSignOut()` is ~12328 today.)
   `Verify:` `grep -A22 "function accountSignOut" docs/Third_session/PBL_platform/script.js | grep -c resetStableId` = 1.
Also — ⚠️ **STILL OPEN (re-checked 2026-08-19):** a certificate is minted *and
published* on the download click, with no separate prompt. `resolveCertId` now lives
in [takehome.js](docs/Third_session/PBL_platform/takehome.js) (~130 — moved there by
the lazy split, no longer script.js), and the same click that builds the take-home
also writes the (name-hash, session) record to `credentials/<certId>`. Clicking
"download" is an opt-in to *receiving* a certificate, but not an informed opt-in to
*publishing* a verifiable record — so "getting a certificate is optional" still
cannot be stated without qualification. **This is the one Phase-4e item still
genuinely open.** `Verify:` `grep -n "credentials/"
docs/Third_session/PBL_platform/takehome.js` shows the `.set(payload)` publish
reached from the download flow with no consent check between.
Drafts (with these gaps flagged) live in `docs/Third_session/PBL_platform/legal/`.

**A FIFTH gap, found 2026-07-29 while preparing the CER Unicaen dossier — ✅ FIXED
(shell v113→v114).** The Art. 13 notice promised live session data was "purged within
7 days" while the deployed job keeps closed sessions **30** days and abandoned ones **90**
(`CLEANUP_RETENTION_CLOSED_DAYS` / `_OPEN_DAYS`, pinned to the same values by
`.github/workflows/cleanup-stale-sessions.yml`). Resolved by **correcting the notice to
30/90**, not by tightening the job: 30/90 is proportionate to the facilitator debrief
window, tightening to 7 d would have purged sessions still in use (a never-closed session
would die after a week), and `cleanup-stale-sessions.js`'s own header already documented
30/90 as the intended policy — the 7-day text was the stale outlier. Twelve published
surfaces were corrected: `privacy.html` §8 (EN/FR/JA), `lobby.privacy.p3` in `i18n.js`,
all seven `locales/*.js`, and the hardcoded fallback `<p>` in `index.html`.
- **Same pass fixed a second, worse drift in that sentence:** `de/es/ko/pt/zh` and the
  `index.html` fallback described the research dataset as **pseudonymised**, while
  `privacy.html`, the EN canonical, `fr`/`ja` and the CER dossier all declare it stored
  **linked to the participant (identifiable)** for up to 5 y. Those participants' consent
  rested on a false premise. (`lobby.consent-research` saying analysis/publication happens
  in pseudonymised form is a *different, accurate* claim — deliberately left alone.)
- **Regression guard:** `tests/retention-notice-consistency.test.js` parses the enforced
  days out of the script + workflow and asserts all 12 published surfaces state them,
  claim no 7-day purge, and never say "pseudonymised". Nothing linked those two sources
  before, which is why they diverged unnoticed for months. `Verify:` `node --test
  tests/retention-notice-consistency.test.js`.
- `LOCALE_VERSION` (i18n.js) bumped v8→v9 alongside the shell bump — it is a **separate
  counter**, and without it returning browsers keep serving the cached 7-day locale chunk.

**Accepted by design (no change — documented decisions):**
- Full room-subtree readability to any session member, **for structured
  per-room work** (scores, hypotheses, votes, prompt replies): intentional
  classroom visibility (facilitator/observer). ⚠️ **Scope note:** this bullet
  covers the structured nodes ONLY. The free-text `moduleA/chat` rides the same
  cascade but is **NOT accepted** — it is an open decision, see gap 3 above.
  A line previously here claiming "Only `moduleA/chat` is per-room read-gated"
  was false and has been removed.
- `sharedScenarios` readable by any authenticated user: that is the opt-in
  facilitator sharing feature working as intended.
- `credentials/$certId` public read by exact id (no `auth`): required by the
  unauthenticated certificate-verification page. **Published cert IDs are now
  crypto-random + persisted** per participant (`randomCredentialId()` →
  `certIds/<code>/<clientId>`, write-once, owner-only, OUTSIDE the sessions/
  read-cascade), so neither an outsider (no enumeration) nor a **classmate** can
  derive a peer's id. This closed the fifth Phase-4e gap (**FIXED 2026-07-24**):
  the old published id was the *deterministic* `canamedCertId(session|clientId)`,
  recomputable by any session member from the pool keys — it now survives ONLY as
  an offline fallback, never as a published id. Migration: existing deterministic
  certs stay valid (no backfill); new ones are random.
  ⚠️ **What the record actually carries — corrected 2026-08-19.** This said "only
  a name **hash** + session label", which UNDERSTATED it, and the same wrong
  claim appeared under "Round-3 — re-confirmed ACCEPTED" below. `takehome.js`
  writes **five** fields: `nameHash`, `session`, `sessionLabel`, `at`,
  `retentionUntil`. The one that matters is `session` — it is `sessionNum`, the
  **session CODE**, not a label. So a public, unauthenticated read by exact id
  discloses the session code, and this repo treats that code as semi-sensitive
  elsewhere (`cleanup-stale-sessions.yml` sets `CLEANUP_QUIET=1` precisely so
  world-readable CI logs never print session codes). Bounded, not alarming: cert
  ids are crypto-random since #239 so nothing is enumerable, and you must already
  hold an id — which certificates are meant to be shareable with. But it is more
  than the two fields claimed, and the consent/DPA text must not repeat the
  narrower wording. **Open question for the pilot:** whether `session` needs to
  be in the public payload at all — the verification page may only need the
  label, in which case the fix is to stop publishing the code rather than to
  document that we do. (Found by CodeRabbit on #236, against a CLAUDE.md hunk
  that PR no longer carries; the wrong text was here on main.)
  `Verify:` `grep -n certIdPath docs/Third_session/PBL_platform/script.js` > 0;
  the `certIds/$id` case in `tests-e2e/emulator/rules-smoke.spec.js` proves
  owner-write-once + PEER-DENIED; and
  `sed -n '/const payload = {/,/};/p' docs/Third_session/PBL_platform/takehome.js`
  lists the fields actually published — compare it against any claim made here.
- `poll/$clientId` uses the same tolerant first-write `clientMapping` branch as
  `pool`/`presence`/`typing`: in the brief window before the join chain commits
  the mapping, a peer could spoof another participant's qualitative poll answer
  (`hardest`/`feeling`). Same accepted class as the room-griefing residual; the
  window is narrow (the claim runs before the poll UI is reachable). **Note for
  research:** poll data feeds the research export — if poll integrity ever
  matters for analysis, bind it to `clientMapping` ownership like `votes/ballots`.

**Also fixed (2026-05-30, second pass):**
- **Org-scoped adminSecrets (D1)** — org sessions stored the real
  `adminPasswordHash` at an `auth!=null`-readable path (hash oracle). The
  `adminSecrets` proof-write scheme now covers org sessions too: real hash at
  the unreadable `adminSecrets/orgs/<slug>/<sessionId>/hash`, a non-secret
  marker at the readable org `adminPasswordHash`. `useAdminSecrets()` is now
  true for any shared-mode deployment; `adminSecretPath()` namespaces per org
  (default org path unchanged). Emulator-tested (hash unreadable, proof-write
  verifies, write-once).
- **sendQueuedMail HTML (D2)** — `job.html` now sanitised with `sanitize-html`
  + a tight allowlist before nodemailer. Shipped + deployed 2026-05-30.

**Round-2 review (2026-05-30) — fixes to the round-1 fixes:**
- Pseudonymiser: null-prototype maps (a participant named `__proto__`/`toString`
  no longer collides with a built-in) + bare-string array-element scrubbing.
- hfPatient: the `j.error` branch no longer forwards the provider body to the
  client; pure helpers extracted to `functions/lib/hf-helpers.js` and unit-tested
  (`tests/hf-helpers.test.js` — HF_URL allowlist, system-guard collapse, lang).
  `mailto` removed from the email sanitiser. Redeployed.
- `signUpWithEmail` backstop now enforces the full `scorePassword().ok` policy
  (was a stale 6-char check).
- `verify.js` bounds DB display fields + guards the date parse; `telemetry.js`
  logs `pathname` only (no query-string identifiers); `sw.js` `skipWaiting`
  requires `event.source`.
- Org rule parity: `moduleA/hypotheses`, `promptCursor`, `promptReplies` and a
  `moduleB` block (`phase`, `exchangeCursor`, `exchangeReplies`) added to the
  org tree with the `uidMembers` gate (were absent ⇒ fail-closed; now at parity
  with `sessions/`). Emulator-tested (own-room allowed, cross-room denied).

**Round-3 review (2026-05-30) — fixed:**
- **Recovery-race (HIGH)**: the admin-hash overwrite rules allowed any authed
  user to write during a fresh `_superadminReset` window. Now the reset records
  its initiator's uid (`== auth.uid`) and all four hash-overwrite rules
  (sessions+orgs × adminPasswordHash + adminSecrets/hash) require the writer to
  match. Emulator-tested (race-guard: distinct uid denied).
- **Supply-chain**: nodemailer ^6 → ^8.0.10 (vuln line); Dependabot now watches
  `functions/`; explicit `permissions: contents: read` on test/e2e/rules-e2e/
  synthetic-uptime workflows.
- **scenario-author.js**: removed the `Function()` eval (code-exec sink) → JSON
  only; removed the dead `html:` branch in `el()`.
- `credentials/$certId.retentionUntil` now capped (`<= now + ~5y`) so a client
  can't set retention indefinitely and defeat GDPR cleanup.

### One room per participant: placement follows the claim (2026-10-14) — fixed in the client; live only once its shell has shipped

`roomOf/<uid>` is written once, on the first room entry, and the rules refuse
a participant's room writes in every other room. The account it names is the
BROWSER's: anonymous Auth persists (`Persistence.LOCAL`) across Leave, tab
close and restart, and every tab of a profile shares it. The client could
nevertheless show a participant a room their claim does not name, and said
nothing. Two routes, both run on the emulator with the real client:

- **Leave, then join again in the same browser.** The claim survives; the
  room was chosen afresh by `bestRoomFor()`. Simulated with the real
  `assignRooms()`/`bestRoomFor()` over 4–6 rooms of about four (60 % Caen):
  about **one leaver in five** lands elsewhere — ~14 % ties broken by room
  name, ~5–6 % a room with fewer of their own university. Not the rare tie
  it was taken for.
- **Two students on one laptop, one tab each** — the case the `clientId`
  comment says is supported. One account, one claim: the start placed the
  tabs in different rooms, the first to enter claimed, and the second tab's
  student could write nothing (told "please reload", which changes nothing —
  or, with the other timing, nothing at all).

There, answers stayed in their box while toasts said "+10", "+20", "+3 —
First answer written": a score transaction applied LOCALLY fires the score
listener before the server refuses it.

**Now:** `maybeSelfAssign()` places an account that holds a claim in the
claimed room (`readRoomClaim()`/`claimedRoom()`); `startRoom()` moves a
participant shown another room — the two-tab race — and says "You are in
{room}: this browser already has your place there in this session."; score
writes go through `scoreTx()` (`applyLocally = false`), as do the triage and
chat ones. **And, decided by Basile 2026-10-14:** a join whose name differs
from the name on the tab's existing pool row takes a fresh client id
(`ownClientId()`). The tab keeps its id across Leave (it is in
sessionStorage), and that id keys the row holding a participant's name and
the consent record their answers are read against — so the next student on a
shared browser used to REWRITE the previous student's row. They now keep the
browser's room (balancing is bypassed — the price of that decision) and get a
row of their own; the same name, case and spacing aside, keeps the row.

**Measured and NOT changed — each its own decision:**
- **Leave does not take a participant off the list.** `leaveAndReload()`
  calls `refMyPool.remove()` while `joined` is still true, and the pool
  listener's safety net re-writes the row at once (same `room`, fresh `at`) —
  seen on the emulator in a room and in LOCAL mode in the waiting room, where
  the facilitator still lists the leaver. Making the remove stick would also
  drop the consent record a leaver's answers are read against; that is the
  export's decision, not a placement fix.
- `leaveAndReload()` (and `switchSession` / `forgetSavedSession`) clear a
  LEGACY localStorage `canamed_client`; the id lives in sessionStorage, so
  "clear everything identifying" does not clear it. `ownClientId()` covers
  the consequence that mattered.
- **The lobby can wipe the university.** `setUnlockedSession()` shows the
  lobby before `loadSessionScenario()` resolves, and `initLobby()` then
  rebuilds `#uni-input` — a choice made in between is lost and the join stops
  at "Select your university". Seen in a test; a person on a slow network can
  hit it. Specs wait for `#session-badge`, which is set after the rebuild.
- An answer the server refuses keeps its text and says nothing.
- A browser on an older shell keeps the old placement until it updates —
  one reason `callForHelp` keeps asking for a claim on ANY room.

`Verify:` `node --test tests/rejoin-room-claim.test.js`;
`PORT=8771 npx playwright test tests-e2e/leave-rejoin-own-row.spec.js`
(every device project; the WebKit three with `--workers=1`); on the emulator
`PORT=8791 npm run test:e2e:rules -- rejoin-room-claim room-writes-room-bound`.
Run against main's client before this change, all ten emulator cases and the
LOCAL case fail at their first placement, row or toast assertion. Live: the
shell version that carries it must be the one `sw.js` serves.

### ✅ THE ROOM GATE IS BOUND — fixed 2026-09-03 (found 2026-08-03)

**Fixed.** The self-write branch of `sessions/$id/roomOf/$uid` now requires the
`cid` in the claim to map to the claimant (`clientMapping/<cid> == auth.uid`)
**and** the room claimed to equal that clientId's own pool assignment
(`pool/<cid>/room == room`), in both trees. Proven functionally in
`tests-e2e/emulator/rules-smoke.spec.js` ("a participant cannot claim a room they
were not assigned to (B1)"), with an ALLOW leg so a denial cannot be explained by
an unwritable node, and pinned structurally by `tests/dpia-facts.test.js`.

⚠️ **THE ORIGINAL FINDING NAMED THE WRONG NODE, and the real one was worse.**
Everything below is about `uidMembers`. That node turned out to be **vestigial** —
the client stopped writing it in #268 and it appeared exactly twice in the whole
rules file, both times as its own declaration, gating nothing. The load-bearing
claim is **`roomOf`**, which is what `roomChat`'s `.read` and `.write` are
expressed in terms of, and it was self-assertable in the same way. **Fixing the
node the finding named would have changed nothing.** `uidMembers` has been
removed outright; the legacy-data handling in
`scripts/lib/{erasure,pseudonymise}.js` stays, because old sessions still contain
what it held.

⚠️ **The client had to change too, for the reason PR #223 records.** The claim
was a `.transaction()`, which runs the rule CLIENT-SIDE against the local cache;
the new predicate reads `clientMapping` and `pool`, so a transaction would be
pre-rejected in the browser whenever those were not yet cached. It is now a
read-then-`set()`, evaluated on the server. Write-once is unaffected — the rule's
`!data.exists()` is what enforced it all along.

*The original finding, kept because its reasoning still governs every future
per-room rule:*

### (historical) THE ROOM GATE WAS SELF-ASSERTABLE — every `uidMembers` rule was a speed bump, not a boundary (found 2026-08-03)

**Do not describe any per-room rule as "room-private" or "cross-room tampering is
denied" until this is fixed.** `rooms/$roomId/uidMembers/$uid` has
`.write: auth != null && auth.uid == $uid && !data.exists() && !closed` — a
participant CLAIMS their own membership, and **nothing checks they were actually
assigned to that room**. So any authenticated user who knows a session code can
self-claim any room and then act as a member of it.

Reproduced against the real emulator (with `scripts/sim/build-emulator-rules.js`
run first — see the trap below):

| step | result |
| --- | --- |
| cross-room `answers/moduleA` write BEFORE self-claim | `PERMISSION_DENIED` |
| self-claim `rooms/Room 2/uidMembers/<uid>` | **ALLOWED** |
| same cross-room write AFTER the claim | **ALLOWED** |
| cross-room `answersDeleted` write after the claim | **ALLOWED** |
| `roomChat` WRITE to another room after the claim | `PERMISSION_DENIED` (extra guard) |
| **`roomChat` READ of another room after the claim** | **ALLOWED** |

**Scope — everything gated this way since 2026-05-28/30**, not just the newest
nodes: `moduleA/hypotheses`, `scoring/awarded`, `scoring/auto`, `penalties`,
`votes/committed`, `promptReplies`, `exchangeReplies`, `answers/moduleA|B|Branched`
(#266), `answersDeleted` (#267) — **and the `roomChat` READ gate**, which is the
Phase-4e gap-3 fix. A session member can read another room's LLM conversation.
That contradicts any "the chat is room-private" claim in the privacy notice.

**#266 and #267 are still worth having** — they stop the *un-claimed* cross-room
write and seal the entry schema — but neither "closes" the hole, and their
original descriptions overstated it.

**DECIDED FIX (user, 2026-08-03): bind the claim to the pool assignment.** A
`uidMembers` claim must MATCH the claimant's own pool entry —
`pool/<clientId>/room == $roomId` with `clientMapping/<clientId> == auth.uid` —
so the claim becomes verifiable instead of asserted. This keeps the self-assign
join flow (`pool/$clientId/room` is deliberately self-assignable, Phase 4a) while
removing the free-for-all. Needs its own PR: it touches the room-entry path of
EVERY session, the ordering matters (the pool assignment must land before the
claim, or entry breaks), and it wants a full emulator run.

**⚠️ EMULATOR TRAP that made the first probe meaningless:** the emulator runs the
GENERATED `database.rules.emulator.json`, not `database.rules.json`. `npm run
test:e2e:rules` rebuilds it first; invoking `firebase emulators:exec` directly
does NOT, so it silently tests whatever was generated last — possibly another
branch's rules. Always run `node scripts/sim/build-emulator-rules.js` before a
hand-rolled emulator run, and assert the gate is present in the GENERATED file
before trusting a result.

### ⚠️ A DENIAL IS NOT EVIDENCE OF A GATE — the emulator's regex parser drops backslashes (found 2026-08-06)

**Never let an emulator test rest on a denial alone.** Pair every denial with an
ALLOW of the *same payload* by an authorised identity — otherwise the test cannot
tell "the gate held" from "nothing could ever be written here".

How this bit: `build-emulator-rules.js` rewrote `\s` (which the emulator rejects
at rules-LOAD time, `Illegal regular expression, 'whitespacechar' not found`) to
`\t\n\r` followed by a literal ASCII space — the trailing space is part of the
replacement, and is spelled out here because inside a code span it is invisible
(and trips markdownlint MD038), which is not a good property for a note whose
whole subject is which characters a class contains.
That LOADS, so it looked fine for months. But **the emulator's regex
parser does not honour backslash escapes inside a character class — it drops the
backslash.** Probed directly:

| regex | value | result |
| --- | --- | --- |
| `/^[^\t]+$/` | `"ttt"` | **deny** — the LETTER t is excluded |
| `/^[^\t]+$/` | `"a<TAB>b"` | **ALLOW** — a real TAB is not |
| `/^[^\x09]+$/` | `"v@example.test"` | deny — `\x` is likewise x, 0, 9 |

So `[^@\t\n\r ]` meant "not @, t, n, r, space": it banned t/n/r from every email
address and admitted real tabs and newlines. `sessions/$id/mail/$mailId` became
unsatisfiable under the emulator, so the open-relay security test passed on a
denial that had nothing to do with the admin gate — **it would have passed with
the gate deleted.** `sendQueuedMail` does no authorisation of its own, so that
rule is the only gate on the relay. The three `*Link` validators (six more `\s`
sites) were equally un-exercisable and had never been asserted on at all.

Fixed: whole-CLASS substitutions probed against a live emulator (`[^@\s]` →
`[!-?A-~]`, `[^\s]` → `[!-~]` — printable-ASCII ranges, the only forms that both
load and are honoured), plus `assertEmulatorSafe()`, which now FAILS the build on
any surviving backslash escape rather than mistranslating the next one. The
emulator variant is deliberately **strictly tighter** than production, so an
emulator ALLOW is sound evidence about production while a denial on a *non-ASCII*
payload is not — keep emulator test payloads ASCII. `sim-with-emulator.js` had a
second inline copy of the transform; it now delegates.
`Verify:` `node --test tests/emulator-rules-transform.test.js`, and in the
emulator suite "mail queue is admin-gated" + "the three session links are
admin-gated" — both now carry ALLOW legs as positive controls.

### 2026-08-05 — an org session was driven end to end for the FIRST time

Everything about the `orgs/` subtree had been verified by inspection and by unit
tests on path *derivation*; no test had ever loaded an org URL, because none
could. `scripts/serve-platform.js` had no `/o/**` route (`/o/caen-nagoya/` →
404), and `orgs.js` registers exactly ONE org — `caen-nagoya` — which IS
`CANAMED_DEFAULT_ORG`, so `canamedSessionPrefix()` maps it back to the legacy
`sessions/` prefix and **no shipped client can produce an `orgs/…` path at all.**
`tests-e2e/org-session-e2e.spec.js` now drives a real two-section session at
`/o/e2e-org/` (a test-only tenant injected by an augmenting `CANAMED_ORGS`
accessor — orgs.js stays production config).

**What the run PROVED (LOCAL mode, so paths only — never rule behaviour):**
org routing holds. Every write landed under
`orgs/e2e-org/sessions/<code>/…`, `sessions/<code>` read back `null`, and the
raw LocalDB store's top-level `sessions` key set was empty. Both sections
routed to their own `answers/sections/<slot>`, and the take-home the student
downloads carried both back.

**⚠️ `/o/<slug>/` WAS BROKEN IN PRODUCTION — asset resolution, not data.
FIXED IN CODE 2026-08-06 (shell v142); ✅ CONFIRMED LIVE 2026-08-12 (see STATUS
below — and read the `Verify:` note there before concluding it is broken).**
index.html had no `<base>` and referenced every asset relatively, while
firebase.json rewrites `/o/**` → `/index.html`. Measured against the live
deploy 2026-08-05:

| request | result |
| --- | --- |
| `GET /theme-init.js` | 200 `text/javascript`, 1 579 B |
| `GET /o/caen-nagoya/theme-init.js` | 200 **`text/html`, 221 781 B** (index.html) |

So every script/stylesheet/font/manifest an org page asked for came back as the
HTML shell, which `X-Content-Type-Options: nosniff` then refuses to execute.
`navigator.serviceWorker.register("sw.js")` failed the same way. An org URL
loaded a dead page.

**The fix (root-absolute asset URLs, chosen over a Hosting capture rule):**
every `src`/`href` in index.html, the `v()` helper in script-loader.js (which
addresses ~30 LAZY chunks the shell never mentions — the half most likely to be
missed), `ensurePdfmake()`'s two un-versioned vendored bundles, the SW
registration (`/sw.js` + explicit `{scope:"/"}`), `i18n.js`'s locale chunks and
its `localizedHref()`, and `reader-dict.js`'s dictionaries. `<base href="/">`
was rejected: it would break the ~32 same-document `#ic-*` SVG `<use>` refs and
the `href="#"` skip link. **`scripts/serve-platform.js` lost its org-asset
prefix-stripping crutch in the same change** — it made the dev server kinder
than Hosting and masked the defect; it now resolves real-file-then-rewrite,
exactly like Hosting.

✅ **STATUS — CONFIRMED FIXED IN PRODUCTION 2026-08-12** (checked against the
live site at shell v143). The defect is a Hosting-rewrite behaviour, so nothing
local can prove it; the check below was run against the live deploy and passes.

⚠️ **The `Verify:` first recorded here could NEVER have passed — it would have
reported this as broken forever, on a site that works.** It read
`curl -sI …/o/caen-nagoya/theme-init.js` expecting `text/javascript`. That
expectation belongs to the Hosting **capture-rule** fix — the one explicitly
REJECTED two paragraphs up. firebase.json still rewrites `/o/**` →
`/index.html` with no asset exclusion, so that URL returns index.html as
`text/html` **by design**, identically before and after the fix. What the
root-absolute fix changes is that nothing ever *requests* that URL: the page at
`/o/<slug>/` asks for `/theme-init.js`, which is a real file. So a `text/html`
there is NOT a regression signal — **do not re-open this on that reading.**
(General lesson, and the reason this is spelled out rather than quietly
swapped: a `Verify:` that cannot pass is worse than none. A missing check
leaves you uncertain; a false one manufactures a bug report about healthy code,
and costs whoever chases it. When writing one, confirm it distinguishes the
fixed state from the broken state — run it against BOTH if you can.)

`Verify:` check the URLs the org page actually emits, which is what the fix
changed:

```bash
# 1. the org page must EMIT root-absolute URLs — that is what the fix changed.
curl -s https://canamed-69785.web.app/o/caen-nagoya/ | grep -o 'src="/theme-init\.js?v=v[0-9]*"'
# src="/theme-init.js?v=v143"   <- LEADING SLASH = fixed (broken state: src="theme-init.js?v=…")

# 2. and the URL it emits must really serve JS. Assert the STATUS as well as the
#    type: a non-200 carrying a JS content type would otherwise pass, which is
#    the same class of defect this whole section is about. GET, not HEAD (-I),
#    because GET is what the browser issues.
curl -sS -w '\n%{http_code} %{content_type}\n' https://canamed-69785.web.app/theme-init.js | tail -1
# 200 text/javascript; charset=utf-8      <- must be BOTH 200 and javascript
```

Do **not** rewrite that second one as the more obvious
`curl -o /dev/null -w '%{http_code} %{content_type}\n' …`: Git Bash here ships
**mingw64 curl** (a Windows binary), which cannot write to the MSYS `/dev/null`
path and exits **23** `client returned ERROR on write` *after* printing the
correct answer. It looks like a failed check on a healthy site — this section's
own failure mode, one layer down. Discarding the body via `-o` is what breaks;
appending the status line to it and taking `tail -1` needs no discard.
Discrimination confirmed on all three cases: `/theme-init.js` → `200
text/javascript` (pass); `/o/caen-nagoya/theme-init.js` → `200 text/html`
(fail, the rewrite); a missing asset → `404 text/html` (fail).

Measured 2026-08-12: `/o/caen-nagoya/` serves HTML byte-identical to
`/index.html` (same md5), carrying `/theme-init.js?v=v143`, `/tokens.css?v=v143`,
`/script-loader.js?v=v143` and `register("/sw.js", { scope: "/" })` — every one
root-absolute. Also `curl -s https://canamed-69785.web.app/sw.js | grep
canamed-shell-v` should show `v142` or later, confirming the shell carrying the
fix is live (v143 as of this check).
Regression cover: `tests-e2e/org-session-e2e.spec.js` asserts on the real
network responses at `/o/e2e-org/` — separately for the static shell and for a
LAZY chunk, because the first passing proves nothing about the second.

**Two NEW rule-parity gaps, found by diffing the two rule subtrees. Neither was
observed — LOCAL mode models no rules — so these are static findings:**
- ~~**`rosters` org branch is mis-nested by one level.**~~ **✅ NOT TRUE ANY MORE —
  label was stale, corrected 2026-08-21.** The rule tree now reads
  `rosters/orgs/$orgSlug/sessions/$sessionId/$uid`, which matches the client
  path (`"rosters/" + sPath(uid)`, i.e. `_sessionPrefix(org) + code + "/" + uid`)
  exactly. Both branches — `rosters/sessions/$sessionId` and the org one — are
  present. The finding was real when written; it was fixed at some point without
  this line being updated, which is precisely what the STATUS-CLAIM RULE exists
  to catch.
  `Verify:` this is now **pinned by a test**, not by prose —
  `tests/session-trees.test.js` "the rosters rule tree covers both derived roster
  paths" asserts both branches exist in `database.rules.json`, and two sibling
  assertions pin the derived `rosterPath` values. A regression fails the unit
  suite instead of silently fail-closing org rosters again.
- ~~**`audit` is org-only — the DEFAULT tree has no rule for it.**~~
  **✅ NO LONGER TRUE — label was stale, corrected 2026-09-04.** `audit` is
  declared under **both** `sessions/$sessionId` and
  `orgs/$orgSlug/sessions/$sessionId`, each admin-gated by the same
  creator-or-proof predicate as the rest of the Phase-4a nodes. So
  `logAdminAction()`'s write works in the default tree too, and the "has never
  worked on the default org" claim is wrong. The finding was real when written;
  it was fixed at some point without this line being updated — the same failure
  the STATUS-CLAIM RULE exists to catch, and the second sighting after
  `rosters`.
  `Verify:` `python -c "import json;r=json.load(open('docs/Third_session/PBL_platform/database.rules.json'))['rules'];print('audit' in r['sessions']['$sessionId'], 'audit' in r['orgs']['$orgSlug']['sessions']['$sessionId'])"`
  prints `True True`. Now also covered structurally by
  `tests/rule-tree-parity.test.js`, which asserts the two subtrees have
  IDENTICAL key sets — so this particular claim cannot go stale again in either
  direction.

**Round-3 — TRACKED hardening (defense-in-depth, not active exploits):**
- ~~**`answers/moduleA` + `answers/moduleB` are the weakest participant-writable
  nodes left**~~ **✅ FIXED 2026-07-31.** Their `$entryId .write` was only
  `auth != null && !closed` — no `uidMembers` room gate, no `$other` sentinel —
  so any authenticated user who knew a session code could write/overwrite an
  answer in ANY room, with undeclared fields, while every other per-room
  participant node was already gated. Both are now **cloned from their own
  tree's `moduleBranched` block** (the M4d node that shipped hardened), in the
  `sessions/` and `orgs/` trees alike, so all three modules are byte-identical
  by construction rather than by careful re-typing.
  **The ordering trap was real and is now covered:** the client writes
  `university` and `bulletKey`, which the old `.validate` did not declare, so
  sealing with `$other:false` before declaring them would have rejected
  legitimate answers — the node would have looked hardened while silently
  breaking every session. A unit test asserts every client-written field is
  declared; the emulator test writes the REAL `addAnswer()` payload, and also
  covers the two paths the branched test never exercised — the `edits`
  append-log and the child-only `text` overwrite that inline editing performs
  (a seal validating only whole entries would pass every other test and still
  break editing). `Verify:` `tests/rules.test.js` "answers/moduleA+B match
  moduleBranched exactly" (both trees) + the emulator's
  "answers/moduleA|moduleB is room-gated and schema-sealed" cases.
- **`$other:{".validate":false}` sentinels** on participant-writable per-room
  nodes (chat/$turnId, score/auto+penalties/$eventId, scoring/awarded/$familyId,
  hypotheses/$entryId, promptReplies+exchangeReplies/$cid, callForHelp,
  uidMembers/$uid, members/$uid, events/$pushId, votes/$voteId/committed, +org
  mirrors) — blocks unknown-key/oversized-field injection. NB: this needs each
  node restructured to NAMED child rules first (a bare `$other` would reject the
  valid keys, which are checked in the parent `.validate`), so it's a focused
  change, not a one-liner.
- ~~**Org parity (remaining)**~~ — **✅ CLOSED 2026-09-04 (PR #384).**
  `poll/$clientId`, `rooms/$roomId/answerReplies` and `rooms/$roomId/observers`
  were the last three `sessions/`-only nodes; they are now mirrored into the org
  tree. **CLONED, not retyped** — each is a pure re-prefix of its session
  original, and a test asserts exactly that, so editing one copy alone fails.
  Proven by INVERSION on the emulator: the new case
  ("poll, answerReplies and observers work in the org tree (G9 parity)") FAILS
  against the rules without the change and passes with it. That is why it leads
  with ALLOW legs — the defect was that nothing could be written, so a
  denial-only test would have passed equally well before and after.
  **This gap was found by hand three times (2026-05-30, 2026-08-05, 2026-09-03)
  and each pass found a DIFFERENT set of nodes**, because nothing linked the two
  trees between audits. It is now enforced rather than re-audited:
  `tests/rule-tree-parity.test.js` requires identical key sets at both levels,
  requires the three clones to stay pure re-prefixes, and fails if any org rule
  still addresses `root.child('sessions')` — a mis-copied prefix would fail
  **OPEN**, which is worse than the missing rule it replaced. A deliberate
  asymmetry must be declared in its `ASYMMETRIC` map with a reason.
  ⚠️ ~~**The mirror faithfully reproduces one weakness:** `answerReplies` has NO
  ownership gate in EITHER tree (`auth != null && !closed`). The emulator case
  asserts a peer CAN write one~~ **HALF CLOSED 2026-10-14, in the rules — confirm
  the deploy before calling it live.** That sentence ran two things together.
  The node had no gate at ALL: the "peer" the emulator case allowed had joined
  nothing. It now requires a participant of that room or the session's
  facilitator, in both trees ("A room's seven open writes" above), and the
  case asserts the outsider is refused. What it still lacks is OWNERSHIP: once
  in the room, a participant can rewrite or delete another's reply — the case
  now records THAT, with the same instruction to update it rather than delete
  it. Hardening belongs to the `$other`-sentinel item and must happen in both
  trees at once.
  `Verify:` `node --test tests/rule-tree-parity.test.js`, which since the same
  date holds EVERY room-level node to a pure re-prefix (the session subtree
  and its `adminSecrets` branch), not three.
- ~~`summary.at` / `created.at` lack an upper timestamp bound (admin-only writes;
  low value)~~ **WRONG ON BOTH COUNTS for `created.at` — ✅ FIXED IN CODE
  2026-10-07 (PR #438), together with `closed.at`. "In code" is the claim: the
  purge half is live from the first scheduled run after merge, the rules half
  only once the best-effort database deploy has actually run — check both
  before saying it is live (`Verify:` below).** `created` is not admin-only (any signed-in
  visitor writes it while `facilitatorGate/enforce` is off), and it was not low
  value: `created/at` and `closed/at` are the two numbers the nightly purge
  decides from, so a session dated in the future was "within retention" until
  that date. Measured by RUNNING the purge — kept with `created.at = now + 10
  years`, and kept again five years later. Nobody had asked what READS the
  date; a bound on a timestamp is worth exactly what depends on it.
  - **Rules:** both `at`s are now `<= now + 43200000 && >= now - 43200000`
    (twelve hours either side), both trees. **Twelve hours, not the 5 s every
    other timestamp gets, and that is deliberate** — it first went up as
    +5 s / −2 h and an independent review blocked it. The client sends
    `Date.now()`, so the window decides which facilitators can create and close
    a session AT ALL, and a laptop carried between France and Japan and
    corrected by hand is 7–8 h off. A tight window bought nothing: the purge
    takes any date up to 24 h ahead at face value anyway. Keep it strictly
    BELOW the purge's tolerance (a test requires an hour's margin — the rule
    runs on the database's clock, the purge on a CI runner's).
  - **⚠️ WHAT A REFUSED DATE DOES, for whoever narrows the window again.** With
    +5 s / −2 h, three flows that work on `main` failed for a skewed device:
    create here and run elsewhere; "Sessions you created → Close"; and the
    end-of-class close by a facilitator **who was already a member** —
    membership is per uid and persistent, and `started`, `stage` and the proof
    carry no date, so such a facilitator ran the whole session and was refused
    only at the close. (An earlier version of this entry said "no device that
    could run a session is newly refused". That was wrong for exactly that
    case.) The product handles a refusal badly: *create* — only the dated
    write is refused, the rest of the batch lands, leaving a dateless partial
    session (purged at the next run; its `recovery/` node by nothing);
    *close* — "Sessions you created" says to check the connection, the
    dashboard alert says to run `firebase deploy --only database` after
    downloading the archive again, and the session STAYS OPEN: participants
    never see it end, it takes the 90-day path, and it never reaches the
    research export, which takes closed sessions only. All of that now needs a
    clock more than 12 h wrong — **and, since the client fix below, a browser
    still running a shell from before it.** If a facilitator reports "can't
    create a session" or "can't close", have them reload first, then check
    their clock.
  - **✅ THE CLIENT NOW SENDS THE SERVER'S TIME — fixed in code 2026-10-08,
    for EVERY date it stores, not only these two.** "In code" is the claim: it
    reaches a browser when that browser loads the shell carrying it (the
    version is assigned at merge — read `SHELL_VERSION` in `sw.js`, not this
    line), and a browser on an older shell sends its device clock exactly as
    before. **That is why the ±12 h window stays. Do not narrow it on the
    strength of this change.**
    - **The defect was much wider than create and close.** The rules compare
      a client-supplied date with `now` 185 times; 92 of those allow five
      seconds of lead and no more, most with a floor as well (2 min for
      `members` and `pool`, 30 min for an answer, ±5 s for `stageAt`). The
      client sent `Date.now()`. So a participant whose laptop was a minute
      fast could not JOIN: `members` and `pool` were refused, the waiting
      screen showed anyway, and a `permission_denied` in the console was the
      only trace. Answers, votes, chat turns, stage timers and withdrawals
      went the same way. Reproduced on the emulator before any code changed,
      with the page's clock moved: at ±1 h `created` landed an hour wrong; at
      ±13 h the create form and "Sessions you created → Close" both failed.
    - **How.** `serverNow()` in `lib.js` is `Date.now()` plus the offset the
      SDK publishes at `.info/serverTimeOffset` (subscribed in `dbInit()`,
      shared mode only; the scenario editor is a separate page and keeps its
      own, subscribed by its first save and NOT at page load — touching the
      database is what opens the realtime connection, and an editor tab left
      open would hold one of the plan's simultaneous connections for
      nothing). A NUMBER, deliberately not `ServerValue.TIMESTAMP`: the
      placeholder is an object until the server replaces it, LocalDB would
      store that object as the date, and some sixty sites read back, sort by
      or subtract what they wrote. The placeholder stays where it already was
      (the password-reset flag, R3-D1). A stored date is also COMPARED on the
      server's clock now — minutes on a stage, the "facilitator may be
      offline" banner, whether a chat reply is new. And the certificate PDF
      prints that clock's day. On the FIRST download that is the day its
      published record carries and `verify.html` shows; the record is
      write-once, so a later download prints its own day and the record
      keeps the first — as before this change, which fixed the clock and
      not which day.
    - **To fake a device clock in a test, replace `Date` itself**, not
      `Date.now()`: the SDK measures its offset with `new Date().getTime()`,
      so overriding `Date.now()` alone builds a device that cannot exist — the
      page sees a wrong clock, the SDK an honest one, and every write is
      refused for a reason no real device has. And a callback passed to
      `.on("value")` runs SYNCHRONOUSLY when the value is cached, before the
      handle `.on()` returns can be assigned: the first version of the control
      test hung on exactly that, and read as "the SDK is broken on a slow
      clock".
    - **Offset not known = device clock.** It arrives with the connection
      handshake, before any read can resolve, and every flow that stores a
      date reads first (the code probe, the uniqueness check, the head-count
      before a close). That is an observation about today's flows, not
      something a test enforces: a write composed before any read is dated by
      the device. A device whose clock is CHANGED mid-session keeps the old
      offset until its socket reconnects.
    - **Every lazy chunk that dates a write carries a one-line fallback**
      (`if (typeof serverNow !== "function") window.serverNow = …`). After a
      deploy, a page already past the splash is not reloaded, and it asks for
      its lazy chunks from the network: NEW chunk, OLD `lib.js`. Without the
      line, the dashboard on such a page could not close the session and the
      chat would not start. **Any new global a lazy chunk takes from the
      eager shell needs the same thought** — `sw.js` matches cache entries
      with `ignoreSearch: false`, so a precached chunk is never what answers
      a `?v=` request.
    - **The helper is in `lib.js`, not `pure-utils.js`**, because
      `pure-utils.js` is also the verify page's and carries that page's own
      version marker: touching it forces a second bump. For the same reason
      `minsSince()` there was left alone and now has no caller in the app;
      the dashboard uses `minsSinceStored()`.
    - **The two close messages** no longer blame the connection, or tell a
      facilitator to run `firebase deploy`, when the SERVER refused the write
      (`code === "PERMISSION_DENIED"`); they say it refused and what to do.
      **A refusal has more than one cause, so the list checks before it
      speaks:** a session ended from elsewhere since the list was drawn is
      refused too (`closed` is write-once), and is reported as already
      closed and pruned — the first version told its facilitator to open it
      with the password and end it from the dashboard.
    - **Still open — proposed on the PR, not done:** a refused `created` still
      leaves a partial session, because the create batch issues its writes
      together. Awaiting `created` before the rest would stop that; it changes
      the ordering every session creation passes through. The create form's
      own message belongs with it: it still says "check your connection" for
      any failure, a rules refusal included. And the dashboard still
      downloads the archive again on every retry of a failed close.
    - `Verify:` `node --test tests/server-time.test.js` — the helper; an
      INVENTORY of the device-clock reads left in the client, so a new one
      fails until someone says what it is for; and the dated fields, derived
      from the rules. **The inventory is a TEXT check, and sees what is
      spelled:** `Date.now`, and any `new Date` with no argument that is not
      formatted on the spot. Its first version listed the ways of turning a
      Date into a number instead, and a review put `(new Date()).getTime()`,
      `new Date() - 0` and `Date.parse(new Date())` into `createSession()`
      with the suite still green. It flags the source now, not the
      conversion. A clock reached through something that does not spell it —
      an alias beyond the plainest, a helper in another file, a Date object
      handed in — still gets past, and always will. For the fields it
      exercises, the emulator spec is what holds: there the date is read
      back from the database. `tests-e2e/emulator/device-clock.spec.js`
      — the real client with its clock ±1 h and ±13 h creates, joins,
      advances, writes and closes, every refusal paired with an allow. Those
      test the REPO. Live: set a device's clock an hour ahead, join a session
      and read `pool/<clientId>/at`. Not done here — it needs a session.
  - **Purge (the half that closes it — a rule cannot reach a session already in
    the database):** `scripts/lib/session-retention.js` treats a date more than
    24 h ahead as impossible and the session as due. The tolerance is a day on
    purpose: with a small one, a session created shortly before the run by a
    laptop with a fast or wrong-zone clock would be deleted. The job prints
    `Dated in the future: N session(s)` — a count, in QUIET mode too.
    ⚠️ "03:17 UTC" is the CRON, not when it runs: the six scheduled runs before
    2026-10-07 started between 09:10 and 10:28 UTC. After a morning merge the
    first live purge can be within the hour.
  - `Verify:` `node --test tests/session-retention.test.js` (runs the real
    script on two dates five years apart; holds the tolerance above the rules'
    allowance and the window wide enough for a wrong time zone) and
    `tests-e2e/emulator/session-date-bounds.spec.js` (every denial paired with
    an allow; a device eight hours off creates and closes; so does the real
    client). Those test the REPO. For the live system:
    - rules: `gh run view <deploy run> --log | grep -F 'released successfully'`.
      NOT `grep 'Database rules deployed|NOT deployed'`, which this entry first
      gave: the workflow echoes its own script, so both strings are in the log
      of EVERY run, success or failure. Tried on a real run.
    - purge: the first scheduled `cleanup-stale-sessions` log after merge. A
      `Dated in the future: N` line means sessions already carried such a date.
      Its absence means none did ONLY if the `Backup gate:` line says OK — a
      BLOCKED gate skips the session pass whole, dry run included, and the
      line is then absent whatever the database holds. The count before merge
      is on PR #438 (a dry run of the branch); the live database was not
      otherwise queried.
  - **Still unbounded, and NOT read by any deletion job today:** `summary.at`,
    `pool/$cid/consent/at`, `users/$uid/history/$code/joinedAt`. Bound one
    before a retention job starts reading it, not after. (The client dates all
    three from the server's clock since 2026-10-08; the RULES still accept any
    number, and it is the rules a retention job would be relying on.)
- `answers/.../edits/$editId` has no explicit owner check (possible
  collaborative-edit by design — decide + document).

**Round-3 — re-confirmed ACCEPTED (no change):**
- `credentials/$certId` public read: the verification page needs it; the parent
  collection is `.read:false` (no listing) and published cert IDs are now
  crypto-random + persisted (see the "Accepted by design" note above; the
  deterministic-id gap was **FIXED 2026-07-24**), so it's a genuine
  "know-the-ID-to-read-it" feature — not an enumerable oracle, and no longer
  classmate-recomputable for new certs. ⚠️ It exposes **five** fields, not two —
  `nameHash`, `session` (the session CODE), `sessionLabel`, `at`,
  `retentionUntil`. See the corrected note under "Accepted by design" above;
  this bullet carried the same understatement until 2026-08-19.
- `sessions/<code>/adminPasswordHash` `.read:auth!=null`: the value is a
  non-secret random marker (real hash is in the unreadable `adminSecrets/`);
  cross-session read leaks only "this session has admin configured".
- `sharedScenarios` readable by any authed user (opt-in facilitator sharing);
  `ownerName` is capped at 80 chars — confirm the facilitator consent flow
  discloses that a display name may be visible to participants.

**Round-4 review (2026-05-30) — verification pass on R3 + two residuals fixed:**
- The R3 recovery-race fix was confirmed **correct + complete** (uid binding on
  all 4 hash rules, code-gate intact, no forge path; supply-chain, eval removal,
  retentionUntil all re-verified). ⚠️ **"Code-gate intact, no forge path" did
  not hold, and the reviews of that day did not see why:** the gate compares a code the
  client has to PRESENT, and until 2026-10 it presented it in a node every
  member of the session could read. Nobody needed to forge a code they could
  read. See "THE RECOVERY CODE WAS READABLE BY EVERY SESSION MEMBER" under
  Known security follow-ups. Two residuals found and fixed:
  - **Initial-set race (MEDIUM)**: the `!data.exists()` branch of the four hash
    rules wasn't uid-bound — an attacker could race the create-flow gap to set
    the admin hash first. Now guarded by `creatorUid == auth.uid` (creatorUid is
    written before the hash). Emulator-tested.
  - **`currentUser` null self-DoS (LOW)** in the reset write sites — guarded.
- Added tests: initial-set creatorUid-bound race; forged-uid (`uid != auth.uid`)
  denial at `_superadminReset`. Remaining open item is the *documented*
  defense-in-depth set above (`$other` sentinels, remaining org parity).
