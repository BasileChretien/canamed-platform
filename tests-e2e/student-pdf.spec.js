/* tests-e2e/student-pdf.spec.js
 *
 * Participant-facing PDF downloads (2026-05-27). This PR ships the certificate
 * of attendance: pdfmake is vendored + lazy-loaded (ensurePdfmake), and the
 * generator lives in student-pdf.js (ensureStudentPdf). The docDefinition
 * builder is pure, so we assert its structure without rendering; a chromium-
 * only smoke confirms pdfmake actually produces a non-empty PDF blob.
 *
 * In the mobile testMatch (playwright.config.js) so the wrap-up button +
 * builder are exercised per-device; the heavy 2 MB render smoke is chromium-only.
 */

// @ts-check
const { test, expect } = require("./fixtures.js");

test.describe("Student PDFs — certificate of attendance", () => {
  test("the wrap-up certificate button + pdf loaders are present", async ({ page }) => {
    await page.goto("/");
    const info = await page.evaluate(() => ({
      btn: !!document.getElementById("wrapup-cert-btn"),
      ensurePdfmake: !!(window.CanamedLoader && typeof window.CanamedLoader.ensurePdfmake === "function"),
      ensureStudentPdf: !!(window.CanamedLoader && typeof window.CanamedLoader.ensureStudentPdf === "function")
    }));
    expect(info.btn, "#wrapup-cert-btn must exist at wrap-up").toBe(true);
    expect(info.ensurePdfmake).toBe(true);
    expect(info.ensureStudentPdf).toBe(true);
  });

  test("the certificate docDefinition embeds the name, session + competencies", async ({ page }) => {
    await page.goto("/");
    const doc = await page.evaluate(async () => {
      await window.CanamedLoader.ensureStudentPdf();
      if (!window.CanamedPdf || !window.CanamedPdf.buildCertificateDocDefinition) return null;
      const d = window.CanamedPdf.buildCertificateDocDefinition({
        name: "Akari Tanaka",
        sessionCode: "ABC-DEF",
        dateStr: "2026-05-27",
        competencies: ["Breaking bad news (SPIKES)", "Shared decision-making"]
      });
      return { json: JSON.stringify(d), orientation: d.pageOrientation };
    });
    expect(doc, "buildCertificateDocDefinition must be exposed").not.toBeNull();
    expect(doc.orientation).toBe("landscape");
    expect(doc.json).toContain("Akari Tanaka");
    expect(doc.json).toContain("ABC-DEF");
    expect(doc.json).toContain("Breaking bad news (SPIKES)");
    expect(doc.json).toContain("Shared decision-making");
    expect(doc.json).toContain("CERTIFICATE OF ATTENDANCE");
    // Session-3 asks: state the language, and carry the director's signature.
    expect(doc.json).toContain("Language of instruction: English");
    expect(doc.json).toContain("Dr. Basile Chr");          // Chrétien (accent-safe match)
  });

  test("the certificate embeds the director's signature (default) and honours an override", async ({ page }) => {
    await page.goto("/");
    const out = await page.evaluate(async () => {
      await window.CanamedLoader.ensureStudentPdf();
      const px = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC";
      const withSig = JSON.stringify(window.CanamedPdf.buildCertificateDocDefinition({ name: "A", signatureDataUrl: px }));
      const dflt = JSON.stringify(window.CanamedPdf.buildCertificateDocDefinition({ name: "A" }));
      return { hasOverride: withSig.includes(px), withSig: withSig, dflt: dflt };
    });
    // An explicit signatureDataUrl overrides the baked-in default.
    expect(out.hasOverride, "a provided signatureDataUrl must be embedded as an image").toBe(true);
    // The default cert now carries the baked-in signature PNG (SIGNATURE_DATAURL).
    expect(out.dflt, "default cert must embed the real signature PNG").toContain("data:image/png;base64,");
    // The signature name appears regardless.
    expect(out.withSig).toContain("Dr. Basile Chr");
    expect(out.dflt).toContain("Dr. Basile Chr");
  });

  test("the certificate carries a verification ID when one is issued (QR hidden 2026-06-16)", async ({ page }) => {
    await page.goto("/");
    const out = await page.evaluate(async () => {
      await window.CanamedLoader.ensureStudentPdf();
      const id = (typeof window.canamedCertId === "function")
        ? window.canamedCertId("ABC-DEF|client-xyz") : "CNM-AAAAA-BBBBB";
      const withId = JSON.stringify(window.CanamedPdf.buildCertificateDocDefinition({ name: "A", certId: id }));
      const noId = JSON.stringify(window.CanamedPdf.buildCertificateDocDefinition({ name: "A" }));
      return { id: id, withId: withId, noId: noId };
    });
    // Issued cert: the id text is present; the QR is hidden (PI request).
    expect(out.withId).toContain(out.id);
    expect(out.withId).toContain("Verification ID");
    expect(out.withId).not.toContain('"qr"');
    // No id supplied → no id line (and still no QR).
    expect(out.noId).not.toContain('"qr"');
    expect(out.noId).not.toContain("Verification ID");
  });

  test("pdfmake renders the certificate (chromium smoke)", async ({ page, browserName }) => {
    test.skip(browserName !== "chromium", "2 MB pdfmake render smoke runs on chromium only");
    await page.goto("/");
    const out = await page.evaluate(async () => {
      await window.CanamedLoader.ensurePdfmake();
      await window.CanamedLoader.ensureStudentPdf();
      const id = window.canamedCertId ? window.canamedCertId("ABC-DEF|client-xyz") : "CNM-AAAAA-BBBBB";
      const d = window.CanamedPdf.buildCertificateDocDefinition({ name: "Test Student", certId: id });
      return await new Promise((resolve) => {
        try { window.pdfMake.createPdf(d).getBlob((b) => resolve({ ok: true, size: b.size, type: b.type })); }
        catch (e) { resolve({ ok: false, why: String(e) }); }
      });
    });
    expect(out.ok, out.why || "").toBe(true);
    expect(out.size).toBeGreaterThan(1000);
    expect(out.type).toContain("pdf");
  });

  test("pdfmake renders the certificate with an embedded signature image (chromium smoke)", async ({ page, browserName }) => {
    test.skip(browserName !== "chromium", "2 MB pdfmake render smoke runs on chromium only");
    await page.goto("/");
    // A real (valid) 120x40 RGBA PNG stands in for the scanned signature, so this
    // exercises pdfmake's image pipeline — not just the docDefinition shape.
    const SIG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAHgAAAAoCAYAAAA16j4lAAAAo0lEQVR4nO3WsQ0CAAhFQYZwEudx/zW0sbaBBIQrrvsFyWuIx/P1/oofbP50M/o4m5rALNZ+AAIjMAIfFZM/QJv8ZvRxNjWBWaz9AARGYAQ+KiZ/gDb5zejjbGoCs1j7AQiMwAh8VEz+AG3ym9HH2dQEZrH2AxAYgRH4qJj8AdrkN6OPs6kJzGLtByAwAiPwUTH5A7TJb0YfZ1MTmMXaD0BgEj6WGiz04w+4+QAAAABJRU5ErkJggg==";
    const out = await page.evaluate(async (sig) => {
      await window.CanamedLoader.ensurePdfmake();
      await window.CanamedLoader.ensureStudentPdf();
      const d = window.CanamedPdf.buildCertificateDocDefinition({ name: "Test Student", signatureDataUrl: sig });
      return await new Promise((resolve) => {
        try { window.pdfMake.createPdf(d).getBlob((b) => resolve({ ok: true, size: b.size, type: b.type })); }
        catch (e) { resolve({ ok: false, why: String(e) }); }
      });
    }, SIG);
    expect(out.ok, out.why || "").toBe(true);
    expect(out.size).toBeGreaterThan(1000);
    expect(out.type).toContain("pdf");
  });

  test("pdfmake renders a non-empty PDF blob (chromium smoke)", async ({ page, browserName }) => {
    test.skip(browserName !== "chromium", "2 MB pdfmake render smoke runs on chromium only");
    await page.goto("/");
    const out = await page.evaluate(async () => {
      await window.CanamedLoader.ensurePdfmake();
      await window.CanamedLoader.ensureStudentPdf();
      if (!window.pdfMake || typeof window.pdfMake.createPdf !== "function") return { ok: false, why: "no pdfMake" };
      // Default cert (no signature image yet) → exercises the new design with the
      // signature-line fallback, the gold seal + corner flourishes, and columns.
      const d = window.CanamedPdf.buildCertificateDocDefinition({ name: "Test Student", competencies: ["A"] });
      return await new Promise((resolve) => {
        try {
          window.pdfMake.createPdf(d).getBlob((blob) => resolve({ ok: true, size: blob.size, type: blob.type }));
        } catch (e) { resolve({ ok: false, why: String(e) }); }
      });
    });
    expect(out.ok, out.why || "").toBe(true);
    expect(out.size).toBeGreaterThan(1000);
    expect(out.type).toContain("pdf");
  });
});

test.describe("Student PDFs — study booklet", () => {
  test("the booklet button is present + builder + collector exposed", async ({ page }) => {
    await page.goto("/");
    const info = await page.evaluate(async () => {
      await window.CanamedLoader.ensureStudentPdf();
      // _collectBookletSections moved into the lazy takehome.js (2026-08-04).
      await window.CanamedLoader.ensureTakeHome();
      return {
        btn: !!document.getElementById("wrapup-booklet-btn"),
        builder: !!(window.CanamedPdf && typeof window.CanamedPdf.buildBookletDocDefinition === "function"),
        collector: typeof window._collectBookletSections === "function"
      };
    });
    expect(info.btn, "#wrapup-booklet-btn must exist").toBe(true);
    expect(info.builder).toBe(true);
    expect(info.collector).toBe(true);
  });

  test("the live session reference cards are collected into booklet sections", async ({ page }) => {
    await page.goto("/");
    await page.evaluate(() => window.CanamedLoader.ensureTakeHome());
    const out = await page.evaluate(() => {
      const secs = window._collectBookletSections();
      return { n: secs.length, hasTitles: secs.every(s => typeof s.title === "string"),
               hasBlocks: secs.some(s => Array.isArray(s.blocks) && s.blocks.length > 0),
               hasTable: secs.some(s => (s.blocks || []).some(b => b.type === "table")) };
    });
    // Module A + Module B each ship history + guidelines + recap reference cards.
    expect(out.n, "should collect several reference sections").toBeGreaterThanOrEqual(2);
    expect(out.hasBlocks).toBe(true);
    expect(out.hasTable, "recap cards contribute tables").toBe(true);
  });

  test("the booklet docDefinition embeds reference sections + the team comparison", async ({ page }) => {
    await page.goto("/");
    const doc = await page.evaluate(async () => {
      await window.CanamedLoader.ensureStudentPdf();
      const d = window.CanamedPdf.buildBookletDocDefinition({
        name: "Akari", sessionCode: "ABC-DEF",
        sections: [{ title: "Historical context", blocks: [
          { type: "p", text: "Truth-telling norms changed over time." },
          { type: "table", header: true, rows: [["Country", "Norm"], ["France", "autonomy first"]] }
        ] }],
        team: { name: "Room 1", score: 120, wins: ["Committed your working hypotheses"],
                cohort: [{ label: "Room 1", score: 120, you: true }, { label: "Room 2", score: 90 }] }
      });
      return JSON.stringify(d);
    });
    expect(doc).toContain("Session study booklet");
    expect(doc).toContain("Historical context");
    expect(doc).toContain("Truth-telling norms changed over time.");
    expect(doc).toContain("autonomy first");
    expect(doc).toContain("Your team");
    // The marker on the team's own row. It used to open with an arrow the font
    // has no glyph for, which every English booklet drew as a box.
    expect(doc).toContain("(your team)");
    expect(doc).not.toContain("←");
    expect(doc).toContain("Committed your working hypotheses");
  });

  test("the booklet has a clickable table of contents (toc node + tocItem headings)", async ({ page }) => {
    await page.goto("/");
    const doc = await page.evaluate(async () => {
      await window.CanamedLoader.ensureStudentPdf();
      const d = window.CanamedPdf.buildBookletDocDefinition({
        name: "Akari", sessionCode: "ABC-DEF",
        sections: [{ title: "Historical context", blocks: [{ type: "p", text: "x" }] },
                   { title: "Guidelines", blocks: [{ type: "p", text: "y" }] }],
        team: { name: "Room 1", score: 10, wins: [], cohort: [] }
      });
      const content = d.content || [];
      return {
        hasContents: JSON.stringify(content).includes("Contents"),
        tocNodes: content.filter(n => n && n.toc).length,
        tocItems: content.filter(n => n && n.tocItem === true).map(n => n.text)
      };
    });
    expect(doc.hasContents, "a 'Contents' page is present").toBe(true);
    expect(doc.tocNodes, "exactly one pdfmake toc node").toBe(1);
    expect(doc.tocItems).toContain("Historical context");
    expect(doc.tocItems).toContain("Guidelines");
    expect(doc.tocItems).toContain("Your team");
  });

  test("emoji/smileys are stripped from titles, text, lists and tables", async ({ page }) => {
    await page.goto("/");
    const doc = await page.evaluate(async () => {
      await window.CanamedLoader.ensureStudentPdf();
      const d = window.CanamedPdf.buildBookletDocDefinition({
        name: "🙂 Akari",
        sections: [{ title: "📋 Historical context 🇫🇷", blocks: [
          { type: "p", text: "Truth-telling ✅ changed 🎯." },
          { type: "ul", items: ["✓ first point", "🚩 second"] },
          { type: "table", header: true, rows: [["Country 🇯🇵", "Norm"], ["France", "autonomy ⭐"]] }
        ] }],
        team: { name: "Room 1 🏆", score: 1, wins: ["🎉 win"], cohort: [{ label: "Room 1 🇫🇷", score: 1, you: true }] }
      });
      return JSON.stringify(d);
    });
    // Readable text is preserved …
    expect(doc).toContain("Historical context");
    expect(doc).toContain("Truth-telling");
    expect(doc).toContain("autonomy");
    expect(doc).toContain("first point");
    // … but no emoji / pictographs survive (they render as tofu in Roboto).
    const emoji = /[\u{1F000}-\u{1FAFF}\u{1F1E6}-\u{1F1FF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}]/u;
    expect(emoji.test(doc), "no emoji should remain in the booklet doc").toBe(false);
  });

  test("pdfmake renders a non-empty booklet PDF with a TOC (chromium smoke)", async ({ page, browserName }) => {
    test.skip(browserName !== "chromium", "2 MB pdfmake render smoke runs on chromium only");
    await page.goto("/");
    const out = await page.evaluate(async () => {
      await window.CanamedLoader.ensurePdfmake();
      await window.CanamedLoader.ensureStudentPdf();
      const d = window.CanamedPdf.buildBookletDocDefinition({
        name: "T 🙂",
        sections: [
          { title: "📋 Section one", blocks: [{ type: "p", text: "x" }] },
          { title: "Section two", blocks: [{ type: "p", text: "y" }] }
        ],
        team: { name: "R1", score: 10, wins: [], cohort: [{ label: "R1", score: 10, you: true }] }
      });
      return await new Promise((resolve) => {
        try { window.pdfMake.createPdf(d).getBlob((b) => resolve({ ok: true, size: b.size, type: b.type })); }
        catch (e) { resolve({ ok: false, why: String(e) }); }
      });
    });
    expect(out.ok, out.why || "").toBe(true);
    expect(out.size).toBeGreaterThan(1000);
    expect(out.type).toContain("pdf");
  });
});

/* Both PDFs are built in ENGLISH whatever language is selected. The interface is
   English-only, and the embedded font (Roboto) has no Japanese glyphs: the
   Japanese certificate these tests used to expect came out as a page of
   "missing glyph" boxes. A name or an answer typed in a script the font lacks
   is replaced by a note in words, never drawn as boxes. */
test.describe("Student PDFs — always English, clickable links (per-device)", () => {
  test("the certificate is English whatever language is selected, with the extra-curricular / no-credit disclaimer", async ({ page }) => {
    await page.goto("/");
    const out = await page.evaluate(async () => {
      await window.CanamedLoader.ensureStudentPdf();
      const B = window.CanamedPdf.buildCertificateDocDefinition;
      const fixed = { name: "A", dateStr: "2026-05-27" };
      const built = {};
      for (const lang of ["en", "fr", "ja"]) {
        await window.setLang(lang);
        built[lang] = JSON.stringify(B(Object.assign({ lang }, fixed)));
      }
      await window.setLang("en");
      return built;
    });
    expect(out.en).toContain("CERTIFICATE OF ATTENDANCE");
    expect(out.en).toContain("extra-curricular");
    expect(out.en).toContain("does not award any academic credit");
    // Neither the selected language nor a `lang` passed in changes a character.
    expect(out.fr).toBe(out.en);
    expect(out.ja).toBe(out.en);
  });

  test("the booklet is English whatever language is selected and renders DOIs/links as clickable runs", async ({ page }) => {
    await page.goto("/");
    const out = await page.evaluate(async () => {
      await window.CanamedLoader.ensureStudentPdf();
      const B = window.CanamedPdf.buildBookletDocDefinition;
      const data = (lang) => ({ name: "A", sessionCode: "S", lang, dateStr: "2026-05-27",
        sections: [{ title: "Refs", blocks: [{ type: "p", text: "see doi.org/10.1007/s40122-018-0097-6 here" }] }],
        team: {} });
      await window.setLang("ja");
      const ja = JSON.stringify(B(data("ja")));
      await window.setLang("en");
      return { ja, en: JSON.stringify(B(data("en"))) };
    });
    expect(out.ja).toBe(out.en);
    expect(out.en).toContain("Session study booklet");
    expect(out.en).toContain("Learning objectives");
    expect(out.en).toContain("Glossary");
    expect(out.en).toContain("References & further reading");
    // A DOI in collected section text becomes a clickable link run, and the
    // curated references include a clickable DOI.
    expect(out.en).toContain('"link":"https://doi.org/10.1007/s40122-018-0097-6"');
    expect(out.en).toContain("https://doi.org/10.1634/theoncologist.5-4-302");
  });

  test("a symbol in English text takes a plain form, an invisible character goes, and the date is English", async ({ page }) => {
    await page.goto("/");
    const out = await page.evaluate(async () => {
      await window.CanamedLoader.ensureStudentPdf();
      const Pdf = window.CanamedPdf;
      const ch = (n) => String.fromCharCode(n);
      await window.setLang("ja");
      const noon = Date.UTC(2026, 11, 3, 12);
      const res = {
        note: Pdf.showable("田中"),
        arrows: Pdf.showable("History → exam ⇒ plan ← review"),
        bullets: Pdf.showable("▶ first ● second"),
        narrowSpace: Pdf.showable("10" + ch(0x202F) + "mg"),
        invisible: Pdf.showable(ch(0xFEFF) + "Akari" + ch(0x200E) + " Tanaka" + ch(0x200F)),
        keycap: Pdf.showable("1" + ch(0xFE0F) + ch(0x20E3) + " first"),
        other: Pdf.showable("a ∴ b"),
        mixed: Pdf.showable("患者 → 医師"),
        cert: JSON.stringify(Pdf.buildCertificateDocDefinition({ name: "A", date: noon })),
        booklet: JSON.stringify(Pdf.buildBookletDocDefinition({ name: "A", sessionCode: "S", date: noon,
          sections: [{ title: "Assess → decide", blocks: [{ type: "p", text: "↑ CRP ⇒ treat" }] }], team: {} }))
      };
      await window.setLang("en");
      return res;
    });
    // One arrow is not a script: it keeps its meaning, in characters the font has.
    expect(out.arrows).toBe("History -> exam => plan <- review");
    expect(out.bullets).toBe("* first * second");
    expect(out.narrowSpace).toBe("10 mg");
    expect(out.invisible).toBe("Akari Tanaka");
    expect(out.keycap).toBe("1 first");
    expect(out.other).toBe("a [?] b");
    // The long note is kept for letters of another script, and only for them.
    expect(out.mixed).toBe(out.note + " -> " + out.note);
    expect(out.booklet).toContain("Assess -> decide");
    expect(out.booklet).toContain("(up) CRP => treat");
    expect(out.booklet).not.toContain(out.note);
    // The date: an English month and Latin digits, with Japanese selected and
    // whatever this device's locale is (the 4th east of UTC+12).
    expect(out.cert).toMatch(/"Issued [34] December 2026"/);
    expect(out.booklet).toMatch(/[34] December 2026"/);
    expect(out.cert).not.toContain(out.note);
  });

  test("a name or an answer in a script the font lacks becomes a note in words, and Latin text is kept", async ({ page }) => {
    await page.goto("/");
    const out = await page.evaluate(async () => {
      await window.CanamedLoader.ensureStudentPdf();
      const Pdf = window.CanamedPdf;
      return {
        note: Pdf.showable("田中"),
        cert: JSON.stringify(Pdf.buildCertificateDocDefinition({ name: "田中 明里", sessionCode: "ABC-DEF" })),
        mixed: JSON.stringify(Pdf.buildCertificateDocDefinition({ name: "Akari 田中" })),
        fullWidth: JSON.stringify(Pdf.buildCertificateDocDefinition({ name: "Ｔａｎａｋａ\u3000Ａｋａｒｉ" })),
        booklet: JSON.stringify(Pdf.buildBookletDocDefinition({ name: "田中", sessionCode: "S",
          sections: [{ title: "Your answers", blocks: [
            { type: "p", text: "患者さんの痛みは慢性的です。 opioid は避ける" },
            { type: "ul", items: ["痛み", "red flags: なし"] },
            { type: "table", header: true, rows: [["国", "Norm"], ["日本", "family first"]] }
          ] }],
          team: { name: "チーム1", score: 1, wins: ["よくできました"], cohort: [{ label: "チーム1", score: 1, you: true }] } }))
      };
    });
    const cjk = /[\u3000-\u9fff\uff00-\uffef]/;
    expect(out.note).toMatch(/^\[.*cannot show\]$/);
    // The certificate names the gap instead of drawing boxes where the name is.
    expect(out.cert).toContain(out.note);
    expect(cjk.test(out.cert), "no character the font lacks is left in the certificate").toBe(false);
    // What the font CAN draw is kept: the Latin part of a mixed name, and
    // full-width Latin (a Japanese keyboard's default) folded to ASCII.
    expect(out.mixed).toContain("Akari " + out.note);
    expect(out.fullWidth).toContain("Tanaka Akari");
    expect(out.fullWidth).not.toContain(out.note);
    // The booklet: every surface that carries participants' text.
    expect(cjk.test(out.booklet), "no character the font lacks is left in the booklet").toBe(false);
    expect(out.booklet).toContain(out.note + " opioid " + out.note);
    expect(out.booklet).toContain("red flags: " + out.note);
    expect(out.booklet).toContain("family first");
  });

  test("pdfmake draws no missing-glyph box for a Japanese name (chromium render)", async ({ page, browserName }) => {
    test.skip(browserName !== "chromium", "2 MB pdfmake render runs on chromium only");
    await page.goto("/");
    const out = await page.evaluate(async () => {
      await window.CanamedLoader.ensurePdfmake();
      await window.CanamedLoader.ensureStudentPdf();
      /* A character the font lacks is drawn as glyph 0 (the "missing glyph"
         box). With compression off the page's text operators are readable:
         `[<00010002> 0] TJ`, four hex digits per glyph. Count the 0000s. */
      const boxes = (doc) => new Promise((resolve, reject) => {
        doc.compress = false;
        try {
          window.pdfMake.createPdf(doc).getBuffer((buf) => {
            let s = "";
            for (let i = 0; i < buf.length; i++) s += String.fromCharCode(buf[i]);
            let missing = 0, shown = 0;
            s.split("\n").forEach((line) => {
              if (!/\] TJ\s*$/.test(line)) return;
              (line.match(/<[0-9a-fA-F]+>/g) || []).forEach((hex) => {
                for (let i = 1; i + 4 < hex.length; i += 4) {   // between "<" and ">"
                  shown++;
                  if (hex.slice(i, i + 4) === "0000") missing++;
                }
              });
            });
            resolve({ missing, shown });
          });
        } catch (e) { reject(e); }
      });
      return {
        /* The control: the same text given to pdfmake as it is. If this stops
           counting boxes, the reader above no longer sees them. */
        raw: await boxes({ content: [{ text: "AB田中 明里CD" }] }),
        cert: await boxes(window.CanamedPdf.buildCertificateDocDefinition({ name: "田中 明里", sessionCode: "ABC-DEF" })),
        booklet: await boxes(window.CanamedPdf.buildBookletDocDefinition({ name: "田中", sessionCode: "S",
          sections: [{ title: "回答", blocks: [{ type: "p", text: "痛みは慢性的です" }] }],
          team: { name: "R1", score: 1, wins: [], cohort: [{ label: "R1", score: 1, you: true }] } }))
      };
    });
    expect(out.raw.missing, "control: raw kanji is drawn as missing-glyph boxes").toBe(4);
    expect(out.cert.shown).toBeGreaterThan(100);
    expect(out.cert.missing).toBe(0);
    expect(out.booklet.shown).toBeGreaterThan(100);
    expect(out.booklet.missing).toBe(0);
  });

  test("the lobby presents certificate verification as an informational note, not an opt-in checkbox", async ({ page }) => {
    await page.goto("/");
    const out = await page.evaluate(() => ({
      hasCheckbox: !!document.querySelector("input#consent-verification"),
      note: (document.querySelector('[data-i18n="lobby.consent-verification"]') || {}).tagName || ""
    }));
    expect(out.hasCheckbox, "the opt-in verification checkbox is removed").toBe(false);
    expect(out.note, "verification copy is now a paragraph note").toBe("P");
  });
});
