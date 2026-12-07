/* tests/db-target.test.js
 *
 * scripts/lib/db-target.js and the emulator branch of the REST readers in
 * scripts/lib/session-trees.js. The ops scripts reach the local emulator only
 * through FIREBASE_DATABASE_EMULATOR_HOST, and never with a production
 * credential or URL beside it; the production path is what it was.
 * The real run against the emulator is tests-e2e/emulator/ops-scripts-real-sdk.spec.js.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { dbTarget, emulatorCredential } = require("../scripts/lib/db-target");
const { makeRestShallowReader, makeRestValueReader } = require("../scripts/lib/session-trees");

const PROD = "https://canamed-69785-default-rtdb.europe-west1.firebasedatabase.app";
const EMU = { FIREBASE_DATABASE_EMULATOR_HOST: "127.0.0.1:9000", FIREBASE_DATABASE_EMULATOR_NS: "ops-ns" };

test("no emulator host: production, as before (FIREBASE_DATABASE_URL still overrides)", () => {
  assert.deepStrictEqual(dbTarget({}, PROD), { databaseURL: PROD, emulator: null });
  assert.deepStrictEqual(dbTarget({ FIREBASE_DATABASE_URL: "https://other.example" }, PROD),
    { databaseURL: "https://other.example", emulator: null });
  /* A namespace alone switches nothing. */
  assert.deepStrictEqual(dbTarget({ FIREBASE_DATABASE_EMULATOR_NS: "x" }, PROD), { databaseURL: PROD, emulator: null });
});

test("the emulator host and a namespace: the emulator, over http, with ?ns=", () => {
  assert.deepStrictEqual(dbTarget(EMU, PROD),
    { databaseURL: "http://127.0.0.1:9000?ns=ops-ns", emulator: { host: "127.0.0.1:9000", ns: "ops-ns" } });
  for (const host of ["localhost:9000", "[::1]:9000"]) {
    assert.strictEqual(dbTarget(Object.assign({}, EMU, { FIREBASE_DATABASE_EMULATOR_HOST: host }), PROD).emulator.host, host);
  }
});

test("the emulator is never combined with a production credential or URL", () => {
  for (const k of ["GOOGLE_APPLICATION_CREDENTIALS_JSON", "GOOGLE_APPLICATION_CREDENTIALS", "FIREBASE_DATABASE_URL"]) {
    assert.throws(() => dbTarget(Object.assign({}, EMU, { [k]: "set" }), PROD), /refusing to run/, k);
  }
});

test("only a loopback host, and a namespace is required", () => {
  for (const host of ["example.com:9000", "10.0.0.2:9000", "127.0.0.1", "127.0.0.1:9000/x", "http://127.0.0.1:9000"]) {
    assert.throws(() => dbTarget(Object.assign({}, EMU, { FIREBASE_DATABASE_EMULATOR_HOST: host }), PROD), /loopback/, host);
  }
  for (const ns of [undefined, "", "Upper", "a/b", "a?b"]) {
    const env = Object.assign({}, EMU, { FIREBASE_DATABASE_EMULATOR_NS: ns });
    assert.throws(() => dbTarget(env, PROD), /FIREBASE_DATABASE_EMULATOR_NS/, String(ns));
  }
});

test("the emulator credential is the emulator's owner token", async () => {
  assert.deepStrictEqual(await emulatorCredential().getAccessToken(), { access_token: "owner", expires_in: 3600 });
});

test("REST readers: an emulator target is taken only while the host variable names that host", async () => {
  const app = { options: { credential: emulatorCredential() } };
  const emulator = { host: "127.0.0.1:9000", ns: "ops-ns" };
  const saved = process.env.FIREBASE_DATABASE_EMULATOR_HOST;
  const realFetch = global.fetch;
  try {
    delete process.env.FIREBASE_DATABASE_EMULATOR_HOST;
    assert.throws(() => makeRestShallowReader({ databaseURL: PROD, app, emulator }), /FIREBASE_DATABASE_EMULATOR_HOST/);
    process.env.FIREBASE_DATABASE_EMULATOR_HOST = "127.0.0.1:9001";
    assert.throws(() => makeRestValueReader({ databaseURL: PROD, app, emulator }), /FIREBASE_DATABASE_EMULATOR_HOST/);
    process.env.FIREBASE_DATABASE_EMULATOR_HOST = "example.com:9000";
    assert.throws(() => makeRestValueReader({ app, emulator: { host: "example.com:9000", ns: "x" } }), /loopback/);

    process.env.FIREBASE_DATABASE_EMULATOR_HOST = "127.0.0.1:9000";
    const urls = [];
    global.fetch = async (url, init) => { urls.push([url, init.headers.Authorization]); return { ok: true, json: async () => null }; };
    await makeRestShallowReader({ app, emulator })("sessions");
    await makeRestValueReader({ app, emulator })("sessions/A/closed");
    assert.deepStrictEqual(urls, [
      ["http://127.0.0.1:9000/sessions.json?shallow=true&ns=ops-ns", "Bearer owner"],
      ["http://127.0.0.1:9000/sessions/A/closed.json?ns=ops-ns", "Bearer owner"],
    ]);
  } finally {
    global.fetch = realFetch;
    if (saved === undefined) delete process.env.FIREBASE_DATABASE_EMULATOR_HOST; else process.env.FIREBASE_DATABASE_EMULATOR_HOST = saved;
  }
});

test("REST readers without an emulator target: https only, as before", () => {
  const app = { options: { credential: emulatorCredential() } };
  assert.throws(() => makeRestShallowReader({ databaseURL: "http://127.0.0.1:9000", app }), /https databaseURL/);
  assert.doesNotThrow(() => makeRestShallowReader({ databaseURL: PROD, app }));
});

test("both ops scripts take their target from db-target.js, and refuse (exit 2) before reading when it throws", () => {
  for (const f of ["move-pool-consent.js", "lock-unbound-client-ids.js"]) {
    const src = fs.readFileSync(path.join(__dirname, "..", "scripts", "ops", f), "utf8");
    assert.match(src, /try \{ target = dbTarget\(process\.env, DB_URL\); \} catch \(e\) \{\s*console\.error\(e\.message\);\s*process\.exit\(2\);/, f);
    assert.match(src, /const app = adminAppFor\(target, process\.env\);/, f);
    assert.match(src, /const where = \{ databaseURL: target\.databaseURL, emulator: target\.emulator, app \};/, f);
    assert.doesNotMatch(src, /initializeApp\(/, f + " builds its own app beside db-target.js");
  }
});
