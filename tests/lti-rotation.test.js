/* lti-rotation.test.js
 *
 * The gateway has two secrets: the HMAC secret that signs its own tokens
 * (state, launch ticket, completion grant) and the RSA private key the LMS
 * knows it by. lti/README.md, "Rotating the keys", says both can be replaced
 * without an outage. These tests are that claim:
 *
 *   HMAC   LTI_STATE_SECRET_PREVIOUS is accepted for VERIFICATION only, so a
 *          launch in flight and a grant already in a student's tab survive the
 *          switch, and nothing new is ever signed with the retired secret.
 *   RSA    LTI_PUBLIC_JWKS may publish the old and the new key together; the
 *          key id sent to the LMS follows whichever private key is installed.
 *
 * Every acceptance has its refusal next to it (the same token with the
 * previous secret NOT configured), so none passes because rotation is simply
 * wide open.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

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
const OLD = "o".repeat(48);
const NEW = "n".repeat(48);
const STRANGER = "x".repeat(48);
const CLAIM = "https://purl.imsglobal.org/spec/lti/claim/";
const AGS = "https://purl.imsglobal.org/spec/lti-ags/claim/endpoint";
const SCORE_SCOPE = "https://purl.imsglobal.org/spec/lti-ags/scope/score";
const LINEITEM = ISS + "/mod/lti/services.php/2/lineitems/7/lineitem";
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

async function makePair(kid) {
  const pair = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true, ["sign", "verify"]);
  const pub = await crypto.subtle.exportKey("jwk", pair.publicKey);
  return {
    privateKey: pair.privateKey,
    privateJwk: await crypto.subtle.exportKey("jwk", pair.privateKey),
    publicJwk: { kty: pub.kty, n: pub.n, e: pub.e, alg: "RS256", use: "sig", kid }
  };
}

let lms, toolOld, toolNew;
test.before(async () => {
  lms = await makePair("lms-1");
  toolOld = await makePair("tool-1");
  toolNew = await makePair("tool-2");
});

function env(over) {
  return Object.assign({
    LTI_BASE_URL: BASE,
    LTI_APP_ORIGIN: APP,
    LTI_STATE_SECRET: NEW,
    LTI_REGISTRATIONS: JSON.stringify([REG]),
    LTI_PUBLIC_JWKS: JSON.stringify({ keys: [toolOld.publicJwk] }),
    LTI_PRIVATE_JWK: JSON.stringify(toolOld.privateJwk),
    FIREBASE_PROJECT_ID: "canamed-69785",
    RTDB_URL: RTDB
  }, over);
}

const DB = {
  "sessions/abc-def/roomOf/uid-aiko": { room: "room1" },
  "sessions/abc-def/clientMapping/cid-123": UID,
  "sessions/abc-def/started": true,
  "sessions/abc-def/rooms/room1/stage": 2,
  "sessions/abc-def/rooms/room1/tests/cid-123/post": { startedAt: NOW - 60000, completedAt: NOW - 1000 }
};

function deps() {
  const seen = { token: [], score: 0 };
  return {
    seen,
    log: () => {},
    now: () => NOW,
    verifyIdToken: async (t) => {
      if (t !== ID_TOKEN) throw new Error("bad token");
      return { uid: UID, claims: {} };
    },
    fetch: async (url, init) => {
      const u = new URL(String(url));
      if (String(url) === REG.jwksUrl) return new Response(JSON.stringify({ keys: [lms.publicJwk] }), { status: 200 });
      if (u.origin === RTDB) {
        const p = decodeURIComponent(u.pathname.replace(/^\//, "").replace(/\.json$/, ""));
        return new Response(JSON.stringify(Object.prototype.hasOwnProperty.call(DB, p) ? DB[p] : null), { status: 200 });
      }
      if (String(url) === REG.tokenUrl) {
        seen.token.push(new URLSearchParams(init.body));
        return new Response(JSON.stringify({ access_token: "lms-access", expires_in: 3600 }), { status: 200 });
      }
      if (u.origin === ISS) { seen.score++; return new Response("", { status: 200 }); }
      return new Response("unexpected", { status: 599 });
    }
  };
}

function grantSignedWith(secret) {
  return jose.signHS256({
    v: 1, typ: "lti-grant", iss: ISS, cid: CLIENT, sub: "lms-user-42",
    code: "abc-def", lineitem: LINEITEM, exp: NOW_S + 3600
  }, secret);
}

async function complete(e, grant) {
  gw._resetLmsTokenCache();
  const d = deps();
  const res = await gw.handleRequest(new Request(BASE + "/complete", {
    method: "POST",
    headers: { "content-type": "application/json", origin: APP },
    body: JSON.stringify({ grant, idToken: ID_TOKEN, cid: CID })
  }), e, d);
  return { res, seen: d.seen };
}

/* The real /login under one configuration, then the real /launch under
 * another: what a redeploy between the two halves of a launch looks like. */
async function login(e) {
  const res = await gw.handleRequest(new Request(BASE + "/login?" + new URLSearchParams({
    iss: ISS, client_id: CLIENT, login_hint: "42" })), e, deps());
  assert.strictEqual(res.status, 302, "login must redirect");
  const to = new URL(res.headers.get("location"));
  return { state: to.searchParams.get("state"), nonce: to.searchParams.get("nonce"),
    cookie: res.headers.get("set-cookie").split(";")[0] };
}

async function lmsIdToken(nonce) {
  const b64 = (x) => Buffer.from(x).toString("base64url");
  const h = b64(JSON.stringify({ alg: "RS256", typ: "JWT", kid: "lms-1" }));
  const p = b64(JSON.stringify({
    iss: ISS, aud: CLIENT, sub: "lms-user-42", nonce, iat: NOW_S - 5, exp: NOW_S + 300,
    [CLAIM + "message_type"]: "LtiResourceLinkRequest",
    [CLAIM + "version"]: "1.3.0",
    [CLAIM + "deployment_id"]: "1",
    [CLAIM + "roles"]: ["http://purl.imsglobal.org/vocab/lis/v2/membership#Learner"],
    [CLAIM + "custom"]: { session: "abc-def" },
    [AGS]: { scope: [SCORE_SCOPE], lineitem: LINEITEM }
  }));
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", lms.privateKey, Buffer.from(h + "." + p));
  return h + "." + p + "." + b64(Buffer.from(sig));
}

async function launch(l, e) {
  jose._resetJwksCache();
  const form = new URLSearchParams({ id_token: await lmsIdToken(l.nonce), state: l.state });
  return gw.handleRequest(new Request(BASE + "/launch", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", cookie: l.cookie },
    body: form.toString()
  }), e, deps());
}

/* ── the HMAC secret ──────────────────────────────────────────────────── */

test("a grant signed before the rotation still reports, while the previous secret is configured", async () => {
  const grant = await grantSignedWith(OLD);
  const during = await complete(env({ LTI_STATE_SECRET_PREVIOUS: OLD }), grant);
  assert.strictEqual(during.res.status, 200);
  assert.strictEqual(during.seen.score, 1);
  // The refusal leg: the same grant once the previous secret is removed.
  const after = await complete(env(), grant);
  assert.strictEqual(after.res.status, 401);
  assert.strictEqual(after.seen.score, 0);
});

test("the previous secret opens nothing for a token signed with a third secret", async () => {
  const { res, seen } = await complete(env({ LTI_STATE_SECRET_PREVIOUS: OLD }), await grantSignedWith(STRANGER));
  assert.strictEqual(res.status, 401);
  assert.strictEqual(seen.score, 0);
});

test("a grant signed with the current secret reports whether or not a previous one is set", async () => {
  const grant = await grantSignedWith(NEW);
  assert.strictEqual((await complete(env({ LTI_STATE_SECRET_PREVIOUS: OLD }), grant)).res.status, 200);
  assert.strictEqual((await complete(env(), grant)).res.status, 200);
});

test("a launch that began before the rotation finishes after it", async () => {
  const l = await login(env({ LTI_STATE_SECRET: OLD }));
  const res = await launch(l, env({ LTI_STATE_SECRET_PREVIOUS: OLD }));
  assert.strictEqual(res.status, 302);
  assert.ok(res.headers.get("location").startsWith(APP + "/?s=abc-def#"));
  // The refusal leg: the same state without the previous secret.
  const l2 = await login(env({ LTI_STATE_SECRET: OLD }));
  const refused = await launch(l2, env());
  assert.strictEqual(refused.status, 401);
  assert.strictEqual(refused.headers.get("location"), null);
});

test("nothing is signed with the previous secret: state, ticket and grant all carry the current one", async () => {
  const e = env({ LTI_STATE_SECRET_PREVIOUS: OLD });
  const l = await login(e);
  assert.ok(await jose.verifyHS256(l.state, NEW, NOW, "lti-state"));
  await assert.rejects(() => jose.verifyHS256(l.state, OLD, NOW, "lti-state"), /signature/);

  const res = await launch(l, e);
  assert.strictEqual(res.status, 302);
  const frag = new URLSearchParams(new URL(res.headers.get("location")).hash.slice(1));
  for (const [name, typ] of [["lti", "lti-launch"], ["ltig", "lti-grant"]]) {
    assert.ok(await jose.verifyHS256(frag.get(name), NEW, NOW, typ), name + " must verify with the current secret");
    await assert.rejects(() => jose.verifyHS256(frag.get(name), OLD, NOW, typ), /signature/, name + " was signed with the retired secret");
  }
});

test("a short previous secret is refused for the whole gateway; an empty one means no rotation", async () => {
  const short = await gw.handleRequest(new Request(BASE + "/jwks"), env({ LTI_STATE_SECRET_PREVIOUS: "short" }), deps());
  assert.strictEqual(short.status, 500);
  const empty = await gw.handleRequest(new Request(BASE + "/jwks"), env({ LTI_STATE_SECRET_PREVIOUS: "" }), deps());
  assert.strictEqual(empty.status, 200);
  // And an empty one really adds no accepted secret.
  const grant = await grantSignedWith(OLD);
  assert.strictEqual((await complete(env({ LTI_STATE_SECRET_PREVIOUS: "" }), grant)).res.status, 401);
});

test("verifyHS256 accepts any secret of a list, refuses an empty list and an empty secret", async () => {
  const t = await jose.signHS256({ typ: "one", exp: NOW_S + 60 }, OLD);
  assert.ok(await jose.verifyHS256(t, [NEW, OLD], NOW, "one"));
  await assert.rejects(() => jose.verifyHS256(t, [NEW, STRANGER], NOW, "one"), /signature/);
  await assert.rejects(() => jose.verifyHS256(t, [], NOW, "one"), /signature/);
  await assert.rejects(() => jose.verifyHS256(t, [OLD, ""], NOW, "one"), /secret/);
  // Type and expiry still apply to a token accepted on the second secret.
  await assert.rejects(() => jose.verifyHS256(t, [NEW, OLD], NOW, "two"), /type/);
  await assert.rejects(() => jose.verifyHS256(t, [NEW, OLD], NOW + 120000, "one"), /expired/);
});

/* ── the RSA key pair ─────────────────────────────────────────────────── */

function assertionKid(seen) {
  assert.strictEqual(seen.token.length, 1, "the LMS token endpoint was not asked");
  return JSON.parse(Buffer.from(seen.token[0].get("client_assertion").split(".")[0], "base64url").toString()).kid;
}

test("both keys can be published while the private key switches; the key id follows the private key", async () => {
  const both = JSON.stringify({ keys: [toolOld.publicJwk, toolNew.publicJwk] });
  const grant = await grantSignedWith(NEW);

  // Step 1 of the procedure: the new public key is published, the old private key still signs.
  const before = await complete(env({ LTI_PUBLIC_JWKS: both }), grant);
  assert.strictEqual(before.res.status, 200);
  assert.strictEqual(assertionKid(before.seen), "tool-1");

  // Step 2: the private key is switched; both public keys are still published.
  const eAfter = env({ LTI_PUBLIC_JWKS: both, LTI_PRIVATE_JWK: JSON.stringify(toolNew.privateJwk) });
  const after = await complete(eAfter, grant);
  assert.strictEqual(after.res.status, 200);
  assert.strictEqual(assertionKid(after.seen), "tool-2");
  const assertion = after.seen.token[0].get("client_assertion").split(".");
  const key = await crypto.subtle.importKey("jwk", toolNew.publicJwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  assert.ok(await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key,
    Buffer.from(assertion[2], "base64url"), Buffer.from(assertion[0] + "." + assertion[1])));

  const jwks = await gw.handleRequest(new Request(BASE + "/jwks"), eAfter, deps());
  assert.deepStrictEqual((await jwks.json()).keys.map((k) => k.kid), ["tool-1", "tool-2"]);
});

test("switching the private key before its public half is published is refused, not half-deployed", async () => {
  const res = await gw.handleRequest(new Request(BASE + "/jwks"),
    env({ LTI_PRIVATE_JWK: JSON.stringify(toolNew.privateJwk) }), deps());
  assert.strictEqual(res.status, 500);
});

/* ── the written procedure matches the code ───────────────────────────── */

test("the README's rotation section names the variable and waits as long as the longest-lived token", () => {
  const readme = fs.readFileSync(path.join(__dirname, "..", "lti", "README.md"), "utf8");
  const at = readme.indexOf("## Rotating the keys");
  assert.ok(at > 0, "lti/README.md has no \"Rotating the keys\" section");
  const next = readme.indexOf("\n## ", at + 1);
  const section = readme.slice(at, next < 0 ? undefined : next);
  assert.match(section, /LTI_STATE_SECRET_PREVIOUS/);
  assert.match(section, /LTI_PUBLIC_JWKS/);
  // The grant is the longest-lived token signed with the secret; the wait
  // before dropping the previous secret is its lifetime.
  const longest = Math.max(gw.LIMITS.STATE_TTL_S, gw.LIMITS.TICKET_TTL_S, gw.LIMITS.GRANT_TTL_S);
  assert.strictEqual(longest % 3600, 0);
  assert.match(section, new RegExp("\\b" + (longest / 3600) + " hours\\b"),
    "the rotation section must say to wait " + (longest / 3600) + " hours (LIMITS in gateway.mjs)");
  // The configuration table lists it too.
  assert.match(readme, /\| `LTI_STATE_SECRET_PREVIOUS` \|/);
});
