/* vendored-integrity.test.js
 *
 * Four third-party libraries are committed under the platform folder and
 * served first-party (the CSP forbids a CDN copy): DOMPurify, pdfmake, its
 * font bundle and the QR code library. The Firebase SDK is pinned by
 * Subresource Integrity in index.html; these four have no such attribute, and
 * one of them (DOMPurify) is the sanitiser every HTML sink depends on. A
 * changed byte in any of them would ship unnoticed in a diff nobody reads
 * (1.4 MB of minified code).
 *
 * tests/vendored-integrity.json is their pin. This test fails when a file
 * differs from it, when a listed file is missing, or when a new minified
 * library appears in the platform folder without a pin.
 *
 * Line endings: two of the files are not marked binary in .gitattributes, so
 * a Windows checkout with core.autocrlf rewrites them with CRLF. The manifest
 * holds the hash of the file as git stores it (LF); a working copy is
 * accepted if it matches either as it is or with CRLF folded to LF.
 *
 * `node tests/vendored-integrity.test.js --print` prints the current hashes
 * in the manifest's form, for an intended update.
 *
 * A file may sit in a subfolder ("fonts/…"). A binary entry (the Japanese
 * font the PDFs fetch on demand) is hashed as it is: folding CRLF in a font
 * would hash bytes that are not the file.
 */

"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const ROOT = path.join(__dirname, "..");
const MANIFEST_PATH = path.join(__dirname, "vendored-integrity.json");
const MANIFEST = JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8"));
const DIR = path.join(ROOT, MANIFEST.directory);

const sha256 = (buf) => crypto.createHash("sha256").update(buf).digest("hex");

/* Byte-exact: latin1 maps every byte to one code unit and back. */
function foldCrlf(buf) {
  return Buffer.from(buf.toString("latin1").replace(/\r\n/g, "\n"), "latin1");
}

/* The hashes a correct checkout of this file may have. */
function hashesOf(file) {
  const buf = fs.readFileSync(path.join(DIR, file));
  if (MANIFEST.files[file] && MANIFEST.files[file].binary) return [sha256(buf)];
  return [...new Set([sha256(buf), sha256(foldCrlf(buf))])];
}

if (process.argv.includes("--print")) {
  for (const file of Object.keys(MANIFEST.files)) {
    const h = hashesOf(file);
    console.log(JSON.stringify(file) + ': "sha256": "' + h[h.length - 1] + '"');
  }
  process.exit(0);
}

const test = require("node:test");
const assert = require("node:assert");

const HOW_TO_UPDATE =
  "\n\nIf this change is intended (a library upgrade):\n" +
  "  1. take the file from the library's upstream release, not from a mirror or a search result;\n" +
  "  2. verify it against upstream (the release's checksum, or the package registry's integrity value);\n" +
  "  3. update its sha256 (and banner) in tests/vendored-integrity.json:\n" +
  "       node tests/vendored-integrity.test.js --print\n" +
  "If it is NOT intended, the vendored file was modified: restore it from git and find out how it changed.";

test("the manifest is well formed and pins at least the four vendored libraries", () => {
  const files = Object.keys(MANIFEST.files);
  for (const expected of ["purify.min.js", "pdfmake.min.js", "vfs_fonts.js", "qrcode.js", "fonts/ZenKakuGothicNew-Regular.ttf"]) {
    assert.ok(files.includes(expected), expected + " is no longer pinned in tests/vendored-integrity.json");
  }
  for (const file of files) {
    assert.match(file, /^[\w.-]+(?:\/[\w.-]+)?$/, file + ": a file name, or one folder and a file name");
    assert.ok(!file.includes(".."), file + ": no parent directories");
    assert.match(MANIFEST.files[file].sha256, /^[0-9a-f]{64}$/, file + ": sha256 must be 64 lowercase hex characters");
  }
});

for (const [file, pin] of Object.entries(MANIFEST.files)) {
  test("vendored " + file + " is byte-for-byte the pinned file", () => {
    assert.ok(fs.existsSync(path.join(DIR, file)),
      MANIFEST.directory + "/" + file + " is pinned in tests/vendored-integrity.json but is not there");
    const actual = hashesOf(file);
    assert.ok(actual.includes(pin.sha256),
      MANIFEST.directory + "/" + file + " does not match its pinned SHA-256.\n" +
      "  pinned: " + pin.sha256 + "\n" +
      "  found:  " + actual.join("  (or, with CRLF folded to LF) ") + HOW_TO_UPDATE);
  });

  if (pin.banner) {
    test("vendored " + file + " still announces the pinned version (" + pin.banner + ")", () => {
      const head = fs.readFileSync(path.join(DIR, file)).subarray(0, 400).toString("latin1");
      assert.ok(head.includes(pin.banner),
        file + ": the file's banner no longer says \"" + pin.banner + "\"; the manifest's banner is out of date." + HOW_TO_UPDATE);
    });
  }
}

test("no font file sits in fonts/ unpinned unless it is a precached webfont", () => {
  // The four .woff2 webfonts are precached by the service worker and predate
  // this manifest; any other font added there (a PDF font) needs a pin.
  const unpinned = fs.readdirSync(path.join(DIR, "fonts"))
    .filter((f) => /\.(?:ttf|otf)$/i.test(f))
    .filter((f) => !Object.prototype.hasOwnProperty.call(MANIFEST.files, "fonts/" + f));
  assert.deepStrictEqual(unpinned, [], "font file(s) with no entry in tests/vendored-integrity.json: " + unpinned.join(", "));
});

test("no minified library sits in the platform folder without a pin", () => {
  const unpinned = fs.readdirSync(DIR)
    .filter((f) => /\.min\.js$/.test(f))
    .filter((f) => !Object.prototype.hasOwnProperty.call(MANIFEST.files, f));
  assert.deepStrictEqual(unpinned, [],
    "minified file(s) with no entry in tests/vendored-integrity.json: " + unpinned.join(", ") +
    ". A vendored library needs a pin: verify it against its upstream release and add it.");
});

test("a changed byte is detected, and a CRLF checkout is not mistaken for one", () => {
  // The check itself, on a copy: one flipped byte must change the answer,
  // and re-encoding the line endings must not.
  const file = "qrcode.js";
  const pinned = MANIFEST.files[file].sha256;
  const lf = foldCrlf(fs.readFileSync(path.join(DIR, file)));
  assert.strictEqual(sha256(lf), pinned);
  const crlf = Buffer.from(lf.toString("latin1").replace(/\n/g, "\r\n"), "latin1");
  assert.notStrictEqual(sha256(crlf), pinned, "the fixture has no line endings to re-encode");
  assert.strictEqual(sha256(foldCrlf(crlf)), pinned);
  const tampered = Buffer.from(lf);
  tampered[tampered.length - 2] ^= 1;
  assert.notStrictEqual(sha256(tampered), pinned);
  assert.notStrictEqual(sha256(foldCrlf(tampered)), pinned);
});
