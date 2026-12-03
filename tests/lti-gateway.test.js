/* lti-gateway.test.js
 *
 * The gateway turns an LMS launch (Moodle, Sakai/TACT) into a signed ticket
 * the platform can trust. Getting it wrong is not a broken feature: it is a
 * way to mint a ticket that says "facilitator" or names another session, from
 * a token nobody issued.
 *
 * Following the repo's rule that A DENIAL IS NOT EVIDENCE OF A GATE, every
 * rejection below is the ACCEPTED launch with exactly one thing changed, so a
 * test cannot pass because the endpoint refuses everyone.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert");

let gw, jose;
test.before(async () => {
  gw = await import("../lti/src/gateway.mjs");
  jose = await import("../lti/src/jose.mjs");
});

/* ── fixtures ─────────────────────────────────────────────────────────── */

const NOW = Date.UTC(2026, 11, 2, 9, 0, 0);
const NOW_S = Math.floor(NOW / 1000);
const BASE = "https://lti.example.test";
const APP = "https://canamed-69785.web.app";
const ISS = "https://moodle.example.test";
const CLIENT = "client-abc";
const DEPLOY = "dep-1";
const SECRET = "s".repeat(48);
const CLAIM = "https://purl.imsglobal.org/spec/lti/claim/";
const AGS = "https://purl.imsglobal.org/spec/lti-ags/claim/endpoint";

const REG = {
  issuer: ISS,
  clientId: CLIENT,
  authLoginUrl: ISS + "/mod/lti/auth.php",
  jwksUrl: ISS + "/mod/lti/certs.php",
  tokenUrl: ISS + "/mod/lti/token.php",
  deploymentIds: [DEPLOY]
};

let platformKeys, otherKeys, platformJwks;

async function makeKeys(kid) {
  const pair = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true, ["sign", "verify"]);
  const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  return { privateKey: pair.privateKey, jwk: { kty: jwk.kty, n: jwk.n, e: jwk.e, kid, alg: "RS256", use: "sig" } };
}

test.before(async () => {
  platformKeys = await makeKeys("k1");
  otherKeys = await makeKeys("k1");          // same kid, different key
  platformJwks = { keys: [platformKeys.jwk] };
});

function b64url(input) {
  return Buffer.from(input).toString("base64url");
}

async function signRS256(payload, keys, header) {
  const h = b64url(JSON.stringify(Object.assign({ alg: "RS256", typ: "JWT", kid: "k1" }, header)));
  const p = b64url(JSON.stringify(payload));
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", keys.privateKey, Buffer.from(h + "." + p));
  return h + "." + p + "." + b64url(Buffer.from(sig));
}

function env(over) {
  return Object.assign({
    LTI_BASE_URL: BASE,
    LTI_APP_ORIGIN: APP,
    LTI_STATE_SECRET: SECRET,
    LTI_REGISTRATIONS: JSON.stringify([REG]),
    LTI_PUBLIC_JWKS: JSON.stringify({ keys: [{ kty: "RSA", n: "abc", e: "AQAB", kid: "tool-1" }] })
  }, over);
}

function deps() {
  const calls = [];
  const inits = [];
  return {
    calls,
    log: () => {},              // refusals are expected here; keep the run quiet
    now: () => NOW,
    inits,
    fetch: async (url, init) => {
      calls.push(String(url));
      inits.push(init);
      if (String(url) !== REG.jwksUrl) return new Response("no", { status: 404 });
      return new Response(JSON.stringify(platformJwks), { status: 200, headers: { "content-type": "application/json" } });
    }
  };
}

function claims(over) {
  return Object.assign({
    iss: ISS, aud: CLIENT, sub: "lms-user-42",
    iat: NOW_S - 5, exp: NOW_S + 300,
    given_name: "Aiko", family_name: "Tanaka", name: "Aiko Tanaka",
    [CLAIM + "message_type"]: "LtiResourceLinkRequest",
    [CLAIM + "version"]: "1.3.0",
    [CLAIM + "deployment_id"]: DEPLOY,
    [CLAIM + "target_link_uri"]: BASE + "/launch",
    [CLAIM + "resource_link"]: { id: "rl-1" },
    [CLAIM + "roles"]: ["http://purl.imsglobal.org/vocab/lis/v2/membership#Learner"],
    [CLAIM + "custom"]: { session: "caen-2027" },
    [AGS]: { scope: ["https://purl.imsglobal.org/spec/lti-ags/scope/score"], lineitem: ISS + "/mod/lti/services.php/2/lineitems/7/lineitem?type_id=1" }
  }, over);
}

/* Runs the real /login, then returns what a browser would carry to /launch. */
async function login(e, d) {
  const url = BASE + "/login?" + new URLSearchParams({
    iss: ISS, client_id: CLIENT, login_hint: "42", lti_message_hint: "hint-9",
    target_link_uri: BASE + "/launch", lti_deployment_id: DEPLOY
  });
  const res = await gw.handleRequest(new Request(url), e, d);
  assert.strictEqual(res.status, 302, "login must redirect");
  const to = new URL(res.headers.get("location"));
  const setCookie = res.headers.get("set-cookie");
  return { res, to, setCookie, cookie: setCookie.split(";")[0],
    state: to.searchParams.get("state"), nonce: to.searchParams.get("nonce") };
}

/* opts: { claims, keys, header, mutate(form, ctx), cookie, env } */
async function launch(opts) {
  const o = opts || {};
  const e = o.env || env();
  const d = deps();
  const l = await login(e, d);
  const idToken = o.rawIdToken ||
    await signRS256(claims(Object.assign({ nonce: l.nonce }, o.claims)), o.keys || platformKeys, o.header);
  const form = new URLSearchParams({ id_token: idToken, state: l.state });
  if (o.mutate) o.mutate(form, l);
  const headers = { "content-type": "application/x-www-form-urlencoded" };
  const cookie = o.cookie === undefined ? l.cookie : (typeof o.cookie === "function" ? o.cookie(l) : o.cookie);
  if (cookie) headers.cookie = cookie;
  const res = await gw.handleRequest(
    new Request(BASE + "/launch", { method: "POST", headers, body: form.toString() }), e, d);
  return { res, d };
}

async function ticketOf(res, name) {
  const loc = new URL(res.headers.get("location"));
  const frag = new URLSearchParams(loc.hash.slice(1));
  const typ = name === "ltig" ? "lti-grant" : "lti-launch";
  return { loc, payload: await jose.verifyHS256(frag.get(name || "lti"), SECRET, NOW, typ) };
}

async function assertRejected(opts, label) {
  const { res } = await launch(opts);
  assert.ok(res.status >= 400 && res.status < 500, label + ": expected 4xx, got " + res.status);
  assert.strictEqual(res.headers.get("location"), null, label + ": must not redirect");
  const body = await res.text();
  assert.ok(!/lti=/.test(body), label + ": error page must not carry a ticket");
}

/* ── configuration fails closed ───────────────────────────────────────── */

test("a complete configuration is accepted (the ALLOW leg for the cases below)", async () => {
  const res = await gw.handleRequest(new Request(BASE + "/jwks"), env(), deps());
  assert.strictEqual(res.status, 200);
});

for (const [label, over] of [
  ["a short state secret", { LTI_STATE_SECRET: "short" }],
  ["no registrations", { LTI_REGISTRATIONS: "[]" }],
  ["unparseable registrations", { LTI_REGISTRATIONS: "{" }],
  ["a non-https platform URL", { LTI_REGISTRATIONS: JSON.stringify([Object.assign({}, REG, { jwksUrl: "http://moodle.example.test/certs" })]) }],
  ["a non-https app origin", { LTI_APP_ORIGIN: "http://canamed-69785.web.app" }],
  ["an app origin with a path", { LTI_APP_ORIGIN: APP + "/x" }],
  ["a private key in the public key set", { LTI_PUBLIC_JWKS: JSON.stringify({ keys: [{ kty: "RSA", n: "a", e: "AQAB", d: "secret" }] }) }]
]) {
  test("misconfiguration is refused: " + label, async () => {
    const res = await gw.handleRequest(new Request(BASE + "/jwks"), env(over), deps());
    assert.strictEqual(res.status, 500);
    assert.ok(!/secret/.test(await res.text()), "must not echo configuration");
  });
}

/* ── /jwks ────────────────────────────────────────────────────────────── */

test("/jwks serves the tool's public keys", async () => {
  const res = await gw.handleRequest(new Request(BASE + "/jwks"), env(), deps());
  const body = await res.json();
  assert.deepStrictEqual(body.keys.map((k) => k.kid), ["tool-1"]);
  assert.match(res.headers.get("content-type"), /application\/json/);
});

/* ── /login ───────────────────────────────────────────────────────────── */

test("/login redirects to the registered platform with the OIDC parameters", async () => {
  const l = await login(env(), deps());
  assert.strictEqual(l.to.origin + l.to.pathname, REG.authLoginUrl);
  const q = l.to.searchParams;
  assert.strictEqual(q.get("scope"), "openid");
  assert.strictEqual(q.get("response_type"), "id_token");
  assert.strictEqual(q.get("response_mode"), "form_post");
  assert.strictEqual(q.get("prompt"), "none");
  assert.strictEqual(q.get("client_id"), CLIENT);
  assert.strictEqual(q.get("redirect_uri"), BASE + "/launch");
  assert.strictEqual(q.get("login_hint"), "42");
  assert.strictEqual(q.get("lti_message_hint"), "hint-9");
  assert.ok(l.nonce && l.nonce.length >= 16);
  const st = await jose.verifyHS256(l.state, SECRET, NOW, "lti-state");
  assert.strictEqual(st.n, l.nonce);
});

test("/login sets a host-bound, cross-site, http-only state cookie", async () => {
  const l = await login(env(), deps());
  assert.match(l.setCookie, /^__Host-lti_[A-Za-z0-9_-]{8}=[A-Za-z0-9_-]{32,};/);
  for (const attr of ["Path=/", "Secure", "HttpOnly", "SameSite=None", "Max-Age=600"]) {
    assert.ok(l.setCookie.includes(attr), "cookie lacks " + attr);
  }
});

test("/login also accepts a form POST (platforms may use either)", async () => {
  const body = new URLSearchParams({ iss: ISS, client_id: CLIENT, login_hint: "42" }).toString();
  const res = await gw.handleRequest(new Request(BASE + "/login", {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body }), env(), deps());
  assert.strictEqual(res.status, 302);
});

test("/login refuses an issuer that is not registered, and never redirects to it", async () => {
  const url = BASE + "/login?" + new URLSearchParams({ iss: "https://evil.example.test", client_id: CLIENT, login_hint: "1" });
  const res = await gw.handleRequest(new Request(url), env(), deps());
  assert.strictEqual(res.status, 400);
  assert.strictEqual(res.headers.get("location"), null);
});

test("/login refuses a registered issuer with the wrong client id", async () => {
  const url = BASE + "/login?" + new URLSearchParams({ iss: ISS, client_id: "someone-else", login_hint: "1" });
  const res = await gw.handleRequest(new Request(url), env(), deps());
  assert.strictEqual(res.status, 400);
});

test("/login without login_hint is refused", async () => {
  const url = BASE + "/login?" + new URLSearchParams({ iss: ISS, client_id: CLIENT });
  const res = await gw.handleRequest(new Request(url), env(), deps());
  assert.strictEqual(res.status, 400);
});

/* ── /launch: the accepted launch ─────────────────────────────────────── */

test("a valid launch redirects to the app with the session code and a signed ticket", async () => {
  const { res, d } = await launch();
  assert.strictEqual(res.status, 302);
  const { loc, payload } = await ticketOf(res);
  assert.strictEqual(loc.origin, APP);
  assert.strictEqual(loc.pathname, "/");
  assert.strictEqual(loc.searchParams.get("s"), "caen-2027");
  assert.deepStrictEqual([...loc.searchParams.keys()], ["s"], "nothing personal in the query string");
  assert.strictEqual(payload.typ, "lti-launch");
  assert.strictEqual(payload.code, "caen-2027");
  assert.strictEqual(payload.role, "student");
  assert.strictEqual(payload.exp, NOW_S + 300);
  assert.deepStrictEqual(d.calls, [REG.jwksUrl], "keys come from the REGISTERED url only");
});

test("the launch ticket carries no name unless the registration opts in", async () => {
  const off = await ticketOf((await launch()).res);
  assert.strictEqual(off.payload.name, undefined);
  const e = env({ LTI_REGISTRATIONS: JSON.stringify([Object.assign({}, REG, { shareName: true })]) });
  const on = await ticketOf((await launch({ env: e })).res);
  assert.strictEqual(on.payload.name, "Aiko");
});

test("the launch never puts the LMS user id or e-mail in the launch ticket", async () => {
  const { res } = await launch({ claims: { email: "aiko@example.test" } });
  const { payload } = await ticketOf(res);
  assert.ok(!JSON.stringify(payload).includes("lms-user-42"));
  assert.ok(!JSON.stringify(payload).includes("aiko@example.test"));
});

test("an instructor launch yields the facilitator role", async () => {
  const roles = ["http://purl.imsglobal.org/vocab/lis/v2/membership#Instructor"];
  const { payload } = await ticketOf((await launch({ claims: { [CLAIM + "roles"]: roles } })).res);
  assert.strictEqual(payload.role, "facilitator");
});

test("a registration bound to an org lands on that org's path", async () => {
  const e = env({ LTI_REGISTRATIONS: JSON.stringify([Object.assign({}, REG, { org: "lyon-tokyo" })]) });
  const { loc, payload } = await ticketOf((await launch({ env: e })).res);
  assert.strictEqual(loc.pathname, "/o/lyon-tokyo/");
  assert.strictEqual(payload.org, "lyon-tokyo");
});

test("the completion grant records who to report to, and outlives the session", async () => {
  const { res } = await launch();
  const { payload } = await ticketOf(res, "ltig");
  assert.strictEqual(payload.typ, "lti-grant");
  assert.strictEqual(payload.iss, ISS);
  assert.strictEqual(payload.cid, CLIENT);
  assert.strictEqual(payload.sub, "lms-user-42");
  assert.strictEqual(payload.code, "caen-2027");
  assert.match(payload.lineitem, /^https:\/\/moodle\.example\.test\//);
  assert.ok(payload.exp - NOW_S >= 6 * 3600);
});

test("a launch without a grade service still works, with no completion grant", async () => {
  const { res } = await launch({ claims: { [AGS]: undefined } });
  assert.strictEqual(res.status, 302);
  const frag = new URLSearchParams(new URL(res.headers.get("location")).hash.slice(1));
  assert.strictEqual(frag.get("ltig"), null);
});

test("a successful launch clears the state cookie and is never cached", async () => {
  const { res } = await launch();
  assert.match(res.headers.get("set-cookie"), /^__Host-lti_[A-Za-z0-9_-]{8}=;.*Max-Age=0/);
  assert.strictEqual(res.headers.get("cache-control"), "no-store");
  assert.strictEqual(res.headers.get("referrer-policy"), "no-referrer");
});

/* ── /launch: each rejection is the accepted launch with ONE change ───── */

/* Built inside the test that needs it: root-level before() hooks are not
 * guaranteed to run in declaration order, and this one needs the other two. */
const SWAP = {};
async function prepareSwap() {
  const { res } = await launch();
  SWAP.ticket = new URLSearchParams(new URL(res.headers.get("location")).hash.slice(1)).get("lti");
}

const REJECTIONS = [
  ["signed by a different key", { keysFrom: () => otherKeys }],
  ["alg none", { raw: (n) => b64url(JSON.stringify({ alg: "none", kid: "k1" })) + "." + b64url(JSON.stringify(claims({ nonce: n }))) + "." }],
  ["wrong issuer", { claims: { iss: "https://evil.example.test" } }],
  ["wrong audience", { claims: { aud: "another-client" } }],
  ["several audiences without azp", { claims: { aud: [CLIENT, "other"] } }],
  ["expired", { claims: { exp: NOW_S - 3600 } }],
  ["issued in the future", { claims: { iat: NOW_S + 3600 } }],
  ["a nonce the gateway did not issue", { claims: { nonce: "forged-nonce" } }],
  ["no subject", { claims: { sub: "" } }],
  ["an unregistered deployment", { claims: { [CLAIM + "deployment_id"]: "dep-999" } }],
  ["a non-launch message type", { claims: { [CLAIM + "message_type"]: "LtiDeepLinkingRequest" } }],
  ["the wrong LTI version", { claims: { [CLAIM + "version"]: "1.1" } }],
  ["no session code", { claims: { [CLAIM + "custom"]: {} } }],
  ["a session code that is not a code", { claims: { [CLAIM + "custom"]: { session: "../admin?x=1" } } }],
  ["an over-long session code", { claims: { [CLAIM + "custom"]: { session: "a".repeat(21) } } }],
  ["no state cookie", { cookie: "" }],
  ["another browser's state cookie", { cookie: (l) => l.cookie.split("=")[0] + "=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" }],
  ["a cookie computed from a leaked state", { cookie: (l) => l.cookie.split("=")[0] + "=" + require("node:crypto").createHash("sha256").update(l.state).digest("base64url") }],
  ["an azp naming another client", { claims: { azp: "another-client" } }],
  ["no iat", { claims: { iat: undefined } }],
  ["a token issued long ago, whatever its expiry", { claims: { iat: NOW_S - 3600, exp: NOW_S + 3600 } }],
  ["a launch ticket presented as the state", { prepare: prepareSwap, mutate: (f) => f.set("state", SWAP.ticket) }],
  ["a tampered state", { mutate: (f) => f.set("state", f.get("state").slice(0, -3) + "AAA") }],
  ["no id_token", { mutate: (f) => f.delete("id_token") }]
];

for (const [label, spec] of REJECTIONS) {
  test("launch refused: " + label, async () => {
    if (spec.prepare) await spec.prepare();
    const opts = { claims: spec.claims, cookie: spec.cookie, mutate: spec.mutate };
    if (spec.keysFrom) opts.keys = spec.keysFrom();
    if (spec.raw) {
      // The nonce is only known after /login, so build the raw token there.
      opts.mutate = (f, l) => f.set("id_token", spec.raw(l.nonce));
    }
    await assertRejected(opts, label);
  });
}

test("launch refused: a state older than its lifetime", async () => {
  const e = env();
  const d = deps();
  const l = await login(e, d);
  const idToken = await signRS256(claims({ nonce: l.nonce, exp: NOW_S + 7200 }), platformKeys);
  const late = Object.assign({}, d, { now: () => NOW + 11 * 60 * 1000 });
  const res = await gw.handleRequest(new Request(BASE + "/launch", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", cookie: l.cookie },
    body: new URLSearchParams({ id_token: idToken, state: l.state }).toString()
  }), e, late);
  assert.strictEqual(res.status, 401);
});

test("launch refused: an HS256 token 'signed' with the platform's public key", async () => {
  // The classic algorithm-confusion forgery: the verifier must never let the
  // token choose HS256 and then treat the PUBLIC key as the shared secret.
  await assertRejected({
    mutate: (f) => {
      const h = b64url(JSON.stringify({ alg: "HS256", kid: "k1" }));
      const p = b64url(JSON.stringify(claims()));
      const sig = require("node:crypto").createHmac("sha256", JSON.stringify(platformKeys.jwk)).update(h + "." + p).digest("base64url");
      f.set("id_token", h + "." + p + "." + sig);
    }
  }, "HS256 confusion");
});

test("an oversized launch body is refused before it is parsed", async () => {
  const res = await gw.handleRequest(new Request(BASE + "/launch", {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: "id_token=" + "a".repeat(70000)
  }), env(), deps());
  assert.strictEqual(res.status, 413);
});

/* ── routing and error pages ──────────────────────────────────────────── */

test("unknown paths and wrong methods are refused", async () => {
  assert.strictEqual((await gw.handleRequest(new Request(BASE + "/nope"), env(), deps())).status, 404);
  assert.strictEqual((await gw.handleRequest(new Request(BASE + "/launch"), env(), deps())).status, 405);
});

test("error pages are inert HTML that says how to recover", async () => {
  const { res } = await launch({ cookie: "" });
  assert.match(res.headers.get("content-type"), /text\/html/);
  assert.match(res.headers.get("content-security-policy"), /default-src 'none'/);
  assert.strictEqual(res.headers.get("x-content-type-options"), "nosniff");
  assert.match(await res.text(), /new window/i);
});

/* ── jose helpers ─────────────────────────────────────────────────────── */

test("verifyHS256 accepts its own signature and refuses another secret", async () => {
  const t = await jose.signHS256({ a: 1, typ: "one", exp: NOW_S + 60 }, SECRET);
  assert.strictEqual((await jose.verifyHS256(t, SECRET, NOW, "one")).a, 1);
  await assert.rejects(() => jose.verifyHS256(t, "x".repeat(48), NOW, "one"));
  await assert.rejects(() => jose.verifyHS256(t, SECRET, NOW + 120000, "one"), /expired/);
});

test("verifyHS256 refuses a token of another type, or when no type is asked for", async () => {
  // One secret signs the state, the launch ticket and the grant; the type is
  // what stops one being accepted where another is expected.
  const t = await jose.signHS256({ typ: "lti-state", exp: NOW_S + 60 }, SECRET);
  await assert.rejects(() => jose.verifyHS256(t, SECRET, NOW, "lti-launch"), /type/);
  await assert.rejects(() => jose.verifyHS256(t, SECRET, NOW), /type/);
  assert.ok(await jose.verifyHS256(t, SECRET, NOW, "lti-state"));
});

test("two launches started in two tabs both complete", async () => {
  const e = env(); const d = deps();
  const a = await login(e, d); const b = await login(e, d);
  assert.notStrictEqual(a.cookie.split("=")[0], b.cookie.split("=")[0], "each login has its own cookie");
  for (const l of [a, b]) {
    const idToken = await signRS256(claims({ nonce: l.nonce }), platformKeys);
    const res = await gw.handleRequest(new Request(BASE + "/launch", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", cookie: a.cookie + "; " + b.cookie },
      body: new URLSearchParams({ id_token: idToken, state: l.state }).toString()
    }), e, d);
    assert.strictEqual(res.status, 302);
  }
});

test("a grade service on a host the platform does not own yields no grant", async () => {
  const ags = { scope: ["https://purl.imsglobal.org/spec/lti-ags/scope/score"], lineitem: "https://elsewhere.example.test/lineitem" };
  const { res } = await launch({ claims: { [AGS]: ags } });
  assert.strictEqual(res.status, 302);
  assert.strictEqual(new URLSearchParams(new URL(res.headers.get("location")).hash.slice(1)).get("ltig"), null);
});

test("unknown key ids cannot make the gateway refetch the platform's keys at will", async () => {
  jose._resetJwksCache();
  const d = deps();
  const stranger = await makeKeys("nobody");
  for (let i = 0; i < 4; i++) {
    const idToken = await signRS256(claims(), stranger, { kid: "nobody-" + i });
    await assert.rejects(() => jose.verifyRS256(idToken, REG.jwksUrl, d), /unknown token signing key/);
  }
  assert.strictEqual(d.calls.length, 2, "one normal fetch and ONE forced refetch, not one per request");
  jose._resetJwksCache();
});

test("the key fetch is bounded: no redirects, a timeout, and a size cap", async () => {
  jose._resetJwksCache();
  const d = deps();
  await jose.verifyRS256(await signRS256(claims(), platformKeys), REG.jwksUrl, d);
  assert.strictEqual(d.inits[0].redirect, "error");
  assert.ok(d.inits[0].signal, "a timeout signal is passed");
  jose._resetJwksCache();
  const big = { now: () => NOW, fetch: async () => new Response(JSON.stringify({ keys: [], pad: "x".repeat(200000) }), { status: 200 }) };
  const token = await signRS256(claims(), platformKeys);
  await assert.rejects(() => jose.verifyRS256(token, REG.jwksUrl, big), /too large/);
  jose._resetJwksCache();
});

test("a declared oversized body is refused on its Content-Length alone", async () => {
  const res = await gw.handleRequest(new Request(BASE + "/launch", {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "content-length": "999999" },
    body: "state=x"
  }), env(), deps());
  assert.strictEqual(res.status, 413);
});

test("verifyRS256 refuses a non-RS256 token on its alg, before fetching any key", async () => {
  // Such a token also fails the signature check, so only the REASON and the
  // absence of a key fetch show that the alg guard itself is in place.
  const d = deps();
  jose._resetJwksCache();
  const none = b64url(JSON.stringify({ alg: "none" })) + "." + b64url(JSON.stringify(claims())) + ".";
  await assert.rejects(() => jose.verifyRS256(none, REG.jwksUrl, d), /unexpected token alg/);
  assert.deepStrictEqual(d.calls, []);
  const good = await signRS256(claims(), platformKeys);
  assert.strictEqual((await jose.verifyRS256(good, REG.jwksUrl, d)).payload.sub, "lms-user-42");
});

/* ── Scaleway adapter ─────────────────────────────────────────────────── */

test("the Scaleway adapter carries the query string, method, body and cookies", async () => {
  const { _toRequest } = require("../lti/handler.js");
  const get = _toRequest({ httpMethod: "GET", path: "/login", headers: { host: "h.example.test" },
    queryStringParameters: { iss: ISS, login_hint: "4 2" } });
  assert.strictEqual(new URL(get.url).searchParams.get("iss"), ISS);
  assert.strictEqual(new URL(get.url).searchParams.get("login_hint"), "4 2");
  const post = _toRequest({ httpMethod: "POST", path: "/launch", isBase64Encoded: true,
    headers: { host: "h.example.test", cookie: "a=b" }, body: Buffer.from("state=x").toString("base64") });
  assert.strictEqual(await post.text(), "state=x");
  assert.strictEqual(post.headers.get("cookie"), "a=b");
});

test("the Scaleway adapter returns the redirect and the cookie", async () => {
  const { handle } = require("../lti/handler.js");
  const saved = {};
  const e = env();
  for (const k of Object.keys(e)) { saved[k] = process.env[k]; process.env[k] = e[k]; }
  try {
    const out = await handle({ httpMethod: "GET", path: "/login", headers: { host: "h.example.test" },
      queryStringParameters: { iss: ISS, client_id: CLIENT, login_hint: "42" } });
    assert.strictEqual(out.statusCode, 302);
    assert.ok(out.headers.location.startsWith(REG.authLoginUrl));
    assert.match(out.headers["set-cookie"], /^__Host-lti_/);
  } finally {
    for (const k of Object.keys(e)) {
      if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
    }
  }
});

test("a platform key rotation is picked up by one refetch", async () => {
  jose._resetJwksCache();
  const rotated = await makeKeys("k2");
  const e = env();
  const d = deps();
  const l = await login(e, d);
  platformJwks = { keys: [platformKeys.jwk] };
  // Warm the cache with the old set, then rotate what the platform serves.
  await launch();
  platformJwks = { keys: [rotated.jwk] };
  try {
    const idToken = await signRS256(claims({ nonce: l.nonce }), rotated, { kid: "k2" });
    const res = await gw.handleRequest(new Request(BASE + "/launch", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", cookie: l.cookie },
      body: new URLSearchParams({ id_token: idToken, state: l.state }).toString()
    }), e, d);
    assert.strictEqual(res.status, 302);
  } finally {
    platformJwks = { keys: [platformKeys.jwk] };
    jose._resetJwksCache();
  }
});

/* ── pre-merge review ─────────────────────────────────────────────────── */

test("the key set is not READ past its size cap", async () => {
  jose._resetJwksCache();
  let pulled = 0;
  const chunk = new Uint8Array(16 * 1024).fill(32);
  const body = new ReadableStream({
    pull(c) {
      pulled += chunk.length;
      if (pulled > 4 * 1024 * 1024) c.close(); else c.enqueue(chunk);
    }
  });
  const d = { now: () => NOW, fetch: async () => new Response(body, { status: 200 }) };
  const token = await signRS256(claims(), platformKeys);
  await assert.rejects(() => jose.verifyRS256(token, REG.jwksUrl, d), /too large/);
  assert.ok(pulled <= 256 * 1024, "read " + pulled + " bytes of a body that should have been cut off");
  jose._resetJwksCache();
});

test("a failing key endpoint is not retried on every request, warm cache", async () => {
  jose._resetJwksCache();
  let n = 0;
  const d = {
    now: () => NOW,
    fetch: async () => (++n === 1
      ? new Response(JSON.stringify(platformJwks), { status: 200 })
      : new Response("down", { status: 500 }))
  };
  const stranger = await makeKeys("gone");
  for (let i = 0; i < 4; i++) {
    const token = await signRS256(claims(), stranger, { kid: "gone-" + i });
    await assert.rejects(() => jose.verifyRS256(token, REG.jwksUrl, d));
  }
  assert.strictEqual(n, 2, "one normal fetch and one forced refetch");
  jose._resetJwksCache();
});

test("a failing key endpoint is not retried on every request, cold cache, and is retried later", async () => {
  jose._resetJwksCache();
  let n = 0;
  let now = NOW;
  const d = { now: () => now, fetch: async () => { n++; return new Response("down", { status: 500 }); } };
  const token = await signRS256(claims(), platformKeys);
  for (let i = 0; i < 3; i++) await assert.rejects(() => jose.verifyRS256(token, REG.jwksUrl, d));
  assert.strictEqual(n, 1);
  now = NOW + 61 * 1000;   // the allow leg: the pause ends
  await assert.rejects(() => jose.verifyRS256(token, REG.jwksUrl, d));
  assert.strictEqual(n, 2);
  jose._resetJwksCache();
});

test("a long first name is cut at a whole character, within the platform's limit", async () => {
  const e = env({ LTI_REGISTRATIONS: JSON.stringify([Object.assign({}, REG, { shareName: true })]) });
  const given = "a".repeat(39) + "\u{2000B}";      // the 40th UTF-16 unit is half a character
  const { payload } = await ticketOf((await launch({ env: e, claims: { given_name: given } })).res);
  assert.strictEqual(payload.name, "a".repeat(39));
  const short = await ticketOf((await launch({ env: e, claims: { given_name: "\u{2000B}子" } })).res);
  assert.strictEqual(short.payload.name, "\u{2000B}子");
});

const MEMBERSHIP = "http://purl.imsglobal.org/vocab/lis/v2/membership";
for (const [label, roles, expected] of [
  ["a learner who is faculty elsewhere", [MEMBERSHIP + "#Learner", "http://purl.imsglobal.org/vocab/lis/v2/institution/person#Instructor"], "student"],
  ["a system administrator enrolled as a learner", [MEMBERSHIP + "#Learner", "http://purl.imsglobal.org/vocab/lis/v2/system/person#Administrator"], "student"],
  ["a teaching assistant of the course", [MEMBERSHIP + "/Instructor#TeachingAssistant"], "facilitator"],
  ["the short form of the course instructor role", ["Instructor"], "facilitator"],
  ["a course administrator", [MEMBERSHIP + "#Administrator"], "facilitator"]
]) {
  test("role from COURSE membership only: " + label, async () => {
    const { payload } = await ticketOf((await launch({ claims: { [CLAIM + "roles"]: roles } })).res);
    assert.strictEqual(payload.role, expected);
  });
}

test("the Scaleway adapter joins repeated cookie headers the way cookies are joined", async () => {
  const { _toRequest } = require("../lti/handler.js");
  const req = _toRequest({ httpMethod: "POST", path: "/launch",
    headers: { host: "h.example.test", cookie: ["a=b", "__Host-lti_XXXXXXXX=val"], accept: ["x", "y"] }, body: "state=x" });
  assert.strictEqual(req.headers.get("cookie"), "a=b; __Host-lti_XXXXXXXX=val");
  assert.strictEqual(req.headers.get("accept"), "x, y");
});

test("the deploy package marks the adapter as CommonJS, and the zip command carries that file", async () => {
  /* Scaleway imports the handler as an ES module unless the nearest
     package.json says otherwise; without lti/package.json the deployed
     function fails on `module is not defined` (seen on the first deploy). */
  const fs = require("node:fs");
  const path = require("node:path");
  const root = path.join(__dirname, "..");
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "lti", "package.json"), "utf8"));
  assert.strictEqual(pkg.type, "commonjs");
  const zip = /^zip -r lti-gateway\.zip (.*)$/m.exec(fs.readFileSync(path.join(root, "lti", "README.md"), "utf8"));
  assert.ok(zip, "lti/README.md no longer gives the zip command");
  const parts = zip[1].trim().split(/\s+/);
  for (const need of ["lti/handler.js", "lti/package.json", "lti/src", "proxy/src/firebase-jwt.js", "proxy/package.json"]) {
    assert.ok(parts.includes(need), "the zip command leaves out " + need);
  }
  /* An ES-module host can still reach the handler by name. */
  const mod = await import(require("node:url").pathToFileURL(path.join(root, "lti", "handler.js")).href);
  assert.strictEqual(typeof mod.handle, "function");
});
