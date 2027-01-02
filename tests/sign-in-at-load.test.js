/* tests/sign-in-at-load.test.js
 *
 * At page load nobody is signed in YET: the SDK reads its stored session back
 * first, and only then reports who is there. dbInit() did not wait and asked
 * for an anonymous user straight away, which replaced a stored account.
 *
 * script.js's own dbInit(), ensureSignedIn() and handleAuthStateChange() run
 * here against a stand-in that behaves like the SDK (12.17.1) where it matters:
 * `currentUser` is null until the stored session is read, the listener is told
 * once it is, and an anonymous sign-in waits for the same moment, then returns
 * an anonymous user already there and REPLACES anybody else.
 *
 * tests-e2e/emulator/account-survives-reload.spec.js checks the same against
 * the real SDK. What only this file can produce is a stored session that
 * cannot be read at all.
 */
"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const SCRIPT = fs.readFileSync(path.join(__dirname, "..", "docs", "Third_session",
  "PBL_platform", "script.js"), "utf8").replace(/\r\n/g, "\n");

/* One top-level function, to the closing brace in column 0. */
function topLevel(name) {
  const start = SCRIPT.indexOf("\nfunction " + name + "(");
  assert.ok(start >= 0, "script.js no longer has " + name + "()");
  return SCRIPT.slice(start + 1, SCRIPT.indexOf("\n}\n", start) + 3);
}
/* The page's own state, as script.js declares it. */
const STATE = ["_anonSignInPromise", "_authKnown", "_anonShown"].map((name) => {
  const line = SCRIPT.match(new RegExp("^let " + name + " = null;$", "m"));
  assert.ok(line, "script.js no longer declares " + name);
  return line[0];
}).join("\n");

const ACCOUNT = { uid: "uidOwner", isAnonymous: false };
const settle = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };

/* `stored`: who the browser remembers. `broken`: its storage cannot be read.
   `noRedirect`: the browser has no redirects, and says so before anything else. */
function page({ stored = null, broken = false, noRedirect = false } = {}) {
  let read;
  const init = new Promise((ok, no) => { read = () => (broken ? no(new Error("storage")) : ok()); });
  init.catch(() => {});
  let listener = () => {}, asked = 0, made = 0;
  const auth = {
    currentUser: null,
    setPersistence: () => Promise.resolve(),
    onAuthStateChanged(fn) { listener = fn; init.then(() => fn(auth.currentUser), () => {}); },
    signInAnonymously() {
      asked++;
      return init.then(() => {
        if (auth.currentUser && auth.currentUser.isAnonymous) return { user: auth.currentUser };
        auth.currentUser = { uid: "uidAnon" + (++made), isAnonymous: true };
        return Promise.resolve().then(() => { listener(auth.currentUser); return { user: auth.currentUser }; });
      });
    },
    getRedirectResult: () => (noRedirect
      ? Promise.reject(Object.assign(new Error("no redirects"), { code: "auth/operation-not-supported-in-this-environment" }))
      : init.then(() => ({ user: null }))),
    signOut() { auth.currentUser = null; return Promise.resolve().then(() => listener(null)); }
  };
  const authFactory = Object.assign(() => auth, { Auth: { Persistence: { LOCAL: "local" } } });
  const errors = [];
  const sandbox = vm.createContext({
    console: { warn() {}, info() {} }, window: {}, localStorage: { setItem() {} },
    MODE: "shared", db: null, auth: null, currentUser: null, currentProfile: null,
    stableId: "s0", STABLE_ID_KEY: "k",
    firebase: { apps: [1], auth: authFactory, database: () => ({ ref: () => ({ on() {} }) }) },
    el: () => null, _isEmulatorMode: () => true, _clearStickyLongPollFlag() {},
    _maybeWireEmulators() {}, _maybeWireAuthEmulator() {}, setServerOffset() {},
    showAuthError: (_, e) => errors.push(e), resetAccountUI() {}, paintUserChip() {},
    loadProfile: () => new Promise(() => {})
  });
  vm.runInContext(STATE + "\n" + ["dbInit", "ensureSignedIn", "handleAuthStateChange"].map(topLevel).join("\n"), sandbox);
  return {
    sandbox, auth, errors, asked: () => asked, made: () => made,
    async load() { sandbox.dbInit(); await settle(); },
    async readBack() {
      if (stored) auth.currentUser = stored;
      read();
      await settle();
    }
  };
}

test("a stored account is kept: no anonymous user is asked for, however early the page asks", async () => {
  const p = page({ stored: ACCOUNT });
  await p.load();
  const early = [p.sandbox.ensureSignedIn(), p.sandbox.ensureSignedIn()];
  await settle();
  assert.strictEqual(p.asked(), 0, "nobody knows yet who is signed in");
  await p.readBack();
  assert.deepStrictEqual(await Promise.all(early), [ACCOUNT, ACCOUNT]);
  assert.strictEqual(p.asked(), 0);
  assert.strictEqual(p.sandbox.currentUser, ACCOUNT);
  assert.strictEqual(await p.sandbox.ensureSignedIn(), ACCOUNT);
});

test("nobody stored: one anonymous user, shared by everybody who asked", async () => {
  const p = page();
  await p.load();
  const early = [p.sandbox.ensureSignedIn(), p.sandbox.ensureSignedIn()];
  await p.readBack();
  const [a, b] = await Promise.all(early);
  assert.strictEqual(a.uid, "uidAnon1");
  assert.strictEqual(b, a);
  assert.strictEqual(p.sandbox.currentUser, a);
  assert.strictEqual(p.asked(), 1);
});

test("a visitor nobody asks anything for is signed in anonymously all the same", async () => {
  const p = page();
  await p.load();
  await p.readBack();
  assert.strictEqual(p.sandbox.currentUser.uid, "uidAnon1");
  assert.strictEqual(p.asked(), 1);
});

test("a stored anonymous visitor is kept", async () => {
  const visitor = { uid: "uidVisitor", isAnonymous: true };
  const p = page({ stored: visitor });
  await p.load();
  await p.readBack();
  assert.strictEqual(p.sandbox.currentUser, visitor);
  assert.strictEqual(p.made(), 0);
});

test("after a sign-out the page is anonymous again, once", async () => {
  const p = page({ stored: ACCOUNT });
  await p.load();
  await p.readBack();
  const next = await p.auth.signOut().then(() => p.sandbox.ensureSignedIn());
  await settle();
  assert.strictEqual(next.uid, "uidAnon1");
  assert.strictEqual(p.sandbox.currentUser, next);
  assert.strictEqual(p.asked(), 1);
});

test("a browser without redirects keeps the stored account too", async () => {
  const p = page({ stored: ACCOUNT, noRedirect: true });
  await p.load();
  const early = p.sandbox.ensureSignedIn();
  assert.strictEqual(p.errors.length, 1, "premise: the refusal came first");
  await p.readBack();
  assert.strictEqual(await early, ACCOUNT);
  assert.strictEqual(p.asked(), 0);
});

test("a stored session that cannot be read does not hang the page", async () => {
  const p = page({ broken: true });
  await p.load();
  const early = p.sandbox.ensureSignedIn();
  await p.readBack();
  // null, as for any anonymous sign-in that fails: a caller can always go on.
  assert.strictEqual(await Promise.race([early, settle().then(() => "still waiting")]), null);
  assert.strictEqual(await p.sandbox.ensureSignedIn(), null);
});
