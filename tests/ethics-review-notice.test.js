/* tests/ethics-review-notice.test.js
 *
 * Until PIS v15 the published notice said, in three languages, that the Caen
 * ethics committee had approved the study. It had not: the application had not
 * been submitted. The lobby summary repeated it in eight languages by
 * announcing "the ethics-committee approvals".
 *
 * The Nagoya approval, 2025-0273, covers students from both universities: the
 * study's owner confirmed that from the approval document on 2026-12-25.
 *
 * This holds the notice to the state recorded here. When the Caen committee
 * gives a favourable opinion, set CAEN_OPINION to its reference, exactly as
 * printed on the opinion, rewrite section 15 to quote it, and bump the notice.
 */

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

/* null = no opinion yet. */
const CAEN_OPINION = null;

const PLATFORM = path.join(__dirname, "..", "docs", "Third_session", "PBL_platform");
const read = (...p) => fs.readFileSync(path.join(PLATFORM, ...p), "utf8").replace(/\r\n/g, "\n");
const flat = (t) => String(t).replace(/<[^>]+>/g, "").replace(/\s+/g, " ");

const privacy = read("privacy.html");
function section(lang, n) {
  const body = privacy.match(new RegExp('<section data-priv-lang="' + lang + '"[^>]*>([\\s\\S]*?)</section>'));
  assert.ok(body, "no " + lang + " body");
  const start = body[1].indexOf("<h2>" + n + ".");
  const end = body[1].search(new RegExp("<h2[^>]*>" + (n + 1) + "\\."));
  assert.ok(start >= 0 && end > start, "section " + n + " not found in the " + lang + " body");
  return flat(body[1].slice(start, end));
}

const PENDING = {
  en: {
    approved: "The bioethics committee of Nagoya University has approved this study (approval no. 2025-0273)",
    covers: "The approval covers students from both Nagoya and Caen",
    noOpinion: "The research ethics committee in Caen has not reviewed this study",
    corrected: "PIS v15 and earlier versions said that the Caen committee had approved the study. That was wrong.",
  },
  fr: {
    approved: "Le comité de bioéthique de l'université de Nagoya a approuvé cette étude (approbation n° 2025-0273)",
    covers: "Cette approbation couvre les étudiant·es de Nagoya et de Caen",
    noOpinion: "Le comité d'éthique de la recherche de Caen n'a pas examiné cette étude",
    corrected: "La version PIS v15 et les précédentes indiquaient que le comité de Caen avait approuvé l'étude. C'était inexact.",
  },
  ja: {
    approved: "名古屋大学の生命倫理委員会は、本研究を承認しています（承認番号：2025-0273）",
    covers: "この承認は、名古屋大学の学生とカーンの学生の両方を対象としています",
    noOpinion: "カーン側の研究倫理委員会は、本研究を審査していません",
    corrected: "PIS v15までの版には、カーン側の委員会が本研究を承認したと書かれていました。これは誤りでした。",
  },
};

for (const [lang, want] of Object.entries(PENDING)) {
  test("section 15 states the Nagoya approval and where the Caen review stands (" + lang + ")", () => {
    const s15 = section(lang, 15);
    assert.ok(s15.includes(want.approved), s15);
    assert.ok(s15.includes(want.covers), s15);
    if (CAEN_OPINION) {
      assert.ok(s15.includes(CAEN_OPINION), "section 15 does not quote the opinion's reference");
      assert.ok(!s15.includes(want.noOpinion), "section 15 still says that Caen has not reviewed the study");
      return;
    }
    assert.ok(s15.includes(want.noOpinion), s15);
  });

  test("section 16 records the correction (" + lang + ")", () => {
    assert.ok(section(lang, 16).includes(want.corrected));
  });
}

/* The lobby summary says what section 15 covers. "Approvals" is the claim that
   was false, so none of the eight languages may use the word. */
const APPROVAL = {
  en: /approv/i, fr: /approuv|approbation|les avis/i, de: /genehmig/i, es: /aprob/i,
  pt: /aprova/i, ja: /承認/, ko: /승인/, zh: /批准/,
};

function lobbySummary(lang) {
  const text = lang === "en" ? read("i18n.js") : read("locales", lang + ".js");
  const line = text.split("\n").find((l) => l.includes('"lobby.privacy.p6":'));
  assert.ok(line, lang + " has no lobby.privacy.p6");
  return line;
}

test("the lobby summary announces no approval, in any language", () => {
  const files = fs.readdirSync(path.join(PLATFORM, "locales")).filter((f) => f.endsWith(".js"));
  assert.deepStrictEqual(
    ["en", ...files.map((f) => f.replace(/\.js$/, ""))].sort(), Object.keys(APPROVAL).sort(),
    "a language was added or removed: add its word for approval here");
  for (const [lang, word] of Object.entries(APPROVAL)) {
    assert.doesNotMatch(lobbySummary(lang), word, lang);
  }
});

test("index.html carries the same lobby summary as i18n.js", () => {
  const html = read("index.html").match(/<p data-i18n-html="lobby\.privacy\.p6">([\s\S]*?)<\/p>/);
  assert.ok(html, "index.html has no lobby.privacy.p6 fallback");
  const canonical = JSON.parse("{" + lobbySummary("en").trim().replace(/,$/, "") + "}")["lobby.privacy.p6"];
  assert.strictEqual(flat(html[1]).trim(), flat(canonical).trim());
});
