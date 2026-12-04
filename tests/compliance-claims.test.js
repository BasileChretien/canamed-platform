/* tests/compliance-claims.test.js
 *
 * compliance.html is read by DPOs and accreditors. Until 2026-12 it made claims
 * the code contradicted. Each is pinned here as REMOVED, with the reason, and
 * the statements that replaced them are tied to the code where a test can see
 * it. Re-adding one of the old phrases fails this file; make the claim true in
 * the code first.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const P = path.join(__dirname, "..", "docs", "Third_session", "PBL_platform");
const read = (f) => fs.readFileSync(path.join(P, f), "utf8");
const COMPLIANCE = read("compliance.html").replace(/\s+/g, " ");

const REMOVED = [
  // The research JSON export carries names (admin-tools.js: pseudonymous:false).
  [/pseudonymous by default/i, "the research export is identifiable for consenting participants"],
  [/no individual is named/i, "the research export and attestations name people"],
  // firebase.json script-src allows www.gstatic.com, apis.google.com and reCAPTCHA.
  [/no third-party script origins/i, "the CSP allows Google script origins"],
  // initAppCheck() is consent-gated and nothing records that consent.
  [/abuse protection via Firebase App Check/i, "App Check is never activated"],
  // signInAnonymously() runs on page load, before any consent surface.
  [/before any data is collected/i, "an anonymous identifier is created before consent"],
  // privacy.html section 5 treats free-text opinions as special-category data.
  [/No special-category health data/i, "the privacy notice says free text may be special-category"],
  // The interface is English-only (i18n.js LOCALIZED_PREFIXES).
  [/fully trilingual/i, "only consent, privacy and data-rights text is localised"],
  // No font-size control exists in the settings panel.
  [/adjustable font size/i, "there is no font-size control"],
  // The "I'd rather observe" control was removed on 2026-07-16.
  [/rather observe/i, "the option was removed"],
  // There is one Firebase project.
  [/either institution's project/i, "there is one project"],
  // Shown only in the facilitator guide, not to participants.
  [/assessed on your reasoning, not your English/i, "not shown to participants"]
];

test("compliance.html no longer makes the claims the code contradicted", () => {
  for (const [re, why] of REMOVED) {
    assert.doesNotMatch(COMPLIANCE, re, `compliance.html says ${re} again, which is false: ${why}`);
  }
});

test("the App Check sentence stays true: the page says it is not activated while nothing activates it", () => {
  /* grantAppCheckConsent() is the only way to activate App Check. Look for a
     CALL in code, with comments and string literals removed (both mention the
     function by name), outside its own definition. None means no screen asks
     for the consent. */
  const code = (src) => src
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g, '""')
    .replace(/\/\/[^\n]*/g, "");
  const calls = (src) => code(src).split("\n").filter((l) =>
    /grantAppCheckConsent\(/.test(l) && !/function grantAppCheckConsent/.test(l));
  const callers = calls(read("script.js"));
  const others = fs.readdirSync(P).filter((f) => f.endsWith(".js") && f !== "script.js")
    .filter((f) => calls(read(f)).length > 0);
  if (callers.length === 0 && others.length === 0) {
    assert.match(COMPLIANCE, /App Check[^.]*not activated/i,
      "nothing activates App Check, so compliance.html must say it is not activated");
  } else {
    assert.fail("something now calls grantAppCheckConsent(): rewrite the App Check sentence in " +
      "compliance.html (and the privacy notice) and update this test. Callers: " +
      callers.concat(others).join(" | "));
  }
});

test("the CSP sentence names the script origins firebase.json actually allows", () => {
  const fb = read("firebase.json");
  for (const origin of ["www.gstatic.com", "apis.google.com"]) {
    assert.ok(fb.includes("https://" + origin), "firebase.json no longer allows " + origin + ": update compliance.html");
    assert.ok(COMPLIANCE.includes(origin), "compliance.html does not name the script origin " + origin);
  }
});

test("the page covers the two session types, the LTI gateway, the controller and the accessibility statement", () => {
  assert.match(COMPLIANCE, /research session/i);
  assert.match(COMPLIANCE, /course activity/i);
  assert.match(COMPLIANCE, /LTI[\s\S]{0,200}Scaleway/);
  assert.match(COMPLIANCE, /Basile Chrétien/);
  assert.match(COMPLIANCE, /identifiable/i, "the research export's identifiability must be stated");
  assert.match(COMPLIANCE, /href="accessibility\.html"/, "compliance.html must link the accessibility statement");
  assert.match(COMPLIANCE, /partially conformant/i);
});
