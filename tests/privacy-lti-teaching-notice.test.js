/* tests/privacy-lti-teaching-notice.test.js
 *
 * Ties four parts of the privacy notice (privacy.html, all three language
 * bodies) to the code they describe, so that a later change to one cannot
 * leave the other saying something false:
 *
 *   1. section 19, the LMS route: the gateway's operator, the figures the
 *      gateway enforces (cookie, ticket and completion-pass lifetimes, read
 *      from lti/src/gateway.mjs LIMITS) and the completion mark it sends
 *      (read from lti/src/complete.mjs);
 *   2. section 1, the controller: one marked paragraph, the same marker in the
 *      three languages, naming the person the owner recorded as controller in
 *      legal/FILL-DECISIONS.md, and no joint-controller claim left in section 1;
 *   3. section 3, the course-activity legal basis: present in each language;
 *   4. every origin the production CSP (firebase.json) lets the page load
 *      scripts from or connect to is in an explicit allowlist below, and the
 *      notice names the operator of each one. A new origin fails this test
 *      until someone writes down who runs it and the notice says so.
 *
 * Matching runs on the OPERATIVE text: the section-16 changelog is cut out
 * first, because it names every recipient in order to say what changed, and a
 * whole-body search would then pass on the changelog alone (the lesson recorded
 * in tests/llm-recipients-notice.test.js).
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const PLATFORM = path.join(ROOT, "docs", "Third_session", "PBL_platform");
const read = (...p) => fs.readFileSync(path.join(...p), "utf8").replace(/\r\n/g, "\n");
const flat = (t) => String(t).replace(/\s+/g, " ");

const PRIVACY = read(PLATFORM, "privacy.html");
const LANGS = ["en", "fr", "ja"];

function sections() {
  const out = {};
  const re = /<section data-priv-lang="(en|fr|ja)"[^>]*>([\s\S]*?)<\/section>/g;
  let m;
  while ((m = re.exec(PRIVACY))) out[m[1]] = m[2];
  assert.deepStrictEqual(Object.keys(out).sort(), LANGS, "privacy.html must carry en, fr and ja bodies");
  return out;
}

/** The body without its section-16 changelog. */
function operative(body, lang) {
  const a = body.indexOf("<h2>16.");
  const b = body.indexOf("<h2>17.");
  assert.ok(a > 0 && b > a, lang + ": cannot find sections 16 and 17 to cut the changelog out");
  return flat(body.slice(0, a) + body.slice(b));
}

/** One numbered section, "<h2>n." up to the next <h2>. */
function sectionN(body, n, lang) {
  const re = new RegExp("<h2[^>]*>" + n + "\\.[\\s\\S]*?(?=<h2|$)");
  const m = body.match(re);
  assert.ok(m, lang + ": no section " + n);
  return flat(m[0]);
}

// ------------------------------------------------------------ 1. LMS route

function gatewayLimits() {
  const src = read(ROOT, "lti", "src", "gateway.mjs");
  const block = src.match(/export const LIMITS = \{([\s\S]*?)\};/);
  assert.ok(block, "LIMITS not found in lti/src/gateway.mjs");
  const num = (k) => {
    const m = block[1].match(new RegExp(k + ":\\s*([0-9*\\s]+)"));
    assert.ok(m, k + " not found in LIMITS");
    return m[1].split("*").reduce((a, x) => a * Number(x.trim()), 1);
  };
  return { state: num("STATE_TTL_S"), ticket: num("TICKET_TTL_S"), grant: num("GRANT_TTL_S") };
}

test("the gateway's lifetimes are whole minutes and hours, as the notice states them", () => {
  const l = gatewayLimits();
  assert.strictEqual(l.state % 60, 0);
  assert.strictEqual(l.ticket % 60, 0);
  assert.strictEqual(l.grant % 3600, 0);
});

test("section 19 names the gateway's operator and states the gateway's own figures, in every language", () => {
  const l = gatewayLimits();
  const min = (s) => s / 60, hrs = (s) => s / 3600;
  const phrases = {
    en: { op: /Scaleway/, where: /Paris/, cookie: new RegExp(min(l.state) + " minutes"),
          ticket: new RegExp("valid " + min(l.ticket) + " minutes"), grant: new RegExp("valid " + hrs(l.grant) + " hours"),
          noEmail: /never reads your <strong>e-mail address<\/strong>/ },
    fr: { op: /Scaleway/, where: /Paris/, cookie: new RegExp(min(l.state) + " minutes"),
          ticket: new RegExp("valable " + min(l.ticket) + " minutes"), grant: new RegExp("valable " + hrs(l.grant) + " heures"),
          noEmail: /ne lit jamais votre <strong>adresse électronique<\/strong>/ },
    ja: { op: /Scaleway/, where: /パリ/, cookie: new RegExp("最長" + min(l.state) + "分間"),
          ticket: new RegExp(min(l.ticket) + "分間有効"), grant: new RegExp(hrs(l.grant) + "時間有効"),
          noEmail: /<strong>メールアドレス<\/strong>は読み込みません/ }
  };
  const s = sections();
  for (const lang of LANGS) {
    const sec = sectionN(s[lang], 19, lang);
    assert.match(sec, /data-lti-notice/, lang + ": section 19 lost its marker");
    for (const [what, re] of Object.entries(phrases[lang])) {
      assert.match(sec, re, `${lang}: section 19 no longer states ${what} (${re})`);
    }
  }
});

test("the completion mark the notice describes is the one complete.mjs sends", () => {
  const src = read(ROOT, "lti", "src", "complete.mjs");
  assert.match(src, /scoreGiven:\s*1,\s*scoreMaximum:\s*1/, "complete.mjs no longer sends 1 out of 1");
  assert.match(src, /activityProgress:\s*"Completed"/, "complete.mjs no longer sends Completed");
  const mark = { en: /completion mark<\/strong>[\s\S]*1 out of 1/, fr: /mention d'achèvement<\/strong>[\s\S]*1 sur 1/,
                 ja: /修了の記録<\/strong>[\s\S]*1点中1点/ };
  const token = { en: /Firebase sign-in token/, fr: /jeton de connexion Firebase/, ja: /Firebaseのサインイン用トークン/ };
  const s = sections();
  for (const lang of LANGS) {
    const sec = sectionN(s[lang], 19, lang);
    assert.match(sec, mark[lang], lang + ": the completion mark (1/1) is not described");
    assert.match(sec, token[lang], lang + ": the ID token sent to the gateway is not disclosed");
  }
  /* And the browser really sends it: lti-complete.js posts the ID token. */
  assert.match(read(PLATFORM, "lti-complete.js"), /"idToken":|idToken:/, "lti-complete.js no longer sends the ID token");
});

test("the gateway is mentioned among the recipients (section 6) in every language", () => {
  const s = sections();
  for (const lang of LANGS) {
    assert.match(sectionN(s[lang], 6, lang), /LTI[\s\S]*Scaleway|Scaleway[\s\S]*LTI/,
      lang + ": section 6 does not name the LTI gateway's operator");
  }
});

// ------------------------------------------------------------ 2. controller

test("section 1 carries one marked controller paragraph, the same in the three languages", () => {
  const s = sections();
  const markers = {};
  for (const lang of LANGS) {
    const found = [...s[lang].matchAll(/data-controller-statement="([^"]+)"/g)].map((m) => m[1]);
    assert.strictEqual(found.length, 1, lang + ": expected exactly one controller statement, got " + found.length);
    markers[lang] = found[0];
    assert.ok(sectionN(s[lang], 1, lang).includes('data-controller-statement="' + found[0] + '"'),
      lang + ": the controller statement is not in section 1");
  }
  assert.strictEqual(new Set(Object.values(markers)).size, 1,
    "the controller statement differs between languages: " + JSON.stringify(markers));
});

test("the controller statement names the controller recorded in FILL-DECISIONS.md", () => {
  const decided = read(PLATFORM, "legal", "FILL-DECISIONS.md");
  assert.match(decided, /## 1\. Controller — DECIDED[\s\S]{0,200}Basile Chrétien/,
    "FILL-DECISIONS.md no longer records Basile Chrétien as controller: update the notice and this test together");
  const s = sections();
  for (const lang of LANGS) {
    const p = s[lang].match(/<p data-controller-statement="[^"]+">([\s\S]*?)<\/p>/);
    assert.ok(p, lang + ": controller paragraph not found");
    assert.match(p[1], /Basile Chrétien/, lang + ": the controller paragraph does not name the controller");
  }
});

test("section 1 no longer presents the universities as joint controllers", () => {
  /* The claims of PIS v12 section 1, in each language. The paragraph may say
     that earlier versions claimed it; it may not claim it. */
  const claims = /Art\. 26|art\. 26|第26条|lead controller|responsable\s+principal|主たる管理者|共同管理者|joint controller \/|responsable conjoint \/|joint-controller arrangement|régime de responsabilité conjointe|共同管理の枠組み/;
  const s = sections();
  for (const lang of LANGS) {
    const sec = sectionN(s[lang], 1, lang);
    assert.doesNotMatch(sec, claims, lang + ": section 1 still carries a joint-controller claim");
    assert.match(sec, /canamed-ethics@unicaen\.fr/, lang + ": section 1 lost the rights contact");
  }
});

// ------------------------------------------------------------ 3. legal basis

test("each language states the course-activity basis, Art. 6(1)(e), set by the institution", () => {
  const cite = { en: /Art\. 6\(1\)\(e\)/, fr: /art\. 6\(1\)\(e\)/, ja: /第6条第1項\(e\)/ };
  const s = sections();
  for (const lang of LANGS) {
    const sec = sectionN(s[lang], 3, lang);
    const p = sec.match(/<p data-legal-basis="teaching">([\s\S]*?)<\/p>/);
    assert.ok(p, lang + ": no course-activity legal basis in section 3");
    assert.match(p[1], cite[lang], lang + ": the course-activity basis does not cite Art. 6(1)(e)");
  }
  /* The notice's premise: the code really has the two purposes. */
  assert.match(read(PLATFORM, "lib.js"), /v === "teaching"/, "lib.js no longer knows a teaching purpose");
});

// ------------------------------------------------------------ 4. CSP origins

/* Every non-'self' origin in script-src and connect-src of the production CSP.
   `names`: what each language's operative text must contain, so the operator
   is named. Each entry says why it is there. Adding an origin to firebase.json
   without adding it here fails the first test below; adding it here without
   the notice naming the operator fails the second. */
const ALLOWLIST = {
  // Firebase SDK, loaded on every page view; the request discloses the IP address.
  "https://www.gstatic.com": ["www.gstatic.com"],
  // Google sign-in (optional), loaded by Firebase Authentication.
  "https://apis.google.com": ["Firebase Authentication"],
  "https://accounts.google.com": ["Firebase Authentication"],
  // reCAPTCHA for App Check. Not loaded today (consent-gated, no screen asks),
  // but allowed by the CSP; its operator is Google, already named.
  "https://www.google.com/recaptcha/": ["Google"],
  "https://www.recaptcha.net/recaptcha/": ["Google"],
  "https://content-firebaseappcheck.googleapis.com": ["Google"],
  // Realtime Database: all session data.
  "https://*.firebaseio.com": ["Firebase Realtime Database"],
  "wss://*.firebaseio.com": ["Firebase Realtime Database"],
  "https://*.firebasedatabase.app": ["Firebase Realtime Database"],
  "wss://*.firebasedatabase.app": ["Firebase Realtime Database"],
  // Authentication (identitytoolkit / securetoken) and other Google APIs.
  "https://*.googleapis.com": ["Firebase Authentication"],
  // Legacy Cloud Functions / Cloud Run hosts (the old LLM callable path).
  "https://*.cloudfunctions.net": ["Google"],
  "https://*.run.app": ["Google"],
  // The simulated-patient relay (proxy/), Scaleway fr-par.
  "https://canameddmpevud1-hfpatient.functions.fnc.fr-par.scw.cloud": ["Scaleway"],
  // The LTI gateway (lti/), Scaleway fr-par.
  "https://canameddmpevud1-ltigateway.functions.fnc.fr-par.scw.cloud": ["Scaleway", "LTI"]
};

function cspOrigins() {
  const fb = JSON.parse(read(PLATFORM, "firebase.json"));
  const headers = [].concat(...fb.hosting.headers.map((h) => h.headers || []));
  const csp = headers.filter((h) => h.key === "Content-Security-Policy").map((h) => h.value);
  assert.ok(csp.length > 0, "no Content-Security-Policy header in firebase.json");
  const out = new Set();
  for (const value of csp) {
    for (const directive of value.split(";")) {
      const [name, ...sources] = directive.trim().split(/\s+/);
      if (name !== "script-src" && name !== "connect-src") continue;
      for (const src of sources) if (!src.startsWith("'")) out.add(src);
    }
  }
  assert.ok(out.size > 5, "parsed only " + out.size + " CSP origins: the parser is broken");
  return out;
}

test("every origin the production CSP allows is in the processor allowlist", () => {
  const unknown = [...cspOrigins()].filter((o) => !(o in ALLOWLIST));
  assert.deepStrictEqual(unknown, [],
    "firebase.json allows origins this test does not know. Add each to ALLOWLIST with " +
    "who runs it and whether it carries personal data, and name that operator in privacy.html " +
    "(sections 6 and 7, all three languages): " + unknown.join(", "));
});

test("the notice names the operator of every allowed origin, in every language", () => {
  const s = sections();
  const missing = [];
  for (const origin of cspOrigins()) {
    for (const lang of LANGS) {
      const text = operative(s[lang], lang);
      for (const name of ALLOWLIST[origin] || []) {
        if (!text.includes(name)) missing.push(`${lang}: ${name} (for ${origin})`);
      }
    }
  }
  assert.deepStrictEqual(missing, [], "the notice does not name: " + missing.join("; "));
});
