/* gateway.mjs — LTI 1.3 tool endpoint for the CaNaMED platform.
 *
 * ── WHAT IT DOES ─────────────────────────────────────────────────────────
 * An LMS (Moodle at Caen, Sakai/TACT at Nagoya) launches the platform as an
 * LTI 1.3 "external tool". The platform itself is a static site and cannot
 * receive the launch POST, so this small function does, and hands the browser
 * on to the platform with the session code and a signed ticket:
 *
 *   GET|POST /login    OIDC third-party-initiated login -> redirect to the LMS
 *   POST     /launch   verify the LMS's id_token -> redirect to the platform
 *   GET      /jwks     the tool's public keys, for the LMS to verify us
 *   POST     /complete report a finished participant to the LMS (complete.mjs)
 *
 * ── WHAT IT DELIBERATELY DOES NOT DO ─────────────────────────────────────
 * It holds NO Google credential and mints NO Firebase token. The participant
 * stays an ordinary anonymous Firebase user, exactly as with a typed session
 * code; the ticket only tells the platform which session to open and whether
 * the LMS calls this person an instructor. That is the same refusal as
 * proxy/src/handler.js: a service-account key on a third-party host would be
 * a full-database credential.
 *
 * ── STATE WITHOUT A STORE ────────────────────────────────────────────────
 * Scaleway's free tier has no key/value service, so the OIDC state is a
 * signed token rather than a stored row. It is bound to the browser by a
 * cookie holding a random value whose HASH is inside the state. The state
 * travels through the LMS in a query string and may end up in its logs; the
 * cookie value cannot be worked out from it, so a state lifted from one
 * browser is useless in another. Each login gets its own cookie name, so two
 * activities opened in two tabs do not cancel each other.
 * The cookie is SameSite=None because the launch is a cross-site
 * POST from the LMS, so the tool must be opened in a NEW WINDOW; in an iframe
 * the cookie is a third-party cookie and browsers drop it.
 * What this does not give is single use: within its 10 minutes the same
 * browser could replay its own launch, which only repeats what it may do.
 */

import { ConfigError, loadConfig, findRegistration } from "./config.mjs";
import { handleComplete } from "./complete.mjs";
export { _resetLmsTokenCache } from "./complete.mjs";
import { b64urlEncode, sha256b64url, signHS256, verifyHS256, verifyRS256 } from "./jose.mjs";

const CLAIM = "https://purl.imsglobal.org/spec/lti/claim/";
const AGS_CLAIM = "https://purl.imsglobal.org/spec/lti-ags/claim/endpoint";
const AGS_SCORE_SCOPE = "https://purl.imsglobal.org/spec/lti-ags/scope/score";

export const LIMITS = {
  STATE_TTL_S: 600,
  TICKET_TTL_S: 300,            // long enough to load the page, no longer
  GRANT_TTL_S: 12 * 3600,       // must outlive a workshop, to report completion
  CLOCK_SKEW_S: 300,
  MAX_TOKEN_AGE_S: 600,         // an id_token is used at once; an old one is a replay
  MAX_BODY_BYTES: 64 * 1024,
  MAX_NAME_CHARS: 40            // the platform's own limit on a display name
};

const COOKIE_PREFIX = "__Host-lti_";
const COOKIE_ID_CHARS = 8;
const cookieName = (nonce) => COOKIE_PREFIX + String(nonce).slice(0, COOKIE_ID_CHARS);
/* Stricter than the platform's sanitizeCode on purpose: the code goes into a
 * redirect URL, so anything that is not already a clean code is refused
 * rather than repaired. */
const SESSION_CODE_RE = /^[a-z0-9-]{1,20}$/;
/* COURSE membership only. `institution/person#Instructor` says someone is
 * faculty somewhere, and `system/person#Administrator` that they administer
 * the LMS; neither says they teach THIS course. The bare names are the short
 * form LTI still allows for context roles. */
const MEMBERSHIP = "http://purl.imsglobal.org/vocab/lis/v2/membership";
const FACILITATOR_ROLES = new Set([
  "Instructor", "Administrator", MEMBERSHIP + "#Instructor", MEMBERSHIP + "#Administrator"
]);
const INSTRUCTOR_SUBROLE_PREFIX = MEMBERSHIP + "/Instructor#";

class HttpError extends Error {
  constructor(status, publicMessage, detail) {
    super(detail || publicMessage);
    this.status = status;
    this.publicMessage = publicMessage;
  }
}

const BASE_HEADERS = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff"
};

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
}

function errorPage(status, message) {
  const html = "<!doctype html><html lang=\"en\"><meta charset=\"utf-8\">" +
    "<title>CaNaMED</title><h1>This link could not be opened</h1><p>" + escapeHtml(message) + "</p>" +
    "<p>Return to your course page and open the activity again, in a new window. " +
    "If it keeps failing, ask your facilitator for the session code and enter it on the CaNaMED home page.</p></html>";
  return new Response(html, {
    status,
    headers: Object.assign({
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": "default-src 'none'"
    }, BASE_HEADERS)
  });
}

function redirect(location, cookie) {
  const headers = Object.assign({ Location: location }, BASE_HEADERS);
  if (cookie) headers["Set-Cookie"] = cookie;
  return new Response(null, { status: 302, headers });
}

function stateCookie(name, value, maxAge) {
  return name + "=" + value + "; Path=/; Secure; HttpOnly; SameSite=None; Max-Age=" + maxAge;
}

function readCookie(request, name) {
  for (const part of (request.headers.get("cookie") || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return "";
}

function sameString(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/* OIDC parameters arrive in the query string (GET) or a form body (POST). */
async function readParams(request) {
  if (request.method === "GET") return new URL(request.url).searchParams;
  // Refuse on the declared size first, before buffering anything.
  if (Number(request.headers.get("content-length")) > LIMITS.MAX_BODY_BYTES) {
    throw new HttpError(413, "The request was too large.");
  }
  const text = await request.text();
  if (new TextEncoder().encode(text).length > LIMITS.MAX_BODY_BYTES) {
    throw new HttpError(413, "The request was too large.");
  }
  return new URLSearchParams(text);
}

/* ── /login ───────────────────────────────────────────────────────────── */

async function handleLogin(request, cfg, nowS) {
  const p = await readParams(request);
  const reg = findRegistration(cfg, p.get("iss"), p.get("client_id"));
  if (!reg) throw new HttpError(400, "This course site is not registered with CaNaMED.", "unregistered issuer");
  const loginHint = p.get("login_hint");
  if (!loginHint) throw new HttpError(400, "The launch request was incomplete.", "no login_hint");

  const nonce = b64urlEncode(crypto.getRandomValues(new Uint8Array(24)));
  const binding = b64urlEncode(crypto.getRandomValues(new Uint8Array(24)));
  const state = await signHS256({
    typ: "lti-state", n: nonce, cb: await sha256b64url(binding),
    iss: reg.issuer, cid: reg.clientId, exp: nowS + LIMITS.STATE_TTL_S
  }, cfg.secret);

  // The destination is the REGISTERED login URL; nothing in the request can move it.
  const to = new URL(reg.authLoginUrl);
  const q = {
    scope: "openid", response_type: "id_token", response_mode: "form_post", prompt: "none",
    client_id: reg.clientId, redirect_uri: cfg.launchUrl, login_hint: loginHint, state, nonce
  };
  for (const [k, v] of Object.entries(q)) to.searchParams.set(k, v);
  if (p.get("lti_message_hint")) to.searchParams.set("lti_message_hint", p.get("lti_message_hint"));

  return redirect(to.href, stateCookie(cookieName(nonce), binding, LIMITS.STATE_TTL_S));
}

/* ── /launch ──────────────────────────────────────────────────────────── */

async function readState(request, form, cfg, nowMs) {
  const state = form.get("state") || "";
  let st;
  try {
    st = await verifyHS256(state, cfg.verifySecrets, nowMs, "lti-state");
  } catch (e) {
    throw new HttpError(401, "This launch has expired.", "state: " + e.message);
  }
  const cookie = readCookie(request, cookieName(st.n));
  if (!cookie || typeof st.cb !== "string" || !sameString(await sha256b64url(cookie), st.cb)) {
    throw new HttpError(401, "Your browser did not keep the launch cookie.", "state cookie missing or foreign");
  }
  return st;
}

function checkClaims(c, reg, st, nowS) {
  const fail = (why) => { throw new HttpError(401, "The course site's launch could not be verified.", why); };
  if (c.iss !== reg.issuer) fail("issuer mismatch");
  const aud = Array.isArray(c.aud) ? c.aud : [c.aud];
  if (!aud.includes(reg.clientId)) fail("audience mismatch");
  if (aud.length > 1 && c.azp !== reg.clientId) fail("several audiences without azp");
  if (c.azp !== undefined && c.azp !== reg.clientId) fail("azp names another client");
  if (typeof c.exp !== "number" || c.exp + LIMITS.CLOCK_SKEW_S < nowS) fail("token expired");
  if (typeof c.iat !== "number") fail("no iat");
  if (c.iat - LIMITS.CLOCK_SKEW_S > nowS) fail("token issued in the future");
  if (nowS - c.iat > LIMITS.MAX_TOKEN_AGE_S) fail("token too old");
  if (typeof c.nonce !== "string" || c.nonce !== st.n) fail("nonce mismatch");
  if (typeof c.sub !== "string" || !c.sub) fail("no subject");
  if (c[CLAIM + "message_type"] !== "LtiResourceLinkRequest") fail("not a resource link launch");
  if (c[CLAIM + "version"] !== "1.3.0") fail("unsupported LTI version");
  if (!reg.deploymentIds.includes(c[CLAIM + "deployment_id"])) fail("unregistered deployment");
}

function sessionCodeOf(c) {
  const custom = c[CLAIM + "custom"];
  const raw = custom && typeof custom.session === "string" ? custom.session.trim().toLowerCase() : "";
  if (!SESSION_CODE_RE.test(raw)) {
    throw new HttpError(400,
      "This activity has no valid CaNaMED session code. Your teacher needs to set it in the activity's custom parameters (session=CODE).",
      "missing or invalid custom.session");
  }
  return raw;
}

/* Cuts at a whole character. The limit is in UTF-16 units because that is
 * what the platform's own rule counts; a plain slice() could leave half a
 * surrogate pair, which becomes U+FFFD once the ticket is encoded. */
function clipName(raw) {
  let out = "";
  for (const ch of raw.trim()) {
    if (out.length + ch.length > LIMITS.MAX_NAME_CHARS) break;
    out += ch;
  }
  return out;
}

function roleOf(c) {
  const roles = Array.isArray(c[CLAIM + "roles"]) ? c[CLAIM + "roles"] : [];
  const teaches = (r) => typeof r === "string" && (FACILITATOR_ROLES.has(r) || r.startsWith(INSTRUCTOR_SUBROLE_PREFIX));
  return roles.some(teaches) ? "facilitator" : "student";
}

/* Where to report completion later. Only kept when the LMS offered a score
 * service on https; without it the launch still works, there is simply
 * nothing to report to. */
function lineItemOf(c, reg) {
  const ags = c[AGS_CLAIM];
  if (!ags || typeof ags.lineitem !== "string") return null;
  if (!Array.isArray(ags.scope) || !ags.scope.includes(AGS_SCORE_SCOPE)) return null;
  /* The completion report will be sent here with a bearer token, so the host
   * must be one the REGISTRATION already names, not merely one the launch
   * mentions. */
  const owned = [new URL(reg.issuer).origin, new URL(reg.tokenUrl).origin];
  try {
    const u = new URL(ags.lineitem);
    return u.protocol === "https:" && owned.includes(u.origin) ? ags.lineitem : null;
  } catch (_e) {
    return null;
  }
}

async function buildTickets(c, reg, cfg, nowS) {
  const code = sessionCodeOf(c);
  const launch = { v: 1, typ: "lti-launch", code, role: roleOf(c), exp: nowS + LIMITS.TICKET_TTL_S };
  if (reg.org) launch.org = reg.org;
  // Data minimisation: a first name, and only where the registration opted in.
  // It is the student's own LMS profile text: the platform must render it as text.
  if (reg.shareName && typeof c.given_name === "string" && c.given_name.trim()) {
    launch.name = clipName(c.given_name);
  }
  const fragment = new URLSearchParams({ lti: await signHS256(launch, cfg.secret) });

  const lineitem = lineItemOf(c, reg);
  if (lineitem) {
    const grant = {
      v: 1, typ: "lti-grant", iss: reg.issuer, cid: reg.clientId, sub: c.sub,
      code, lineitem, exp: nowS + LIMITS.GRANT_TTL_S
    };
    fragment.set("ltig", await signHS256(grant, cfg.secret));
  }
  return { code, org: reg.org, fragment: fragment.toString() };
}

async function handleLaunch(request, cfg, deps, nowMs) {
  const nowS = Math.floor(nowMs / 1000);
  const form = await readParams(request);
  const st = await readState(request, form, cfg, nowMs);
  const reg = findRegistration(cfg, st.iss, st.cid);
  if (!reg) throw new HttpError(401, "This course site is no longer registered with CaNaMED.", "registration gone");

  let verified;
  try {
    verified = await verifyRS256(form.get("id_token") || "", reg.jwksUrl, deps);
  } catch (e) {
    throw new HttpError(401, "The course site's launch could not be verified.", "id_token: " + e.message);
  }
  checkClaims(verified.payload, reg, st, nowS);

  const t = await buildTickets(verified.payload, reg, cfg, nowS);
  /* Tickets travel in the FRAGMENT, which browsers never send to a server or
   * in a Referer; only the session code is in the query, where the platform's
   * existing ?s= deep link already expects it. */
  const path = t.org ? "/o/" + t.org + "/" : "/";
  const to = cfg.appOrigin + path + "?s=" + encodeURIComponent(t.code) + "#" + t.fragment;
  return redirect(to, stateCookie(cookieName(st.n), "", 0));
}

/* ── entry point ──────────────────────────────────────────────────────── */

/* Every answer names the platform's origin, so the host in front of this
 * function has no missing header to fill with `*`. This restricts which PAGE
 * may read an answer from a browser and nothing else: an LMS server fetching
 * /jwks, and the browser navigations to /login and /launch, do not consult
 * it. /complete sets its own and also REFUSES foreign origins (complete.mjs).
 * A configuration error has no origin to name and carries none. */
function withAppOrigin(res, cfg) {
  if (!res.headers.has("Access-Control-Allow-Origin")) res.headers.set("Access-Control-Allow-Origin", cfg.appOrigin);
  return res;
}

function route(request) {
  const path = new URL(request.url).pathname.replace(/\/+$/, "");
  const name = path.slice(path.lastIndexOf("/") + 1);
  const methods = {
    jwks: ["GET"], login: ["GET", "POST"], launch: ["POST"], complete: ["POST", "OPTIONS"]
  }[name];
  if (!methods) throw new HttpError(404, "There is nothing at this address.");
  if (!methods.includes(request.method)) throw new HttpError(405, "This address does not accept that request.");
  return name;
}

async function dispatch(request, cfg, d, nowMs) {
  const name = route(request);
  if (name === "jwks") {
    return new Response(JSON.stringify(cfg.publicJwks), {
      status: 200,
      headers: { "Content-Type": "application/json; charset=utf-8", "X-Content-Type-Options": "nosniff" }
    });
  }
  if (name === "login") return handleLogin(request, cfg, Math.floor(nowMs / 1000));
  if (name === "complete") return handleComplete(request, cfg, d, nowMs);
  return handleLaunch(request, cfg, d, nowMs);
}

export async function handleRequest(request, env, deps) {
  const d = deps || {};
  const log = d.log || ((m) => console.error("[lti-gateway] " + m));
  let cfg = null;
  try {
    cfg = loadConfig(env);
    const nowMs = d.now ? d.now() : Date.now();
    return withAppOrigin(await dispatch(request, cfg, d, nowMs), cfg);
  } catch (e) {
    let page;
    if (e instanceof HttpError) {
      // The reason goes to the log; the page says only how to recover.
      log(e.status + " " + e.message);
      page = errorPage(e.status, e.publicMessage);
    } else {
      log(e instanceof ConfigError ? "misconfigured: " + e.message : "unhandled: " + (e && e.message));
      page = errorPage(500, "CaNaMED is not available through this link at the moment.");
    }
    return cfg ? withAppOrigin(page, cfg) : page;
  }
}
