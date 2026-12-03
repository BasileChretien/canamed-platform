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

/* ── Strings set from script ────────────────────────────────────────────────
 * applyI18n() marks what it renders. These are rendered by script.js itself,
 * and are RUN here: the functions are taken out of script.js and driven with
 * the real i18n.js and a small DOM.
 *
 * The language is each KEY's own. t() falls back to English key by key, so a
 * locale that has the dialog's title and lacks its message shows a French
 * title over an English message: one language for the whole dialog (the first
 * version of this) marked the English message as French. */

const vm = require("node:vm");

/* A top-level function of a classic script, by brace matching. */
function fnSource(src, name) {
  const at = src.indexOf("\nfunction " + name + "(");
  assert.ok(at >= 0, "function " + name + "() not found in script.js");
  const open = src.indexOf("{", src.indexOf(")", at));
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}" && --depth === 0) return src.slice(at + 1, i + 1);
  }
  throw new Error("unbalanced braces in " + name);
}

/* A DOM node that keeps what is set on it, its children and its listeners. */
function domNode(tag) {
  const attrs = {};
  const node = {
    tag: tag, children: [], listeners: {}, className: "", hidden: false, _text: "",
    getAttribute: (k) => (k in attrs ? attrs[k] : null),
    setAttribute(k, v) { attrs[k] = String(v); },
    removeAttribute(k) { delete attrs[k]; },
    hasAttribute: (k) => k in attrs,
    appendChild(c) { node.children.push(c); return c; },
    addEventListener(ev, cb) { (node.listeners[ev] = node.listeners[ev] || []).push(cb); },
    removeEventListener(ev, cb) { node.listeners[ev] = (node.listeners[ev] || []).filter((x) => x !== cb); },
    click() { (node.listeners.click || []).slice().forEach((cb) => cb({ preventDefault() {} })); },
    classList: { toggle() {}, add() {}, remove() {} }
  };
  Object.defineProperty(node, "lang", { get: () => node.getAttribute("lang") || "", set: (v) => node.setAttribute("lang", v) });
  Object.defineProperty(node, "title", { get: () => node.getAttribute("title") || "", set: (v) => node.setAttribute("title", v) });
  // textContent as in a browser: setting it removes the children.
  Object.defineProperty(node, "textContent", {
    get: () => node._text + node.children.map((c) => c.textContent).join(""),
    set: (v) => { node._text = String(v); node.children.length = 0; }
  });
  Object.defineProperty(node, "innerHTML", { get: () => "", set: () => { node._text = ""; node.children.length = 0; } });
  return node;
}

/* script.js's own functions for these surfaces, in a sandbox with the real
   i18n.js. `fr` is cut down to exactly `keys`, so every other key falls back. */
function scriptSandbox(I, opts) {
  const script = read("script.js");
  const nodes = {};
  const el = (id) => (id in nodes ? nodes[id] : (nodes[id] = domNode(id)));
  const sandbox = {
    console, Promise, setTimeout: (fn) => { fn(); return 0; }, clearTimeout() {}, requestAnimationFrame() {},
    window: { t: I.t, confirm: () => true }, CanamedI18n: I, t: I.t, el,
    document: { createElement: (tag) => domNode(tag), body: domNode("body"), activeElement: null },
    dialogShow: (d) => { d.open = true; return true; }, dialogClose: (d) => { d.open = false; },
    currentUser: opts.uid ? { uid: opts.uid } : null,
    withdrawResearchConsent: () => (opts.writeFails ? Promise.reject(new Error("refused")) : Promise.resolve()),
    toastTimer: 0
  };
  vm.createContext(sandbox);
  vm.runInContext("let _activeModalResolver = null;\n" +
    ["tFallback", "sayIn", "splashHintErr", "splashHintOk", "canamedConfirm", "runWithdrawalFlow", "toast", "_wireDataRightsExport"]
      .map((n) => fnSource(script, n)).join("\n"), sandbox);
  ["canamed-modal", "canamed-modal-title", "canamed-modal-message", "canamed-modal-detail",
   "canamed-modal-confirm", "canamed-modal-cancel"].forEach(el);
  return { sandbox, el, nodes };
}

async function frenchWithOnly(keys) {
  const I = freshI18n();
  const full = I._T.fr;
  const cut = {};
  for (const k of keys) { assert.ok(k in full, "premise: French has " + k); cut[k] = full[k]; }
  I.register("fr", cut);
  await I.setLang("fr");
  return { I, full };
}

test("the withdrawal dialog: each string carries the language of ITS key, not the title's", async () => {
  const { I, full } = await frenchWithOnly(["data-rights.withdraw-title"]);
  const { sandbox, el } = scriptSandbox(I, { uid: "u1" });
  const hint = domNode("p");

  const done = sandbox.runWithdrawalFlow("abc-def", hint);
  const title = el("canamed-modal-title"), msg = el("canamed-modal-message");
  const detail = el("canamed-modal-detail"), ok = el("canamed-modal-confirm"), cancel = el("canamed-modal-cancel");

  // The title is French and says so.
  assert.strictEqual(title.textContent, full["data-rights.withdraw-title"]);
  assert.strictEqual(title.getAttribute("lang"), "fr");
  // The other three fell back to English, and must say English.
  assert.strictEqual(msg.textContent, I._T.en["data-rights.withdraw-confirm"]);
  assert.strictEqual(msg.getAttribute("lang"), "en", "an English message marked with the title's language");
  assert.strictEqual(detail.textContent, I._T.en["data-rights.withdraw-detail"]);
  assert.strictEqual(detail.getAttribute("lang"), "en");
  assert.strictEqual(ok.textContent, I._T.en["data-rights.withdraw-ok"]);
  assert.strictEqual(ok.getAttribute("lang"), "en");
  // Cancel is interface text: English, unmarked.
  assert.strictEqual(cancel.getAttribute("lang"), null);

  // Confirm: the result message is another key again, here one French lacks.
  ok.click();
  assert.strictEqual(await done, true);
  assert.strictEqual(hint.children.length, 1, "the message sits in a span of its own");
  assert.strictEqual(hint.children[0].textContent, I._T.en["data-rights.withdraw-done"]);
  assert.strictEqual(hint.children[0].getAttribute("lang"), "en");
  assert.strictEqual(hint.getAttribute("lang"), null, "the reused hint node itself carries no language");
  assert.match(hint.className, /\bok\b/);

  // The next, English, use of the same dialog and the same hint: no mark is left.
  const again = sandbox.canamedConfirm({ title: "End session?", message: "Sure?" });
  for (const n of [title, msg, detail, ok]) assert.strictEqual(n.getAttribute("lang"), null);
  cancel.click();
  assert.strictEqual(await again, false);
  sandbox.splashHintErr(hint, "Enter your name.");
  assert.strictEqual(hint.children.length, 0, "a plain write removes the span, and its mark with it");
  assert.strictEqual(hint.textContent, "Enter your name.");
});

test("the withdrawal dialog and its messages in a complete locale: every node says that locale", async () => {
  const I = freshI18n();
  await I.setLang("ja");
  const { sandbox, el } = scriptSandbox(I, { uid: "u1", writeFails: true });
  const hint = domNode("p");
  const done = sandbox.runWithdrawalFlow("abc-def", hint);
  for (const id of ["canamed-modal-title", "canamed-modal-message", "canamed-modal-detail", "canamed-modal-confirm"]) {
    assert.strictEqual(el(id).getAttribute("lang"), "ja", id);
  }
  el("canamed-modal-confirm").click();
  assert.strictEqual(await done, false);
  assert.strictEqual(hint.children[0].getAttribute("lang"), "ja");
  assert.strictEqual(hint.children[0].textContent, I._T.ja["data-rights.withdraw-err"]);
  assert.match(hint.className, /\berr\b/);

  // Nobody signed in: the guard's message, marked the same way, and no dialog.
  const anon = scriptSandbox(I, { uid: null });
  const hint2 = domNode("p");
  assert.strictEqual(await anon.sandbox.runWithdrawalFlow("abc-def", hint2), false);
  assert.strictEqual(hint2.children[0].getAttribute("lang"), "ja");
  assert.strictEqual(anon.el("canamed-modal-title").textContent, "");
});

test("sayIn(): the consent reminder in #lobby-hint is marked with its own key's language", async () => {
  const { I, full } = await frenchWithOnly(["lobby.consent-required-hint"]);
  const { sandbox } = scriptSandbox(I, {});
  const hint = domNode("p");
  sandbox.sayIn(hint, "lobby.consent-required-hint", "fallback");
  assert.strictEqual(hint.children[0].textContent, full["lobby.consent-required-hint"]);
  assert.strictEqual(hint.children[0].getAttribute("lang"), "fr");
  // A key French lacks: English text, English mark. A key nobody has: the fallback, English.
  sandbox.sayIn(hint, "data-rights.withdraw-done");
  assert.strictEqual(hint.children.length, 1);
  assert.strictEqual(hint.children[0].getAttribute("lang"), "en");
  sandbox.sayIn(hint, "lobby.consent-no-such-key", "the fallback");
  assert.strictEqual(hint.children[0].textContent, "the fallback");
  assert.strictEqual(hint.children[0].getAttribute("lang"), "en");

  // …and that is how joinParticipant() writes the reminder.
  const script = read("script.js");
  assert.match(script, /sayIn\(el\("lobby-hint"\), "lobby\.consent-required-hint",/);
  assert.ok(!/el\("lobby-hint"\)\.textContent = tt\(\s*"lobby\.consent/.test(script));
});

test("the export-failed toast says its key's language; an ordinary toast says nothing", async () => {
  const { I, full } = await frenchWithOnly(["data-rights.err.export-failed"]);
  const { sandbox, el } = scriptSandbox(I, {});
  const btn = domNode("button");
  sandbox._wireDataRightsExport(btn);
  btn.click();                                   // no loader in this sandbox: the failure path
  await new Promise((r) => setImmediate(r));
  const head = el("toast").children[0];
  assert.strictEqual(head.textContent, full["data-rights.err.export-failed"]);
  assert.strictEqual(head.getAttribute("lang"), "fr");

  sandbox.toast("Preparing your certificate…");
  assert.strictEqual(el("toast").children[0].getAttribute("lang"), null);

  const en = freshI18n();
  await en.setLang("de");
  const de = Object.assign({}, en._T.de);          // a copy: the locale module is shared
  delete de["data-rights.err.export-failed"];
  en.register("de", de);
  const s2 = scriptSandbox(en, {});
  const b2 = domNode("button");
  s2.sandbox._wireDataRightsExport(b2);
  b2.click();
  await new Promise((r) => setImmediate(r));
  assert.strictEqual(s2.el("toast").children[0].getAttribute("lang"), "en", "fallen back to English: says English");
});

test("the join button: its lock tooltip's language on the button, its English label in a span of its own", () => {
  const html = read("index.html");
  const at = html.indexOf('<button id="join-btn"');
  const btn = html.slice(at, html.indexOf("</button>", at));
  assert.match(btn, /<span\s+data-i18n="lobby\.join-btn" lang="en">Join the waiting room<\/span>$/,
    "the label states its own language, so the button's lang can follow the tooltip");
  assert.ok(!/<button id="join-btn"[^>]*data-i18n=/.test(btn), "applyI18n() must not replace the span");

  const script = read("script.js");
  const fn = script.slice(script.indexOf("const refreshJoinBtnState = () => {"));
  const body = fn.slice(0, fn.indexOf("\n  };"));
  assert.match(body, /const k = "lobby\.consent-required-title";/);
  assert.match(body, /joinBtn\.setAttribute\("title", tt\(k, [^;]*;\s*joinBtn\.lang = CanamedI18n\.langOf\(k\);/,
    "locked: the tooltip, and the language of that key");
  assert.match(body, /joinBtn\.removeAttribute\("title"\);\s*joinBtn\.removeAttribute\("lang"\);/,
    "unlocked: neither");
  assert.match(script, /document\.addEventListener\("canamed:langchange", refreshJoinBtnState\);/);

  assert.match(read("account-ui.js"),
    /wd\.textContent = t\("data-rights\.withdraw-btn-short"\);\s*wd\.lang = CanamedI18n\.langOf\("data-rights\.withdraw-btn-short"\);/);
});
