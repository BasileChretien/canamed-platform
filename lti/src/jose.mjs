/* jose.mjs — the few JWT operations the LTI gateway needs, on Web Crypto only.
 *
 * Dependency-free and Web-standard for the same reason as
 * proxy/src/firebase-jwt.js: the gateway is deployed as a bare zip on Scaleway
 * Functions, and every verification step here is short enough to read.
 *
 *   signHS256 / verifyHS256   the gateway's OWN tokens (state, tickets)
 *   verifyRS256               the LMS's id_token, against its published JWKS
 *
 * The two never share a code path: verifyRS256 refuses any alg but RS256
 * before it touches key material, and verifyHS256 refuses any alg but HS256.
 * That separation is what stops the algorithm-confusion forgery (an HS256
 * token "signed" with the platform's public key).
 */

const enc = new TextEncoder();
const dec = new TextDecoder();

const JWKS_TTL_MS = 10 * 60 * 1000;
/* An unknown key id forces a refetch (that is what a rotation looks like), and
 * a key id is attacker-chosen: without a floor between forced refetches,
 * anyone could make the gateway hit the university's LMS once per request. */
const JWKS_FORCE_MIN_MS = 60 * 1000;
const JWKS_TIMEOUT_MS = 5000;
const JWKS_MAX_CHARS = 64 * 1024;
const _jwksCache = new Map();   // url -> { keys, expiresAt, forcedAt }

export function b64urlEncode(bytes) {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function b64urlDecode(s) {
  if (typeof s !== "string" || !/^[A-Za-z0-9_-]*$/.test(s)) throw new Error("malformed token");
  const pad = "=".repeat((4 - (s.length % 4)) % 4);
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function sha256b64url(text) {
  return b64urlEncode(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(text))));
}

function splitJwt(token) {
  if (typeof token !== "string" || !token) throw new Error("missing token");
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("malformed token");
  let header, payload;
  try {
    header = JSON.parse(dec.decode(b64urlDecode(parts[0])));
    payload = JSON.parse(dec.decode(b64urlDecode(parts[1])));
  } catch (_e) {
    throw new Error("malformed token");
  }
  if (!header || typeof header !== "object" || !payload || typeof payload !== "object") {
    throw new Error("malformed token");
  }
  return { header, payload, signingInput: enc.encode(parts[0] + "." + parts[1]), signature: b64urlDecode(parts[2]) };
}

function hmacKey(secret, usage) {
  return crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [usage]);
}

export async function signHS256(payload, secret) {
  const head = b64urlEncode(enc.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const body = b64urlEncode(enc.encode(JSON.stringify(payload)));
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(secret, "sign"), enc.encode(head + "." + body));
  return head + "." + body + "." + b64urlEncode(new Uint8Array(sig));
}

/* Returns the payload or throws. A token with no `exp` is refused: every
 * token the gateway issues has one, so its absence means it is not ours.
 *
 * `expectedTyp` is REQUIRED. One secret signs the state, the launch ticket
 * and the completion grant, and a state can be had by anyone from /login; the
 * type is what stops one being accepted where another is expected. */
export async function verifyHS256(token, secret, nowMs, expectedTyp) {
  if (typeof expectedTyp !== "string" || !expectedTyp) throw new Error("no token type requested");
  const t = splitJwt(token);
  if (t.header.alg !== "HS256") throw new Error("unexpected token alg");
  // crypto.subtle.verify compares in constant time.
  const ok = await crypto.subtle.verify("HMAC", await hmacKey(secret, "verify"), t.signature, t.signingInput);
  if (!ok) throw new Error("bad token signature");
  if (t.payload.typ !== expectedTyp) throw new Error("unexpected token type");
  if (typeof t.payload.exp !== "number") throw new Error("token has no expiry");
  if (t.payload.exp * 1000 < nowMs) throw new Error("token expired");
  return t.payload;
}

async function fetchJwks(url, deps, force) {
  const now = deps.now ? deps.now() : Date.now();
  const hit = _jwksCache.get(url);
  if (!force && hit && now < hit.expiresAt) return hit.keys;
  // Throttled: answer from what we have, so an unknown kid fails fast.
  if (force && hit && now - hit.forcedAt < JWKS_FORCE_MIN_MS) return hit.keys;
  /* The URL is from configuration, but the response is not ours: no
   * redirects, a deadline, and a size cap, so a slow or hostile answer cannot
   * hold the function open or fill its memory. */
  const res = await (deps.fetch || fetch)(url, { redirect: "error", signal: AbortSignal.timeout(JWKS_TIMEOUT_MS) });
  if (!res.ok) throw new Error("could not fetch platform keys: HTTP " + res.status);
  const text = await res.text();
  if (text.length > JWKS_MAX_CHARS) throw new Error("platform key set is too large");
  let body;
  try { body = JSON.parse(text); } catch (_e) { throw new Error("platform key set is malformed"); }
  if (!body || !Array.isArray(body.keys)) throw new Error("platform key set is malformed");
  const forcedAt = force ? now : (hit ? hit.forcedAt : -Infinity);
  _jwksCache.set(url, { keys: body.keys, expiresAt: now + JWKS_TTL_MS, forcedAt });
  return body.keys;
}

function pickKey(keys, kid) {
  const rsa = keys.filter((k) => k && k.kty === "RSA" && typeof k.n === "string" && typeof k.e === "string");
  if (kid) return rsa.find((k) => k.kid === kid) || null;
  return rsa.length === 1 ? rsa[0] : null;
}

/* Exposed for tests: a module-level cache is otherwise invisible state. */
export function _resetJwksCache() {
  _jwksCache.clear();
}

/* Verifies the SIGNATURE only and returns { header, payload }. The caller
 * must still check iss / aud / exp / nonce: a valid signature says who signed
 * the token, not that it was meant for us. */
export async function verifyRS256(token, jwksUrl, deps) {
  const d = deps || {};
  const t = splitJwt(token);
  // Before any key material: never let the token choose its own algorithm.
  if (t.header.alg !== "RS256") throw new Error("unexpected token alg");

  let jwk = pickKey(await fetchJwks(jwksUrl, d, false), t.header.kid);
  // An unknown kid is what a key rotation looks like; refetch once.
  if (!jwk) jwk = pickKey(await fetchJwks(jwksUrl, d, true), t.header.kid);
  if (!jwk) throw new Error("unknown token signing key");

  const key = await crypto.subtle.importKey(
    "jwk", { kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, t.signature, t.signingInput);
  if (!ok) throw new Error("bad token signature");
  return { header: t.header, payload: t.payload };
}
