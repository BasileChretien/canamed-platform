/* complete.mjs — POST /complete: tell the LMS a participant finished.
 *
 * ── WHAT IS BELIEVED, AND WHY ────────────────────────────────────────────
 * The browser sends three things and none is taken on trust:
 *
 *   grant     issued by /launch and signed by this gateway. It names the LMS
 *             user, the session code and the line item. Verified here.
 *   idToken   the participant's Firebase sign-in token. Verified against
 *             Google's keys; it yields the uid.
 *   cid       the participant's id inside the session. Checked against the
 *             DATABASE: clientMapping/<cid> must be this uid.
 *
 * Everything else is read from the database with the PARTICIPANT'S OWN token,
 * as proxy/src/handler.js reads room membership: the gateway holds no Google
 * credential, and the values come from the database, never from the request.
 *
 * ── WHAT THE DATABASE CAN AND CANNOT VOUCH FOR ───────────────────────────
 * A participant writes their own membership, room claim, client mapping and
 * post-test record: the rules let them, and nothing in the post-test record
 * proves the workshop happened. On those alone, anyone holding a grant could
 * invent a session and declare themselves finished. So two values that ONLY
 * THE FACILITATOR can write are required as well:
 *
 *   started          the facilitator started the session
 *   rooms/<r>/stage  the facilitator advanced this participant's room to
 *                    stage 2 or later (the earliest a wrap-up can be)
 *
 * What remains is self-attested and is documented as such: a student of the
 * course, in a session their facilitator really ran, can mark their own
 * post-test finished without answering it, once their room is past its first
 * section. Closing that needs the rules to tie `completedAt` to answers, or a
 * facilitator-written stamp.
 *
 * The grant is a bearer token: it is not tied to a Firebase uid, because
 * there is none at launch. Any finished participant of the SAME session who
 * obtained another student's grant could report for that student. The
 * platform keeps the grant out of the address bar and in sessionStorage only.
 *
 * The LMS receives a completion mark and no score: 1 out of 1, "Completed".
 *
 * What this does not bound: a finished participant may call it repeatedly.
 * Each call posts the same score again; the LMS access token is reused, so
 * the token endpoint is not asked each time. There is no free store here to
 * count calls in.
 *
 * ── WHO MAY CALL IT FROM A BROWSER ───────────────────────────────────────
 * Only the platform's own pages. CORS response headers alone do not make that
 * true: they stop another site READING the answer, not sending the request,
 * and a host in front of this function may add its own
 * `Access-Control-Allow-Origin: *` to an answer that carries none. So the
 * endpoint refuses by itself, twice over:
 *
 *   Origin        present and not the platform's origin: 403, nothing is read.
 *                 Browsers put Origin on every cross-site POST and a page
 *                 cannot forge it. A request with NO Origin (curl, a server)
 *                 is not a browser on another site and is served as before;
 *                 it still needs a valid grant and sign-in token.
 *   Content-Type  a POST that is not application/json: 400. A browser sends
 *                 text/plain and the two form types cross-site WITHOUT a
 *                 preflight; requiring JSON means a foreign page's request
 *                 has to ask first, and is told no.
 *
 * And every answer names the platform's origin in
 * Access-Control-Allow-Origin, whoever asked, so there is no gap for the host
 * to fill with `*`.
 */

import { findRegistration } from "./config.mjs";
import { b64urlEncode, readCapped, signRS256, verifyHS256 } from "./jose.mjs";
import { verifyFirebaseIdToken, VERIFIER_UNAVAILABLE } from "../../proxy/src/firebase-jwt.js";

const SCORE_SCOPE = "https://purl.imsglobal.org/spec/lti-ags/scope/score";
const ASSERTION_TYPE = "urn:ietf:params:oauth:client-assertion-type:jwt-bearer";
const SCORE_TYPE = "application/vnd.ims.lis.v1.score+json";
const JSON_TYPE = "application/json";

const MAX_BODY_BYTES = 16 * 1024;
const FETCH_TIMEOUT_MS = 8000;
const ASSERTION_TTL_S = 300;
const TOKEN_MAX_BYTES = 16 * 1024;
const TOKEN_EARLY_MS = 60 * 1000;      // stop using a token a minute before it lapses
const TOKEN_DEFAULT_TTL_S = 300;       // when the LMS does not say
const _tokenCache = new Map();         // clientId + tokenUrl -> { token, expiresAt }

/* Exposed for tests: a module-level cache is otherwise invisible state. */
export function _resetLmsTokenCache() {
  _tokenCache.clear();
}
const CID_RE = /^[A-Za-z0-9_-]{1,64}$/;
/* A room is what the platform names it, "Room 1" ... (roomNames() in
 * pure-utils.js; tests pin the two). The rules only cap that string at 30
 * characters, so a participant could store "a/b" there: the gateway adds the
 * rest itself, because the value goes into a database path. No control
 * character and none of . $ # [ ] / (nor \, which the emulator mangles).
 * dbGet percent-encodes each path segment, so a space is safe. */
export const ROOM_RE = /^[^\u0000-\u001f\u007f.$#[\]/\\]{1,30}$/;
const UNDASHED_CODE_RE = /^[a-z0-9]{6}$/;
/* Stages are Welcome (0), one per section, then Wrap-up, where the post-test
 * is. The number of sections is worked out in the browser along several
 * paths, and mirroring that here would silently refuse whole classes the day
 * it drifted. What holds for EVERY session is that Wrap-up is stage 2 or
 * later, so that is the floor required of the facilitator-written stage. */
const MIN_FINAL_STAGE = 2;

class Refusal extends Error {
  constructor(http, status, detail) {
    super(detail || status);
    this.http = http;
    this.status = status;
  }
}

/* The same on every answer, refusals included, and never an echo of the
 * request's Origin: see "who may call it from a browser" in the header. */
function corsHeaders(cfg) {
  return {
    Vary: "Origin",
    "Access-Control-Allow-Origin": cfg.appOrigin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "600"
  };
}

/* An absent Origin is not a foreign one. "null" (a sandboxed frame, a file)
 * is present and is not the platform. */
function foreignOrigin(request, cfg) {
  const origin = request.headers.get("origin");
  return origin !== null && origin !== cfg.appOrigin;
}

/* 415 is the textbook status. 400 is used because the platform's client
 * (ltiCompletionStep in lib.js) treats 400/401/403/413 as final and would
 * retry a 415 three times. Parameters (`; charset=utf-8`) are allowed. */
function requireJson(request) {
  const type = (request.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (type !== JSON_TYPE) throw new Refusal(400, "refused", "content type is not " + JSON_TYPE);
}

function reply(http, body, cors) {
  return new Response(JSON.stringify(body), {
    status: http,
    headers: Object.assign({
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    }, cors)
  });
}

async function readBody(request) {
  if (Number(request.headers.get("content-length")) > MAX_BODY_BYTES) throw new Refusal(413, "refused", "body too large");
  let text;
  try {
    // Stops reading at the cap: a body with no declared length is not buffered whole.
    text = await readCapped(request, MAX_BODY_BYTES, "body too large");
  } catch (_e) {
    throw new Refusal(413, "refused", "body too large");
  }
  let body;
  try { body = JSON.parse(text); } catch (_e) { throw new Refusal(400, "refused", "body is not JSON"); }
  if (!body || typeof body !== "object") throw new Refusal(400, "refused", "body is not an object");
  const grant = typeof body.grant === "string" ? body.grant : "";
  const idToken = typeof body.idToken === "string" ? body.idToken : "";
  const cid = typeof body.cid === "string" ? body.cid : "";
  if (!grant || !idToken) throw new Refusal(400, "refused", "grant or idToken missing");
  if (!CID_RE.test(cid)) throw new Refusal(400, "refused", "malformed cid");
  return { grant, idToken, cid };
}

/* The grant must still describe a registration we hold, and its line item
 * must still be on that platform's own host: the score is sent there with a
 * bearer token. /launch checked this when it issued the grant; registrations
 * can change in the twelve hours a grant lives. */
async function readGrant(token, cfg, nowMs) {
  let g;
  try {
    g = await verifyHS256(token, cfg.verifySecrets, nowMs, "lti-grant");
  } catch (e) {
    throw new Refusal(401, "refused", "grant: " + e.message);
  }
  const reg = findRegistration(cfg, g.iss, g.cid);
  if (!reg) throw new Refusal(401, "refused", "grant names no current registration");
  let origin = "";
  try { origin = new URL(String(g.lineitem)).origin; } catch (_e) { /* refused below */ }
  if (![new URL(reg.issuer).origin, new URL(reg.tokenUrl).origin].includes(origin)) {
    throw new Refusal(401, "refused", "grant line item is not on the platform's host");
  }
  if (typeof g.sub !== "string" || !g.sub || typeof g.code !== "string" || !g.code) {
    throw new Refusal(401, "refused", "grant is incomplete");
  }
  return { grant: g, reg };
}

function bounded(init) {
  return Object.assign({ redirect: "error", signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) }, init);
}

/* Reads one node as the participant. A refused or missing read is `null`:
 * "you may not see it" and "it is not there" are the same answer here. A
 * database that is DOWN is different: that is an outage to retry, not a
 * refusal. The URL carries the sign-in token, and some runtimes put the URL
 * in a fetch error's message, so only the error's NAME is ever logged. */
async function dbGet(cfg, path, idToken, deps) {
  const url = cfg.completion.rtdbUrl + "/" + path.split("/").map(encodeURIComponent).join("/") +
    ".json?auth=" + encodeURIComponent(idToken);
  let res;
  try {
    res = await (deps.fetch || fetch)(url, bounded({ method: "GET" }));
  } catch (e) {
    throw new Refusal(502, "unavailable", "database unreachable (" + ((e && e.name) || "error") + ")");
  }
  if (res.status === 401 || res.status === 403 || res.status === 404) return null;
  if (!res.ok) throw new Refusal(502, "unavailable", "database HTTP " + res.status);
  try { return await res.json(); } catch (_e) { return null; }
}

/* "abcdef" and "abc-def" are one session to the platform's splash, and the
 * teacher may have typed either in the LMS. */
function codeCandidates(code) {
  return UNDASHED_CODE_RE.test(code) ? [code, code.slice(0, 3) + "-" + code.slice(3)] : [code];
}

async function readPostTest(cfg, reg, code, uid, cid, idToken, deps) {
  for (const candidate of codeCandidates(code)) {
    const root = (reg.org ? "orgs/" + reg.org + "/" : "") + "sessions/" + candidate;
    const claim = await dbGet(cfg, root + "/roomOf/" + uid, idToken, deps);
    const room = claim && typeof claim === "object" ? claim.room : null;
    if (room === null || room === undefined) continue;
    if (typeof room !== "string" || !ROOM_RE.test(room)) throw new Refusal(403, "refused", "room claim is not a room");
    const owner = await dbGet(cfg, root + "/clientMapping/" + cid, idToken, deps);
    if (owner !== uid) throw new Refusal(403, "refused", "cid does not belong to the caller");
    // Facilitator-written evidence first; see the header.
    const started = await dbGet(cfg, root + "/started", idToken, deps);
    const stage = await dbGet(cfg, root + "/rooms/" + room + "/stage", idToken, deps);
    if (started !== true || typeof stage !== "number" || stage < MIN_FINAL_STAGE) return null;
    return dbGet(cfg, root + "/rooms/" + room + "/tests/" + cid + "/post", idToken, deps);
  }
  throw new Refusal(403, "refused", "caller is not in the session");
}

/* `completedAt` alone decides. The platform writes it only when the test is
 * finished; skipping writes `skipped: true` and NO completedAt, and that flag
 * is never cleared, so a participant who skips at first and takes the test
 * later has both. Excluding `skipped` would lose their completion. */
function isComplete(post) {
  return !!post && typeof post === "object" && typeof post.completedAt === "number";
}

async function lmsAccessToken(cfg, reg, deps, nowMs) {
  const c = cfg.completion;
  const nowS = Math.floor(nowMs / 1000);
  /* Reused across reports: asking the LMS for a token on every call would let
   * one participant looping this endpoint get the tool's client throttled or
   * locked, and reporting would then fail for the whole class. */
  const cacheKey = reg.clientId + " " + reg.tokenUrl;
  const hit = _tokenCache.get(cacheKey);
  if (hit && nowMs < hit.expiresAt - TOKEN_EARLY_MS) return hit.token;
  const assertion = await signRS256({
    iss: reg.clientId, sub: reg.clientId, aud: reg.tokenUrl,
    iat: nowS, exp: nowS + ASSERTION_TTL_S,
    jti: b64urlEncode(crypto.getRandomValues(new Uint8Array(16)))
  }, c.privateJwk, c.kid);
  const form = new URLSearchParams({
    grant_type: "client_credentials", client_assertion_type: ASSERTION_TYPE,
    client_assertion: assertion, scope: SCORE_SCOPE
  });
  const res = await (deps.fetch || fetch)(reg.tokenUrl, bounded({
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: form.toString()
  }));
  if (!res.ok) throw new Error("token endpoint HTTP " + res.status);
  const body = JSON.parse(await readCapped(res, TOKEN_MAX_BYTES, "token response too large"));
  if (!body || typeof body.access_token !== "string" || !body.access_token) throw new Error("no access token");
  const ttlS = typeof body.expires_in === "number" && body.expires_in > 0 ? body.expires_in : TOKEN_DEFAULT_TTL_S;
  _tokenCache.set(cacheKey, { token: body.access_token, expiresAt: nowMs + ttlS * 1000 });
  return body.access_token;
}

function scoresUrl(lineitem) {
  const u = new URL(lineitem);
  u.pathname = u.pathname.replace(/\/+$/, "") + "/scores";
  return u.href;
}

async function reportToLms(cfg, reg, grant, deps, nowMs) {
  try {
    const token = await lmsAccessToken(cfg, reg, deps, nowMs);
    const res = await (deps.fetch || fetch)(scoresUrl(grant.lineitem), bounded({
      method: "POST",
      headers: { Authorization: "Bearer " + token, "Content-Type": SCORE_TYPE },
      body: JSON.stringify({
        userId: grant.sub, timestamp: new Date(nowMs).toISOString(),
        activityProgress: "Completed", gradingProgress: "FullyGraded",
        scoreGiven: 1, scoreMaximum: 1
      })
    }));
    if (!res.ok) throw new Error("score endpoint HTTP " + res.status);
  } catch (e) {
    // A token the LMS now rejects must not be served again from the cache.
    _tokenCache.delete(reg.clientId + " " + reg.tokenUrl);
    throw new Refusal(502, "lms-unavailable", "LMS: " + ((e && e.name === "Error" && e.message) || (e && e.name) || "error"));
  }
}

async function run(request, cfg, deps, nowMs) {
  requireJson(request);
  if (!cfg.completion) throw new Refusal(503, "unavailable", "completion reporting is not configured");
  const body = await readBody(request);
  const { grant, reg } = await readGrant(body.grant, cfg, nowMs);
  let uid;
  try {
    const verify = deps.verifyIdToken || ((t) => verifyFirebaseIdToken(t, cfg.completion.projectId, deps));
    uid = (await verify(body.idToken)).uid;
  } catch (e) {
    /* The token could not be CHECKED (Google's certificates unreachable, no
     * project id): an outage the browser may retry, keeping its grant. Only
     * a token that was checked and found invalid is refused. */
    if (e && e.code === VERIFIER_UNAVAILABLE) throw new Refusal(503, "unavailable", "idToken unverifiable: " + e.message);
    throw new Refusal(401, "refused", "idToken: " + e.message);
  }
  if (typeof uid !== "string" || !CID_RE.test(uid)) throw new Refusal(401, "refused", "unusable uid");
  const post = await readPostTest(cfg, reg, grant.code, uid, body.cid, body.idToken, deps);
  if (!isComplete(post)) throw new Refusal(409, "not-complete", "post-test not finished");
  await reportToLms(cfg, reg, grant, deps, nowMs);
}

export async function handleComplete(request, cfg, deps, nowMs) {
  const cors = corsHeaders(cfg);
  const log = deps.log || ((m) => console.error("[lti-gateway] " + m));
  // Before anything is read. The Origin is the caller's text: it is not logged.
  if (foreignOrigin(request, cfg)) {
    log("complete 403 foreign origin");
    return reply(403, { ok: false, status: "refused" }, cors);
  }
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  try {
    await run(request, cfg, deps, nowMs);
    return reply(200, { ok: true, status: "reported" }, cors);
  } catch (e) {
    if (!(e instanceof Refusal)) {
      log("complete unhandled: " + (e && e.message));
      return reply(500, { ok: false, status: "unavailable" }, cors);
    }
    // The reason goes to the log; the caller learns only the kind.
    log("complete " + e.http + " " + e.message);
    return reply(e.http, { ok: false, status: e.status }, cors);
  }
}
