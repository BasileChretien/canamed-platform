/* tests/html-lang.test.js
 *
 * WCAG 3.1.1 (Language of Page) and 3.1.2 (Language of Parts).
 *
 * The interface is English-only: t() answers in English for every key except
 * the consent, privacy and data-rights ones (LOCALIZED_PREFIXES in i18n.js).
 * setLang() nevertheless wrote the selected language on <html lang>, so a
 * participant who picked French or Japanese had a page declared French or
 * Japanese whose text was English: a screen reader read the whole interface
 * with the wrong pronunciation rules.
 *
 * Now: <html lang> is left as the page wrote it ("en"), and each node whose
 * string really follows the participant's language carries that language as
 * its own `lang`. The same in a browser, on four devices:
 * tests-e2e/lazy-locale-consent.spec.js.
 */
"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const P = path.join(__dirname, "..", "docs", "Third_session", "PBL_platform");
const read = (f) => fs.readFileSync(path.join(P, f), "utf8").replace(/\r\n/g, "\n");

/* A fresh i18n.js per test: the selected language is module state. Loaded
   without a DOM, as tests/i18n.test.js does, so every locale is in memory. */
function freshI18n() {
  const file = path.join(P, "i18n.js");
  delete require.cache[require.resolve(file)];
  const saved = { window: global.window, self: global.self, document: global.document };
  global.window = undefined; global.self = undefined; delete global.document;
  try { return require(file); }
  finally { global.window = saved.window; global.self = saved.self; }
}

/* The few DOM calls applyI18n() makes. A node records what was set on it. */
function fakeNode(attrs) {
  const a = Object.assign({}, attrs);
  return {
    attrs: a, textContent: "", innerHTML: "", lang: [],
    classList: { toggle() {} },
    getAttribute: (k) => (k in a ? a[k] : null),
    hasAttribute: (k) => k in a,
    setAttribute(k, v) { a[k] = String(v); },
    removeAttribute(k) { delete a[k]; }
  };
}
function fakeDocument(nodes) {
  const html = fakeNode({ lang: "en" });
  const has = (n, sel) => n.hasAttribute(sel.slice(1, -1));
  return {
    documentElement: html,
    querySelectorAll: (sel) => nodes.filter((n) => has(n, sel))
  };
}
async function withDocument(doc, body) {
  global.document = doc;
  try { return await body(); } finally { delete global.document; }
}

test("langOf(): English for the interface, the participant's language for consent, privacy and data rights", async () => {
  const I = freshI18n();
  assert.strictEqual(typeof I.langOf, "function");
  const ui = ["splash.create.password-label", "room.call-facilitator", "lobby.join-btn", "modal.cancel"];
  const own = ["lobby.consent-workshop", "lobby.consent-research", "lobby.privacy.p1",
               "data-rights.withdraw-title", "data-rights.export-btn"];
  for (const k of ui.concat(own)) assert.ok(k in I._T.en, k + " is an English key");

  for (const lang of ["en", "fr", "ja"]) {
    await I.setLang(lang);
    for (const k of ui) assert.strictEqual(I.langOf(k), "en", k + " is interface text: English under " + lang);
    for (const k of own) assert.strictEqual(I.langOf(k), lang, k + " follows the participant's language");
  }
  // langOf() is what t() uses, so the mark can never disagree with the text.
  await I.setLang("ja");
  for (const k of ["lobby.consent-workshop", "data-rights.withdraw-title"]) {
    assert.strictEqual(I.t(k), I._T.ja[k]);
    assert.notStrictEqual(I.t(k), I._T.en[k]);
  }
  for (const k of ui) assert.strictEqual(I.t(k), I._T.en[k]);
});

test("langOf(): a best-effort locale that lacks the string falls back to English, and says English", async () => {
  const I = freshI18n();
  await I.setLang("de");
  const key = "lobby.consent-workshop";
  assert.strictEqual(I.langOf(key), "de", "premise: German has this string");
  const kept = I._T.de[key];
  delete I._T.de[key];
  try {
    assert.strictEqual(I.t(key), I._T.en[key], "t() falls back to the English string");
    assert.strictEqual(I.langOf(key), "en", "…and the node must not be marked German");
    // On the page: the node shows English, so it says English, beside a
    // neighbour that German does have.
    const fallen = fakeNode({ "data-i18n": key });
    const german = fakeNode({ "data-i18n": "lobby.consent-research" });
    await withDocument(fakeDocument([fallen, german]), async () => { I.applyI18n(); });
    assert.strictEqual(fallen.textContent, I._T.en[key]);
    assert.strictEqual(fallen.getAttribute("lang"), "en");
    assert.strictEqual(german.getAttribute("lang"), "de");
  } finally { I._T.de[key] = kept; }
  // Not a string, not a known key: never throws, never claims a language.
  for (const odd of [undefined, null, 42, "no.such.key"]) assert.strictEqual(I.langOf(odd), "en");
});

test("applyI18n(): each localized node gets its own lang; <html lang> and the English interface are left alone", async () => {
  const I = freshI18n();
  const consent = fakeNode({ "data-i18n": "lobby.consent-workshop" });
  const notice = fakeNode({ "data-i18n-html": "lobby.privacy.p1" });
  const exportBtn = fakeNode({ "data-i18n": "data-rights.export-btn" });
  const placeholder = fakeNode({ "data-i18n": "lobby.privacy.controller-plain", "data-i18n-attr": "placeholder" });
  const joinBtn = fakeNode({ "data-i18n": "lobby.join-btn" });
  const tab = fakeNode({ "data-i18n": "rcol.tab.findings" });
  const doc = fakeDocument([consent, notice, exportBtn, placeholder, joinBtn, tab]);
  let htmlLangWrites = 0;
  const set = doc.documentElement.setAttribute;
  doc.documentElement.setAttribute = function (k, v) { if (k === "lang") htmlLangWrites++; return set.call(this, k, v); };

  await withDocument(doc, async () => {
    for (const lang of ["fr", "ja", "en", "fr"]) {
      await I.setLang(lang);            // re-applies, as the page's switcher does
      for (const n of [consent, notice, exportBtn, placeholder]) {
        assert.strictEqual(n.getAttribute("lang"), lang,
          (n.getAttribute("data-i18n") || n.getAttribute("data-i18n-html")) + " should say lang=" + lang);
      }
      for (const n of [joinBtn, tab]) {
        assert.strictEqual(n.getAttribute("lang"), null,
          n.getAttribute("data-i18n") + " is English interface text and must carry no lang of its own");
      }
      assert.strictEqual(doc.documentElement.getAttribute("lang"), "en", "<html lang> under " + lang);
    }
    // The text really is in the language the node says.
    await I.setLang("fr");
    assert.strictEqual(consent.textContent, I._T.fr["lobby.consent-workshop"]);
    assert.strictEqual(joinBtn.textContent, I._T.en["lobby.join-btn"]);
  });
  assert.strictEqual(htmlLangWrites, 0, "i18n.js wrote <html lang>");
});

test("nothing in the app shell writes <html lang>; the standalone privacy pages keep their own", () => {
  // i18n.js is shared by index.html, verify.html and privacy.html.
  const i18n = read("i18n.js");
  assert.ok(!/documentElement\s*\.\s*(setAttribute\(\s*["']lang["']|lang\s*=)/.test(i18n),
    "i18n.js sets <html lang> again");
  for (const f of ["script.js", "script-loader.js", "script-admin.js", "account-ui.js", "data-rights.js",
                   "takehome.js", "lang-reader.js", "theme-init.js"]) {
    assert.ok(!/documentElement\s*\.\s*(setAttribute\(\s*["']lang["']|lang\s*=)/.test(read(f)), f + " sets <html lang>");
  }
  for (const page of ["index.html", "verify.html", "revisit.html", "scenario-author.html", "privacy.html"]) {
    assert.match(read(page), /<html lang="en">/, page + " declares English");
  }
  /* privacy.html is one page with three reviewed bodies; privacy-lang.js shows
     one and says which on <html lang>. That is its own page's language and is
     correct, so it stays. The two older per-language files declare theirs. */
  assert.match(read("privacy-lang.js"), /document\.documentElement\.setAttribute\("lang", bodyLang\)/);
  assert.match(read("privacy-fr.html"), /<html lang="fr">/);
  assert.match(read("privacy-ja.html"), /<html lang="ja">/);
});

test("the withdrawal texts shown from script say their language: the dialog, the hint, the account's button", () => {
  const script = read("script.js");
  const at = script.indexOf("function runWithdrawalFlow(");
  const flow = script.slice(at, script.indexOf("\n}\n", at));
  assert.match(flow, /const lang = CanamedI18n\.langOf\("data-rights\.withdraw-title"\);/);
  assert.match(flow, /canamedConfirm\(\{[^}]*lang: lang,/, "the dialog is told the language of its strings");
  assert.match(flow, /hintNode\.setAttribute\("lang", lang\)/, "the hint says it too");

  const cAt = script.indexOf("function canamedConfirm(");
  const confirm = script.slice(cAt, script.indexOf("\n}\n", cAt));
  assert.match(confirm,
    /\[titleNode, msgNode, detailNode, okBtn\]\.forEach\(n => \{\s*if \(n\) opts\.lang \? n\.setAttribute\("lang", opts\.lang\) : n\.removeAttribute\("lang"\);/,
    "the dialog marks the caller's strings, and clears the mark for the next (English) caller");
  assert.ok(!/cancelBtn\.setAttribute\("lang"/.test(confirm), "Cancel is interface text: English");

  // A hint node is reused for English messages: each write clears the mark first.
  const hAt = script.indexOf("function splashHintErr(");
  assert.match(script.slice(hAt, hAt + 260), /node\.removeAttribute\("lang"\);/);
  assert.match(script.slice(hAt, hAt + 420), /function splashHintOk\(node, msg\) \{ splashHintErr\(node, msg, "ok"\); \}/);

  assert.match(read("account-ui.js"),
    /wd\.textContent = t\("data-rights\.withdraw-btn-short"\);\s*wd\.lang = CanamedI18n\.langOf\("data-rights\.withdraw-btn-short"\);/);
});
