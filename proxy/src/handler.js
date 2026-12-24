/* handler.js — the hfPatient LLM proxy, off Google's platform.
 *
 * ── WHY ──────────────────────────────────────────────────────────────────
 * Firebase Cloud Functions v2 run on Cloud Run, which requires a Blaze
 * (billing) plan. The project's billing trial closed on 2026-08-27 and was
 * deliberately not renewed, so `hfPatient` cannot start at all and Module A's
 * chat degrades — silently — to the stub patient on every turn. This is the
 * same feature, hosted somewhere that is free.
 *
 * ⚠ PORT, NOT REWRITE. Every security control the callable carried is
 * reproduced here, because dropping any of them turns this into an open relay
 * for the model API key — a spendable credential. The pure logic is IMPORTED from
 * functions/lib/hf-helpers.js rather than copied, so the server-authoritative
 * system guard, the LLM_URL allowlist, message validation and the roomOf claim
 * comparison cannot drift between the two deployments. tests/llm-proxy.test.js
 * fails if this file re-declares any of them.
 *
 *   callable gave us                    here it is
 *   ─────────────────────────────────   ────────────────────────────────────
 *   request.auth.uid (SDK-verified)     verifyFirebaseIdToken() — Web Crypto
 *   _verifyMembership via admin SDK     RTDB REST read, authorised by the
 *                                       CALLER'S OWN token (see below)
 *   RTDB counters via admin SDK         injected KV store; REQUIRED, fails
 *                                       closed when absent
 *   HF_TOKEN in Secret Manager          LLM_API_KEY in the host secret store, never in source
 *   App Check                           NOT AVAILABLE off Google — see README
 *
 * ── THE MEMBERSHIP READ IS DONE WITH THE CALLER'S TOKEN, ON PURPOSE ──────
 * The callable read `roomOf/<uid>` with admin credentials. Reproducing that
 * would mean putting a Google SERVICE ACCOUNT KEY on a third-party host — a
 * full-database credential, far more dangerous than the API key it is
 * protecting, and a much worse thing to leak. Instead the proxy reads the
 * claim over RTDB REST using the caller's own ID token.
 *
 * That is not weaker for THIS check, and the reason is worth stating: the
 * value still comes from the DATABASE, never from the request body, so a
 * client cannot assert its way into another room. The rules let a participant
 * read their own claim, and the proxy compares the room the DATABASE returns
 * against the room the caller claims. A caller who forges the body fails the
 * comparison; a caller with no claim gets no room. What the caller's token
 * cannot do is read someone ELSE's claim — which this check never needs.
 */

import helpers from "../../docs/Third_session/PBL_platform/functions/lib/hf-helpers.js";
import { verifyFirebaseIdToken } from "./firebase-jwt.js";
import { rtdbStore } from "./stores.js";

const {
  isAllowedLlmUrl, validateMessages, buildMessages, normLang,
  dayKey, roomClaimPath, roomClaimMatches, stripReasoning
} = helpers;

/* Kept in lockstep with functions/index.js — a divergence here would silently
 * change the cost ceiling or the persona's behaviour on one deployment only.
 * tests/llm-proxy.test.js pins these against the function's own source. */
export const LIMITS = {
  MAX_REPLY_CHARS: 600,
  RATE_LIMIT_TURNS: 40,              // per uid, per hour
  RATE_LIMIT_WINDOW_MS: 60 * 60 * 1000,
  SESSION_RATE_LIMIT_TURNS: 250,     // per session, per hour
  RATE_LIMIT_DAILY_TURNS: 200        // per uid, per UTC day
};

/* ⚠ THE GLOBAL DAILY CAP IS NOT ENFORCED HERE — IT MOVED TO SCALEWAY.
 *
 * The callable held a cross-user counter (HF_GLOBAL_DAILY_CAP, 4000/day) as a
 * ceiling on the inference bill. It could do that because the admin SDK gave
 * it a store NO CLIENT could write. The proxy has no such store, and that is
 * not an oversight to route around:
 *
 *   - Its counters live in RTDB, written with the CALLER'S OWN token. A
 *     shared, client-writable counter is forgeable UPWARD, so any participant
 *     could push it past the cap and switch the chat off for the whole
 *     platform for the rest of the day — trading a cost control for a
 *     one-caller denial of service. (The per-uid counters do not have this
 *     problem: inflating your own only restricts you.)
 *   - A store only the proxy can write means a proxy-held secret with write
 *     access to the database — i.e. a Google service-account key on a
 *     third-party host, which is the thing handler.js's header refuses to do.
 *
 * So the ceiling moved to the layer that can actually enforce it: the
 * USAGE BUDGET IN THE SCALEWAY CONSOLE. That is a cap set at the
 * party doing the billing, it cannot be forged by a participant, and it
 * bounds the real quantity (money) rather than a proxy for it (turns).
 *
 * ⚠ IT IS THEREFORE A REQUIRED SETUP STEP, not an optional hardening — see
 * proxy/README.md. Skip it and there is no cost ceiling at all: the per-uid
 * limits still bound one participant to 200 turns/day, but nothing bounds
 * 30 participants x N sessions.
 *
 * The per-uid and per-session limits below are unchanged and still enforced. */

/* Scaleway Generative APIs, called DIRECTLY (2026-12).
 *
 * Until then this went through Hugging Face's router with the model pinned to
 * OVHcloud. That stopped being usable, and stopped being what the notice said:
 *   - Hugging Face no longer lists OVHcloud as a provider for any model, so a
 *     pinned request has nowhere to go and every room gets the stub patient;
 *   - Hugging Face now routes chat through OpenRouter (US), a recipient
 *     participants were never told about;
 *   - OVHcloud retires this model on 2027-02-10, so calling it directly would
 *     only have moved the date.
 * Scaleway serves the same model from Paris and already hosts this proxy, so
 * ONE company now relays the chat and runs the model, already named in the
 * notice, inside the EEA. (Turns are also saved in the Realtime Database.)
 *
 * Llama-3.3-70B-Instruct because it does NOT reason before answering. A
 * reasoning model spent its whole token budget thinking and returned nothing
 * visible, which every room saw as the stub patient (Qwen3.5-9B, 2026-09-01).
 *
 * ⚠ Its Japanese is unofficial (Meta lists 8 languages, not JA) but tested
 * natural and idiomatic. Re-check if the JA cohort reports awkward phrasing;
 * LLM_MODEL_JA changes the Japanese model alone.
 * ⚠ The model is NAMED in the DPA — changing it means changing that too. */
const LLM_DEFAULT_URL = "https://api.scaleway.ai/v1/chat/completions";
const LLM_DEFAULT_MODEL = "llama-3.3-70b-instruct";
/* Reported with every real answer. A constant is honest here only because
 * isAllowedLlmUrl refuses every other host. */
const LLM_PROVIDER = "scaleway";
/* 45s, up from the callable's 25s, which timed out on a slow upstream. It leaves
 * headroom without letting a wedged request hold an instance for long. If
 * replies routinely approach this, the model is the problem, not the budget. */
const TOTAL_BUDGET_MS = 45_000;

/* Mirrors the callable's PROMPT_VERSION so the two can be told apart in the
 * metrics, and so "which deployment answered this turn" is answerable. */
export const PROMPT_VERSION = "modA-llm@2.6-proxy";

function json(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: { "Content-Type": "application/json" }
  });
}

/* The callable protocol the client already speaks: errors come back as
 * { error: { message, status } }. Keeping the shape means the client's
 * existing error handling — and its stub fallback — works unchanged. */
function callableError(message, status, httpStatus) {
  return json({ error: { message, status } }, httpStatus);
}

/* CORS: the platform is served from a different origin to the proxy, so the
 * browser preflights. The allowlist is EXPLICIT — `*` would let any site on
 * the internet spend the model budget using a victim's token. */
function corsHeaders(origin, allowed) {
  const ok = allowed.includes(origin);
  return ok
    ? {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Headers": "Content-Type, Authorization",
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Access-Control-Max-Age": "86400",
        // Different origins get different bodies; without this a shared cache
        // could serve one origin's CORS headers to another.
        "Vary": "Origin"
      }
    : null;
}

function withHeaders(res, extra) {
  if (!extra) return res;
  const h = new Headers(res.headers);
  for (const k of Object.keys(extra)) h.set(k, extra[k]);
  return new Response(res.body, { status: res.status, headers: h });
}

/* ── rate limiting ────────────────────────────────────────────────────────
 * The callable kept counters in RTDB via the admin SDK. The proxy has no
 * admin credentials (see the header), so it drives a store with what it does
 * hold — the caller's own token. stores.js has the backends.
 *
 * REQUIRED, not optional. Without a SHARED store each instance counts only
 * its own traffic, so the limits would silently become per-instance — the
 * kind of control that looks present and enforces nothing. An absent store
 * therefore refuses service rather than serving unmetered, mirroring
 * BACKUP_REQUIRE_GCS elsewhere in this repo.
 *
 * The counters are structured ({scope, id, bucket}) rather than flat keys
 * because rtdbStore has to turn them into PATHS whose ownership the database
 * rules can check; a flat "u:<uid>:<hour>" string cannot be authorised.
 *
 * The BUCKET is the window — an hour or a UTC day is baked into the key — so
 * a counter simply stops being consulted when its window passes. No sliding
 * window, no reset logic. See the global-cap note above LIMITS for what is
 * deliberately NOT enforced here. */

export async function checkRateLimits(store, uid, sessionCode, now, caps) {
  const c = caps || LIMITS;
  const hourBucket = "h" + Math.floor(now / c.RATE_LIMIT_WINDOW_MS);
  const day = "d" + dayKey(now);

  /* Counters are structured rather than flat strings so rtdbStore can turn
   * them into paths the database rules can authorise — see stores.js. */
  const perUidHour = await store.increment({ scope: "uid", id: uid, bucket: hourBucket }, 2 * 3600);
  if (perUidHour > c.RATE_LIMIT_TURNS) return { ok: false, scope: "uid-hourly" };

  const perUidDay = await store.increment({ scope: "uid", id: uid, bucket: day }, 2 * 24 * 3600);
  if (perUidDay > c.RATE_LIMIT_DAILY_TURNS) return { ok: false, scope: "uid-daily" };

  const perSession = await store.increment({ scope: "session", id: sessionCode, bucket: hourBucket }, 2 * 3600);
  if (perSession > c.SESSION_RATE_LIMIT_TURNS) return { ok: false, scope: "session-hourly" };

  return { ok: true };
}

/* ── membership ───────────────────────────────────────────────────────────
 * Same validation as the callable's _verifyMembership, including the room-id
 * rule that allows spaces: the platform's room keys are "Room 1", "Room 2",
 * and an over-strict regex here rejects every legitimate room and 403s the
 * whole feature (that bug has already been paid for once). */
export async function verifyMembership(idToken, body, env, deps) {
  const d = deps || {};
  const code = String((body && body.roomCode) || "").trim();
  const roomId = String((body && body.roomId) || "").trim();
  const orgSlug = body && body.orgSlug ? String(body.orgSlug).trim() : "";
  if (!code || !roomId) return null;
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(code)) return null;
  if (!/^[^.#$[\]/]{1,40}$/.test(roomId)) return null;
  if (orgSlug && !/^[A-Za-z0-9_-]{1,40}$/.test(orgSlug)) return null;

  if (!env.RTDB_URL) return null;   // misconfigured: deny, never default-allow
  const uid = d.uid;
  const path = roomClaimPath(code, orgSlug, uid);
  const url = `${env.RTDB_URL.replace(/\/$/, "")}/${path}.json?auth=${encodeURIComponent(idToken)}`;
  const res = await (d.fetch || fetch)(url);
  // A non-200 is a denial or an outage; either way it is NOT authorisation.
  if (!res.ok) return null;
  const claim = await res.json();
  return roomClaimMatches(claim, roomId) ? { code, roomId, orgSlug } : null;
}

/* A blank value counts as unset: hosts routinely surface a declared-but-empty
 * variable as "", and an empty dashboard field is a typo, not a decision. */
function setting(value, fallback) {
  const v = String(value == null ? "" : value).trim();
  return v || fallback;
}

function llmModel(env, lang) {
  const base = setting(env.LLM_MODEL, LLM_DEFAULT_MODEL);
  return lang === "ja" ? setting(env.LLM_MODEL_JA, base) : base;
}

/* Strip a leading "Name:" the model sometimes prefixes, then the reasoning
 * block Qwen3.x can still emit despite chat_template_kwargs, then cap length.
 * Order matters: stripReasoning must run before the length cap or a long
 * <think> block would consume the whole budget. */
export function sanitiseReply(raw, characterName) {
  let text = stripReasoning(String(raw == null ? "" : raw)).trim();
  if (characterName) {
    const re = helpers.buildRolePrefixRe(helpers.safeCharacterName(characterName));
    if (re) text = text.replace(re, "").trim();
  }
  if (text.length > LIMITS.MAX_REPLY_CHARS) {
    text = text.slice(0, LIMITS.MAX_REPLY_CHARS).replace(/\s+\S*$/, "") + "…";
  }
  return text;
}

export async function handleRequest(request, env, deps) {
  const d = deps || {};
  const now = d.now ? d.now() : Date.now();
  const doFetch = d.fetch || fetch;
  const allowedOrigins = String(env.ALLOWED_ORIGINS || "")
    .split(",").map(s => s.trim()).filter(Boolean);
  const origin = request.headers.get("Origin") || "";
  const cors = corsHeaders(origin, allowedOrigins);

  if (request.method === "OPTIONS") {
    // A preflight from a disallowed origin gets no CORS headers, so the
    // browser blocks the real request. Answering 204 regardless keeps the
    // proxy from looking like an origin scanner.
    return withHeaders(new Response(null, { status: 204 }), cors);
  }
  if (request.method !== "POST") return callableError("method not allowed", "INVALID_ARGUMENT", 405);
  // Reject cross-origin callers BEFORE doing any work, including before token
  // verification — an unlisted origin must not be able to probe timing.
  if (origin && !cors) return callableError("origin not allowed", "PERMISSION_DENIED", 403);

  const reply = (body, status) => withHeaders(json(body, status), cors);
  const fail = (m, s, h) => withHeaders(callableError(m, s, h), cors);

  // 1) Approval gate — the panic button, mirroring MODA_LLM_ENABLED.
  if (String(env.MODA_LLM_ENABLED) !== "true") {
    return reply({ result: { reply: "", state: "disabled", error: "MODA_LLM_ENABLED is off" } });
  }

  /* 1b) Required configuration, checked UP FRONT.
   *
   * RTDB_URL is required UNCONDITIONALLY, not just when the default store is
   * in use. An earlier version only demanded it when no store was bound, but
   * verifyMembership ALWAYS reads the roomOf claim over RTDB — so binding a
   * KV store without RTDB_URL left every legitimate caller with a
   * "not a member of the claimed room" 403, which points the operator at the
   * wrong problem entirely.
   *
   * It must also be HTTPS. The RTDB REST calls carry the caller's Firebase ID
   * token as a QUERY PARAMETER (?auth=...), which is how that API takes
   * credentials; over plaintext that token is readable by anything on the
   * path, and it is the credential the whole membership check rests on. */
  const rtdbUrl = String(env.RTDB_URL || "");
  if (!rtdbUrl || !/^https:\/\//i.test(rtdbUrl)) {
    console.error("[hfPatient-proxy] RTDB_URL must be set and must be https");
    return reply({ result: { reply: "", state: "error", error: "proxy misconfigured" } }, 500);
  }
  if (!env.FIREBASE_PROJECT_ID) {
    console.error("[hfPatient-proxy] FIREBASE_PROJECT_ID is not configured — cannot verify tokens");
    return reply({ result: { reply: "", state: "error", error: "proxy misconfigured" } }, 500);
  }

  let payload;
  try {
    payload = await request.json();
  } catch (_e) {
    return fail("bad request body", "INVALID_ARGUMENT", 400);
  }
  // The client posts the callable envelope { data: {...} }; accept a bare
  // object too so the endpoint is usable with curl during setup.
  const body = (payload && payload.data) || payload || {};

  // 2) Auth. `auth required` is kept VERBATIM from the callable: the synthetic
  //    uptime probe asserts on that exact string, so changing it would break
  //    the health check silently.
  const authz = request.headers.get("Authorization") || "";
  const idToken = /^Bearer\s+(.+)$/i.test(authz) ? authz.replace(/^Bearer\s+/i, "").trim() : "";
  if (!idToken) return fail("auth required", "UNAUTHENTICATED", 401);

  let uid;
  /* Injectable so the handler's own logic is testable without minting real
   * RS256 tokens. The default is the real verifier — a test seam must never
   * be the thing that decides whether auth happens in production. */
  const verifyToken = d.verifyToken || verifyFirebaseIdToken;
  try {
    ({ uid } = await verifyToken(idToken, env.FIREBASE_PROJECT_ID, { fetch: doFetch, now: () => now }));
  } catch (_e) {
    // Never echo the verification error: it tells an attacker which check
    // they failed, which is a free oracle for forging tokens.
    return fail("auth required", "UNAUTHENTICATED", 401);
  }

  // 3) Input shape.
  const lang = normLang(body.lang);
  if (!validateMessages(body.messages)) return fail("bad messages", "INVALID_ARGUMENT", 400);
  let messages = buildMessages(body.messages);
  /* `/no_think` is Qwen's in-prompt switch for skipping its reasoning pass. The
   * default model does not reason, so it changes nothing there; it is kept for
   * an operator who points LLM_MODEL at a Qwen model. stripReasoning is the
   * guarantee — this suppresses the block, that removes it if one appears. */
  messages = messages.map((m, i) =>
    i === 0 && m.role === "system"
      ? { role: "system", content: m.content + "\n\n/no_think" }
      : m);


  // 4) Room membership.
  const member = await verifyMembership(idToken, body, env, { fetch: doFetch, uid });
  if (!member) return fail("not a member of the claimed room", "PERMISSION_DENIED", 403);

  // 5) Per-caller rate limits. FAIL CLOSED when no store is bound.
  /* Default to RTDB, driven with the caller's own token. Nothing extra to
   * provision, no new sub-processor, and the increment-only rule makes it
   * atomic — see stores.js. A host with its own KV can inject one instead. */
  const store = d.store ||
    (env.RATE_STORE || (env.RTDB_URL ? rtdbStore(env.RTDB_URL, idToken, { fetch: doFetch }) : null));
  if (!store || typeof store.increment !== "function") {
    console.error("[hfPatient-proxy] no rate-limit store bound — refusing to serve unmetered");
    return reply({ result: { reply: "", state: "error", error: "proxy misconfigured" } }, 500);
  }
  let rl;
  try {
    rl = await checkRateLimits(store, uid, member.code, now, LIMITS);
  } catch (e) {
    /* A store that cannot be read or written is NOT a reason to serve
     * unmetered — it is the same state as having no store. Fail closed. */
    console.error("[hfPatient-proxy] rate-limit store unavailable:", e.message);
    return reply({ result: { reply: "", state: "error", error: "proxy misconfigured" } }, 500);
  }
  if (!rl.ok) {
    return fail("rate limit exceeded (" + rl.scope + ")", "RESOURCE_EXHAUSTED", 429);
  }

  // 6) Model configuration. The key must never leave for another host.
  const apiKey = setting(env.LLM_API_KEY, "");
  if (!apiKey) return reply({ result: { reply: "", state: "error", error: "LLM_API_KEY not configured" } });
  const llmUrl = setting(env.LLM_URL, LLM_DEFAULT_URL);
  if (!isAllowedLlmUrl(llmUrl)) {
    console.error("[hfPatient-proxy] refusing non-Scaleway LLM_URL");
    return reply({ result: { reply: "", state: "error", error: "LLM_URL misconfigured" } });
  }
  const model = llmModel(env, lang);

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TOTAL_BUDGET_MS);
  try {
    const res = await doFetch(llmUrl, {
      method: "POST",
      headers: { Authorization: "Bearer " + apiKey, "Content-Type": "application/json" },
      signal: ctrl.signal,
      body: JSON.stringify({
        model,
        messages,
        /* 900, not the callable's 320: headroom for a model that reasons first
         * despite the settings above. The visible reply is still capped at
         * MAX_REPLY_CHARS (600) by sanitiseReply. */
        max_tokens: 900,
        temperature: 0.55,
        top_p: 0.9,
        presence_penalty: 0.3,
        stop: ["\nDoctor:", "\n- ", "[INST]", "</s>"],
        /* No `chat_template_kwargs`: Scaleway documents it as unsupported, and
         * sending a field a provider rejects once cost a full outage (HTTP 400
         * on every call). tests/llm-proxy.test.js checks every field sent
         * against Scaleway's documented list. */
        stream: false
      })
    });

    if (!res.ok) {
      /* The provider BODY is still not forwarded (2026-05-30 round-2 review):
       * it can carry account and routing detail the client has no business
       * seeing. The numeric STATUS is different — it is not sensitive, and
       * without it a failing backend is undiagnosable from outside.
       *
       * That mattered immediately: the first live end-to-end test returned
       * "backend unavailable" and there was no way to tell an expired token
       * (401) from an exhausted allowance (402) from a bad model id (404)
       * without redeploying to add a log line. The whole recurring failure in
       * this project is silent degradation — the room gets the stub patient
       * and nobody can see why. A status code is the cheapest possible cure.
       *
       * Scaleway's log tab needs Cockpit provisioned, so console.error alone
       * was not reachable either; this travels back in the response. */
      console.error("[hfPatient-proxy] upstream HTTP " + res.status);
      return reply({ result: {
        reply: "", state: "error",
        error: "backend unavailable",
        upstreamStatus: res.status
      } });
    }
    const data = await res.json();
    const raw = data && data.choices && data.choices[0] &&
      data.choices[0].message && data.choices[0].message.content;
    const text = sanitiseReply(raw, body.characterName);
    if (!text) return reply({ result: { reply: "", state: "error", error: "empty reply" } });

    return reply({
      result: {
        reply: text,
        state: "ok",
        elapsedMs: (d.now ? d.now() : Date.now()) - now,
        promptVersion: PROMPT_VERSION,
        provider: LLM_PROVIDER,
        /* Echoed from upstream, not from our own setting: Scaleway reroutes a
         * retired model id to a replacement, and this is where that shows. */
        model: String((data && data.model) || "").slice(0, 100)
      }
    });
  } catch (e) {
    const aborted = e && (e.name === "AbortError" || /abort/i.test(String(e.message || "")));
    console.error("[hfPatient-proxy] " + (aborted ? "upstream timeout" : "upstream call failed"));
    // Same reasoning as above: name the SHAPE of the failure, never the body.
    return reply({ result: {
      reply: "", state: "error",
      error: "backend unavailable",
      upstreamStatus: aborted ? "timeout" : "network"
    } });
  } finally {
    clearTimeout(timer);
  }
}
