/* lti-complete.test.js
 *
 * POST /complete tells the LMS that a participant finished a session. The
 * thing to protect is the LMS gradebook: a completion must be reported only
 * for the LMS user named in a grant the gateway itself issued, and only when
 * the DATABASE says the caller is that participant and their post-test is
 * finished. Nothing in the request body is believed on its own.
 *
 * As in lti-gateway.test.js, every refusal is the accepted request with one
 * thing changed, and every refusal also asserts that the LMS was NOT told.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert");

let gw, jose;
test.before(async () => {
  gw = await import("../lti/src/gateway.mjs");
  jose = await import("../lti/src/jose.mjs");
});

const NOW = Date.UTC(2026, 11, 3, 9, 0, 0);
const NOW_S = Math.floor(NOW / 1000);
const BASE = "https://lti.example.test";
const APP = "https://canamed-69785.web.app";
const RTDB = "https://example-rtdb.europe-west1.firebasedatabase.app";
const ISS = "https://moodle.example.test";
const CLIENT = "client-abc";
const SECRET = "s".repeat(48);
const SCORE_SCOPE = "https://purl.imsglobal.org/spec/lti-ags/scope/score";
const LINEITEM = ISS + "/mod/lti/services.php/2/lineitems/7/lineitem?type_id=1";
const UID = "uid-aiko";
const CID = "cid-123";
const ID_TOKEN = "firebase.id.token";

const REG = {
  issuer: ISS, clientId: CLIENT,
  authLoginUrl: ISS + "/mod/lti/auth.php",
  jwksUrl: ISS + "/mod/lti/certs.php",
  tokenUrl: ISS + "/mod/lti/token.php",
  deploymentIds: ["1"]
};

let toolPrivateJwk, toolPublicJwk;
test.before(async () => {
  const pair = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true, ["sign", "verify"]);
  toolPrivateJwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  const pub = await crypto.subtle.exportKey("jwk", pair.publicKey);
  toolPublicJwk = { kty: pub.kty, n: pub.n, e: pub.e, alg: "RS256", use: "sig", kid: "tool-1" };
});

function env(over) {
  return Object.assign({
    LTI_BASE_URL: BASE,
    LTI_APP_ORIGIN: APP,
    LTI_STATE_SECRET: SECRET,
    LTI_REGISTRATIONS: JSON.stringify([REG]),
    LTI_PUBLIC_JWKS: JSON.stringify({ keys: [toolPublicJwk] }),
    LTI_PRIVATE_JWK: JSON.stringify(toolPrivateJwk),
    FIREBASE_PROJECT_ID: "canamed-69785",
    RTDB_URL: RTDB
  }, over);
}

function grantToken(over) {
  return jose.signHS256(Object.assign({
    v: 1, typ: "lti-grant", iss: ISS, cid: CLIENT, sub: "lms-user-42",
    code: "abc-def", lineitem: LINEITEM, exp: NOW_S + 3600
  }, over), SECRET);
}

/* A database as the participant's own token would see it. */
function db(over) {
  return Object.assign({
    "sessions/abc-def/roomOf/uid-aiko": { room: "Room 1" },
    "sessions/abc-def/clientMapping/cid-123": UID,
    "sessions/abc-def/started": true,
    "sessions/abc-def/rooms/Room 1/stage": 2,
    "sessions/abc-def/rooms/Room 1/tests/cid-123/post": { startedAt: NOW - 60000, completedAt: NOW - 1000 }
  }, over);
}

/* The room is named as the platform names it ("Room 1", roomNames() in
 * pure-utils.js), space included: the gateway once refused every real room
 * because its fixtures used "room1", a name no session produces. */

/* opts: { db, tokenStatus, scoreStatus, verify } */
function deps(opts) {
  const o = opts || {};
  const data = o.db || db();
  const seen = { rtdb: [], token: [], score: [], log: [] };
  return {
    seen,
    log: (m) => { seen.log.push(String(m)); },
    now: () => NOW,
    verifyIdToken: o.verify || (async (t) => {
      if (t !== ID_TOKEN) throw new Error("bad token");
      return { uid: UID, claims: {} };
    }),
    fetch: async (url, init) => {
      const u = new URL(String(url));
      if (u.origin === RTDB) {
        const path = decodeURIComponent(u.pathname.replace(/^\//, "").replace(/\.json$/, ""));
        seen.rtdb.push({ path, raw: u.pathname, auth: u.searchParams.get("auth"), init });
        if (o.dbThrows) throw new Error("error sending request for url (" + String(url) + ")");
        if (o.dbStatus) return new Response("{}", { status: o.dbStatus });
        const v = Object.prototype.hasOwnProperty.call(data, path) ? data[path] : null;
        return new Response(JSON.stringify(v), { status: 200 });
      }
      if (String(url) === REG.tokenUrl) {
        seen.token.push({ init, form: new URLSearchParams(init.body) });
        // A token-shaped body WITH the error status: only the status says no.
        if (o.tokenStatus) return new Response(JSON.stringify({ access_token: "must-not-be-used" }), { status: o.tokenStatus });
        return new Response(JSON.stringify({ access_token: "lms-access", token_type: "Bearer", expires_in: 3600 }), { status: 200 });
      }
      if (u.origin === ISS) {
        seen.score.push({ url: String(url), init, body: JSON.parse(init.body) });
        return new Response("", { status: o.scoreStatus || 200 });
      }
      return new Response("unexpected", { status: 599 });
    }
  };
}

/* opts.origin: a string, or null for a request with NO Origin header (curl, a
 * server). opts.contentType: a string, or null for no Content-Type at all. */
async function complete(opts) {
  const o = opts || {};
  if (!o.keepTokenCache) gw._resetLmsTokenCache();
  const d = o.deps || deps(o);
  const body = Object.assign({ grant: o.grant || await grantToken(o.grantOver), idToken: ID_TOKEN, cid: CID }, o.body);
  const headers = {};
  if (o.origin !== null) headers.origin = o.origin || APP;
  if (o.contentType !== null) headers["content-type"] = o.contentType || "application/json";
  // Bytes, not a string: fetch gives a string body a text/plain type of its
  // own when the caller names none, and "no Content-Type" must mean none.
  const text = o.rawBody !== undefined ? o.rawBody : JSON.stringify(body);
  const res = await gw.handleRequest(new Request(BASE + "/complete", {
    method: "POST", headers, body: Buffer.from(text)
  }), o.env || env(), d);
  let json = null;
  try { json = await res.clone().json(); } catch (_e) { /* not JSON */ }
  return { res, json, seen: d.seen };
}

/* ── the accepted report ──────────────────────────────────────────────── */

test("a finished participant with a valid grant is reported to the LMS", async () => {
  const { res, json, seen } = await complete();
  assert.strictEqual(res.status, 200);
  assert.deepStrictEqual(json, { ok: true, status: "reported" });
  assert.strictEqual(seen.score.length, 1);
});

test("every database read is made with the participant's own token", async () => {
  const { seen } = await complete();
  assert.deepStrictEqual(seen.rtdb.map((r) => r.path), [
    "sessions/abc-def/roomOf/uid-aiko",
    "sessions/abc-def/clientMapping/cid-123",
    "sessions/abc-def/started",
    "sessions/abc-def/rooms/Room 1/stage",
    "sessions/abc-def/rooms/Room 1/tests/cid-123/post"
  ]);
  /* Each segment is percent-encoded: the space travels as %20 and cannot end
     or redirect the path. */
  assert.strictEqual(seen.rtdb[3].raw, "/sessions/abc-def/rooms/Room%201/stage.json");
  for (const r of seen.rtdb) {
    assert.strictEqual(r.auth, ID_TOKEN);
    assert.strictEqual(r.init.redirect, "error");
    assert.ok(r.init.signal);
  }
});

test("the LMS access token is requested with an assertion signed by the tool's key", async () => {
  const { seen } = await complete();
  assert.strictEqual(seen.token.length, 1);
  const f = seen.token[0].form;
  assert.strictEqual(f.get("grant_type"), "client_credentials");
  assert.strictEqual(f.get("client_assertion_type"), "urn:ietf:params:oauth:client-assertion-type:jwt-bearer");
  assert.strictEqual(f.get("scope"), SCORE_SCOPE);
  const [h, p, s] = f.get("client_assertion").split(".");
  const header = JSON.parse(Buffer.from(h, "base64url").toString());
  const payload = JSON.parse(Buffer.from(p, "base64url").toString());
  assert.deepStrictEqual([header.alg, header.kid], ["RS256", "tool-1"]);
  assert.deepStrictEqual([payload.iss, payload.sub, payload.aud], [CLIENT, CLIENT, REG.tokenUrl]);
  assert.ok(payload.exp > NOW_S && payload.exp <= NOW_S + 300 && payload.jti);
  const key = await crypto.subtle.importKey("jwk", toolPublicJwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  assert.ok(await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, Buffer.from(s, "base64url"), Buffer.from(h + "." + p)));
});

test("the score names the LMS user from the GRANT and says completed, nothing else", async () => {
  const { seen } = await complete();
  const s = seen.score[0];
  assert.strictEqual(s.url, ISS + "/mod/lti/services.php/2/lineitems/7/lineitem/scores?type_id=1");
  assert.strictEqual(s.init.method, "POST");
  assert.strictEqual(s.init.headers.Authorization, "Bearer lms-access");
  assert.strictEqual(s.init.headers["Content-Type"], "application/vnd.ims.lis.v1.score+json");
  assert.deepStrictEqual(s.body, {
    userId: "lms-user-42", timestamp: new Date(NOW).toISOString(),
    activityProgress: "Completed", gradingProgress: "FullyGraded",
    scoreGiven: 1, scoreMaximum: 1
  });
});

test("a code typed without its dash in the LMS still finds the session", async () => {
  const { res, seen } = await complete({ grantOver: { code: "abcdef" } });
  assert.strictEqual(res.status, 200);
  assert.strictEqual(seen.rtdb[0].path, "sessions/abcdef/roomOf/uid-aiko");
  assert.strictEqual(seen.score.length, 1);
});

test("a registration bound to an org reads that org's sessions", async () => {
  const e = env({ LTI_REGISTRATIONS: JSON.stringify([Object.assign({}, REG, { org: "lyon-tokyo" })]) });
  const data = {
    "orgs/lyon-tokyo/sessions/abc-def/roomOf/uid-aiko": { room: "Room 1" },
    "orgs/lyon-tokyo/sessions/abc-def/clientMapping/cid-123": UID,
    "orgs/lyon-tokyo/sessions/abc-def/started": true,
    "orgs/lyon-tokyo/sessions/abc-def/rooms/Room 1/stage": 2,
    "orgs/lyon-tokyo/sessions/abc-def/rooms/Room 1/tests/cid-123/post": { startedAt: 1, completedAt: 2 }
  };
  const { res, seen } = await complete({ env: e, db: data });
  assert.strictEqual(res.status, 200);
  assert.strictEqual(seen.score.length, 1);
});

/* ── refusals: the accepted request with ONE change; the LMS is never told ── */

const POST = "sessions/abc-def/rooms/Room 1/tests/cid-123/post";
const REFUSALS = [
  ["no grant", 400, { body: { grant: "" } }],
  ["a launch ticket in place of the grant", 401, { grantOver: { typ: "lti-launch" } }],
  ["an expired grant", 401, { grantOver: { exp: NOW_S - 10 } }],
  ["a grant from a registration that no longer exists", 401, { grantOver: { cid: "gone-client" } }],
  ["a grant whose line item is not on the platform's host", 401, { grantOver: { lineitem: "https://elsewhere.example.test/x" } }],
  ["an invalid sign-in token", 401, { body: { idToken: "forged" } }],
  ["a malformed participant id", 400, { body: { cid: "../x" } }],
  ["a caller who is not in the session", 403, { db: db({ "sessions/abc-def/roomOf/uid-aiko": null }) }],
  ["a participant id that belongs to someone else", 403, { db: db({ "sessions/abc-def/clientMapping/cid-123": "uid-other" }) }],
  ["a participant id nobody owns", 403, { db: db({ "sessions/abc-def/clientMapping/cid-123": null }) }],
  ["a room name that is not a room name", 403, { db: db({ "sessions/abc-def/roomOf/uid-aiko": { room: "../../x" } }) }],
  ...["Room/1", "Room.1", "..", "Room#1", "$Room", "Room[1]", "Room]", "Room\\1", "Room\u00001", "Room\n1",
    "", "R".repeat(31), 7, { a: 1 }].map((room) => ["a hostile room claim " + JSON.stringify(room), 403,
    { db: db({ "sessions/abc-def/roomOf/uid-aiko": { room } }) }]),
  ["a session the facilitator never started", 409, { db: db({ "sessions/abc-def/started": null }) }],
  ["a session whose started flag is not true", 409, { db: db({ "sessions/abc-def/started": false }) }],
  ["a room the facilitator never advanced", 409, { db: db({ "sessions/abc-def/rooms/Room 1/stage": 0 }) }],
  ["a room still in its first section", 409, { db: db({ "sessions/abc-def/rooms/Room 1/stage": 1 }) }],
  ["a room with no stage at all", 409, { db: db({ "sessions/abc-def/rooms/Room 1/stage": null }) }],
  ["no post-test at all", 409, { db: db({ [POST]: null }) }],
  ["a post-test started but not finished", 409, { db: db({ [POST]: { startedAt: 5 } }) }],
  ["a post-test that was skipped", 409, { db: db({ [POST]: { startedAt: 5, skipped: true } }) }],
  ["a body that is not JSON", 400, { rawBody: "grant=x" }]
];

for (const [label, status, opts] of REFUSALS) {
  test("not reported: " + label, async () => {
    const { res, json, seen } = await complete(opts);
    assert.strictEqual(res.status, status, label);
    assert.strictEqual(json && json.ok, false);
    assert.strictEqual(seen.token.length, 0, "the LMS token endpoint was called");
    assert.strictEqual(seen.score.length, 0, "the LMS was told");
  });
}

test("a refusal says which kind it is, and nothing about why", async () => {
  const notDone = await complete({ db: db({ [POST]: { startedAt: 5 } }) });
  assert.deepStrictEqual(notDone.json, { ok: false, status: "not-complete" });
  const stranger = await complete({ db: db({ "sessions/abc-def/roomOf/uid-aiko": null }) });
  assert.deepStrictEqual(stranger.json, { ok: false, status: "refused" });
});

test("an LMS that refuses the token or the score is reported as a failure, not as done", async () => {
  const noToken = await complete({ tokenStatus: 500 });
  assert.strictEqual(noToken.res.status, 502);
  assert.deepStrictEqual(noToken.json, { ok: false, status: "lms-unavailable" });
  assert.strictEqual(noToken.seen.score.length, 0);
  const noScore = await complete({ scoreStatus: 403 });
  assert.strictEqual(noScore.res.status, 502);
  assert.deepStrictEqual(noScore.json, { ok: false, status: "lms-unavailable" });
});

test("an oversized body is refused", async () => {
  const { res } = await complete({ rawBody: JSON.stringify({ grant: "a".repeat(40000) }) });
  assert.strictEqual(res.status, 413);
});

/* ── configuration ────────────────────────────────────────────────────── */

test("without the completion settings, /complete is unavailable and launches still work", async () => {
  const e = env({ LTI_PRIVATE_JWK: undefined, FIREBASE_PROJECT_ID: undefined, RTDB_URL: undefined });
  const { res, json, seen } = await complete({ env: e });
  assert.strictEqual(res.status, 503);
  assert.deepStrictEqual(json, { ok: false, status: "unavailable" });
  assert.strictEqual(seen.rtdb.length + seen.token.length + seen.score.length, 0);
  const jwks = await gw.handleRequest(new Request(BASE + "/jwks"), e, deps());
  assert.strictEqual(jwks.status, 200, "the rest of the gateway must not depend on these settings");
});

for (const [label, over] of [
  ["only some of the completion settings", { RTDB_URL: undefined }],
  ["a public key where the private key belongs", { LTI_PRIVATE_JWK: "PUBLIC" }],
  ["a database URL that is not https", { RTDB_URL: "http://example-rtdb.firebasedatabase.app" }],
  ["a database URL with a path", { RTDB_URL: RTDB + "/sessions" }],
  ["a database URL that is not a Firebase database host", { RTDB_URL: "https://rtdb.example.test" }],
  ["a private key whose public half is not published", { LTI_PUBLIC_JWKS: JSON.stringify({ keys: [{ kty: "RSA", n: "abc", e: "AQAB", kid: "other" }] }) }]
]) {
  test("misconfiguration is refused for the whole gateway: " + label, async () => {
    const o = Object.assign({}, over);
    if (o.LTI_PRIVATE_JWK === "PUBLIC") o.LTI_PRIVATE_JWK = JSON.stringify(toolPublicJwk);
    const res = await gw.handleRequest(new Request(BASE + "/jwks"), env(o), deps());
    assert.strictEqual(res.status, 500);
  });
}

/* ── browser access ───────────────────────────────────────────────────── */

test("the platform's origin may call /complete from a browser", async () => {
  const pre = await gw.handleRequest(new Request(BASE + "/complete", {
    method: "OPTIONS", headers: { origin: APP, "access-control-request-method": "POST" } }), env(), deps());
  assert.strictEqual(pre.status, 204);
  assert.strictEqual(pre.headers.get("access-control-allow-origin"), APP);
  assert.match(pre.headers.get("access-control-allow-methods"), /POST/);
  assert.match(pre.headers.get("access-control-allow-headers"), /content-type/i);

  const ok = await complete();
  assert.strictEqual(ok.res.status, 200);
  assert.strictEqual(ok.res.headers.get("access-control-allow-origin"), APP);
  assert.match(ok.res.headers.get("vary"), /Origin/i);
});

/* The accepted report with ONLY the Origin changed. CORS headers would stop
 * the foreign page reading the answer; they would not stop the request doing
 * its work. So what is asserted is that NOTHING was done: no database read,
 * no LMS call. */
for (const origin of ["https://evil.example.test", APP + ".evil.example.test", "http://canamed-69785.web.app", "null"]) {
  test("a browser on another origin is refused before anything is read: Origin " + origin, async () => {
    const { res, json, seen } = await complete({ origin });
    assert.strictEqual(res.status, 403);
    assert.deepStrictEqual(json, { ok: false, status: "refused" });
    assert.strictEqual(seen.rtdb.length, 0, "the database was read for a foreign origin");
    assert.strictEqual(seen.token.length + seen.score.length, 0, "the LMS was called for a foreign origin");
    assert.strictEqual(res.headers.get("access-control-allow-origin"), APP, "never the caller's origin, never *");
    // The Origin is the caller's own text; it must not be written to the log.
    assert.ok(seen.log.length > 0, "the refusal must still be logged");
    if (origin !== "null") {
      for (const line of seen.log) assert.ok(!line.includes(origin), "the caller's Origin was logged: " + line);
    }
  });
}

test("a preflight from another origin is refused too, and is not told it may proceed", async () => {
  const res = await gw.handleRequest(new Request(BASE + "/complete", {
    method: "OPTIONS",
    headers: { origin: "https://evil.example.test", "access-control-request-method": "POST", "access-control-request-headers": "content-type" }
  }), env(), deps());
  assert.strictEqual(res.status, 403);
  assert.strictEqual(res.headers.get("access-control-allow-origin"), APP);
});

test("a request with no Origin header (curl, a server) is served as before", async () => {
  const { res, json, seen } = await complete({ origin: null });
  assert.strictEqual(res.status, 200);
  assert.deepStrictEqual(json, { ok: true, status: "reported" });
  assert.strictEqual(seen.score.length, 1);
  assert.strictEqual(res.headers.get("access-control-allow-origin"), APP);
});

/* The accepted report with ONLY the Content-Type changed; the body is still
 * the valid JSON. The first three are the types a browser will POST to
 * another site without asking (no preflight). */
for (const contentType of ["text/plain", "text/plain;charset=UTF-8", "application/x-www-form-urlencoded",
  "multipart/form-data; boundary=x", "application/jsonp", "text/json", null]) {
  test("a POST that is not application/json is refused before anything is read: " + contentType, async () => {
    const { res, json, seen } = await complete({ contentType });
    assert.strictEqual(res.status, 400);
    assert.deepStrictEqual(json, { ok: false, status: "refused" });
    assert.strictEqual(seen.rtdb.length + seen.token.length + seen.score.length, 0);
  });
}

for (const contentType of ["application/json", "application/json; charset=utf-8", "Application/JSON ;charset=UTF-8"]) {
  test("application/json is accepted with or without parameters: " + contentType, async () => {
    const { res, seen } = await complete({ contentType });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(seen.score.length, 1);
  });
}

test("every /complete answer names the platform's origin, so the host cannot answer * for it", async () => {
  const e = env();
  const noCompletion = env({ LTI_PRIVATE_JWK: undefined, FIREBASE_PROJECT_ID: undefined, RTDB_URL: undefined });
  const answers = {
    200: await complete(),
    400: await complete({ rawBody: "grant=x" }),
    401: await complete({ grantOver: { exp: NOW_S - 10 } }),
    403: await complete({ db: db({ "sessions/abc-def/roomOf/uid-aiko": null }) }),
    409: await complete({ db: db({ [POST]: null }) }),
    413: await complete({ rawBody: JSON.stringify({ grant: "a".repeat(40000) }) }),
    502: await complete({ scoreStatus: 500 }),
    503: await complete({ env: noCompletion })
  };
  for (const [status, a] of Object.entries(answers)) {
    assert.strictEqual(a.res.status, Number(status));
    assert.strictEqual(a.res.headers.get("access-control-allow-origin"), APP, "HTTP " + status);
  }
  // The same answers to a caller with no Origin, and the gateway's own 405.
  const curl = await complete({ origin: null, grantOver: { exp: NOW_S - 10 } });
  assert.strictEqual(curl.res.headers.get("access-control-allow-origin"), APP);
  const wrongMethod = await gw.handleRequest(new Request(BASE + "/complete", { headers: { origin: "https://evil.example.test" } }), e, deps());
  assert.strictEqual(wrongMethod.status, 405);
  assert.strictEqual(wrongMethod.headers.get("access-control-allow-origin"), APP);
});

test("the gateway's other answers name the platform's origin too, and /jwks stays open to any caller", async () => {
  for (const headers of [{}, { origin: "https://lms.example.test" }]) {
    const jwks = await gw.handleRequest(new Request(BASE + "/jwks", { headers }), env(), deps());
    assert.strictEqual(jwks.status, 200, "an LMS server must be able to fetch the keys");
    assert.deepStrictEqual((await jwks.json()).keys.map((k) => k.kid), ["tool-1"]);
    assert.strictEqual(jwks.headers.get("access-control-allow-origin"), APP);
  }
  const login = await gw.handleRequest(new Request(BASE + "/login?" + new URLSearchParams({
    iss: ISS, client_id: CLIENT, login_hint: "42" }), { headers: { origin: ISS } }), env(), deps());
  assert.strictEqual(login.status, 302, "the LMS's own origin must not be refused at /login");
  assert.strictEqual(login.headers.get("access-control-allow-origin"), APP);
  const badLogin = await gw.handleRequest(new Request(BASE + "/login?iss=https://nobody.example.test&login_hint=1"), env(), deps());
  assert.strictEqual(badLogin.status, 400);
  assert.strictEqual(badLogin.headers.get("access-control-allow-origin"), APP);
  const notFound = await gw.handleRequest(new Request(BASE + "/nope"), env(), deps());
  assert.strictEqual(notFound.status, 404);
  assert.strictEqual(notFound.headers.get("access-control-allow-origin"), APP);
});

test("the Scaleway adapter passes the explicit origin header through", async () => {
  const { handle } = require("../lti/handler.js");
  const saved = {};
  const e = env();
  for (const k of Object.keys(e)) { saved[k] = process.env[k]; process.env[k] = e[k]; }
  try {
    const out = await handle({ httpMethod: "POST", path: "/complete",
      headers: { host: "h.example.test", origin: "https://evil.example.test", "content-type": "text/plain" },
      body: JSON.stringify({ grant: "x", idToken: "y", cid: CID }) });
    assert.strictEqual(out.statusCode, 403);
    assert.strictEqual(out.headers["access-control-allow-origin"], APP);
    assert.deepStrictEqual(JSON.parse(out.body), { ok: false, status: "refused" });
  } finally {
    for (const k of Object.keys(e)) {
      if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
    }
  }
});

/* ── the deployed client keeps working, unedited ──────────────────────── */

test("the platform's client sends what the endpoint now requires, and reads its refusals as final", async () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const platform = path.join(__dirname, "..", "docs", "Third_session", "PBL_platform");
  const client = fs.readFileSync(path.join(platform, "lti-complete.js"), "utf8");
  // The request the client makes: JSON, to <gateway>/complete, by POST.
  assert.match(client, /fetch\(url \+ "\/complete",\s*\{\s*method: "POST",\s*headers: \{ "Content-Type": "application\/json" \}/,
    "lti-complete.js no longer sends Content-Type: application/json; /complete would refuse it");
  // What it makes of each answer. A refusal it retried would be sent three
  // times per page load for nothing.
  const lib = require(path.join(platform, "lib.js"));
  const foreign = await complete({ origin: "https://evil.example.test" });
  const notJson = await complete({ contentType: "text/plain" });
  const ok = await complete();
  assert.strictEqual(lib.ltiCompletionStep(foreign.res.status, foreign.json.status), "refused");
  assert.strictEqual(lib.ltiCompletionStep(notJson.res.status, notJson.json.status), "refused");
  assert.strictEqual(lib.ltiCompletionStep(ok.res.status, ok.json.status), "reported");
});

test("responses are JSON and never cached", async () => {
  const { res } = await complete();
  assert.match(res.headers.get("content-type"), /application\/json/);
  assert.strictEqual(res.headers.get("cache-control"), "no-store");
});

/* ── packaging ────────────────────────────────────────────────────────── */

test("the gateway reaches outside lti/ for exactly one file, which the deploy zip must carry", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const dir = path.join(__dirname, "..", "lti", "src");
  const outside = [];
  for (const f of fs.readdirSync(dir)) {
    const src = fs.readFileSync(path.join(dir, f), "utf8");
    for (const m of src.matchAll(/from\s+"(\.\.\/\.\.\/[^"]+)"/g)) outside.push(m[1]);
  }
  assert.deepStrictEqual(outside, ["../../proxy/src/firebase-jwt.js"]);
  assert.ok(fs.existsSync(path.join(dir, outside[0])));
  const readme = fs.readFileSync(path.join(__dirname, "..", "lti", "README.md"), "utf8");
  assert.match(readme, /proxy\/src\/firebase-jwt\.js/, "the README's zip command must include the file");
  assert.match(readme, /lti\/handler\.handle/, "and the handler path that goes with a repo-root zip");
});

test("a post-test skipped at first and taken later is a completion", async () => {
  // Skipping writes `skipped: true` and no completedAt; finishing writes
  // completedAt and never clears the flag. So completedAt alone decides.
  const { res, seen } = await complete({ db: db({ [POST]: { startedAt: 5, completedAt: 6, score: 80, skipped: true } }) });
  assert.strictEqual(res.status, 200);
  assert.strictEqual(seen.score.length, 1);
});

/* ── security review ──────────────────────────────────────────────────── */

test("the key id sent to the LMS is the one of the published key that matches the private key", async () => {
  const decoy = { kty: "RSA", n: "abc", e: "AQAB", kid: "decoy-first" };
  const e = env({ LTI_PUBLIC_JWKS: JSON.stringify({ keys: [decoy, toolPublicJwk] }) });
  const { res, seen } = await complete({ env: e });
  assert.strictEqual(res.status, 200);
  const header = JSON.parse(Buffer.from(seen.token[0].form.get("client_assertion").split(".")[0], "base64url").toString());
  assert.strictEqual(header.kid, "tool-1");
});

test("the LMS access token is reused until it nears expiry, then asked for again", async () => {
  gw._resetLmsTokenCache();
  let now = NOW;
  const d = deps();
  d.now = () => now;
  const first = await complete({ deps: d, keepTokenCache: true });
  const second = await complete({ deps: d, keepTokenCache: true, grant: await grantToken() });
  assert.deepStrictEqual([first.res.status, second.res.status], [200, 200]);
  assert.strictEqual(d.seen.token.length, 1, "a second report must not ask the LMS for a new token");
  assert.strictEqual(d.seen.score.length, 2);
  now = NOW + 3590 * 1000;   // inside the last minute of a one-hour token
  const third = await complete({ deps: d, keepTokenCache: true, grant: await jose.signHS256({
    v: 1, typ: "lti-grant", iss: ISS, cid: CLIENT, sub: "lms-user-42", code: "abc-def",
    lineitem: LINEITEM, exp: Math.floor(now / 1000) + 60 }, SECRET), db: undefined });
  assert.strictEqual(third.res.status, 200);
  assert.strictEqual(d.seen.token.length, 2);
  gw._resetLmsTokenCache();
});

test("a refused token request is not remembered as a token", async () => {
  gw._resetLmsTokenCache();
  const bad = await complete({ tokenStatus: 500, keepTokenCache: true });
  assert.strictEqual(bad.res.status, 502);
  const good = await complete({ keepTokenCache: true });
  assert.strictEqual(good.res.status, 200);
  assert.strictEqual(good.seen.token.length, 1);
});

test("a database that is down is an outage, not a refusal", async () => {
  const down = await complete({ dbStatus: 503 });
  assert.strictEqual(down.res.status, 502);
  assert.deepStrictEqual(down.json, { ok: false, status: "unavailable" });
  assert.strictEqual(down.seen.score.length, 0);
  // The allow leg of the distinction: "you may not read it" is still a refusal.
  const denied = await complete({ dbStatus: 401 });
  assert.strictEqual(denied.res.status, 403);
});

test("the sign-in token never reaches the log, even when the runtime puts the URL in the error", async () => {
  const { res, seen } = await complete({ dbThrows: true });
  assert.strictEqual(res.status, 502);
  assert.ok(seen.log.length > 0, "the failure must still be logged");
  for (const line of seen.log) assert.ok(!line.includes(ID_TOKEN), "logged: " + line);
});

test("a body with no declared length is not read past the cap", async () => {
  gw._resetLmsTokenCache();
  let pulled = 0;
  const chunk = new TextEncoder().encode("a".repeat(8 * 1024));
  const body = new ReadableStream({
    pull(c) { pulled += chunk.length; if (pulled > 2 * 1024 * 1024) c.close(); else c.enqueue(chunk); }
  });
  const res = await gw.handleRequest(new Request(BASE + "/complete", {
    method: "POST", headers: { "content-type": "application/json", origin: APP }, body, duplex: "half"
  }), env(), deps());
  assert.strictEqual(res.status, 413);
  assert.ok(pulled <= 128 * 1024, "read " + pulled + " bytes");
});

/* ── the room shape and the platform's room names ─────────────────────── */

test("every room name the platform produces is one the gateway accepts", async () => {
  /* roomNames() is the only source of room names: script.js writes it into
     roomOf/<uid>.room. The rules only cap that string at 30 characters; the
     database-key restriction is the gateway's own (the value goes into a
     path). Pinned so names and pattern cannot drift again. */
  const { roomNames } = require("../docs/Third_session/PBL_platform/pure-utils.js");
  const { ROOM_RE } = await import("../lti/src/complete.mjs");
  const names = roomNames(99);
  assert.strictEqual(names[0], "Room 1");
  for (const name of names) assert.ok(ROOM_RE.test(name), "the gateway refuses the platform's room " + JSON.stringify(name));
  const rules = require("fs").readFileSync(require("path").join(__dirname, "..", "docs", "Third_session",
    "PBL_platform", "database.rules.json"), "utf8");
  assert.ok(rules.includes('"room": { ".validate": "newData.isString() && newData.val().length <= 30" }'),
    "the rules' room cap moved: re-derive ROOM_RE's length");
  /* Real rooms are reported end to end, in the default and org trees (above),
     and a "Room 12" as well. */
  const twelve = await complete({ db: db({
    "sessions/abc-def/roomOf/uid-aiko": { room: "Room 12" },
    "sessions/abc-def/rooms/Room 12/stage": 3,
    "sessions/abc-def/rooms/Room 12/tests/cid-123/post": { startedAt: 1, completedAt: 2 }
  }) });
  assert.strictEqual(twelve.res.status, 200);
  assert.ok(twelve.seen.rtdb.some((r) => r.raw === "/sessions/abc-def/rooms/Room%2012/tests/cid-123/post.json"));
});

/* ── the Firebase sign-in token, checked by the real verifier ─────────── */

const nodeCrypto = require("node:crypto");
const CERT_URL = "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";
const PROJECT = "canamed-69785";

function signer() {
  const { publicKey, privateKey } = nodeCrypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const pem = "-----BEGIN CERTIFICATE-----\n" +
    publicKey.export({ type: "spki", format: "der" }).toString("base64").replace(/(.{64})/g, "$1\n") +
    "\n-----END CERTIFICATE-----\n";
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const sign = (claims, key) => {
    const head = b64({ alg: "RS256", kid: "k1" });
    const body = b64(Object.assign({ sub: UID, aud: PROJECT, iss: "https://securetoken.google.com/" + PROJECT,
      iat: NOW_S - 60, exp: NOW_S + 3600 }, claims));
    const sig = nodeCrypto.sign("RSA-SHA256", Buffer.from(head + "." + body), key || privateKey);
    return head + "." + body + "." + sig.toString("base64url");
  };
  return { pem, sign };
}

/* deps() with the REAL verifier: the certificate endpoint answers `cert`
   (a function of the request), everything else as before. */
async function withRealVerifier(cert, token, envOver) {
  const jwt = await import("../proxy/src/firebase-jwt.js");
  jwt._resetCertCache();
  const d = deps({});
  delete d.verifyIdToken;
  const inner = d.fetch;
  d.fetch = async (url, init) => (String(url) === CERT_URL ? cert() : inner(url, init));
  const out = await complete({ deps: d, body: { idToken: token }, env: envOver ? env(envOver) : undefined });
  jwt._resetCertCache();
  return out;
}

test("the real verifier: a valid token is reported; an invalid one is refused (401)", async () => {
  const s = signer();
  const certs = () => new Response(JSON.stringify({ k1: s.pem }), { status: 200, headers: { "cache-control": "max-age=60" } });
  const ok = await withRealVerifier(certs, s.sign({}));
  assert.strictEqual(ok.res.status, 200, "control: a genuine token must pass, or every refusal below proves nothing");
  const other = nodeCrypto.generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
  for (const [label, token] of [
    ["expired", s.sign({ exp: NOW_S - 3600 })],
    ["signed by another key", s.sign({}, other)],
    ["for another project", s.sign({ aud: "someone-else" })],
    ["issued by another project", s.sign({ iss: "https://securetoken.google.com/someone-else" })],
    ["not a token", "forged"]
  ]) {
    const r = await withRealVerifier(certs, token);
    assert.strictEqual(r.res.status, 401, label);
    assert.deepStrictEqual(r.json, { ok: false, status: "refused" }, label);
    assert.strictEqual(r.seen.score.length, 0, label);
  }
});

test("the real verifier: a token that cannot be CHECKED is a retryable outage (503 unavailable), not a refusal", async () => {
  /* Google's certificate endpoint down, or answering an error, or garbage, or
     no project id configured: nothing was found wrong with the token, so the
     browser must keep its grant and retry (lti-status.js: "service"). A 401
     here would drop the grant and tell the student to relaunch, which
     cannot help. The errors are told apart by the verifier's error code
     (VerifierUnavailable), never by message text. */
  const s = signer();
  const token = s.sign({});
  const outages = {
    "the certificate fetch rejects": () => { throw new TypeError("fetch failed"); },
    "the certificate endpoint answers 503": () => new Response("down", { status: 503 }),
    "the certificate endpoint answers 404": () => new Response("{}", { status: 404 }),
    "the certificates are not JSON": () => new Response("<html>", { status: 200 }),
    /* The kid is listed but its certificate cannot be used: still the
       verifier's fault, not the token's. (An UNLISTED kid stays a refusal: it
       is what a made-up key looks like.) */
    "the token's certificate is not a string": () => new Response(JSON.stringify({ k1: 42 }), { status: 200 }),
    "the token's certificate is not a certificate": () => new Response(JSON.stringify({ k1: "not-a-cert" }), { status: 200 })
  };
  for (const [label, cert] of Object.entries(outages)) {
    const r = await withRealVerifier(cert, token);
    assert.strictEqual(r.res.status, 503, label);
    assert.deepStrictEqual(r.json, { ok: false, status: "unavailable" }, label);
    assert.strictEqual(r.seen.score.length, 0, label);
    assert.ok(r.seen.log.some((m) => /idToken unverifiable/.test(m)), label + ": logged as an outage");
  }
  /* No project id reaching the verifier (configuration). */
  const { verifyFirebaseIdToken, VerifierUnavailable, VERIFIER_UNAVAILABLE } = await import("../proxy/src/firebase-jwt.js");
  await assert.rejects(() => verifyFirebaseIdToken(token, "", {}), (e) =>
    e instanceof VerifierUnavailable && e.code === VERIFIER_UNAVAILABLE);
  const noProject = await complete({ verify: (t) => verifyFirebaseIdToken(t, "", {}) });
  assert.strictEqual(noProject.res.status, 503);
  assert.deepStrictEqual(noProject.json, { ok: false, status: "unavailable" });
  /* A token problem stays a plain Error: refused. */
  await assert.rejects(() => verifyFirebaseIdToken("", PROJECT, {}), (e) => !(e instanceof VerifierUnavailable));
  /* And what the browser does with each answer (lib.js). */
  const lib = require("../docs/Third_session/PBL_platform/lib.js");
  assert.strictEqual(lib.ltiCompletionStep(503, "unavailable"), "retry");
  assert.strictEqual(lib.ltiCompletionStep(401, "refused"), "refused");
});
