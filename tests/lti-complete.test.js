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
    "sessions/abc-def/roomOf/uid-aiko": { room: "room1" },
    "sessions/abc-def/clientMapping/cid-123": UID,
    "sessions/abc-def/started": true,
    "sessions/abc-def/rooms/room1/stage": 2,
    "sessions/abc-def/rooms/room1/tests/cid-123/post": { startedAt: NOW - 60000, completedAt: NOW - 1000 }
  }, over);
}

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
        seen.rtdb.push({ path, auth: u.searchParams.get("auth"), init });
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

async function complete(opts) {
  const o = opts || {};
  if (!o.keepTokenCache) gw._resetLmsTokenCache();
  const d = o.deps || deps(o);
  const body = Object.assign({ grant: o.grant || await grantToken(o.grantOver), idToken: ID_TOKEN, cid: CID }, o.body);
  const res = await gw.handleRequest(new Request(BASE + "/complete", {
    method: "POST",
    headers: { "content-type": "application/json", origin: o.origin || APP },
    body: o.rawBody !== undefined ? o.rawBody : JSON.stringify(body)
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
    "sessions/abc-def/rooms/room1/stage",
    "sessions/abc-def/rooms/room1/tests/cid-123/post"
  ]);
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
    "orgs/lyon-tokyo/sessions/abc-def/roomOf/uid-aiko": { room: "room1" },
    "orgs/lyon-tokyo/sessions/abc-def/clientMapping/cid-123": UID,
    "orgs/lyon-tokyo/sessions/abc-def/started": true,
    "orgs/lyon-tokyo/sessions/abc-def/rooms/room1/stage": 2,
    "orgs/lyon-tokyo/sessions/abc-def/rooms/room1/tests/cid-123/post": { startedAt: 1, completedAt: 2 }
  };
  const { res, seen } = await complete({ env: e, db: data });
  assert.strictEqual(res.status, 200);
  assert.strictEqual(seen.score.length, 1);
});

/* ── refusals: the accepted request with ONE change; the LMS is never told ── */

const POST = "sessions/abc-def/rooms/room1/tests/cid-123/post";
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
  ["a session the facilitator never started", 409, { db: db({ "sessions/abc-def/started": null }) }],
  ["a session whose started flag is not true", 409, { db: db({ "sessions/abc-def/started": false }) }],
  ["a room the facilitator never advanced", 409, { db: db({ "sessions/abc-def/rooms/room1/stage": 0 }) }],
  ["a room still in its first section", 409, { db: db({ "sessions/abc-def/rooms/room1/stage": 1 }) }],
  ["a room with no stage at all", 409, { db: db({ "sessions/abc-def/rooms/room1/stage": null }) }],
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

test("the platform's origin may call /complete from a browser; no other origin may", async () => {
  const pre = await gw.handleRequest(new Request(BASE + "/complete", {
    method: "OPTIONS", headers: { origin: APP, "access-control-request-method": "POST" } }), env(), deps());
  assert.strictEqual(pre.status, 204);
  assert.strictEqual(pre.headers.get("access-control-allow-origin"), APP);
  assert.match(pre.headers.get("access-control-allow-methods"), /POST/);
  assert.match(pre.headers.get("access-control-allow-headers"), /content-type/i);

  const ok = await complete();
  assert.strictEqual(ok.res.headers.get("access-control-allow-origin"), APP);
  assert.match(ok.res.headers.get("vary"), /Origin/i);

  const other = await gw.handleRequest(new Request(BASE + "/complete", {
    method: "OPTIONS", headers: { origin: "https://evil.example.test" } }), env(), deps());
  assert.strictEqual(other.headers.get("access-control-allow-origin"), null);
  const refused = await complete({ origin: "https://evil.example.test" });
  assert.strictEqual(refused.res.headers.get("access-control-allow-origin"), null);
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
