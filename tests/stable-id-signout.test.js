/* tests/stable-id-signout.test.js
 *
 * Phase-4e compliance gap 4: `canamed_stable_id` survived sign-out.
 *
 * handleAuthStateChange() binds stableId to currentUser.uid for a non-anonymous
 * user and persists it to localStorage. accountSignOut() cleared neither, so the
 * key kept holding the SIGNED-OUT account's Firebase uid and the next person on
 * that browser inherited it — their research writes were stamped with the
 * previous account's durable identifier.
 *
 * Unlike leaveAndReload/switchSession (which clear the key then reload), the
 * account dialog stays on the page, so clearing localStorage alone would leave
 * the stale uid live in the in-memory `stableId`. These tests EXECUTE the real
 * mintStableId/resetStableId source in a sandbox rather than just grepping for
 * it, so they fail if the re-mint half is dropped.
 */

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const P = path.join(__dirname, "..", "docs", "Third_session", "PBL_platform");
const SCRIPT = fs.readFileSync(path.join(P, "script.js"), "utf8");

/* Slice one top-level `function name(...) { ... }` out of the source by
 * brace-matching from its declaration. */
function extractFn(src, name) {
  const start = src.indexOf("function " + name + "(");
  assert.notStrictEqual(start, -1, "could not find function " + name);
  let depth = 0;
  for (let i = src.indexOf("{", start); i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}" && --depth === 0) return src.slice(start, i + 1);
  }
  throw new Error("unbalanced braces in " + name);
}

/* A sandbox holding just enough of the module scope for the two helpers. */
function makeSandbox(initialStored, initialInMemory) {
  const store = new Map();
  if (initialStored !== undefined) store.set("canamed_stable_id", initialStored);
  const sandbox = {
    stableId: initialInMemory,
    localStorage: {
      getItem: k => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => { store.set(k, String(v)); },
      removeItem: k => { store.delete(k); }
    },
    crypto: {
      getRandomValues(buf) {
        for (let i = 0; i < buf.length; i++) buf[i] = (i * 37 + 11) % 256;
        return buf;
      }
    }
  };
  vm.createContext(sandbox);
  vm.runInContext(
    'const STABLE_ID_KEY = "canamed_stable_id";\n' +
    extractFn(SCRIPT, "mintStableId") + "\n" +
    extractFn(SCRIPT, "resetStableId") + "\n",
    sandbox
  );
  sandbox._store = store;
  return sandbox;
}

test("resetStableId replaces a signed-out uid in BOTH localStorage and memory", () => {
  const UID = "firebase-uid-of-the-signed-out-account";
  const s = makeSandbox(UID, UID);

  vm.runInContext("resetStableId();", s);

  assert.notStrictEqual(s.stableId, UID,
    "the in-memory stableId must not keep the signed-out account's uid");
  assert.notStrictEqual(s._store.get("canamed_stable_id"), UID,
    "the persisted stableId must not keep the signed-out account's uid");
  assert.strictEqual(s.stableId, s._store.get("canamed_stable_id"),
    "memory and storage must agree after the reset");
});

test("the replacement is a freshly minted anonymous id, not an empty value", () => {
  const s = makeSandbox("some-uid", "some-uid");
  vm.runInContext("resetStableId();", s);
  // Same shape as the module-init mint: "s" + 8 random bytes as hex.
  assert.match(s.stableId, /^s[0-9a-f]{16}$/,
    "reset must mint a well-formed anonymous stableId");
});

test("mintStableId persists what it returns", () => {
  const s = makeSandbox(undefined, null);
  const id = vm.runInContext("mintStableId();", s);
  assert.match(id, /^s[0-9a-f]{16}$/);
  assert.strictEqual(s._store.get("canamed_stable_id"), id);
});

test("a disabled localStorage does not break the reset (private mode)", () => {
  const s = makeSandbox("some-uid", "some-uid");
  vm.runInContext(
    "localStorage = { getItem(){ throw new Error('denied'); }," +
    " setItem(){ throw new Error('denied'); }," +
    " removeItem(){ throw new Error('denied'); } };",
    s
  );
  assert.doesNotThrow(() => vm.runInContext("resetStableId();", s),
    "storage failures are best-effort and must not throw");
  assert.match(s.stableId, /^s[0-9a-f]{16}$/,
    "the in-memory id must still be replaced when storage is unavailable");
});

test("accountSignOut resets the stableId after the sign-out resolves", () => {
  const fn = extractFn(SCRIPT, "accountSignOut");
  assert.match(fn, /resetStableId\(\)/,
    "accountSignOut must drop the signed-out account's stableId");
  // Inside the .then, not before the await — clearing it on a FAILED sign-out
  // would throw away a still-valid id.
  const thenAt = fn.indexOf(".then");
  assert.ok(thenAt !== -1 && fn.indexOf("resetStableId()") > thenAt,
    "the reset must happen in the success path, after signOut() resolves");
});

test("account deletion also resets the stableId", () => {
  /* The handler moved to the lazy data-rights.js on 2026-10-07 (script.js keeps
     accountDelete() as an on-click shim). tests/account-delete.test.js EXECUTES
     it and asserts the reset runs only after the account is really gone; this
     stays as the cheap tripwire it always was, pointed at the right file. */
  const CHUNK = fs.readFileSync(path.join(P, "data-rights.js"), "utf8");
  const fn = extractFn(CHUNK, "deleteMyAccount");
  assert.match(fn, /resetStableId\(\)/,
    "a deleted account's uid must not linger as this browser's stableId");
});

test("the module-init comment no longer claims signOut() clears the key", () => {
  const head = SCRIPT.slice(0, SCRIPT.indexOf("const STABLE_ID_KEY"));
  assert.ok(!/signOut\(\) removes it/.test(head),
    "the old comment asserted a clear that did not happen — it must not come back");
});

/* ── ownStableId(): whoever joins has an identifier of their own ───────────
   The browser's three keys against the page's id and the name just typed. The
   real mintStableId(), saveResume() and othersStored() run; the DOM does not. */
const MINE = "s00000000000000aa", OTHER = "s00000000000000bb";
function joinAs(name, o) {
  const s = makeSandbox(o.stored, MINE);
  if (o.saved !== undefined) s._store.set("canamed_resume", o.saved);
  if (o.blocked) s.localStorage.getItem = () => { throw new Error("blocked"); };
  Object.assign(s, { currentUser: o.user || null, myName: name, sessionNum: "abc-def", myUniversity: "Caen",
    myYear: 3, myEnglish: "B2", myConsent: { workshop: true }, stamped: [] });
  s.currentProfile = o.profile || null;
  s.resumeData = o.resume || null;   // the record as it was when the page was opened
  vm.runInContext('const RESUME_KEY = "canamed_resume"; function stampVisitor(n) { stamped.push(stableId + " " + n); }\n' +
    ["othersStored", "saveResume", "isAccount", "accountName", "savedJoiner", "otherJoiner", "askJoiner", "ownStableId"]
      .map((n) => extractFn(SCRIPT, n)).join("\n") + (o.run || "\nownStableId();"), s);
  return s;
}
const savedAs = (name) => JSON.stringify({ sessionNum: "abc-def", name, room: "Room 2" });

for (const [what, o] of [
  ["the browser's record is another student's", { stored: MINE, saved: savedAs("Zebulon") }],
  ["the last student left in another tab, and the browser has a new id", { stored: OTHER }],
  ["the last student left in another tab, and the browser has none yet", {}],
  ["somebody else joined in another tab since", { stored: OTHER, saved: savedAs("Zebulon") }],
  ["another student of the same name joined in another tab since", { stored: OTHER, saved: savedAs("Beatrix") }],
]) {
  test("joining takes a new identifier when " + what, () => {
    const s = joinAs("Beatrix", o);
    assert.match(s.stableId, /^s[0-9a-f]{16}$/);
    assert.ok(s.stableId !== MINE && s.stableId !== OTHER, s.stableId);
    // The three keys are one record: never this id beside another's name.
    assert.strictEqual(s._store.get("canamed_stable_id"), s.stableId);
    assert.strictEqual(s._store.get("canamed_name"), "Beatrix");
    const r = JSON.parse(s._store.get("canamed_resume"));
    assert.deepStrictEqual([r.name, r.room], ["Beatrix", null]);
    assert.deepStrictEqual([...s.stamped], [s.stableId + " Beatrix"], "a refresh is taken for them");
  });
}

for (const [what, name, o] of [
  ["they are the saved student", "Beatrix", { stored: MINE, saved: savedAs("Beatrix") }],
  ["they typed their name with other capitals and a space", " beatrix ", { stored: MINE, saved: savedAs("Beatrix") }],
  ["they are signed in, and joined here before", "Beatrix",
    { stored: MINE, saved: savedAs("Beatrix"), user: { uid: MINE, isAnonymous: false } }],
  ["storage is blocked", "Beatrix", { blocked: true }],
]) {
  test("joining keeps the identifier when " + what, () => {
    const s = joinAs(name, o);
    assert.strictEqual(s.stableId, MINE);
    assert.strictEqual(s._store.get("canamed_resume"), o.saved, "and nothing is saved here");
  });
}

/* The record is there from the moment Join is pressed. It used to be written once
   the server had answered: until then, a second student in another tab found no
   record, and took the first one's identifier. */
for (const [what, o] of [
  ["nobody joined in this browser before", { stored: MINE }],
  ["they are signed in: an account's identifier is its own",
    { stored: OTHER, saved: savedAs("Zebulon"), user: { uid: MINE, isAnonymous: false } }],
]) {
  test("joining keeps the identifier, and saves the student at once, when " + what, () => {
    const s = joinAs("Beatrix", o);
    assert.strictEqual(s.stableId, MINE);
    assert.strictEqual(s._store.get("canamed_stable_id"), MINE);
    assert.strictEqual(JSON.parse(s._store.get("canamed_resume")).name, "Beatrix");
    assert.deepStrictEqual([...s.stamped], [MINE + " Beatrix"]);
  });
}
test("two students press Join before the server answered either: two identifiers", () => {
  const a = joinAs("Zebulon", { stored: MINE });
  const b = joinAs("Beatrix", { stored: a._store.get("canamed_stable_id"), saved: a._store.get("canamed_resume") });
  assert.strictEqual(a.stableId, MINE);
  assert.notStrictEqual(b.stableId, a.stableId);
});

/* The room in the record read when the page was opened is that student's. */
const LAST = { sessionNum: "abc-def", name: "Zebulon", room: "Room 2" };
for (const [what, name, kept, o] of [
  ["it is theirs", " zebulon", true, { stored: MINE, saved: savedAs("Zebulon") }],
  ["it is the last student's", "Beatrix", false, { stored: MINE, saved: savedAs("Zebulon") }],
  ["it is the last student's, and they are on their own account", "Beatrix", false,
    { stored: MINE, saved: savedAs("Zebulon"), user: { uid: MINE, isAnonymous: false } }],
  ["it is the last student's, who has left in another tab since, and they are on their own account", "Beatrix", false,
    { stored: MINE, user: { uid: MINE, isAnonymous: false } }],
]) {
  test("joining " + (kept ? "keeps" : "forgets") + " the room read at load when " + what, () => {
    const s = joinAs(name, Object.assign({ resume: LAST }, o));
    assert.deepStrictEqual(s.resumeData, kept ? LAST : null);
  });
}

/* Where the name cannot tell, the student is asked: a corrected name, or
   somebody else; the account's owner, or somebody else. */
const ACCOUNT = { uid: MINE, isAnonymous: false, email: "z@example.test" };
for (const [what, asked, name, o] of [
  ["nobody joined here before", "", "Beatrix", { stored: MINE }],
  ["it is the saved student", "", " beatrix", { stored: MINE, saved: savedAs("Beatrix") }],
  ["the saved student of this session has another name", "Zebulon", "Beatrix", { stored: MINE, saved: savedAs("Zebulon") }],
  ["... also when they joined in another tab", "Zebulon", "Beatrix", { stored: OTHER, saved: savedAs("Zebulon") }],
  ["the saved student is another session's", "", "Beatrix",
    { stored: MINE, saved: JSON.stringify({ sessionNum: "old-one", name: "Zebulon" }) }],
  ["the name is the account's", "", "zebulon p.", { stored: MINE, user: ACCOUNT, profile: { name: "Zebulon P." } }],
  ["the name is not the account's", "Zebulon P.", "Beatrix", { stored: MINE, user: ACCOUNT, profile: { name: "Zebulon P." } }],
  ["the account has no profile", "z@example.test", "Beatrix", { stored: MINE, user: ACCOUNT }],
  ["the account joined here under that name before", "", "Zeb",
    { stored: MINE, saved: savedAs("Zeb"), user: ACCOUNT, profile: { name: "Zebulon P." } }],
  ["the account joined here under another name than its own", "Zebulon P.", "Beatrix",
    { stored: MINE, saved: savedAs("Zeb"), user: ACCOUNT, profile: { name: "Zebulon P." } }],
  ["storage is blocked", "", "Beatrix", { blocked: true }],
]) {
  test("on Join, " + (asked ? "asks" : "asks nothing") + " when " + what, () => {
    const s = joinAs(name, Object.assign({ run: "\nvar asked = otherJoiner();" }, o));
    assert.strictEqual(s.asked, asked);
  });
}

async function answer(yes, o) {
  const s = joinAs("Beatrix", Object.assign({ run: "\n" }, o));
  Object.assign(s, { calls: [], _visitorAsked: false,
    askVisitor: () => { if (o.meanwhile) o.meanwhile(s._store, s); return Promise.resolve(yes); },
    resumeData: { sessionNum: "abc-def", name: "Zebulon", room: "Room 2" },
    clearRoomInput: () => s.calls.push("room"), clearLtiGrants: () => s.calls.push("grants"),
    confirmSignOut: () => { s.calls.push("sign out?"); return o.ok; },
    ensureSignedIn: () => { s.calls.push("anonymous"); s.currentUser = { uid: "anon", isAnonymous: true }; return Promise.resolve(); },
    auth: { signOut: () => { s.calls.push("out"); return o.fails ? Promise.reject(new Error("offline")) : Promise.resolve(); } },
    showAuthError: () => s.calls.push("error"), el: () => ({}),
    enterWaiting: () => { s.calls.push("join " + s._visitorAsked); vm.runInContext("ownStableId();", s); } });
  vm.runInContext("askJoiner(" + JSON.stringify(o.who || "Zebulon") + ");", s);
  await new Promise((r) => setImmediate(r));
  s.saved = JSON.parse(s._store.get("canamed_resume") || "null");
  return s;
}
test("Yes keeps the saved student's identifier, under the name now typed", async () => {
  const s = await answer(true, { stored: OTHER, saved: savedAs("Zebulon") });
  assert.strictEqual(s.stableId, OTHER);
  assert.strictEqual(s.saved.name, "Beatrix");
  assert.deepStrictEqual([...s.calls], ["join false"]);
  assert.strictEqual(s.resumeData.room, "Room 2");
});
test("Yes, on their own account: not taken into the room of the student before them", async () => {
  const s = await answer(true, { stored: MINE, saved: savedAs("Zebulon"), user: ACCOUNT, who: "Beatrix P." });
  assert.strictEqual(s.stableId, MINE);
  assert.strictEqual(s.resumeData, null);
});
test("Yes, answered after they signed in in another tab: the account's identifier", async () => {
  const s = await answer(true, { stored: OTHER, saved: savedAs("Zebulon"), meanwhile: (store, page) => {
    page.currentUser = ACCOUNT;                    // as handleAuthStateChange() does
    vm.runInContext("stableId = currentUser.uid;", page);
    store.set("canamed_stable_id", ACCOUNT.uid);
  } });
  assert.strictEqual(s.stableId, ACCOUNT.uid);
  assert.strictEqual(s._store.get("canamed_stable_id"), ACCOUNT.uid);
});
test("Yes, answered after somebody else joined in another tab: the identifier of the student who was asked about", async () => {
  const s = await answer(true, { stored: MINE, saved: savedAs("Zebulon"), meanwhile: (store) => {
    store.set("canamed_stable_id", OTHER);
    store.set("canamed_resume", savedAs("Cassandra"));
  } });
  assert.strictEqual(s.stableId, MINE);
  assert.strictEqual(s._store.get("canamed_stable_id"), MINE);
});
test("No leaves nothing of the saved student, and takes a new identifier", async () => {
  const s = await answer(false, { stored: MINE, saved: savedAs("Zebulon") });
  assert.match(s.stableId, /^s[0-9a-f]{16}$/);
  assert.notStrictEqual(s.stableId, MINE);
  assert.strictEqual(s._store.get("canamed_stable_id"), s.stableId);
  assert.strictEqual(s.saved.name, "Beatrix");
  assert.deepStrictEqual([...s.calls], ["room", "grants", "join false"]);
  assert.strictEqual(s.resumeData, null, "nor their room, in the page");
});
test("No, on somebody's account: signed out first, then joined under a new identifier", async () => {
  const s = await answer(false, { stored: MINE, saved: savedAs("Zebulon"), user: ACCOUNT, ok: true });
  assert.deepStrictEqual([...s.calls], ["room", "grants", "sign out?", "out", "anonymous", "join false"]);
  assert.match(s.stableId, /^s[0-9a-f]{16}$/);
  assert.notStrictEqual(s.stableId, MINE);
});
for (const [what, o, last] of [["the account is kept", { ok: false }, "sign out?"], ["signing out fails", { ok: true, fails: true }, "error"]]) {
  test("No, but " + what + ": nobody joins under it", async () => {
    const s = await answer(false, Object.assign({ stored: MINE, saved: savedAs("Zebulon"), user: ACCOUNT }, o));
    assert.strictEqual(s.calls[s.calls.length - 1], last);
    assert.strictEqual(s.saved, null, "nothing of the last student stays");
    assert.strictEqual(s.stableId, MINE, "the account's, as long as it is signed in");
    assert.strictEqual(s._visitorAsked, false, "Join can be pressed again");
  });
}
test("joinParticipant() asks before it commits to anything, and not twice at once", () => {
  const join = extractFn(SCRIPT, "joinParticipant");
  assert.match(join, /if \(joined \|\| _visitorAsked \|\|/);
  assert.ok(join.indexOf("askJoiner(") > 0 && join.indexOf("askJoiner(") < join.indexOf("enterWaiting()"));
  assert.ok(!join.includes("joined = true"));
  // Everything the form says is read before the question: signing the account
  // out empties what its profile had filled in.
  for (const v of ["myYear = ", "myEnglish = ", "myConsent = "]) {
    assert.ok(join.indexOf(v) > 0 && join.lastIndexOf(v) < join.indexOf("askJoiner("), v);
  }
});

test("joinParticipant() settles the identifier before anything is written under it", () => {
  const join = extractFn(SCRIPT, "joinParticipant") + extractFn(SCRIPT, "enterWaiting");
  const at = ["myConsent = {", "ownStableId();", "dbInit();", "_joinParticipantAfterAuth()"].map((t) => join.lastIndexOf(t));
  assert.ok(at[0] > 0 && at.every((v, i) => !i || v > at[i - 1]), at.join());
});
