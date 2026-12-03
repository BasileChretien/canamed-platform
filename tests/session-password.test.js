/* tests/session-password.test.js
 *
 * The facilitator's session password is the only thing between a participant
 * and the dashboard, and it can be guessed ONLINE without limit: the rules
 * accept a proof write only when the PBKDF2 hash matches, and they cannot
 * count attempts, because an attacker signs in anonymously as often as it
 * likes. So the defence is the password's strength, at the moment it is set:
 *
 *   - the create form offers a random one (lib.js generateSessionPass);
 *   - a typed one needs 12 characters (lib.js sessionPassError), wherever a
 *     session password is SET: creation, the lobby's set / recover panel, the
 *     dashboard's "Set password" card;
 *   - ENTERING a password is not touched: sessions created before this rule
 *     have shorter ones and must still open.
 *
 * The create form's own behaviour (the field filled and shown, Generate
 * another, the refusal message) is in tests-e2e/session-password.spec.js.
 */
"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const P = path.join(__dirname, "..", "docs", "Third_session", "PBL_platform");
const lib = require(path.join(P, "lib.js"));
const read = (f) => fs.readFileSync(path.join(P, f), "utf8").replace(/\r\n/g, "\n");

const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

/* globalThis.crypto is a getter-only accessor in Node: see withStubbedCrypto in
   tests/lib.test.js, which this copies. */
function withCrypto(stub, body) {
  const original = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  Object.defineProperty(globalThis, "crypto", { value: stub, configurable: true, writable: true });
  assert.strictEqual(globalThis.crypto, stub, "the crypto stub did not take effect");
  try { return body(); } finally { Object.defineProperty(globalThis, "crypto", original); }
}

/* The body of a top-level function of a classic script, by brace matching. */
function fnBody(src, name) {
  const at = src.indexOf("function " + name + "(");
  assert.ok(at >= 0, "function " + name + "() not found");
  const open = src.indexOf("{", src.indexOf(")", at));
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}" && --depth === 0) return src.slice(at, i + 1);
  }
  throw new Error("unbalanced braces in " + name);
}

// ── the generator ───────────────────────────────────────────────────────────

test("generateSessionPass: four groups of four from the unambiguous alphabet", () => {
  const re = new RegExp("^[" + ALPHABET + "]{4}(-[" + ALPHABET + "]{4}){3}$");
  for (let i = 0; i < 200; i++) {
    const p = lib.generateSessionPass();
    assert.match(p, re, "generated password " + p + " has the wrong shape");
    assert.strictEqual(p.length, 19);
    for (const c of "ilo01") assert.ok(!p.includes(c), "'" + c + "' is ambiguous when copied by hand");
  }
});

test("generateSessionPass: at least 60 bits, by construction", () => {
  const chars = lib.generateSessionPass().replace(/-/g, "").length;
  const bits = chars * Math.log2(new Set(ALPHABET).size);
  assert.strictEqual(chars, 16);
  assert.ok(bits >= 60, "the generated password carries only " + bits.toFixed(1) + " bits");
  // 31^16: about 79 bits. Stated in lib.js; kept true here.
  assert.ok(Math.abs(bits - 79.3) < 0.1, "lib.js says ~79 bits; the generator yields " + bits.toFixed(2));
});

test("generateSessionPass: every character comes from crypto.getRandomValues, none from Math.random", () => {
  let asked = 0;
  const realRandom = Math.random;
  Math.random = () => { throw new Error("Math.random() was used to make a password"); };
  try {
    const p = withCrypto({
      getRandomValues(buf) {
        assert.ok(buf instanceof Uint8Array, "asks for bytes");
        for (let i = 0; i < buf.length; i++) buf[i] = asked++ % 31;   // 0,1,2,… -> a,b,c,…
        return buf;
      }
    }, () => lib.generateSessionPass());
    assert.strictEqual(asked, 16, "sixteen characters, sixteen bytes read");
    // The bytes served ARE the password: nothing else feeds it.
    const expected = Array.from({ length: 16 }, (_, i) => ALPHABET[i % 31]).join("")
      .replace(/.{4}(?=.)/g, "$&-");
    assert.strictEqual(p, expected);
  } finally {
    Math.random = realRandom;
  }
});

test("generateSessionPass: no crypto, no password (it does not fall back to something weaker)", () => {
  assert.throws(() => withCrypto(undefined, () => lib.generateSessionPass()));
});

test("generateSessionPass: two draws differ, and a generated password passes the rule for a typed one", () => {
  const seen = new Set();
  for (let i = 0; i < 500; i++) seen.add(lib.generateSessionPass());
  assert.strictEqual(seen.size, 500, "500 draws from 31^16 gave a duplicate");
  assert.strictEqual(lib.sessionPassError(lib.generateSessionPass()), "");
});

// ── the rule for a password being set ───────────────────────────────────────

test("sessionPassError: twelve characters or more, with a message that says so", () => {
  assert.strictEqual(lib.SESSION_PASS_MIN, 12);
  for (const short of ["", "a", "1234", "e2e-pw", "elevenchars", null, undefined]) {
    const msg = lib.sessionPassError(short);
    assert.ok(msg, JSON.stringify(short) + " was accepted");
    assert.match(msg, /at least 12 characters/, "the message names the rule");
  }
  for (const ok of ["twelve-chars", "correct horse battery staple", "x".repeat(80), "パスワードは十二文字以上です"]) {
    assert.strictEqual(lib.sessionPassError(ok), "", JSON.stringify(ok) + " was refused");
  }
  // The old minimum is gone from the page, not left beside the new one.
  assert.ok(!/at least 4 characters|length < 4\b/.test(read("script.js")));
});

// ── every place a session password is set ───────────────────────────────────

test("every write of a session password hash is behind sessionPassError(), and verifying one is not", () => {
  const script = read("script.js");
  const admin = read("script-admin.js");

  /* hashPassword() is called to SET a password and to CHECK one. Every call
     in the platform is listed here, so a new one cannot arrive unclassified. */
  const calls = (src) => (src.match(/\bhashPassword\(/g) || []).length;
  const others = fs.readdirSync(P).filter((f) => /\.js$/.test(f) &&
    !["script.js", "script-admin.js", "lib.js"].includes(f) && !/\.min\.js$/.test(f));
  for (const f of others) {
    assert.strictEqual(calls(read(f)), 0, f + " now hashes a session password: is it setting one?");
  }
  assert.strictEqual(calls(script), 3, "script.js: createSession (set), joinSuperAdmin (set), the LOCAL-mode check (verify)");
  assert.strictEqual(calls(admin), 1, "script-admin.js: the dashboard's Set-password card");

  // 1. Creation. createSession() has one caller, the create form's submit, which refuses first.
  assert.strictEqual((script.match(/[^\w.]createSession\((?!\))/g) || []).length, 2,
    "createSession(…) is defined once and called once; a second caller needs the rule too");
  const create = script.slice(script.indexOf("const tryCreate = () => {"), script.indexOf("createSession(name, label, pass,"));
  assert.match(create, /const _passErr = sessionPassError\(pass\);\s*if \(_passErr\) \{[^}]*return; \}/,
    "the create form no longer refuses a short password before createSession()");
  assert.match(fnBody(script, "createSession"), /hashPassword\(password, code\)/);

  // 2. The lobby's "set or recover the admin password" panel.
  const superAdmin = fnBody(script, "joinSuperAdmin");
  const rule = superAdmin.search(/const passErr = sessionPassError\(newPass\);\s*if \(passErr\) \{[^}]*return; \}/);
  const write = superAdmin.indexOf("hashPassword(newPass, sessionNum)");
  assert.ok(rule > 0, "joinSuperAdmin() no longer applies the rule to the new password");
  assert.ok(write > rule, "joinSuperAdmin() hashes the new password before checking it");

  // 3. The dashboard's "Set password" card.
  const card = admin.slice(admin.indexOf('el("change-pass-btn").addEventListener'));
  const cardRule = card.search(/const passErr = sessionPassError\(np\);\s*if \(passErr\) \{[^}]*return; \}/);
  const cardWrite = card.indexOf("hashPassword(np, targetSession)");
  assert.ok(cardRule > 0 && cardWrite > cardRule, "the Set-password card writes a password it has not checked");

  /* ENTERING a password: joinAdmin() and verifyAdminPassword() must not apply
     the rule, or every session created with a shorter password is locked. */
  for (const fn of ["joinAdmin", "verifyAdminPassword"]) {
    assert.ok(!/sessionPassError/.test(fnBody(script, fn)),
      fn + "() applies the rule for SETTING a password to one being entered");
  }
  assert.strictEqual((script.match(/sessionPassError\(/g) || []).length, 2);
  assert.strictEqual((admin.match(/sessionPassError\(/g) || []).length, 1);
});

test("the create form offers a generated password, wired in the lazy chunk and not in the eager bundle", () => {
  const html = read("index.html");
  assert.match(html, /<button type="button" class="splash-link" id="splash-create-pass-gen">/);
  assert.match(html, /id="splash-create-pass"[^>]*aria-describedby="splash-create-pass-hint splash-create-pass-rule"/);
  assert.match(html, /id="splash-create-pass-rule">[^<]*at least 12 characters/);

  const picker = read("section-picker.js");
  const wire = fnBody(picker, "wireCreatePass");
  assert.match(wire, /inp\.value = generateSessionPass\(\)/, "the field is filled from lib.js's generator");
  assert.match(wire, /inp\.type = "text"/, "a generated password is shown, so that it can be copied");
  assert.match(wire, /addEventListener\("input", \(\) => \{ inp\.type = "password"; \}\)/,
    "what the facilitator types themselves is masked again");
  assert.match(wire, /if \(!inp\.value\) suggest\(\);/, "offered by default, and never over what was typed");
  assert.match(fnBody(picker, "wireSectionPicker"), /^function wireSectionPicker\(\) \{\s*wireCreatePass\(\);/,
    "wired every time the create view opens, before the picker's own early return");
  // No generator copy in the eager file…
  assert.ok(!/generateSessionPass/.test(read("script.js")));
  /* …and no way round the rule that a test, LOCAL mode or a URL could switch
     on: it reads its argument and the constant, nothing of the page. (The e2e
     suite was given longer passwords instead.) */
  const rule = fnBody(read("lib.js"), "sessionPassError");
  assert.ok(!/window|document|location|localStorage|MODE|_test|CANAMED/.test(rule),
    "sessionPassError() consults the page: " + rule);
  assert.match(rule, /\.length < SESSION_PASS_MIN/);
});
