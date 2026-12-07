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
const { dbTarget, emulatorCredential, describeTarget, adminAppFor } = require("../scripts/lib/db-target");
const { makeRestShallowReader, makeRestValueReader } = require("../scripts/lib/session-trees");

const PROD = "https://canamed-69785-default-rtdb.europe-west1.firebasedatabase.app";
const EMU = { FIREBASE_DATABASE_EMULATOR_HOST: "127.0.0.1:9000", FIREBASE_DATABASE_EMULATOR_NS: "ops-ns" };

test("no emulator host: production, as before (FIREBASE_DATABASE_URL still overrides)", () => {
  assert.deepStrictEqual(dbTarget({}, PROD), { databaseURL: PROD, emulator: null });
  assert.deepStrictEqual(dbTarget({ FIREBASE_DATABASE_URL: "https://other.example" }, PROD),
    { databaseURL: "https://other.example", emulator: null });
});

test("round 4 — a namespace without the emulator host is refused, not read as production", () => {
  /* An operator who meant the emulator and forgot the host must not reach
     production. */
  assert.throws(() => dbTarget({ FIREBASE_DATABASE_EMULATOR_NS: "x" }, PROD), /FIREBASE_DATABASE_EMULATOR_HOST is not/);
  assert.throws(() => dbTarget({ FIREBASE_DATABASE_EMULATOR_NS: "x", FIREBASE_DATABASE_URL: "https://o.example" }, PROD),
    /FIREBASE_DATABASE_EMULATOR_HOST is not/);
});

test("round 4 — the target line: the emulator unmistakable, production with its host only", () => {
  assert.strictEqual(describeTarget(dbTarget(EMU, PROD)), "TARGET: LOCAL EMULATOR 127.0.0.1:9000 ns=ops-ns -- not production");
  assert.strictEqual(describeTarget(dbTarget({}, PROD)),
    "TARGET: production database canamed-69785-default-rtdb.europe-west1.firebasedatabase.app");
  assert.strictEqual(describeTarget(dbTarget({ FIREBASE_DATABASE_URL: "https://other.example/" }, PROD)),
    "TARGET: production database other.example");
});

test("round 5 — a production URL that does not parse, or is not https, is refused without echoing it", () => {
  const secret = "auth=SECRET-TOKEN-123";
  for (const url of ["canamed.example/x?" + secret, "http://canamed.example/?" + secret, "https://?" + secret]) {
    let err;
    try { dbTarget({ FIREBASE_DATABASE_URL: url }, PROD); } catch (e) { err = e; }
    assert.ok(err, url + " was accepted");
    assert.match(err.message, /refusing to run: FIREBASE_DATABASE_URL/, url);
    assert.ok(!err.message.includes("SECRET") && !err.message.includes("canamed.example"), "the message echoes the URL: " + err.message);
    assert.ok(!String(err.stack).includes("SECRET"), "the stack echoes the URL");
    assert.ok(!("input" in err), "the error carries the input");
  }
  /* The target line itself never throws, and names the host only. */
  assert.strictEqual(describeTarget({ databaseURL: "https://u:p@db.example/x?" + secret, emulator: null }),
    "TARGET: production database db.example");
  assert.strictEqual(describeTarget({ databaseURL: "not a url ?" + secret, emulator: null }), "TARGET: production database (unreadable URL)");
});

test("round 5 — both scripts, run with an unparsable FIREBASE_DATABASE_URL: exit 2, and the URL is not printed", () => {
  /* Refused in dbTarget(), before any credential, app or read. */
  const { spawnSync } = require("node:child_process");
  const env = {};
  for (const k of ["PATH", "Path", "SYSTEMROOT", "SystemRoot", "TEMP", "TMP", "HOME", "USERPROFILE"]) if (process.env[k]) env[k] = process.env[k];
  env.FIREBASE_DATABASE_URL = "canamed.example/x?auth=SECRET-TOKEN-123";
  for (const f of ["move-pool-consent.js", "lock-unbound-client-ids.js"]) {
    const r = spawnSync(process.execPath, [path.join(__dirname, "..", "scripts", "ops", f)], { env, encoding: "utf8", timeout: 30000 });
    assert.strictEqual(r.status, 2, f + ": " + r.stdout + r.stderr);
    assert.ok(!(r.stdout + r.stderr).includes("SECRET"), f + " printed the URL's query: " + r.stdout + r.stderr);
    assert.ok(!(r.stdout + r.stderr).includes("canamed.example"), f + " printed the URL: " + r.stdout + r.stderr);
    assert.match(r.stderr, /refusing to run: FIREBASE_DATABASE_URL/, f);
    assert.strictEqual(r.stdout, "", f + " printed a target or counts");
  }
});

test("round 4 — both scripts print the target line first, before anything is read", () => {
  for (const f of ["move-pool-consent.js", "lock-unbound-client-ids.js"]) {
    const src = fs.readFileSync(path.join(__dirname, "..", "scripts", "ops", f), "utf8").replace(/\r\n/g, "\n");
    const main = src.slice(src.indexOf("async function main()"));
    const printed = main.indexOf("console.log(describeTarget(target));");
    assert.ok(printed > 0, f + " prints no target line");
    assert.ok(printed < main.indexOf("adminAppFor(") && printed < main.indexOf("await run("), f + ": the target line comes after a read");
    assert.match(src, /EXIT CODES[\s\S]*\n \*   2  refused before anything was read: an unknown argument, or the\n \*      database target \(scripts\/lib\/db-target\.js/, f + "'s EXIT CODES");
  }
});

test("round 4 — adminAppFor: the emulator credential on the emulator, never cert() or the default credentials; production as before", async () => {
  const appPath = require.resolve("firebase-admin/app");
  const saved = require.cache[appPath];
  const calls = [];
  require.cache[appPath] = { id: appPath, filename: appPath, loaded: true, exports: {
    getApps: () => [],
    initializeApp: (o) => { calls.push(["initializeApp", o]); return { options: o }; },
    cert: (j) => { calls.push(["cert", j]); return { certFor: j }; },
  } };
  try {
    const emu = adminAppFor(dbTarget(EMU, PROD), EMU);
    assert.deepStrictEqual(calls.map((c) => c[0]), ["initializeApp"], "cert() called on the emulator branch");
    assert.strictEqual(emu.options.databaseURL, "http://127.0.0.1:9000?ns=ops-ns");
    assert.ok(emu.options.credential && typeof emu.options.credential.getAccessToken === "function",
      "the emulator branch left the credential to the default (ADC)");
    const t = await emu.options.credential.getAccessToken();
    {
      assert.strictEqual(t.access_token, "owner");
      calls.length = 0;
      /* Production with a service account: cert() of the JSON, as before. */
      const sa = { project_id: "p", client_email: "e", private_key: "k" };
      const env = { GOOGLE_APPLICATION_CREDENTIALS_JSON: JSON.stringify(sa) };
      const prod = adminAppFor(dbTarget(env, PROD), env);
      assert.deepStrictEqual(calls[0], ["cert", sa]);
      assert.deepStrictEqual(prod.options, { credential: { certFor: sa }, databaseURL: PROD });
      calls.length = 0;
      /* Production with no service account: the default credentials, as before. */
      const adc = adminAppFor(dbTarget({}, PROD), {});
      assert.deepStrictEqual(calls, [["initializeApp", { databaseURL: PROD }]]);
      assert.deepStrictEqual(adc.options, { databaseURL: PROD });
    }
  } finally {
    if (saved) require.cache[appPath] = saved; else delete require.cache[appPath];
  }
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
  for (const host of ["example.com:9000", "10.0.0.2:9000", "127.0.0.1", "127.0.0.1:9000/x", "http://127.0.0.1:9000",
    /* round 4: lookalikes */
    "localhost.evil.example:9000", "user@127.0.0.1:9000", "127.0.0.1.:9000", "[::ffff:127.0.0.1]:9000",
    "127.0.0.1:9000\n", "127.0.0.1:9000\r\n", " 127.0.0.1:9000", "127.0.0.1:9000 ", "127.0.0.1:9000#x", "127.0.0.1:9000?ns=x"]) {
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
