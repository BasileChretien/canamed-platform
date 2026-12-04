#!/usr/bin/env node
/* build-hosting.js — produce the directory Firebase Hosting deploys.
 *
 * The site has no bundler: docs/Third_session/PBL_platform/ is served as it is
 * written. Its comments are documentation worth keeping in the repository and
 * worth nothing to a browser, and they were more than half of the first-screen
 * download. This script writes a COPY of the platform folder in which the
 * first-party .js and .css files have their comments removed
 * (scripts/lib/strip-comments.js says exactly how) and everything else is
 * byte-identical. The deploy workflow publishes that copy; the source folder,
 * local development and every test that reads source files are untouched.
 *
 *   node scripts/build-hosting.js            # writes build/hosting/
 *   node scripts/build-hosting.js --report   # also prints sizes per file
 *   node scripts/build-hosting.js --out DIR  # another output directory
 *
 * What is NOT stripped:
 *   - third-party files served first-party: every file pinned in
 *     tests/vendored-integrity.json and anything named *.min.js. They keep
 *     their licence banners and their pinned hashes.
 *   - HTML. The pages are not in the JS+CSS budget this exists for, they need
 *     a different parser, and index.html carries the CSP <meta> and the
 *     Firebase SDK's integrity attributes.
 *   - anything that is not .js or .css (JSON, images, fonts, dictionaries).
 *
 * firebase.json in the output holds the source file's `hosting` block and
 * nothing else, so headers, rewrites, the CSP and the ignore list are the
 * deployed ones by construction, and nothing but hosting can be deployed from
 * the output directory. Database rules and functions keep deploying from the
 * source folder.
 *
 * Every stripped file is checked before it is written: same tokens on the
 * same lines and the same syntax tree as its source. A file that fails stops
 * the build, so a deploy cannot ship one.
 */

"use strict";

const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");
const { stripJs, stripCss, sameJs, sameCss } = require("./lib/strip-comments.js");

const REPO = path.resolve(__dirname, "..");
const SOURCE = path.join(REPO, "docs", "Third_session", "PBL_platform");
const DEFAULT_OUT = path.join(REPO, "build", "hosting");
const VENDORED_MANIFEST = path.join(REPO, "tests", "vendored-integrity.json");
/* Written into the output so a later run can tell a directory it made from
   one it must not delete. A dotfile: firebase.json's ignore list skips it. */
const MARKER = ".canamed-hosting-build";

/* Top-level entries never copied: not served (the ignore list in
   firebase.json names them), large, or local state. */
const SKIP_TOP_LEVEL = new Set(["functions", "node_modules", "firebase.json"]);

function vendoredFiles() {
  const manifest = JSON.parse(fs.readFileSync(VENDORED_MANIFEST, "utf8"));
  return new Set(Object.keys(manifest.files));
}

/* How a file is treated, from its path relative to the platform folder
   (forward slashes): "js", "css" or "copy". */
function treatment(rel, vendored) {
  if (vendored.has(rel) || /\.min\.js$/.test(rel)) return "copy";
  if (/\.js$/.test(rel)) return "js";
  if (/\.css$/.test(rel)) return "css";
  return "copy";
}

function listFiles(dir, rel, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    if (rel === "" && SKIP_TOP_LEVEL.has(entry.name)) continue;
    if (entry.name === "node_modules") continue;
    const childRel = rel ? rel + "/" + entry.name : entry.name;
    const child = path.join(dir, entry.name);
    if (entry.isDirectory()) listFiles(child, childRel, out);
    else if (entry.isFile()) out.push(childRel);
  }
  return out;
}

/* Strip one file's text and prove the result means the same. */
function stripChecked(rel, kind, text) {
  const stripped = kind === "js" ? stripJs(text) : stripCss(text);
  const difference = kind === "js" ? sameJs(text, stripped) : sameCss(text, stripped);
  if (difference) {
    throw new Error("build-hosting: " + rel + " would not mean the same without its comments (" + difference + "). Nothing was written for it.");
  }
  return stripped;
}

function prepareOut(out) {
  const resolved = path.resolve(out);
  const inside = (parent, child) => {
    const r = path.relative(parent, child);
    return r === "" || (!r.startsWith("..") && !path.isAbsolute(r));
  };
  if (inside(resolved, SOURCE) || inside(SOURCE, resolved)) {
    throw new Error("build-hosting: the output directory must not be, contain or sit inside the source folder: " + resolved);
  }
  if (fs.existsSync(resolved)) {
    const entries = fs.readdirSync(resolved);
    if (entries.length && !entries.includes(MARKER)) {
      throw new Error("build-hosting: " + resolved + " exists, is not empty and was not made by this script. Remove it by hand or choose another --out.");
    }
    fs.rmSync(resolved, { recursive: true, force: true });
  }
  fs.mkdirSync(resolved, { recursive: true });
  fs.writeFileSync(path.join(resolved, MARKER), "Made by scripts/build-hosting.js. Safe to delete.\n");
  return resolved;
}

const gz = (text) => zlib.gzipSync(Buffer.from(text.replace(/\r\n/g, "\n"), "utf8"), { level: 9 }).length;

/* Build the deploy directory. Returns { out, files: [{ rel, kind, ... }] }. */
function build(options) {
  const out = prepareOut((options && options.out) || DEFAULT_OUT);
  const vendored = vendoredFiles();
  const files = [];
  for (const rel of listFiles(SOURCE, "", [])) {
    const from = path.join(SOURCE, rel);
    const to = path.join(out, rel);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    const kind = treatment(rel, vendored);
    if (kind === "copy") {
      fs.copyFileSync(from, to);
      files.push({ rel, kind });
      continue;
    }
    const text = fs.readFileSync(from, "utf8");
    const stripped = stripChecked(rel, kind, text);
    fs.writeFileSync(to, stripped);
    files.push({ rel, kind, gzBefore: gz(text), gzAfter: gz(stripped), rawBefore: Buffer.byteLength(text), rawAfter: Buffer.byteLength(stripped) });
  }
  const firebase = JSON.parse(fs.readFileSync(path.join(SOURCE, "firebase.json"), "utf8"));
  fs.writeFileSync(path.join(out, "firebase.json"), JSON.stringify({ hosting: firebase.hosting }, null, 2) + "\n");
  return { out, files };
}

function report(files) {
  const kb = (n) => (n / 1024).toFixed(1).padStart(8);
  const rows = files.filter((f) => f.kind !== "copy").sort((a, b) => b.gzBefore - a.gzBefore);
  console.log("gzip level 9, LF line endings, KB");
  console.log("  before    after  file");
  let before = 0;
  let after = 0;
  for (const f of rows) {
    before += f.gzBefore;
    after += f.gzAfter;
    console.log(kb(f.gzBefore) + " " + kb(f.gzAfter) + "  " + f.rel);
  }
  console.log(kb(before) + " " + kb(after) + "  all stripped files");
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const outAt = args.indexOf("--out");
  const result = build({ out: outAt >= 0 ? args[outAt + 1] : undefined });
  const stripped = result.files.filter((f) => f.kind !== "copy").length;
  console.log("build-hosting: " + result.files.length + " files in " + result.out + " (" + stripped + " with comments removed, the rest copied as they are)");
  if (args.includes("--report")) report(result.files);
}

module.exports = { build, treatment, vendoredFiles, listFiles, SOURCE, DEFAULT_OUT, MARKER };
