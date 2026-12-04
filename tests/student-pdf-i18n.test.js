/* tests/student-pdf-i18n.test.js
 *
 * The certificate and the study booklet (student-pdf.js, a pure builder that
 * Node can require):
 *   - are built in ENGLISH whatever language is selected. The interface is
 *     English-only, and the embedded font (Roboto, vfs_fonts.js) has no
 *     Japanese glyphs: the Japanese PDFs this file used to expect came out as
 *     pages of "missing glyph" boxes;
 *   - never draw such a box for what a participant typed (a name in kanji, an
 *     answer in Japanese): the run is replaced by a note in words and the rest
 *     of the text is kept. That is the builders WITHOUT the Japanese font
 *     (not loaded, or offline); with it, see student-pdf-japanese.test.js;
 *   - the certificate carries an extra-curricular / no-academic-credit
 *     disclaimer;
 *   - DOIs and URLs in the booklet are rendered as clickable pdfmake link runs;
 *   - the booklet has Learning-objectives, SPIKES, Glossary and References
 *     pages, all in the clickable table of contents.
 *
 * These pin the contract the browser e2e suite also relies on without
 * rendering the 2 MB pdfmake bundle. What is checked against the FONT is
 * checked against the font file itself: its cmap tables are read here.
 */

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const P = path.join(__dirname, "..", "docs", "Third_session", "PBL_platform");
const Pdf = require(path.join(P, "student-pdf.js"));

const J = (o) => JSON.stringify(o);

test("student-pdf.js is Node-requireable and exposes the pure builders", () => {
  assert.equal(typeof Pdf.buildCertificateDocDefinition, "function");
  assert.equal(typeof Pdf.buildBookletDocDefinition, "function");
  assert.equal(typeof Pdf._linkify, "function");
  assert.equal(typeof Pdf.showable, "function");
});

test("certificate is built in English whatever data.lang says", () => {
  const data = (lang) => ({ name: "Akari", lang, dateStr: "2026-05-27", certId: "CNM-AAAAA-BBBBB" });
  const en = J(Pdf.buildCertificateDocDefinition(data(undefined)));
  assert.ok(en.includes("CERTIFICATE OF ATTENDANCE"));
  assert.ok(en.includes("Language of instruction: English"));
  assert.ok(en.includes("Verification ID"));
  for (const lang of ["en", "fr", "ja", "ja-JP", "zz"]) {
    assert.strictEqual(J(Pdf.buildCertificateDocDefinition(data(lang))), en,
      "lang=" + lang + " changed the certificate; it is English for everyone");
  }
});

test("certificate states it is extra-curricular and gives no academic credit", () => {
  for (const lang of [undefined, "fr", "ja"]) {
    const s = J(Pdf.buildCertificateDocDefinition({ name: "A", lang }));
    assert.ok(/extra-curricular/i.test(s), "disclaimer present (lang=" + lang + ")");
    assert.ok(s.includes("does not award any academic credit"));
    assert.ok(s.includes("Université de Caen Normandie") && s.includes("Nagoya University"));
  }
});

test("certificate uses the English default competencies but honours a caller override", () => {
  const dflt = J(Pdf.buildCertificateDocDefinition({ name: "A", lang: "fr" }));
  assert.ok(dflt.includes("Information gathering & shared decision-making"));
  assert.ok(!/Décision médicale partagée/i.test(dflt));

  const override = J(Pdf.buildCertificateDocDefinition({
    name: "A", competencies: ["Breaking bad news (SPIKES)", "Shared decision-making"]
  }));
  assert.ok(override.includes("Breaking bad news (SPIKES)"));
  assert.ok(override.includes("Shared decision-making"));
});

test("certificate gates the verification id on a supplied certId (QR hidden 2026-06-16)", () => {
  const withId = J(Pdf.buildCertificateDocDefinition({ name: "A", certId: "CNM-AAAAA-BBBBB" }));
  assert.ok(!withId.includes('"qr"'), "the certificate QR is hidden");
  assert.ok(withId.includes("CNM-AAAAA-BBBBB"), "the verification id is printed");
  const noId = J(Pdf.buildCertificateDocDefinition({ name: "A" }));
  assert.ok(!noId.includes('"qr"'));
  assert.ok(!noId.includes("Verification ID"), "no id line when no id supplied");
});

test("_linkify turns DOIs and URLs into clickable runs and leaves plain text a string", () => {
  assert.equal(Pdf._linkify("no links here"), "no links here");

  // bare DOI with parentheses (the canonical Lancet low-back-pain DOI)
  const doi = Pdf._linkify("ref 10.1016/S0140-6736(18)30489-6.");
  const hit = doi.find((r) => r.link);
  assert.equal(hit.link, "https://doi.org/10.1016/S0140-6736(18)30489-6");
  assert.equal(hit.style, "link");
  // the trailing full stop is NOT part of the link
  assert.ok(doi.some((r) => r.text === "." && !r.link));

  // doi.org/… and www.… and full URLs
  assert.equal(Pdf._linkify("doi.org/10.1634/x")[0].link, "https://doi.org/10.1634/x");
  assert.equal(Pdf._linkify("www.nice.org.uk/ng59")[0].link, "https://www.nice.org.uk/ng59");
  assert.equal(Pdf._linkify("https://has-sante.fr/p")[0].link, "https://has-sante.fr/p");
});

test("booklet keeps the English defaults the e2e suite relies on", () => {
  const d = Pdf.buildBookletDocDefinition({ name: "Akari", sessionCode: "ABC-DEF",
    sections: [{ title: "Historical context", blocks: [{ type: "p", text: "x" }] }],
    team: { name: "Room 1", score: 10, wins: [], cohort: [{ label: "Room 1", score: 10, you: true }] } });
  const s = J(d);
  assert.ok(s.includes("Session study booklet"));
  assert.ok(s.includes("Contents"));
  assert.ok(s.includes("Your team"));
  assert.ok(s.includes("(your team)"));          // the marker on the team's own row
  assert.ok(!s.includes("←"), "the font has no arrow: it was drawn as a box");
  // exactly one pdfmake toc node
  assert.equal(d.content.filter((n) => n && n.toc).length, 1);
});

test("booklet has Objectives / SPIKES / Glossary / References pages in the TOC, in English for every lang", () => {
  const tocItems = (lang) => {
    const d = Pdf.buildBookletDocDefinition({ name: "A", sessionCode: "S", lang,
      sections: [{ title: "Guidelines", blocks: [{ type: "p", text: "y" }] }],
      team: { name: "R1", score: 1, wins: [], cohort: [] } });
    return d.content.filter((n) => n && n.tocItem === true).map((n) => n.text);
  };
  const en = tocItems("en");
  assert.ok(en.includes("Learning objectives"));
  assert.ok(en.includes("Glossary"));
  assert.ok(en.includes("References & further reading"));
  assert.ok(en.includes("Guidelines"));
  assert.ok(en.includes("Your team"));

  assert.deepStrictEqual(tocItems("fr"), en);
  assert.deepStrictEqual(tocItems("ja"), en);
  assert.deepStrictEqual(tocItems(undefined), en);
});

test("booklet references render DOIs/links as clickable runs", () => {
  const s = J(Pdf.buildBookletDocDefinition({ name: "A", sessionCode: "S",
    sections: [], team: {} }));
  assert.ok(s.includes("https://doi.org/10.1634/theoncologist.5-4-302"));
  assert.ok(s.includes('"style":"link"'));
});

test("booklet linkifies DOIs/URLs that appear in collected DOM section text", () => {
  const d = Pdf.buildBookletDocDefinition({ name: "A", sessionCode: "S",
    sections: [{ title: "Refs", blocks: [
      { type: "p", text: "See doi.org/10.1007/s40122-018-0097-6 for the review." },
      { type: "ul", items: ["guideline at https://www.nice.org.uk/guidance/ng59"] }
    ] }],
    team: {} });
  const s = J(d);
  assert.ok(s.includes('"link":"https://doi.org/10.1007/s40122-018-0097-6"'));
  assert.ok(s.includes('"link":"https://www.nice.org.uk/guidance/ng59"'));
});

test("booklet strips emoji from all surfaces (Roboto has no emoji glyphs)", () => {
  const s = J(Pdf.buildBookletDocDefinition({ name: "🙂 Akari", lang: "fr",
    sections: [{ title: "📋 Historical 🇫🇷", blocks: [
      { type: "p", text: "Truth ✅ changed 🎯." },
      { type: "table", header: true, rows: [["Country 🇯🇵", "Norm"], ["France", "autonomy ⭐"]] }
    ] }],
    team: { name: "Room 1 🏆", score: 1, wins: ["🎉 win"], cohort: [{ label: "Room 1 🇫🇷", score: 1, you: true }] } }));
  const emoji = /[\u{1F000}-\u{1FAFF}\u{1F1E6}-\u{1F1FF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}]/u;
  assert.ok(!emoji.test(s), "no emoji should survive in the booklet doc");
  assert.ok(s.includes("Historical"));
  assert.ok(s.includes("autonomy"));
});

/* ── Text the embedded font cannot draw ─────────────────────────────────────
 * pdfmake does not drop a character the font lacks, and does not leave a gap:
 * it draws the font's "missing glyph" box for it, one per character (measured
 * with the vendored pdfmake 0.2.20: glyph id 0, and nothing in the text layer).
 * A certificate for 田中 明里 came out as a row of boxes where the name is. */

/* What the four Roboto faces in vfs_fonts.js can draw, read from their cmap
   tables (format 4, the Windows BMP subtable). No font library: the table is
   forty lines to walk, and this way the test depends on the font file alone. */
function fontCodepoints() {
  const ctx = {};
  vm.runInNewContext(fs.readFileSync(path.join(P, "vfs_fonts.js"), "utf8") + ";this.vfs = vfs;", ctx);
  const faces = Object.keys(ctx.vfs).filter((k) => /\.ttf$/.test(k));
  assert.strictEqual(faces.length, 4, "expected the four Roboto faces, got " + faces.join(", "));
  const sets = faces.map((name) => {
    const b = Buffer.from(ctx.vfs[name], "base64");
    let cmap = -1;
    for (let i = 0, n = b.readUInt16BE(4); i < n; i++) {
      const o = 12 + i * 16;
      if (b.toString("latin1", o, o + 4) === "cmap") cmap = b.readUInt32BE(o + 8);
    }
    assert.ok(cmap > 0, name + " has no cmap table");
    let sub = -1;
    for (let i = 0, n = b.readUInt16BE(cmap + 2); i < n; i++) {
      const o = cmap + 4 + i * 8;
      const at = cmap + b.readUInt32BE(o + 4);
      if (b.readUInt16BE(o) === 3 && b.readUInt16BE(o + 2) === 1 && b.readUInt16BE(at) === 4) sub = at;
    }
    assert.ok(sub > 0, name + " has no format-4 Windows BMP cmap subtable");
    const segX2 = b.readUInt16BE(sub + 6);
    const end = sub + 14, start = end + segX2 + 2, delta = start + segX2, range = delta + segX2;
    const has = new Set();
    for (let s = 0; s < segX2 / 2; s++) {
      const e = b.readUInt16BE(end + s * 2), st = b.readUInt16BE(start + s * 2);
      const d = b.readInt16BE(delta + s * 2), ro = b.readUInt16BE(range + s * 2);
      for (let cp = st; cp <= e && cp < 0xFFFF; cp++) {
        let g;
        if (ro === 0) g = (cp + d) & 0xFFFF;
        else {
          const gi = b.readUInt16BE(range + s * 2 + ro + (cp - st) * 2);
          g = gi ? (gi + d) & 0xFFFF : 0;
        }
        if (g) has.add(cp);
      }
    }
    return has;
  });
  return (cp) => sets.every((s) => s.has(cp));
}

test("showable() keeps a character only if all four embedded faces can draw it", () => {
  const inFont = fontCodepoints();
  // The reader works: it finds what Roboto is known to have, and to lack.
  for (const ch of "Aaé×—ñŒЖω") assert.ok(inFont(ch.codePointAt(0)), "the font should have " + ch);
  for (const ch of "田あア한ع←✓") assert.ok(!inFont(ch.codePointAt(0)), "the font should lack " + ch);

  const kept = new RegExp("^[" + Pdf._GLYPHS + "]$", "u");
  const layout = new Set([0x09, 0x0A, 0x0D]);   // tab and line breaks: pdfmake lays these out, it does not draw them
  let keptCount = 0;
  for (let cp = 0; cp <= 0xFFFF; cp++) {
    if (cp >= 0xD800 && cp <= 0xDFFF) continue;   // surrogates are not characters
    if (!kept.test(String.fromCharCode(cp))) continue;
    keptCount++;
    if (layout.has(cp)) continue;
    assert.ok(inFont(cp), "showable() keeps U+" + cp.toString(16).toUpperCase().padStart(4, "0") +
      ", which a Roboto face in vfs_fonts.js has no glyph for: it would be drawn as a box");
  }
  // Not vacuous: the list really covers Latin, Greek and Cyrillic.
  assert.ok(keptCount > 800, "only " + keptCount + " characters are kept");
  // And nothing beyond the BMP is kept: the fonts' cmap stops there.
  for (const ch of ["😀", "𠮷", "𝒜"]) assert.ok(!kept.test(ch), ch + " is kept, but no face has it");
});

test("showable() replaces a run the font cannot draw with one note, and keeps the rest", () => {
  const N = Pdf.NO_GLYPH_NOTE;
  assert.match(N, /^\[[ -~]+\]$/, "the note itself is plain ASCII in brackets");
  // Latin with accents, Greek, Cyrillic, the punctuation the booklet uses: untouched.
  for (const s of ["Akari Tanaka", "Zoë Müller — naïve", "Дмитрий", "Ελένη", "5 × 10 mg · b.i.d.", "line 1\nline 2"]) {
    assert.strictEqual(Pdf.showable(s), s);
  }
  // A whole name in kanji: the note, not an empty line and not boxes.
  assert.strictEqual(Pdf.showable("田中 明里"), N);
  assert.strictEqual(Pdf.showable("محمد"), N);
  assert.strictEqual(Pdf.showable("김민준"), N);
  // Mixed text keeps every part the font has; a sentence gets ONE note.
  assert.strictEqual(Pdf.showable("Akari 田中"), "Akari " + N);
  assert.strictEqual(Pdf.showable("患者さんの痛みは慢性的です。 opioid は避ける"), N + " opioid " + N);
  assert.strictEqual(Pdf.showable("痛みは 慢性的 です"), N);
  // Full-width Latin and the ideographic space (a Japanese keyboard's default) are folded, not lost.
  assert.strictEqual(Pdf.showable("Ｔａｎａｋａ\u3000Ａｋａｒｉ"), "Tanaka Akari");
  assert.strictEqual(Pdf.showable("ＮＳＡＩＤ（１２３）"), "NSAID(123)");
  // A decomposed accent is composed to the character the font has.
  assert.strictEqual(Pdf.showable("e\u0301te\u0301"), "été");
  // Emoji are dropped without a note, as the booklet always did.
  assert.strictEqual(Pdf.showable("Akari 🙂"), "Akari ");
  assert.strictEqual(Pdf.showable(null), "");
  assert.strictEqual(Pdf.showable(42), "42");
});

/* Every string a docDefinition puts on a page, wherever it sits. */
function pageStrings(doc) {
  const out = [];
  (function walk(n, key) {
    if (typeof n === "string") { if (key === "text" || key === "ul" || key === "ol") out.push(n); return; }
    if (Array.isArray(n)) { n.forEach((x) => walk(x, key)); return; }
    if (n && typeof n === "object") {
      for (const k of Object.keys(n)) {
        if (k === "text" || k === "ul" || k === "ol") walk(n[k], k);
        else if (k === "stack" || k === "columns" || k === "content" || k === "table" || k === "body") walk(n[k], key);
      }
    }
  })(doc, null);
  return out;
}

test("a name in kanji gives a certificate that says so, with no character the font lacks", () => {
  const inFont = fontCodepoints();
  const N = Pdf.NO_GLYPH_NOTE;
  const drawable = (doc) => {
    const strings = pageStrings(doc);
    assert.ok(strings.length > 8, "the walker found the page's strings (" + strings.length + ")");
    for (const s of strings) {
      for (const ch of s) {
        const cp = ch.codePointAt(0);
        assert.ok(cp === 0x0A || cp === 0x09 || inFont(cp),
          "the PDF would draw a box for U+" + cp.toString(16) + " in " + JSON.stringify(s));
      }
    }
    return strings;
  };

  const kanjiDoc = Pdf.buildCertificateDocDefinition({ name: "田中 明里", sessionCode: "ABC-DEF", lang: "ja" });
  drawable(kanjiDoc);
  const nameLine = kanjiDoc.content.find((n) => n && n.style === "name");
  assert.strictEqual(nameLine.text, N, "the name line carries the note: not boxes, not an empty line");

  const mixed = drawable(Pdf.buildCertificateDocDefinition({ name: "Akari 田中" }));
  assert.ok(mixed.includes("Akari " + N), "the Latin part of the name is kept");

  const wide = drawable(Pdf.buildCertificateDocDefinition({ name: "Ｔａｎａｋａ\u3000Ａｋａｒｉ" }));
  assert.ok(wide.includes("Tanaka Akari"));
  assert.ok(!wide.some((s) => s.includes(N)), "a full-width Latin name needs no note");

  // The fixed English text itself is all drawable: a Latin name gives no note at all.
  const latin = drawable(Pdf.buildCertificateDocDefinition({ name: "Zoë Müller", certId: "CNM-AAAAA-BBBBB" }));
  assert.ok(latin.includes("Zoë Müller"));
  assert.ok(!latin.some((s) => s.includes(N)));
});

test("Japanese free text in the booklet becomes notes on every surface; the English booklet has none", () => {
  const inFont = fontCodepoints();
  const N = Pdf.NO_GLYPH_NOTE;
  const ja = Pdf.buildBookletDocDefinition({ name: "田中", sessionCode: "S", lang: "ja",
    sections: [{ title: "あなたの回答", blocks: [
      { type: "sub", text: "鑑別診断" },
      { type: "p", text: "患者さんの痛みは慢性的です。 opioid は避ける" },
      { type: "ul", items: ["痛み", "red flags: なし"] },
      { type: "table", header: true, rows: [["国", "Norm"], ["日本", "family first"]] }
    ] }],
    team: { name: "チーム1", score: 3, wins: ["よくできました"],
            cohort: [{ label: "チーム1", score: 3, you: true }, { label: "Room 2", score: 1 }] } });
  const strings = pageStrings(ja);
  for (const s of strings) {
    for (const ch of s) {
      const cp = ch.codePointAt(0);
      assert.ok(cp === 0x0A || cp === 0x09 || inFont(cp),
        "the booklet would draw a box for U+" + cp.toString(16) + " in " + JSON.stringify(s));
    }
  }
  const s = J(ja);
  assert.ok(s.includes(N + " opioid " + N), "a paragraph keeps its Latin words");
  assert.ok(s.includes("red flags: " + N), "a list item keeps its Latin words");
  assert.ok(s.includes("family first") && s.includes("Norm"), "table cells in Latin are untouched");
  assert.ok(s.includes("Prepared for " + N), "the cover names the gap");
  assert.ok(s.includes(N + "1  (your team)"), "the team's own row keeps its digit and its marker");
  assert.ok(s.includes("Room 2"));
  // The table of contents entry of a section titled in Japanese is the note too.
  assert.ok(ja.content.some((n) => n && n.tocItem === true && n.text === N));

  const en = Pdf.buildBookletDocDefinition({ name: "Akari", sessionCode: "S",
    sections: [{ title: "Guidelines", blocks: [{ type: "p", text: "x" }] }],
    team: { name: "Room 1", score: 3, wins: ["w"], cohort: [{ label: "Room 1", score: 3, you: true }] } });
  assert.ok(!J(en).includes(N), "the booklet's own English text needs no note: every character is in the font");
  for (const str of pageStrings(en)) {
    for (const ch of str) {
      const cp = ch.codePointAt(0);
      assert.ok(cp === 0x0A || inFont(cp), "the English booklet has U+" + cp.toString(16) + " in " + JSON.stringify(str));
    }
  }
});

test("the caller no longer passes a language: takehome.js builds both PDFs without one", () => {
  const src = fs.readFileSync(path.join(P, "takehome.js"), "utf8");
  for (const fn of ["downloadCertificatePdf", "downloadStudyBookletPdf"]) {
    const at = src.indexOf("function " + fn + "(");
    assert.ok(at > 0, fn + "() is in takehome.js");
    const body = src.slice(at, src.indexOf("\nfunction ", at + 10));
    assert.ok(/CanamedPdf\.(certificate|booklet)\(data(, statusLine)?\)/.test(body), fn + "() hands its data to the builder");
    assert.ok(!/\blang\s*:/.test(body), fn + "() passes a `lang` again; the PDFs are English for everyone");
    assert.ok(!/getLang\s*\(/.test(body), fn + "() reads the selected language again");
  }
});

/* ── One symbol is not a script ─────────────────────────────────────────────
 * The first version replaced EVERY run the font lacks by the long note, so one
 * arrow in an English sentence became "[text in a script this PDF cannot
 * show]": wrong (it is not a script) and worse than the box it replaced. The
 * note is for letters of another script. A symbol takes its plain form, an
 * invisible character goes, and any other symbol becomes a short mark. */

test("showable(): arrows, bullets and odd spaces in English text take a plain form, never the note", () => {
  const N = Pdf.NO_GLYPH_NOTE;
  const cases = [
    ["History → exam → plan", "History -> exam -> plan"],
    ["plan ← review", "plan <- review"],
    ["pain ⇒ analgesia", "pain => analgesia"],
    ["A ↔ B, C ⇔ D, E ⇐ F", "A <-> B, C <=> D, E <= F"],
    ["↑ CRP, ↓ Hb", "(up) CRP, (down) Hb"],
    ["x ➜ y ➔ z ⟶ w", "x -> y -> z -> w"],
    ["▶ Start here", "* Start here"],
    ["● one ■ two ▪ three ◆ four ○ five", "* one * two * three * four * five"],
    ["10\u202fmg, 5\u205fml", "10 mg, 5 ml"],           // narrow no-break space, medium mathematical space
    ["line one\u2028line two", "line one\nline two"]    // line separator
  ];
  for (const [input, expected] of cases) {
    const out = Pdf.showable(input);
    assert.strictEqual(out, expected, JSON.stringify(input));
    assert.ok(!out.includes(N), "the note in English text: " + JSON.stringify(out));
  }
});

test("showable(): invisible format characters are dropped, not drawn and not noted", () => {
  const N = Pdf.NO_GLYPH_NOTE, M = Pdf.NO_GLYPH_MARK;
  const cases = [
    ["\ufeffAkari Tanaka", "Akari Tanaka"],              // byte-order mark, as pasted from a file
    ["Akari\u200e Tanaka\u200f", "Akari Tanaka"],        // LRM / RLM
    ["Aka\u200dri\u200c", "Akari"],                      // zero-width joiner / non-joiner
    ["co\u00adoperate", "cooperate"],                    // soft hyphen
    ["\u202aAkari\u202c", "Akari"],                      // bidi embedding
    ["1\ufe0f\u20e3 first, 2\u20e3 second", "1 first, 2 second"],   // keycap digits
    ["A\ufe0f", "A"],                                    // a variation selector left behind
    ["word\u2060joined", "wordjoined"]                   // word joiner
  ];
  for (const [input, expected] of cases) {
    const out = Pdf.showable(input);
    assert.strictEqual(out, expected, JSON.stringify(input));
    assert.ok(!out.includes(N) && !out.includes(M));
  }
});

test("showable(): another symbol gets a short mark; only letters or digits of another script get the note", () => {
  const N = Pdf.NO_GLYPH_NOTE, M = Pdf.NO_GLYPH_MARK;
  assert.strictEqual(M, "[?]");
  // Symbols with no plain form here: marked, briefly.
  assert.strictEqual(Pdf.showable("a ∴ b"), "a " + M + " b");
  assert.strictEqual(Pdf.showable("⅓ of the dose"), M + " of the dose");
  assert.strictEqual(Pdf.showable("step ① then ②"), "step " + M + " then " + M);
  assert.strictEqual(Pdf.showable("OK。"), "OK" + M);
  // Letters of a script the font lacks: the note, once per run.
  for (const s of ["田中", "たなか", "タナカ", "김민준", "محمد", "שלום", "สวัสดี", "नमस्ते", "𠮷野"]) {
    assert.strictEqual(Pdf.showable(s), N, s);
  }
  // Digits of another script are text too (an Arabic-locale date).
  assert.strictEqual(Pdf.showable("٣ ديسمبر ٢٠٢٦"), N);
  assert.strictEqual(Pdf.showable("٢٠٢٦"), N);
  // A symbol between two such runs keeps its plain form.
  assert.strictEqual(Pdf.showable("患者 → 医師"), N + " -> " + N);
  // Emoji are dropped; an emoji beside an unknown symbol leaves the mark only.
  assert.strictEqual(Pdf.showable("done 🎉"), "done ");
  assert.strictEqual(Pdf.showable("done 🎉 ∴"), "done " + M);
});

test("showable(): everything it puts in place of a character is itself in the font", () => {
  const inFont = fontCodepoints();
  const outputs = Object.keys(Pdf._PLAIN).map((k) => Pdf._PLAIN[k]).concat([Pdf.NO_GLYPH_NOTE, Pdf.NO_GLYPH_MARK]);
  assert.ok(Object.keys(Pdf._PLAIN).length >= 20);
  for (const out of outputs) {
    for (const ch of out) {
      const cp = ch.codePointAt(0);
      assert.ok(cp === 0x0A || inFont(cp), "a replacement uses U+" + cp.toString(16) + ", which the font lacks");
    }
  }
  // And each symbol in the table is one the font really lacks (or the entry is dead weight).
  for (const k of Object.keys(Pdf._PLAIN)) {
    assert.ok(!inFont(k.codePointAt(0)), "U+" + k.codePointAt(0).toString(16) + " is in the font: it needs no plain form");
  }
  // An arrow in a booklet heading or cell survives the emoji pass as "->".
  const s = J(Pdf.buildBookletDocDefinition({ name: "A", sessionCode: "S",
    sections: [{ title: "Assess ➜ decide", blocks: [
      { type: "p", text: "History → exam ⇒ plan" },
      { type: "ul", items: ["▶ first", "↑ CRP"] },
      { type: "table", header: true, rows: [["Step → next", "Norm"], ["a ← b", "c"]] }] }],
    team: {} }));
  for (const kept of ["Assess -> decide", "History -> exam => plan", "* first", "(up) CRP", "Step -> next", "a <- b"]) {
    assert.ok(s.includes(kept), "the booklet lost " + JSON.stringify(kept));
  }
  assert.ok(!s.includes(Pdf.NO_GLYPH_NOTE), "an English booklet with arrows must not carry the note");
});

/* ── The date ───────────────────────────────────────────────────────────────
 * It was formatted by the caller with toLocaleDateString() and no locale: the
 * device's. On a device set to Arabic or Persian that is "٣\u200f/١٢\u200f/٢٠٢٦", digits
 * the font lacks, and after the change above the whole date would have become
 * the note. The builder now prints the time it is given, in English. */

test("pdfDate(): English month, Latin digits, whatever the device's locale", () => {
  const noon = Date.UTC(2026, 11, 3, 12);
  assert.match(Pdf.pdfDate(noon), /^[34] December 2026$/);      // the 3rd, or the 4th east of UTC+12
  assert.match(Pdf.pdfDate(Date.UTC(2027, 0, 15, 12)), /^1[56] January 2027$/);
  // No time, or a value that is not one: today, never "Invalid Date".
  for (const v of [undefined, null, NaN, "garbage"]) {
    assert.match(Pdf.pdfDate(v), /^\d{1,2} [A-Z][a-z]+ \d{4}$/, String(v));
  }
  // It asks for English and Latin digits by name, and never for the default locale.
  const asked = [];
  const real = Date.prototype.toLocaleDateString;
  Date.prototype.toLocaleDateString = function (locale, options) { asked.push([locale, options]); return real.call(this, locale, options); };
  try { Pdf.pdfDate(noon); Pdf.pdfDate(); }
  finally { Date.prototype.toLocaleDateString = real; }
  assert.ok(asked.length >= 2);
  for (const [locale, options] of asked) {
    assert.strictEqual(locale, "en-GB");
    assert.strictEqual(options && options.numberingSystem, "latn");
    assert.strictEqual(options.month, "long");
  }
  // Every character of it is in the font, so showable() leaves it alone.
  assert.strictEqual(Pdf.showable(Pdf.pdfDate(noon)), Pdf.pdfDate(noon));

  /* What it replaces. Not vacuous: where this Node has the locale data, the
     same instant in an Arabic locale IS digits the font lacks. */
  const arabic = new Date(noon).toLocaleDateString("ar-EG");
  if (/[٠-٩]/.test(arabic)) {
    assert.ok(Pdf.showable(arabic).includes(Pdf.NO_GLYPH_NOTE), "premise: " + arabic + " cannot be drawn");
  }
});

test("both PDFs print the time they are given in English; a dateStr still wins; takehome.js hands over a time", () => {
  const noon = Date.UTC(2026, 11, 3, 12);
  const cert = J(Pdf.buildCertificateDocDefinition({ name: "A", date: noon }));
  assert.match(cert, /on [34] December 2026, taking part/);
  assert.match(cert, /"Issued [34] December 2026"/);
  const booklet = J(Pdf.buildBookletDocDefinition({ name: "A", sessionCode: "S", date: noon, sections: [], team: {} }));
  assert.match(booklet, /[34] December 2026"/);
  // No date at all: today, in the same form (never the device's numeric form).
  const year = String(new Date().getFullYear());
  assert.match(J(Pdf.buildCertificateDocDefinition({ name: "A" })), new RegExp("\"Issued \\d{1,2} [A-Z][a-z]+ " + year + "\""));
  // A caller that formats its own string is still obeyed (the e2e suite does).
  assert.ok(J(Pdf.buildCertificateDocDefinition({ name: "A", date: noon, dateStr: "2026-05-27" })).includes("Issued 2026-05-27"));

  const src = fs.readFileSync(path.join(P, "takehome.js"), "utf8");
  assert.strictEqual((src.match(/\bdate: serverNow\(\),/g) || []).length, 2, "the certificate and the booklet each hand over the server's time");
  assert.ok(!/toLocaleDateString\(\s*\)/.test(src), "takehome.js formats a date in the device's locale again");
  assert.ok(!/toLocaleDateString\(\s*\)/.test(fs.readFileSync(path.join(P, "student-pdf.js"), "utf8")),
    "student-pdf.js formats a date in the device's locale again");
});
