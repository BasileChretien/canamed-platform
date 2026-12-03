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
/* The same floor after a FAILED fetch: while the LMS key endpoint is down,
 * the gateway must not knock on it once per request either. */
const JWKS_FAIL_MIN_MS = 60 * 1000;
const JWKS_TIMEOUT_MS = 5000;
const JWKS_MAX_BYTES = 64 * 1024;
const _jwksCache = new Map();   // url -> { keys, expiresAt, forcedAt, failedAt }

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
 * type is what stops one being accepted where another is expected.
 *
 * `secret` is one secret or a list of them: while the state secret is being
 * rotated, tokens signed with the retired one are accepted until they expire
 * (config.mjs, LTI_STATE_SECRET_PREVIOUS). An empty list accepts nothing. */
export async function verifyHS256(token, secret, nowMs, expectedTyp) {
  if (typeof expectedTyp !== "string" || !expectedTyp) throw new Error("no token type requested");
  const secrets = Array.isArray(secret) ? secret : [secret];
  if (secrets.some((s) => typeof s !== "string" || !s)) throw new Error("no verification secret");
  const t = splitJwt(token);
  if (t.header.alg !== "HS256") throw new Error("unexpected token alg");
  let ok = false;
  for (const s of secrets) {
    // crypto.subtle.verify compares in constant time.
    if (await crypto.subtle.verify("HMAC", await hmacKey(s, "verify"), t.signature, t.signingInput)) {
      ok = true;
      break;
    }
  }
  if (!ok) throw new Error("bad token signature");
  if (t.payload.typ !== expectedTyp) throw new Error("unexpected token type");
  if (typeof t.payload.exp !== "number") throw new Error("token has no expiry");
  if (t.payload.exp * 1000 < nowMs) throw new Error("token expired");
  return t.payload;
}

/* Signs with the tool's own private key: the client assertion the LMS asks
 * for before it will issue an access token. */
export async function signRS256(payload, privateJwk, kid) {
  const head = b64urlEncode(enc.encode(JSON.stringify({ alg: "RS256", typ: "JWT", kid })));
  const body = b64urlEncode(enc.encode(JSON.stringify(payload)));
  const key = await crypto.subtle.importKey(
    "jwk", privateJwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, enc.encode(head + "." + body));
  return head + "." + body + "." + b64urlEncode(new Uint8Array(sig));
}

/* Reads at most `max` bytes and then stops the transfer. Checking the length
 * after res.text() would have buffered the whole body first. */
export async function readCapped(res, max, tooLarge) {
  const msg = tooLarge || "platform key set is too large";
  if (!res.body || !res.body.getReader) {
    const text = await res.text();
    if (enc.encode(text).length > max) throw new Error(msg);
    return text;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > max) {
      await reader.cancel();
      throw new Error(msg);
    }
    chunks.push(value);
  }
  const all = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.length; }
  return dec.decode(all);
}

async function downloadJwks(url, deps) {
  /* The URL is from configuration, but the response is not ours: no
   * redirects, a deadline, and a size cap, so a slow or hostile answer cannot
   * hold the function open or fill its memory. */
  const res = await (deps.fetch || fetch)(url, { redirect: "error", signal: AbortSignal.timeout(JWKS_TIMEOUT_MS) });
  if (!res.ok) throw new Error("could not fetch platform keys: HTTP " + res.status);
  let body;
  const text = await readCapped(res, JWKS_MAX_BYTES);
  try { body = JSON.parse(text); } catch (_e) { throw new Error("platform key set is malformed"); }
  if (!body || !Array.isArray(body.keys)) throw new Error("platform key set is malformed");
  return body.keys;
}

async function fetchJwks(url, deps, force) {
  const now = deps.now ? deps.now() : Date.now();
  const hit = _jwksCache.get(url);
  if (!force && hit && now < hit.expiresAt) return hit.keys;
  const entry = hit || { keys: null, expiresAt: 0, forcedAt: -Infinity, failedAt: -Infinity };
  // Throttled: answer from what we have, so an unknown kid fails fast.
  if (force && entry.keys && now - entry.forcedAt < JWKS_FORCE_MIN_MS) return entry.keys;
  if (now - entry.failedAt < JWKS_FAIL_MIN_MS) {
    if (entry.keys) return entry.keys;
    throw new Error("platform keys unavailable");
  }
  // Recorded BEFORE the attempt, so a refetch that fails is throttled too.
  if (force) entry.forcedAt = now;
  _jwksCache.set(url, entry);
  try {
    entry.keys = await downloadJwks(url, deps);
  } catch (e) {
    entry.failedAt = now;
    throw e;
  }
  entry.expiresAt = now + JWKS_TTL_MS;
  return entry.keys;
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
