/* tests/student-pdf-japanese.test.js
 *
 * Certificates and study booklets print Japanese (names, answers) with a
 * second font that is fetched only when the text needs it.
 *
 * Why: the PDFs embed Roboto (vfs_fonts.js), which has no kanji or kana.
 * Until this change a participant who typed their name in kanji got
 * "[text in a script this PDF cannot show]" where the name should be, and
 * half of the participants are at Nagoya University.
 *
 * The font: Zen Kaku Gothic New Regular, SIL OFL 1.1, from
 * googlefonts/zen-kakugothic at 2705757e (fonts/ttf; the same git blob,
 * 9940304c, is what google/fonts ships). 2 360 248 bytes. Chosen on
 * 2026-12-04 among the freely licensed Japanese sans fonts on Google Fonts
 * by measuring each file's cmap against JIS X 0208 (decoded from EUC-JP):
 *
 *   font (Regular, static TTF)   bytes      JIS L1 / L2 kanji   licence
 *   Murecho (variable)           1 430 664  missing 797 / 3246  OFL
 *   M PLUS 1p                    1 758 688  complete / missing 1319
 *   Sawarabi Gothic              1 902 848  complete / missing 1940
 *   Kosugi                       2 288 848  complete / complete Apache-2.0
 *   Zen Kaku Gothic New          2 360 248  complete / complete OFL
 *   IBM Plex Sans JP             2 396 484  complete / complete OFL (RFN)
 *   BIZ UDPGothic                4 669 688  complete / complete OFL
 *   Noto Sans JP (variable)      9 589 900  complete / complete OFL
 *
 * Kosugi is 71 KB (3 %) smaller on disk, but it is Apache-2.0 rather than
 * the OFL, lacks the hiragana ゔ and the katakana ヷヸヹヺ, and gzips 25 KB
 * LARGER (1 460 145 vs 1 435 528 bytes at -9). Zen Kaku Gothic New was taken.
 * It is a static TrueType (glyf) font, which pdfkit subsets at embed time:
 * a certificate with a kanji name stays a few tens of KB.
 *
 * Only the Regular face is shipped: bold text in Japanese (the certificate's
 * name line) is drawn at regular weight. A Bold face would double the
 * download.
 *
 * Not WOFF2: the coverage check below reads the font's cmap at run time,
 * which a brotli-compressed WOFF2 would not allow without a decoder.
 *
 * Loading: never on the splash, never precached by the service worker (sw.js
 * lists no such file); fetched by student-pdf.js (itself a lazy chunk) on
 * the first certificate or booklet whose text has a character Roboto lacks
 * and the Japanese font may have. The service worker's network-first rule
 * keeps a copy for offline use. If the fetch fails, or the transfer stalls
 * (no data for 15 s), the PDF is made as before, with the note. A slow
 * transfer that keeps moving is never cut off.
 *
 * certificate() and booklet() resolve once pdfmake has handed the file to the
 * browser (its download callback), and reject when even the note version
 * cannot be laid out, so takehome.js keeps its button disabled until then and
 * shows its toast on failure.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const P = path.join(ROOT, "docs", "Third_session", "PBL_platform");
const FONT_PATH = path.join(P, "fonts", "ZenKakuGothicNew-Regular.ttf");
const FONT = fs.readFileSync(FONT_PATH);
const MODULE = path.join(P, "student-pdf.js");

/* A fresh copy of the module: loadJapaneseFont() remembers a success. */
function fresh() {
  delete require.cache[require.resolve(MODULE)];
  return require(MODULE);
}
const Pdf = fresh();
const N = Pdf.NO_GLYPH_NOTE;
const coverage = Pdf.fontCoverage(new Uint8Array(FONT));
const JP = { has: coverage };

/* An independent reading of the font's cmap (format 4, Windows BMP), as in
   student-pdf-i18n.test.js, so fontCoverage() is not checked against itself. */
function cmapFormat4(b) {
  let cmap = -1;
  for (let i = 0, n = b.readUInt16BE(4); i < n; i++) {
    const o = 12 + i * 16;
    if (b.toString("latin1", o, o + 4) === "cmap") cmap = b.readUInt32BE(o + 8);
  }
  let sub = -1;
  for (let i = 0, n = b.readUInt16BE(cmap + 2); i < n; i++) {
    const o = cmap + 4 + i * 8, at = cmap + b.readUInt32BE(o + 4);
    if (b.readUInt16BE(o) === 3 && b.readUInt16BE(o + 2) === 1 && b.readUInt16BE(at) === 4) sub = at;
  }
  const segX2 = b.readUInt16BE(sub + 6), end = sub + 14, start = end + segX2 + 2, delta = start + segX2, range = delta + segX2;
  const has = new Set();
  for (let s = 0; s < segX2 / 2; s++) {
    const e = b.readUInt16BE(end + s * 2), st = b.readUInt16BE(start + s * 2);
    const d = b.readInt16BE(delta + s * 2), ro = b.readUInt16BE(range + s * 2);
    for (let cp = st; cp <= e && cp < 0xFFFF; cp++) {
      let g;
      if (ro === 0) g = (cp + d) & 0xFFFF;
      else { const gi = b.readUInt16BE(range + s * 2 + ro + (cp - st) * 2); g = gi ? (gi + d) & 0xFFFF : 0; }
      if (g) has.add(cp);
    }
  }
  return has;
}

/* JIS X 0208 rows, decoded from EUC-JP (Node ships the decoder). */
function jisRows(from, to) {
  const dec = new TextDecoder("euc-jp"), out = [];
  for (let r = from; r <= to; r++) {
    for (let c = 0xA1; c <= 0xFE; c++) {
      const s = dec.decode(Buffer.from([0xA0 + r, c]));
      if (s.length === 1 && s !== "�") out.push(s.codePointAt(0));
    }
  }
  return out;
}

test("the font covers JIS X 0208 level 1 and level 2 kanji, and every JIS kana", () => {
  const level1 = jisRows(16, 47), level2 = jisRows(48, 84), kana = jisRows(4, 5);
  assert.strictEqual(level1.length, 2965);
  assert.strictEqual(level2.length, 3390);
  assert.ok(kana.length > 160);
  for (const [label, set] of [["level 1", level1], ["level 2", level2], ["kana", kana]]) {
    const missing = set.filter((cp) => !coverage(cp));
    assert.deepStrictEqual(missing.map((cp) => String.fromCodePoint(cp)), [], "JIS " + label + " characters the font lacks");
  }
  // Half-width katakana, and the iteration mark of 佐々木.
  for (let cp = 0xFF66; cp <= 0xFF9D; cp++) assert.ok(coverage(cp), "U+" + cp.toString(16));
  assert.ok(coverage(0x3005));
});

test("fontCoverage() reads the same cmap as an independent reader, and refuses what is not a font", () => {
  const ref = cmapFormat4(FONT);
  assert.ok(ref.size > 7000, "reference reader found " + ref.size);
  for (let cp = 0; cp < 0xFFFF; cp++) {
    if (coverage(cp) !== ref.has(cp)) assert.fail("U+" + cp.toString(16) + ": fontCoverage says " + coverage(cp));
  }
  // An error page served in place of the font is not taken for one.
  for (const bad of ["<!DOCTYPE html><html>offline</html>", "", "\u0000\u0001\u0000\u0000"]) {
    assert.throws(() => Pdf.fontCoverage(new Uint8Array(Buffer.from(bad + "\u0000".repeat(16)))));
  }
});

/* ── Which text needs the font ────────────────────────────────────────── */

test("wantsJapaneseFont(): kanji, kana and Japanese punctuation do; Latin, Hangul, emoji and full-width Latin do not", () => {
  const want = (name) => Pdf.wantsJapaneseFont({ name });
  for (const s of ["田中 明里", "たなか", "タナカ", "ﾀﾅｶ", "Akari 田中", "佐々木", "「はい」", "张伟"]) {
    assert.strictEqual(want(s), true, s);
  }
  for (const s of ["Akari Tanaka", "Zoë Müller", "Дмитрий", "김민준", "محمد", "Akari 🙂", "Ｔａｎａｋａ　Ａｋａｒｉ",
    "History → exam", "", null, undefined, 42]) {
    assert.strictEqual(want(s), false, String(s));
  }
  // Anywhere in the booklet's data: a heading, a list, a table cell, the team.
  const base = { name: "Akari", sessionCode: "S", sections: [], team: {} };
  assert.strictEqual(Pdf.wantsJapaneseFont(base), false);
  assert.strictEqual(Pdf.wantsJapaneseFont(Object.assign({}, base, {
    sections: [{ title: "x", blocks: [{ type: "table", rows: [["a", "日本"]] }] }] })), true);
  assert.strictEqual(Pdf.wantsJapaneseFont(Object.assign({}, base, { team: { wins: ["よくできました"] } })), true);
  assert.strictEqual(Pdf.wantsJapaneseFont(Object.assign({}, base, { team: { cohort: [{ label: "チーム1" }] } })), true);
});

test("showable() with the font: Japanese comes back as runs in it, Latin stays a string in Roboto", () => {
  const F = Pdf.JP_FONT;
  assert.strictEqual(F, "ZenKakuGothicNew");
  assert.deepStrictEqual(Pdf.showable("田中 明里", JP), [{ text: "田中 明里", font: F }]);
  assert.deepStrictEqual(Pdf.showable("Akari 田中", JP), ["Akari ", { text: "田中", font: F }]);
  assert.deepStrictEqual(Pdf.showable("患者 → 医師", JP), [{ text: "患者", font: F }, " -> ", { text: "医師", font: F }]);
  assert.deepStrictEqual(Pdf.showable("チーム1  (your team)", JP), [{ text: "チーム", font: F }, "1  (your team)"]);
  // Full-width Latin is still folded, and needs no font.
  assert.strictEqual(Pdf.showable("Ｔａｎａｋａ　Ａｋａｒｉ", JP), "Tanaka Akari");
  // Text with nothing Japanese is the same string as without the font.
  for (const s of ["Akari Tanaka", "done 🎉", "History → exam", "Zoë", "5 × 10 mg"]) {
    assert.strictEqual(Pdf.showable(s, JP), Pdf.showable(s), s);
  }
  // Once the font is loaded (only for a document with Japanese in it), a
  // symbol Roboto lacks but the font has is drawn rather than marked.
  assert.deepStrictEqual(Pdf.showable("a ∴ b", JP), ["a ", { text: "∴", font: F }, " b"]);
  assert.strictEqual(Pdf.showable("a ∴ b"), "a [?] b");
});

test("showable() with the font: the note stays, and only, for what neither font has", () => {
  const F = Pdf.JP_FONT;
  assert.strictEqual(Pdf.showable("김민준", JP), N);
  assert.strictEqual(Pdf.showable("محمد", JP), N);
  assert.deepStrictEqual(Pdf.showable("田中 김민준", JP), [{ text: "田中 ", font: F }, N]);
  // 𠮷 (outside the BMP) is not in this font: the note, the rest drawn.
  assert.ok(!coverage(0x20BB7));
  assert.deepStrictEqual(Pdf.showable("𠮷野", JP), [N, { text: "野", font: F }]);
  // An emoji in Japanese text is dropped, as everywhere else.
  assert.deepStrictEqual(Pdf.showable("田中🙂", JP), [{ text: "田中", font: F }]);
  // Without the font (not loaded, or offline): exactly the old behaviour.
  assert.strictEqual(Pdf.showable("田中 明里"), N);
  assert.strictEqual(Pdf.showable("Akari 田中"), "Akari " + N);
});

/* Every run a docDefinition puts on a page, with its font. */
function runs(doc) {
  const out = [];
  (function walk(n, font, key) {
    if (typeof n === "string") { if (key) out.push({ text: n, font }); return; }
    if (Array.isArray(n)) { n.forEach((x) => walk(x, font, key)); return; }
    if (n && typeof n === "object") {
      const f = n.font || font;
      for (const k of Object.keys(n)) {
        if (k === "text" || k === "ul" || k === "ol") walk(n[k], f, true);
        else if (["stack", "columns", "content", "table", "body"].includes(k)) walk(n[k], f, key);
      }
    }
  })(doc.content, "Roboto", false);
  return out;
}
const robotoHas = new RegExp("^[" + Pdf._GLYPHS + "]$", "u");

/* Every character is drawn by a font that has it. */
function assertDrawable(doc) {
  const all = runs(doc);
  assert.ok(all.length > 8);
  for (const r of all) {
    for (const ch of r.text) {
      const cp = ch.codePointAt(0);
      const ok = r.font === Pdf.JP_FONT ? (coverage(cp) || /\s/.test(ch)) : (robotoHas.test(ch));
      assert.ok(ok, "U+" + cp.toString(16) + " in " + JSON.stringify(r.text) + " drawn with " + r.font + ", which lacks it");
    }
  }
  return all;
}

test("the certificate prints a kanji name in the Japanese font, with no note", () => {
  const doc = Pdf.buildCertificateDocDefinition({ name: "田中 明里", sessionCode: "ABC-DEF" }, JP);
  const all = assertDrawable(doc);
  const nameLine = doc.content.find((n) => n && n.style === "name");
  assert.deepStrictEqual(nameLine.text, [{ text: "田中 明里", font: Pdf.JP_FONT }]);
  assert.ok(!all.some((r) => r.text.includes(N)), "no note");
  // A Latin certificate built with the font loaded is the same document.
  const latin = { name: "Zoë Müller", certId: "CNM-AAAAA-BBBBB", dateStr: "2026-12-04" };
  assert.strictEqual(JSON.stringify(Pdf.buildCertificateDocDefinition(latin, JP)),
    JSON.stringify(Pdf.buildCertificateDocDefinition(latin)));
});

test("the booklet prints Japanese on every surface with the font, the TOC included", () => {
  const doc = Pdf.buildBookletDocDefinition({ name: "田中", sessionCode: "S",
    sections: [{ title: "あなたの回答", blocks: [
      { type: "sub", text: "鑑別診断" },
      { type: "p", text: "患者さんの痛みは慢性的です。 see doi.org/10.1007/s40122-018-0097-6" },
      { type: "ul", items: ["痛み", "red flags: なし"] },
      { type: "table", header: true, rows: [["国", "Norm"], ["日本", "family first"]] }] }],
    team: { name: "チーム1", score: 3, wins: ["よくできました"], cohort: [{ label: "チーム1", score: 3, you: true }] } }, JP);
  const all = assertDrawable(doc);
  const text = all.map((r) => r.text).join("|");
  for (const s of ["あなたの回答", "鑑別診断", "痛み", "なし", "日本", "よくできました", "チーム", "family first"]) {
    assert.ok(text.includes(s), s);
  }
  assert.ok(!text.includes(N), "no note");
  const toc = doc.content.find((n) => n && n.tocItem === true && Array.isArray(n.text));
  assert.deepStrictEqual(toc.text, [{ text: "あなたの回答", font: Pdf.JP_FONT }]);
  // The DOI is still a clickable run.
  assert.ok(JSON.stringify(doc).includes('"link":"https://doi.org/10.1007/s40122-018-0097-6"'));
});

/* Review of #505: a space joined the piece before it and was lost when that
   piece became the note, so "김 田中" printed the note glued to 田中. */
test("showable() keeps the space after a note before a Japanese run", () => {
  assert.deepStrictEqual(Pdf.showable("김 田中", JP), [N + " ", { text: "田中", font: Pdf.JP_FONT }]);
  assert.deepStrictEqual(Pdf.showable("Akari 김 田中", JP), ["Akari " + N + " ", { text: "田中", font: Pdf.JP_FONT }]);
  // An emoji that leaves nothing leaves no stray space either.
  assert.deepStrictEqual(Pdf.showable("done 🎉 田中", JP), ["done ", { text: "田中", font: Pdf.JP_FONT }]);
  // Without the font, unchanged: one note for the whole run.
  assert.strictEqual(Pdf.showable("김 田中"), N);
});

/* Review of #505 suspected that pdfmake 0.2.20, flattening a run whose text
   is an array, drops the run's link and style. Measured, it does not: the
   rendered PDF had the same 11 /URI annotations for this link before and
   after the change. Each piece now carries the link and style anyway, so
   the document definition is explicit and does not rely on how pdfmake
   flattens nested runs. This test pins that shape; it is not a regression
   guard for a visible defect. */
test("a link with Japanese in it keeps its target and style on every piece", () => {
  const url = "https://ja.wikipedia.org/wiki/慢性疼痛";
  const doc = Pdf.buildBookletDocDefinition({ name: "A", sessionCode: "S",
    sections: [{ title: "Refs", blocks: [{ type: "p", text: "see " + url }] }], team: {} }, JP);
  const para = doc.content.find((n) => n && n.style === "para" && Array.isArray(n.text) &&
    n.text.some((r) => r && r.link === url));
  assert.ok(para, "the paragraph has a link run");
  assert.ok(para.text.every((r) => typeof r === "string" || !Array.isArray(r.text)), "no nested text arrays left for pdfmake to flatten");
  const jpRuns = para.text.filter((r) => r && r.font === Pdf.JP_FONT);
  assert.ok(jpRuns.length >= 1);
  for (const r of jpRuns) {
    assert.strictEqual(r.link, url, "the Japanese piece of the link keeps its target");
    assert.strictEqual(r.style, "link", "and its underline style");
  }
  const latin = para.text.find((r) => r && r.link === url && !r.font);
  assert.ok(latin && latin.style === "link" && /^https:\/\/ja\.wikipedia\.org\/wiki\/$/.test(latin.text));
  // Without the font the link run stays one run with its href, as before.
  const plain = Pdf.buildBookletDocDefinition({ name: "A", sessionCode: "S",
    sections: [{ title: "Refs", blocks: [{ type: "p", text: "see " + url }] }], team: {} });
  const run = plain.content.find((n) => n && n.style === "para" && Array.isArray(n.text)).text.find((r) => r.link === url);
  assert.strictEqual(run.text, "https://ja.wikipedia.org/wiki/" + N);
});

/* Review of #505: a 20 000-node cap first answered no past it (Japanese
   beyond it got the note), then yes (large Latin data fetched the font for
   nothing). There is no cap now: every string is scanned, and an object met
   twice is skipped, which is what the cap was guarding against. */
test("wantsJapaneseFont() is exact on large data, both ways, and ends on a cycle", () => {
  const latin = Array.from({ length: 20001 }, (_, i) => "item " + i);
  assert.strictEqual(Pdf.wantsJapaneseFont({ name: "A", team: { wins: latin.concat(["田中"]) } }), true);
  assert.strictEqual(Pdf.wantsJapaneseFont({ name: "A", team: { wins: latin } }), false);
  const loop = { name: "A", team: {} };
  loop.team.back = loop;
  assert.strictEqual(Pdf.wantsJapaneseFont(loop), false);
  loop.team.wins = ["田中"];
  assert.strictEqual(Pdf.wantsJapaneseFont(loop), true);
  // Review of #505, round 4: a "no WeakSet" fallback left the walk with no
  // cycle guard at all. WeakSet is required now (every target browser has
  // it, as it has Set, which fontCoverage needs); no fallback branch remains.
  const src = fs.readFileSync(MODULE, "utf8");
  const fn = src.slice(src.indexOf("function wantsJapaneseFont("), src.indexOf("function fontCoverage("));
  assert.ok(fn.includes("var seen = new WeakSet();"));
  assert.ok(!/typeof WeakSet/.test(fn) && !/if \(seen\)/.test(fn), "no branch for a missing WeakSet");
});

/* ── The download: fetch only when needed, never fail the PDF ─────────── */

/* A stand-in for pdfmake 0.2.20's Document, shaped like the real one:
     getStream()           -> _createDoc(options) with no callback: lays the
                              document out and returns the stream, throwing
                              on an error;
     download(name, cb)    -> getBlob -> getBuffer -> _createDoc(options, fn)
                              -> fn(stream) -> saveAs(blob, name); cb() after.
   Every layout is counted in `layouts`, and what reached the save in
   `calls`. The callback comes LATER, as pdfmake's does; with `hold`, only
   when the test calls release(). `noCreateDoc` removes _createDoc, as a
   future pdfmake might. */
function fakePdfMake(opts) {
  const o = opts || {};
  const calls = [], streamed = [], layouts = [], held = [];
  return {
    calls, streamed, layouts,
    vfs: { "Roboto-Regular.ttf": "AAAA" },
    release() { held.splice(0).forEach((cb) => cb()); },
    createPdf(doc, tableLayouts, fonts, vfs) {
      const call = { doc, fonts, vfs, args: arguments.length };
      const layOut = () => {
        if (o.layoutError) throw new Error("layout failed");
        const stream = { laidOut: call };
        layouts.push(call);
        return stream;
      };
      const d = {
        _createDoc(options, done) {
          const stream = layOut();
          if (typeof done !== "function") return stream;
          return Promise.resolve().then(() => done(stream));
        },
        getStream() { const s = this._createDoc ? this._createDoc({}) : layOut(); streamed.push(call); return s; },
        download(name, cb) {
          const save = (stream) => {
            call.name = name; call.saved = stream; calls.push(call);
            if (o.hold) held.push(cb); else setImmediate(cb);
          };
          if (this._createDoc) this._createDoc({}, save); else save(layOut());
        }
      };
      if (o.noCreateDoc) delete d._createDoc;
      return d;
    }
  };
}
function withGlobals(pm, fetchImpl, fn) {
  const had = { window: global.window, fetch: global.fetch, warn: console.warn };
  global.window = { pdfMake: pm };
  global.fetch = fetchImpl;
  const warnings = [];
  console.warn = (...a) => warnings.push(a.join(" "));
  return Promise.resolve().then(() => fn(warnings)).finally(() => {
    global.window = had.window; global.fetch = had.fetch; console.warn = had.warn;
  });
}
const fontResponse = () => ({ ok: true, status: 200, arrayBuffer: async () => FONT.buffer.slice(FONT.byteOffset, FONT.byteOffset + FONT.length) });

test("a Latin name downloads nothing extra; a kanji name fetches the font once and embeds it", async () => {
  const Mod = fresh(), pm = fakePdfMake(), fetched = [];
  await withGlobals(pm, async (url) => { fetched.push(url); return fontResponse(); }, async () => {
    assert.strictEqual(await Mod.certificate({ name: "Akari Tanaka" }), true);
    assert.deepStrictEqual(fetched, [], "no fetch for a Latin name");
    assert.strictEqual(pm.calls[0].args, 1, "pdfmake gets the document alone, as before");

    assert.strictEqual(await Mod.certificate({ name: "田中 明里" }), true);
    assert.deepStrictEqual(fetched, ["/fonts/ZenKakuGothicNew-Regular.ttf"]);
    const c = pm.calls[1];
    assert.ok(c.fonts.Roboto && c.fonts.ZenKakuGothicNew, "both fonts registered");
    assert.strictEqual(c.fonts.ZenKakuGothicNew.normal, "ZenKakuGothicNew-Regular.ttf");
    assert.strictEqual(c.vfs["ZenKakuGothicNew-Regular.ttf"].length, FONT.length);
    assert.strictEqual(c.vfs["Roboto-Regular.ttf"], "AAAA", "Roboto still in the vfs");
    assert.ok(!("ZenKakuGothicNew-Regular.ttf" in pm.vfs), "pdfmake's own vfs is left alone");
    assert.ok(JSON.stringify(c.doc).includes('"font":"ZenKakuGothicNew"'));
    assert.ok(!JSON.stringify(c.doc).includes(N));
    assert.strictEqual(c.name, "CaNaMED_certificate.pdf");

    await Mod.booklet({ name: "田中", sections: [], team: {} });
    assert.strictEqual(fetched.length, 1, "the font is fetched once per page");
    assert.strictEqual(pm.calls[2].name, "CaNaMED_study-booklet.pdf");
    // Every document was laid out once, by getStream(), and that stream is what was saved.
    assert.strictEqual(pm.streamed.length, 3);
    assert.strictEqual(pm.layouts.length, 3, "one layout per PDF");
    for (const c2 of pm.calls) assert.strictEqual(c2.saved.laidOut, c2, "download() saved the stream getStream() made");
    assert.ok(JSON.stringify(pm.streamed[1].doc).includes('"font":"ZenKakuGothicNew"'));
  });
});

/* Review of #505, round 2: fix 3 first laid every PDF out twice (getStream()
   to catch a layout error, then download(), which lays it out again), a cost
   every participant paid. download() goes getBlob -> getBuffer ->
   _createDoc(options, callback) -> _flushDoc -> file-saver's saveAs; the
   saveAs is internal to pdfmake's bundle and cannot be called from outside.
   So the instance's _createDoc is replaced by one that hands back the stream
   getStream() already made: one layout, and the file is saved by pdfmake's
   own path, unchanged (including file-saver's Safari handling). */
test("a Latin-name certificate is laid out exactly once, and saved from that layout", async () => {
  const Mod = fresh(), pm = fakePdfMake();
  await withGlobals(pm, async () => { throw new Error("no fetch expected"); }, async () => {
    assert.strictEqual(await Mod.certificate({ name: "Akari Tanaka" }), true);
    assert.strictEqual(pm.layouts.length, 1, "exactly one layout");
    assert.strictEqual(pm.calls.length, 1);
    assert.strictEqual(pm.calls[0].saved.laidOut, pm.calls[0]);
  });
});

test("if pdfmake has no _createDoc to hand the stream to, the PDF is still made (laid out twice)", async () => {
  const Mod = fresh(), pm = fakePdfMake({ noCreateDoc: true });
  await withGlobals(pm, async () => fontResponse(), async () => {
    assert.strictEqual(await Mod.certificate({ name: "Akari Tanaka" }), true);
    assert.strictEqual(pm.calls.length, 1);
    assert.strictEqual(pm.layouts.length, 2);
  });
});

test("the vendored pdfmake still has the internals _save() relies on", () => {
  const src = fs.readFileSync(path.join(P, "pdfmake.min.js"), "latin1");
  // download -> getBlob -> getBuffer -> this._createDoc(options, callback) -> _flushDoc
  assert.ok(src.includes('Document.prototype.download=function(r,o,u){k(r)&&(I(o)||(u=o),o=r,r=null),r=r||"file.pdf",this.getBlob((function(u){B(u,r),k(o)&&o()}),u)}'));
  assert.ok(src.includes("Document.prototype.getBuffer=function(r,o){if(!r)throw\"getBuffer is an async method and needs a callback argument\";var u=this;this._createDoc(o,(function(o){u._flushDoc(o,(function(o){r(o)}))}))}"));
  assert.ok(src.includes("Document.prototype.getStream=function(r,o){if(!k(o))return this._createDoc(r);"));
  assert.ok(src.includes("B=u(15548).saveAs"), "download saves with file-saver's saveAs");
});

test("pdfmake's vfs is found where vfs_fonts.js leaves it (its global), or the note version is made", async () => {
  for (const [label, where, expectFont] of [["global vfs", "window", true], ["no vfs at all", "none", false]]) {
    const Mod = fresh(), pm = fakePdfMake();
    delete pm.vfs;
    await withGlobals(pm, async () => fontResponse(), async () => {
      if (where === "window") global.window.vfs = { "Roboto-Regular.ttf": "BBBB" };
      assert.strictEqual(await Mod.certificate({ name: "田中" }), true, label);
      const c = pm.calls[0];
      assert.strictEqual(c.args === 4, expectFont, label);
      if (expectFont) assert.strictEqual(c.vfs["Roboto-Regular.ttf"], "BBBB");
      else assert.strictEqual(c.doc.content.find((n) => n && n.style === "name").text, N);
    });
  }
});

test("if the font cannot be had, the PDF is made with the note, and the next click tries again", async () => {
  const failures = [
    ["offline", async () => { throw new TypeError("Failed to fetch"); }],
    ["HTTP 404", async () => ({ ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) })],
    ["an HTML page", async () => ({ ok: true, status: 200, arrayBuffer: async () => Buffer.from("<!DOCTYPE html>" + " ".repeat(64)).buffer })]
  ];
  for (const [label, impl] of failures) {
    const Mod = fresh(), pm = fakePdfMake();
    let tries = 0;
    await withGlobals(pm, async (u) => { tries++; return impl(u); }, async (warnings) => {
      assert.strictEqual(await Mod.certificate({ name: "田中 明里" }), true, label + ": the PDF is still made");
      const c = pm.calls[0];
      assert.strictEqual(c.args, 1, label + ": no extra font");
      assert.strictEqual(c.doc.content.find((n) => n && n.style === "name").text, N, label + ": the note");
      assert.ok(warnings.some((w) => /Japanese font unavailable/.test(w)), label + ": logged");
      await Mod.certificate({ name: "田中" });
      assert.strictEqual(tries, 2, label + ": a failure is not remembered");
    });
  }
});

/* Review of #505, two rounds. A stalled connection (a captive portal, a
   transfer that stops) left the fetch pending for minutes, so no PDF came.
   The first fix put a 15 s limit on the WHOLE transfer, which cut off any
   connection slower than about 0.8 Mbit/s every time, on every click, and
   never let the service worker keep the font: slow hospital Wi-Fi would
   always get the note. The limit is now on a STALL: no data for
   JP_STALL_MS (15 s; 60 ms here), first byte or next chunk. A body read as
   a stream re-arms the timer on every chunk; without streams only the wait
   for the headers is timed. */
const STALL = 60;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/* A response whose body arrives in `n` chunks, one every `gap` ms; with
   `stopAfter`, the chunks stop coming after that many. */
function streamedFont({ n = 16, gap = 20, stopAfter = Infinity } = {}) {
  const size = Math.ceil(FONT.length / n);
  let i = 0, cancelled = false;
  const reader = {
    read: async () => {
      if (i >= stopAfter) return new Promise(() => {});
      await wait(gap);
      if (i >= n) return { done: true, value: undefined };
      const value = new Uint8Array(FONT.subarray(i * size, Math.min(FONT.length, (i + 1) * size)));
      i++;
      return { done: false, value };
    },
    // As a browser's does once the fetch is aborted: the promise rejects. An
    // unhandled rejection fails a node:test run, so this also checks it is handled.
    cancel: () => { cancelled = true; return Promise.reject(new Error("AbortError: the body was aborted")); }
  };
  return { response: { ok: true, status: 200, body: { getReader: () => reader } }, wasCancelled: () => cancelled };
}

test("a body that keeps arriving for longer than the stall limit is used: the font is embedded", async () => {
  const Mod = fresh(), pm = fakePdfMake();
  Mod._setTimeouts(STALL, 5000);
  const slow = streamedFont({ n: 16, gap: 20 });   // ~340 ms in all, never 60 ms without data
  await withGlobals(pm, async () => slow.response, async (warnings) => {
    assert.strictEqual(await Mod.certificate({ name: "田中 明里" }), true);
    assert.strictEqual(pm.calls[0].args, 4, "the font reached pdfmake");
    assert.strictEqual(pm.calls[0].vfs["ZenKakuGothicNew-Regular.ttf"].length, FONT.length, "every chunk, in order");
    assert.ok(Buffer.from(pm.calls[0].vfs["ZenKakuGothicNew-Regular.ttf"]).equals(FONT));
    assert.ok(!warnings.some((w) => /stalled/.test(w)));
  });
});

test("a body that stops mid-way falls back to the note after the stall limit, and is cancelled", async () => {
  const Mod = fresh(), pm = fakePdfMake();
  Mod._setTimeouts(STALL, 5000);
  const stuck = streamedFont({ n: 16, gap: 10, stopAfter: 3 });
  let signal = null;
  await withGlobals(pm, async (u, init) => { signal = init && init.signal; return stuck.response; }, async (warnings) => {
    assert.strictEqual(await Mod.certificate({ name: "田中 明里" }), true, "the PDF is still made");
    assert.strictEqual(pm.calls[0].args, 1, "no extra font");
    assert.strictEqual(pm.calls[0].doc.content.find((n) => n && n.style === "name").text, N);
    assert.ok(warnings.some((w) => /stalled: no data for 60 ms/.test(w)), warnings.join(" | "));
    assert.strictEqual(stuck.wasCancelled(), true, "the body is cancelled");
    if (typeof AbortController === "function") assert.strictEqual(signal.aborted, true, "and the fetch aborted");
  });
});

test("a fetch whose headers never come falls back to the note after the stall limit", async () => {
  const Mod = fresh(), pm = fakePdfMake();
  Mod._setTimeouts(STALL, 5000);
  await withGlobals(pm, () => new Promise(() => {}), async (warnings) => {
    const t0 = Date.now();
    assert.strictEqual(await Mod.certificate({ name: "田中 明里" }), true);
    assert.ok(Date.now() - t0 < 1500);
    assert.strictEqual(pm.calls[0].args, 1);
    assert.ok(warnings.some((w) => /stalled/.test(w)));
  });
});

/* Without body streams no progress can be seen, so the body gets an overall
   limit, JP_BODY_LIMIT_MS (6 min; shortened here). Review of #505, round 4:
   the first version stopped every timer here, so a body that stalled left
   the shared promise pending for good: every later click shared it, no PDF
   was ever made, and the button never came back. */
test("without body streams a slow body still arrives within the overall limit", async () => {
  const Mod = fresh(), pm = fakePdfMake();
  Mod._setTimeouts(STALL, 5000, STALL * 20);
  const r = { ok: true, status: 200, arrayBuffer: async () => { await wait(STALL * 4); return fontResponse().arrayBuffer(); } };
  await withGlobals(pm, async () => r, async () => {
    assert.strictEqual(await Mod.certificate({ name: "田中" }), true);
    assert.strictEqual(pm.calls[0].args, 4, "the font reached pdfmake");
  });
});

test("without body streams a body that never ends falls back to the note at the overall limit, and the next click fetches again", async () => {
  const Mod = fresh(), pm = fakePdfMake();
  Mod._setTimeouts(STALL, 5000, STALL * 3);
  let fetches = 0;
  await withGlobals(pm, async () => { fetches++; return { ok: true, status: 200, arrayBuffer: () => new Promise(() => {}) }; }, async (warnings) => {
    assert.strictEqual(await Mod.certificate({ name: "田中 明里" }), true, "certificate() settles");
    assert.strictEqual(pm.calls[0].args, 1, "no extra font");
    assert.strictEqual(pm.calls[0].doc.content.find((n) => n && n.style === "name").text, N);
    assert.ok(warnings.some((w) => /took more than 180 ms/.test(w)), warnings.join(" | "));
    assert.strictEqual(await Mod.certificate({ name: "田中" }), true);
    assert.strictEqual(fetches, 2, "the failed load was not kept: the second click started a new fetch");
  });
});

/* Review of #505, round 4: a toast lasts 3.6 s and any other toast replaces
   it, while the transfer can take about 47 s at 400 kbit/s. The caller
   (takehome.js) passes a status line; it is told once when the wait starts
   and once when it ends, never per chunk. */
test("two clicks during one transfer issue one fetch; each button's status line is set once and cleared once", async () => {
  const Mod = fresh(), pm = fakePdfMake();
  Mod._setTimeouts(STALL, 5000);
  let fetches = 0;
  const certSaid = [], bookletSaid = [];
  await withGlobals(pm, async () => { fetches++; return streamedFont({ n: 8, gap: 20 }).response; }, async () => {
    const a = Mod.certificate({ name: "田中" }, { status: (t) => certSaid.push(t) });
    await wait(30);
    const b = Mod.booklet({ name: "田中", sections: [], team: {} }, { status: (t) => bookletSaid.push(t) });
    assert.deepStrictEqual(certSaid, [Mod.JP_PREPARING], "set at once, not per chunk");
    assert.deepStrictEqual(await Promise.all([a, b]), [true, true]);
    assert.strictEqual(fetches, 1, "one fetch for both clicks");
    assert.ok(pm.calls.every((c) => c.args === 4), "both PDFs have the font");
  });
  assert.strictEqual(Mod.JP_PREPARING, "Preparing the Japanese font…");
  assert.deepStrictEqual(certSaid, [Mod.JP_PREPARING, ""]);
  assert.deepStrictEqual(bookletSaid, [Mod.JP_PREPARING, ""]);
  // Once the font is in hand, nothing to wait for: no status. Nor for a Latin name.
  const later = [];
  await withGlobals(pm, async () => { throw new Error("no fetch expected"); }, async () => {
    await Mod.certificate({ name: "田中" }, { status: (t) => later.push(t) });
    await Mod.certificate({ name: "Akari" }, { status: (t) => later.push(t) });
  });
  assert.deepStrictEqual(later, []);
});

test("the status line is cleared when the font fails and the note version is made", async () => {
  const Mod = fresh(), pm = fakePdfMake();
  const said = [];
  await withGlobals(pm, async () => { throw new TypeError("Failed to fetch"); }, async () => {
    assert.strictEqual(await Mod.certificate({ name: "田中" }, { status: (t) => said.push(t) }), true);
  });
  assert.deepStrictEqual(said, [Mod.JP_PREPARING, ""]);
});

test("takehome.js gives each PDF button a polite status line and passes it on", () => {
  const src = fs.readFileSync(path.join(P, "takehome.js"), "utf8");
  const at = src.indexOf("function _pdfStatusLine(");
  assert.ok(at > 0);
  const helper = src.slice(at, src.indexOf("\n}\n", at));
  assert.match(helper, /setAttribute\("role", "status"\)/, "role=status: announced politely");
  assert.match(helper, /insertAdjacentElement\("afterend", line\)/, "next to the button that started it");
  for (const [fn, call] of [["downloadCertificatePdf", "certificate"], ["downloadStudyBookletPdf", "booklet"]]) {
    const f = src.indexOf("function " + fn + "(");
    const body = src.slice(f, src.indexOf("\nfunction ", f + 10));
    assert.match(body, /const statusLine = _pdfStatusLine\(btn\);/, fn + " makes its line on the click");
    assert.ok(body.includes("window.CanamedPdf." + call + "(data, statusLine)"), fn + " passes it on");
  }
  assert.match(fs.readFileSync(path.join(P, "room.css"), "utf8"), /\.pdf-status \{/);
});

/* Review of #505: download() was called without its callback and true
   returned at once, so takehome.js re-enabled the button before the PDF
   existed, and a layout error never reached its toast. */
test("certificate() resolves only once pdfmake has handed the file over", async () => {
  const Mod = fresh(), pm = fakePdfMake({ hold: true });
  await withGlobals(pm, async () => fontResponse(), async () => {
    let settled = false;
    const p = Mod.certificate({ name: "Akari Tanaka" }).then((v) => { settled = true; return v; });
    await new Promise((r) => setTimeout(r, 20));
    assert.strictEqual(pm.calls.length, 1, "download() was called");
    assert.strictEqual(settled, false, "not settled before pdfmake's callback");
    pm.release();
    assert.strictEqual(await p, true);
    assert.strictEqual(settled, true);
  });
});

test("a layout error rejects certificate() and booklet(), so the caller's toast shows", async () => {
  const Mod = fresh(), pm = fakePdfMake({ layoutError: true });
  await withGlobals(pm, async () => fontResponse(), async (warnings) => {
    await assert.rejects(Mod.certificate({ name: "Akari Tanaka" }), /layout failed/);
    await assert.rejects(Mod.booklet({ name: "Akari", sections: [], team: {} }), /layout failed/);
    // With the font, the font version fails first and the note version is tried.
    await assert.rejects(Mod.certificate({ name: "田中" }), /layout failed/);
    assert.ok(warnings.some((w) => /refused/.test(w)));
    assert.strictEqual(pm.calls.length, 0, "nothing was downloaded");
  });
});

test("a download whose callback never comes rejects after the timeout", async () => {
  const Mod = fresh(), pm = fakePdfMake({ hold: true });
  Mod._setTimeouts(30, 40);
  await withGlobals(pm, async () => fontResponse(), async () => {
    await assert.rejects(Mod.certificate({ name: "Akari" }), /not handed over/);
  });
});

test("takehome.js returns the PDF promise to the chain that re-enables the button and shows the toast", () => {
  const src = fs.readFileSync(path.join(P, "takehome.js"), "utf8");
  for (const [fn, call] of [["downloadCertificatePdf", "certificate"], ["downloadStudyBookletPdf", "booklet"]]) {
    const at = src.indexOf("function " + fn + "(");
    const body = src.slice(at, src.indexOf("\nfunction ", at + 10));
    assert.ok(new RegExp("return window\\.CanamedPdf\\." + call + "\\(data, statusLine\\)").test(body), fn + " returns the promise");
    assert.ok(/\.catch\(/.test(body) && /btn\.disabled = false/.test(body), fn + " has the toast and the re-enable after it");
  }
});

test("if pdfmake refuses the font, the note version is made instead", async () => {
  const Mod = fresh(), pm = fakePdfMake();
  const real = pm.createPdf;
  pm.createPdf = function (doc, l, fonts) {
    if (fonts) throw new Error("Unknown font format");
    return real.apply(pm, arguments);
  };
  await withGlobals(pm, async () => fontResponse(), async (warnings) => {
    assert.strictEqual(await Mod.certificate({ name: "田中" }), true);
    assert.strictEqual(pm.calls.length, 1);
    assert.strictEqual(pm.calls[0].doc.content.find((n) => n && n.style === "name").text, N);
    assert.ok(warnings.some((w) => /refused/.test(w)));
  });
});

test("no pdfmake: certificate() and booklet() resolve false and fetch nothing", async () => {
  const Mod = fresh(); let fetched = 0;
  await withGlobals(undefined, async () => { fetched++; return fontResponse(); }, async () => {
    assert.strictEqual(await Mod.certificate({ name: "田中" }), false);
    assert.strictEqual(await Mod.booklet({ name: "田中" }), false);
    assert.strictEqual(fetched, 0);
  });
});

/* ── Where the font lives and how it is served ─────────────────────────── */

test("the font is self-hosted, licensed, pinned, and kept off the splash and the precache", () => {
  const src = fs.readFileSync(MODULE, "utf8");
  assert.strictEqual(Pdf.JP_URL, "/fonts/ZenKakuGothicNew-Regular.ttf");
  assert.ok(fs.existsSync(path.join(P, "fonts", "ZenKakuGothicNew-OFL.txt")), "the licence sits next to the font");
  assert.match(fs.readFileSync(path.join(P, "fonts", "ZenKakuGothicNew-OFL.txt"), "utf8"), /SIL OPEN FONT LICENSE Version 1\.1/);
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "vendored-integrity.json"), "utf8"));
  assert.ok(manifest.files["fonts/ZenKakuGothicNew-Regular.ttf"], "pinned in tests/vendored-integrity.json");
  // Nothing on the splash names it; the service worker does not precache it.
  for (const f of ["index.html", "script-loader.js", "sw.js", "script.js", "lib.js"]) {
    assert.ok(!fs.readFileSync(path.join(P, f), "utf8").includes("ZenKaku"), f + " mentions the font");
  }
  const hadSelf = global.self;
  global.self = { addEventListener() {}, location: { origin: "https://x" } };
  let sw;
  try { sw = require(path.join(P, "sw.js")); } finally { global.self = hadSelf; if (hadSelf === undefined) delete global.self; }
  assert.ok(!sw.SHELL_ASSETS.some((a) => /ZenKaku/.test(a)));
  assert.strictEqual(sw.isImmutableRequest(new URL("https://x" + Pdf.JP_URL)), false,
    "network-first: the service worker keeps a copy for offline use but does not pin it");
  // The fetch is same-origin, which both CSPs allow (connect-src 'self').
  assert.ok(src.includes('"/fonts/" + JP_FILE'));
  const meta = fs.readFileSync(path.join(P, "index.html"), "utf8").match(/connect-src ([^;]+);/)[1];
  const header = JSON.parse(fs.readFileSync(path.join(P, "firebase.json"), "utf8")).hosting.headers
    .flatMap((h) => h.headers).find((h) => h.key === "Content-Security-Policy").value.match(/connect-src ([^;]+);/)[1];
  assert.ok(meta.split(/\s+/).includes("'self'") && header.split(/\s+/).includes("'self'"));
  // The bytes are git's (no line-ending conversion of a binary).
  assert.match(fs.readFileSync(path.join(ROOT, ".gitattributes"), "utf8"), /fonts\/\*\.ttf binary/);
});
