/* tests/accessibility-statement.test.js
 *
 * The accessibility statement (accessibility.html, French version
 * accessibility-fr.html) follows the French public-sector model. The two
 * things a reader relies on most are pinned here: it is dated, and it claims
 * no more than "partially conformant" (no full RGAA audit and no assistive-
 * technology testing has been done). The two languages must agree.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const P = path.join(__dirname, "..", "docs", "Third_session", "PBL_platform");
const read = (f) => fs.readFileSync(path.join(P, f), "utf8").replace(/\s+/g, " ");
const EN = read("accessibility.html");
const FR = read("accessibility-fr.html");

function dateOf(html, name) {
  const m = html.match(/<time datetime="(\d{4}-\d{2}-\d{2})" id="statement-date">/);
  assert.ok(m, name + " carries no dated <time id=\"statement-date\">");
  assert.ok(!Number.isNaN(Date.parse(m[1])), name + ": the date is not a real date");
  return m[1];
}

test("both versions are dated, with the same date", () => {
  assert.strictEqual(dateOf(EN, "accessibility.html"), dateOf(FR, "accessibility-fr.html"));
});

test("both versions state the conformance status, and it is partial", () => {
  for (const [html, name] of [[EN, "en"], [FR, "fr"]]) {
    const m = html.match(/id="conformance-status" data-conformance="([a-z]+)"/);
    assert.ok(m, name + ": no conformance status");
    assert.strictEqual(m[1], "partial",
      name + ": a status other than partial needs a full audit first; none has been done");
  }
  assert.match(EN, /partially conformant/i);
  assert.match(FR, /partiellement conforme/i);
  assert.doesNotMatch(EN, /\bfully conformant\b|totally conformant/i);
  assert.doesNotMatch(FR, /totalement conforme/i);
});

test("both versions say what was not done, and carry the model's required sections", () => {
  assert.match(EN, /No full RGAA audit/);
  assert.match(EN, /not been tested with assistive technologies/);
  assert.match(FR, /Aucun audit RGAA complet/);
  for (const h of ["Conformance status", "Test results", "Non-accessible content",
                   "Preparation of this statement", "Feedback and contact", "Enforcement procedure"]) {
    assert.match(EN, new RegExp("<h2>" + h), "en: missing section " + h);
  }
  for (const h of ["État de conformité", "Résultats des tests", "Contenus non accessibles",
                   "Établissement de cette déclaration", "Retour d'information et contact", "Voies de recours"]) {
    assert.match(FR, new RegExp("<h2>" + h), "fr: missing section " + h);
  }
  for (const html of [EN, FR]) {
    assert.match(html, /mailto:canamed-ethics@unicaen\.fr/);
    assert.match(html, /JIS X 8341-3/);
  }
});

test("the tested pages it lists are the ones the a11y spec scans", () => {
  /* If the spec stops scanning the admin dashboard or the room view, the
     statement must stop saying they are tested. */
  const e2e = (f) => fs.readFileSync(path.join(__dirname, "..", "tests-e2e", f), "utf8");
  const spec = e2e("a11y.spec.js");
  /* The rule set moved to the helper the a11y specs share. */
  assert.match(e2e("a11y-helpers.js"), /wcag21aa/, "the a11y specs no longer run the WCAG 2.1 AA rules");
  assert.match(spec, /a11y-helpers\.js/, "a11y.spec.js no longer uses the shared helper");
  /* The statement also says a keyboard test and a reduced-motion test exist. */
  assert.match(e2e("keyboard-journey.spec.js"), /skip/i, "the keyboard test no longer covers the skip link");
  assert.match(e2e("a11y-reduced-motion.spec.js"), /reducedMotion/, "the reduced-motion test is gone");
  assert.match(e2e("a11y-states.spec.js"), /healthcheck\.html/, "the standalone pages are no longer scanned");
  assert.match(EN, /keyboard-only test/);
  assert.match(EN, /reduce motion/);
  assert.match(spec, /admin/i, "the a11y spec no longer scans the admin dashboard");
  assert.match(spec, /privacy\.html/, "the a11y spec no longer scans the privacy notice");
  assert.match(EN, /facilitator dashboard/);
  assert.match(EN, /privacy notice in English, French and Japanese/);
});
