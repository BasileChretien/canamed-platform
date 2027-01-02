# hfPatient proxy — Module A's simulated patient, without a Blaze plan

Firebase Cloud Functions v2 run on Cloud Run, which requires a **Blaze (billing)
plan**. This project's billing trial closed on **2026-08-27** and was
deliberately not renewed, so the `hfPatient` callable cannot start: a request
gets Google's generic HTML *500 Server Error* with **no application logs at
all**, and Module A's chat degrades to the stub patient on every turn.

Silently, which is the dangerous part. The chat bridge treats any backend
failure as "unavailable" and falls back, so students get a patient who answers a
*different question than the one they asked*. It reads as an incoherent patient,
not as an outage.

This directory is the same handler, hosted somewhere free.

---

## Host: Scaleway `fr-par` (Paris)

`functions/index.js` and `modA-llm-init.js` both record a deliberate decision to
keep participants' free-text chat **inside the EEA**, taken partly because
Japan's APPI Art. 28 equivalent-protection list covers only the EEA and the UK.
The model leg follows the same decision: the proxy may send to
`api.scaleway.ai` and to no other host.

**Scaleway is a French provider and `fr-par` is Paris.** The proxy runs there,
and so does the model (Scaleway Generative APIs), so one company relays the
chat and runs its model. Free tier for the function itself: **1,000,000
requests and 400,000 GB-s per account per month** — orders of magnitude above
workshop traffic.

A free **Cloudflare** Worker cannot honour that commitment: Workers run at
whichever edge PoP is nearest the visitor, and restricting execution to the EU
needs Regional Services / the Data Localization Suite, an **Enterprise** add-on.
The `cloudflare/` adapter is kept for local development and ships **disabled**.

⚠️ Scaleway requires a payment method and identity verification to open an
account, even for free-tier use. Free-tier usage is not billed, but the card is
not optional.

---

## What is preserved from the callable, and what is not

| control | callable | proxy |
| --- | --- | --- |
| Caller identity | `request.auth.uid` via the Functions SDK | `verifyFirebaseIdToken()` — RS256 via WebCrypto, `aud`/`iss` bound to the project |
| Room membership | `roomOf/<uid>` via admin SDK | same claim over RTDB REST, read with the **caller's own** token |
| Per-uid + per-session limits | RTDB counters via admin SDK | RTDB counters, **increment-only** by database rule |
| **Global daily cap** | RTDB counter via admin SDK | **moved to the Scaleway usage budget** — see below |
| Model API key | Secret Manager | Scaleway secret; never in source, never in the browser |
| Server-authoritative prompt guard | `hf-helpers.js` | **the same file**, imported, not copied |
| EU recipient | `applyProviderPin` | `isAllowedLlmUrl`: any host but `api.scaleway.ai` is refused |
| **App Check** | available | **absent** — see below |

**No service-account key is used, on purpose.** Reproducing the admin-SDK read
would mean putting a Google service-account key on a third-party host — a
full-database credential, far more dangerous than the API key it would be
protecting. The membership value still comes from the *database*, never from the
request body, so a client cannot assert its way into another room.

**The rate-limit counters are written with the caller's own token, and the
database rules are what make that safe.** `rateLimits` is increment-only: a
write is allowed only when it is exactly `data + 1`. A participant can make
their own counter larger (self-harm) but cannot reset it. That rule also makes
the increment *atomic* — a concurrent writer's stale `N+1` is rejected and
retried, where an eventually-consistent KV would silently lose it.

**App Check is genuinely gone on this path.** A raw `fetch` cannot mint the
token, and a proxy off Google's platform could not verify one. That is why the
client requires an explicit `acknowledgeUnsafe: true`. It costs nothing *today*
— App Check is in *Monitor*, and reCAPTCHA has been consent-gated off since
shell v148, so no client mints a token at all — but it must stay a conscious
choice, not a silent downgrade.

### ⚠️ REQUIRED: set a usage budget on Scaleway

The callable enforced a global 4000-turn/day ceiling on the inference bill. The
proxy **cannot**, and this is a relocation rather than an omission:

- Its counters are written with the caller's own token. A cross-user counter
  would be forgeable *upward* by any participant, who could push it past the cap
  and switch the chat off for the whole platform for the rest of the day —
  turning a cost control into a one-caller denial of service.
- A counter only the proxy could write means a proxy-held secret with database
  write access, i.e. the service-account key this design refuses to deploy.

So the ceiling moves to the layer that can actually enforce it: **the usage
budget in the Scaleway console** (AI > Generative APIs > *Rate limit* tab >
*Edit limits*: daily and monthly budget per API key, in tokens or money). It
cannot be forged by a participant and bounds the real quantity.

Scaleway enforces it for each API key, so a second key has its own budget: delete
the old key when you rotate, and check the limit again after creating a new one.

**Set it before you enable the chat.** The per-uid limits still bound one
participant to 200 turns/day, but nothing else bounds 30 participants across
several sessions. When the budget is spent the chat falls back to the stub
patient, so do not set it below what one session needs.

**What it costs.** One turn is about 2,000 tokens (estimated from the prompt's
length: ~6,500 characters of instructions plus recent turns). Scaleway gives
1,000,000 free tokens, about 500 turns; its pages do not say that this renews,
and "every new customer" suggests it does not. After that,
`llama-3.3-70b-instruct` is listed at EUR 0.90 per million tokens: about EUR 0.30
for four rooms of 40 turns. Prices read 2026-12-23; check the console.

---

## Deploy

Prerequisites: a Scaleway account and the `scw` CLI (`scw init`). **You** create
the account and hold the credentials.

### 1. Build the package

**Do not zip `proxy/` directly.** `src/handler.js` imports `hf-helpers.js` from
*outside* this directory — deliberately, so the prompt guard and the LLM_URL
allowlist cannot drift from the Cloud Function's copy — so a zip of `proxy/`
alone is missing that file and the function dies at load. The build vendors it
into the package (and only into the package; git keeps one copy):

```bash
node proxy/build-package.cjs
```

That writes `proxy/dist/` with the adapter at the **root**, so the function's
handler setting is simply `handler.handle` — no subdirectory path to get wrong.
Then:

```bash
cd proxy/dist && zip -r ../hf-patient-proxy.zip .
```

`tests/proxy-build.test.js` builds the package and **runs it**, because the two
ways this breaks (a path escaping the package, and the CommonJS helper being
parsed as ESM next to the ESM core) both look fine on inspection and fail only
at load — where the client reports them as the stub patient, silently.

### 2. Create the function

Create a Functions namespace in **`fr-par`** (once), then a function with
runtime **`node22`**, handler **`handler.handle`**, and these variables:

| variable | value |
| --- | --- |
| `FIREBASE_PROJECT_ID` | `canamed-69785` |
| `RTDB_URL` | `https://canamed-69785-default-rtdb.europe-west1.firebasedatabase.app` |
| `MODA_LLM_ENABLED` | `true` (the panic button — `false` + redeploy falls every client back to the stub) |
| `LLM_MODEL`, `LLM_MODEL_JA` | *optional.* Default `llama-3.3-70b-instruct` for both. Use a model that does not reason before answering |
| `LLM_URL` | *optional.* Default `https://api.scaleway.ai/v1/chat/completions`; any other host is refused |
| `ALLOWED_ORIGINS` | `https://canamed-69785.web.app,https://canamed-69785.firebaseapp.com` |

and `LLM_API_KEY` as a **secret**, not a plain variable. It is the *secret key* of
a Scaleway IAM API key. Create it for a dedicated IAM **application** whose policy
holds only the **`GenerativeApisModelAccess`** permission set on this project: a
key made for your own user can do everything you can. If you give the key an
expiry date, put it in the calendar; on that day the chat falls back to the stub
patient, with only a small line under the chat box to say so.

⚠️ **Check that the policy names the application.** The console lets you save a
policy with no principal, and it then grants nothing: every call is refused with
403. In IAM > Policies, the policy's **Principal** column must show the
application, not "No". This is what failed on the first live test (2026-12-24).

The default `LLM_URL` addresses the organisation's **default** project. If the
policy covers another project, put that project's ID in the address:
`https://api.scaleway.ai/<project-id>/v1/chat/completions`.

⚠️ **Scaleway's Settings page has a second confirmation dialog.** Until "Save
settings" is confirmed too, nothing is applied. Reload the page to check.

Then deploy the database rules, which the counters depend on:

```bash
cd docs/Third_session/PBL_platform && firebase deploy --only database
```

Without that step every rate-limit write is refused and the proxy fails closed —
the chat will not work at all. That is deliberate: failing closed beats serving
unmetered.

### Moving an existing deployment off Hugging Face

The `HF_TOKEN`, `HF_URL`, `HF_MODEL`, `HF_MODEL_JA` and `HF_PROVIDER` settings are
no longer read. In this order:

1. create the Scaleway key and set the usage budget;
2. add `LLM_API_KEY`, upload the new package and deploy;
3. run the checks under "Verify it actually works";
4. **only then** merge the change that publishes privacy notice PIS v15, which
   says no company but Scaleway runs the chat's model. The other order publishes a notice
   that is not yet true;
5. delete the `HF_*` settings and revoke the Hugging Face token.

## Point the platform at it — TWO edits, both required

1. `docs/Third_session/PBL_platform/firebase-config.js`:

   ```js
   window.CANAMED_LLM_PROXY = {
     url: "https://<your-function>.functions.fnc.fr-par.scw.cloud",
     acknowledgeUnsafe: true
   };
   ```

2. The `connect-src` directive of the CSP in `index.html` — add that **exact
   origin**.

Miss the second and the browser blocks every request; because the bridge falls
back on any failure, the room silently gets the stub patient with nothing in the
UI to explain why. `tests/llm-proxy-config.test.js` fails the build when these
two disagree, precisely because that failure is otherwise invisible.

Then bump the PWA shell (`sw.js`, `script-loader.js`, `index.html` `?v=`) or
returning browsers keep serving the cached bundle without the change.

---

## Verify it actually works

A green deploy is not evidence. Check all three:

```bash
# 1. Unauthenticated POST must be REFUSED by the handler itself.
#    "auth required" is the handler's own message, so seeing it proves the
#    request reached the code rather than being stopped in front of it.
curl -s -X POST -H 'Content-Type: application/json' -d '{"data":{}}' \
  https://<your-function>.functions.fnc.fr-par.scw.cloud
# {"error":{"message":"auth required","status":"UNAUTHENTICATED"}}
```

2. From a real room in the browser, send one **EN** and one **JA** turn. A
   coherent, in-character reply that answers the question you asked means the
   whole chain worked. An answer to a *different* question is the stub — the
   backend is not being reached.

3. Read the reply's `provider` and `model` fields (browser dev tools > Network >
   the POST to the function). `provider` must be `scaleway`; it is only set when
   the model answered. `model` is echoed from Scaleway, which reroutes a retired
   model id to a replacement, so a different name there means the model changed.

   ⚠️ **A plausible in-character reply is NOT proof the model answered.** The
   stub is scenario-aware, so it also sounds like the patient. Ask something
   unscripted the canned text could not cover — "if your pain were a colour,
   which would it be?" — and see whether the answer engages with it. That, or
   the `provider` field, is the real test.

   If a call fails, the response carries `upstreamStatus`: 401 or 403 is the key
   or its permissions (first check that the policy has a principal, then the
   project, then that the *secret* key was saved and not the access key), 404 an
   unknown model, 429 the rate limit or a spent budget, 400 a field the model
   rejects.

   **Do this before every session.** Nothing monitors the model, and a dead
   backend looks like a working patient.

## Cold starts

Measured 2027-01-02. After 25 minutes alone, an empty `OPTIONS` request was
answered in 18.3 s and the next in 2.5 s. Once awake, a question takes about 1.5 s,
and about 4 s when it is the first that a copy answers.
Scaleway closes a function after **15 minutes** without a request, and its extra
copies after **30 seconds**; one copy handles **one request at a time**, so rooms
that ask together need several.

The pages keep it awake (shell v234): the facilitator's sends one empty `OPTIONS`
per room (six at most) every 20 s while the session is open, for six hours at
most; a student's sends one when the notice above the chat is accepted, and one at
each room entry once it has been accepted in that browser (on a shared computer,
perhaps by an earlier student). They carry no body and no sign-in, and never reach
the database or the model. A browser may slow the timer of a tab hidden for more
than five minutes to about one a minute: the relay stays awake, its extra copies
may not (not measured). A session of
2 h 30 with six rooms is about 2,700 requests, of the 1,000,000 free each month.
On the live site, after 18 to 19 minutes alone, the first question of a session took
4.1 s with these calls and 15.7 s without.

Two settings of the function should shorten what is left, by Scaleway's own advice
(not tried yet): **sandbox v2**, and more **memory**, which also sets the processor
(256 MB comes with 140 mVCPU, 2048 MB with 1120). Memory counts against the free
400,000 GB-s a month: at 2048 MB, 1,000 questions of 2 s use about 4,000. Do not
leave the minimum scale at 1: an idle copy is billed.

## Legal follow-ups

Drafts for these are in `docs/Third_session/PBL_platform/legal/`:

- **Scaleway now runs the model as well as the relay** (privacy notice PIS v15,
  `record-of-processing.md` rows P2 and 7). Hugging Face and OVHcloud receive
  nothing. The DPA and DPIA drafts carry a dated note and still need review.
- The EEA-residency statement stays **accurate** on this host — which is the
  main reason to prefer it over Cloudflare.
