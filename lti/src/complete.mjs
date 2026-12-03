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
 * Whether the post-test is finished is then read from the database with the
 * PARTICIPANT'S OWN token, as proxy/src/handler.js reads room membership: the
 * gateway holds no Google credential, and the value still comes from the
 * database, never from the request. A caller can only report themselves, and
 * only once the database says they are done.
 *
 * The LMS receives a completion mark and no score: 1 out of 1, "Completed".
 *
 * What this does not bound: a finished participant may call it repeatedly, and
 * each call is two requests to the LMS. Reporting is idempotent, and there is
 * no free store here to count calls in.
 */

import { findRegistration } from "./config.mjs";
import { b64urlEncode, signRS256, verifyHS256 } from "./jose.mjs";
import { verifyFirebaseIdToken } from "../../proxy/src/firebase-jwt.js";

const SCORE_SCOPE = "https://purl.imsglobal.org/spec/lti-ags/scope/score";
const ASSERTION_TYPE = "urn:ietf:params:oauth:client-assertion-type:jwt-bearer";
const SCORE_TYPE = "application/vnd.ims.lis.v1.score+json";

const MAX_BODY_BYTES = 16 * 1024;
const FETCH_TIMEOUT_MS = 8000;
const ASSERTION_TTL_S = 300;
const CID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const ROOM_RE = /^[A-Za-z0-9_-]{1,40}$/;
const UNDASHED_CODE_RE = /^[a-z0-9]{6}$/;

class Refusal extends Error {
  constructor(http, status, detail) {
    super(detail || status);
    this.http = http;
    this.status = status;
  }
}

function corsHeaders(request, cfg) {
  const h = { Vary: "Origin" };
  if (request.headers.get("origin") !== cfg.appOrigin) return h;
  h["Access-Control-Allow-Origin"] = cfg.appOrigin;
  h["Access-Control-Allow-Methods"] = "POST, OPTIONS";
  h["Access-Control-Allow-Headers"] = "Content-Type";
  h["Access-Control-Max-Age"] = "600";
  return h;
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
  const text = await request.text();
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) throw new Refusal(413, "refused", "body too large");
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
    g = await verifyHS256(token, cfg.secret, nowMs, "lti-grant");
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
 * "you may not see it" and "it is not there" are the same answer here. */
async function dbGet(cfg, path, idToken, deps) {
  const url = cfg.completion.rtdbUrl + "/" + path.split("/").map(encodeURIComponent).join("/") +
    ".json?auth=" + encodeURIComponent(idToken);
  let res;
  try {
    res = await (deps.fetch || fetch)(url, bounded({ method: "GET" }));
  } catch (e) {
    throw new Refusal(502, "unavailable", "database unreachable: " + e.message);
  }
  if (!res.ok) return null;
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
    return dbGet(cfg, root + "/rooms/" + room + "/tests/" + cid + "/post", idToken, deps);
  }
  throw new Refusal(403, "refused", "caller is not in the session");
}

function isComplete(post) {
  return !!post && typeof post === "object" && typeof post.completedAt === "number" && post.skipped !== true;
}

async function lmsAccessToken(cfg, reg, deps, nowS) {
  const c = cfg.completion;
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
  const body = await res.json();
  if (!body || typeof body.access_token !== "string" || !body.access_token) throw new Error("no access token");
  return body.access_token;
}

function scoresUrl(lineitem) {
  const u = new URL(lineitem);
  u.pathname = u.pathname.replace(/\/+$/, "") + "/scores";
  return u.href;
}

async function reportToLms(cfg, reg, grant, deps, nowMs) {
  try {
    const token = await lmsAccessToken(cfg, reg, deps, Math.floor(nowMs / 1000));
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
    throw new Refusal(502, "lms-unavailable", "LMS: " + e.message);
  }
}

async function run(request, cfg, deps, nowMs) {
  if (!cfg.completion) throw new Refusal(503, "unavailable", "completion reporting is not configured");
  const body = await readBody(request);
  const { grant, reg } = await readGrant(body.grant, cfg, nowMs);
  let uid;
  try {
    const verify = deps.verifyIdToken || ((t) => verifyFirebaseIdToken(t, cfg.completion.projectId, deps));
    uid = (await verify(body.idToken)).uid;
  } catch (e) {
    throw new Refusal(401, "refused", "idToken: " + e.message);
  }
  if (typeof uid !== "string" || !CID_RE.test(uid)) throw new Refusal(401, "refused", "unusable uid");
  const post = await readPostTest(cfg, reg, grant.code, uid, body.cid, body.idToken, deps);
  if (!isComplete(post)) throw new Refusal(409, "not-complete", "post-test not finished");
  await reportToLms(cfg, reg, grant, deps, nowMs);
}

export async function handleComplete(request, cfg, deps, nowMs) {
  const cors = corsHeaders(request, cfg);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  const log = deps.log || ((m) => console.error("[lti-gateway] " + m));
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
