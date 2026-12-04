/* build-hosting.test.js
 *
 * Firebase Hosting no longer publishes the platform folder as it is written.
 * It publishes the output of scripts/build-hosting.js: a copy in which the
 * first-party .js and .css files have their comments removed
 * (scripts/lib/strip-comments.js). The source files, which many tests read as
 * text, are not changed.
 *
 * What is held here:
 *   1. the cutter itself, on the cases where cutting a comment could change
 *      meaning: `//` and `/*` inside strings, URLs, regular expressions and
 *      template literals; a multi-line comment standing in for a line break;
 *      a comment that is the only thing between two tokens; licence comments;
 *   2. the equivalence checks are not vacuous: each is shown to refuse a
 *      result that differs;
 *   3. the real build, written to a temporary directory: every first-party
 *      file parses, has no comment left, keeps its line count, and is the
 *      same program (or stylesheet) as its source; every third-party file and
 *      every file that is not .js or .css is byte-identical; the vendored
 *      files still match tests/vendored-integrity.json; the generated
 *      firebase.json is the source's hosting block and nothing else;
 *   4. the wiring: the deploy workflow builds before any credential exists
 *      and deploys hosting from the build, the E2E matrix runs a project
 *      against the build, and the deploy's gate requires it.
 *
 * The Playwright project `chromium-stripped` is the other half: it runs the
 * chromium specs against this build.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");

const strip = require("../scripts/lib/strip-comments.js");
const builder = require("../scripts/build-hosting.js");

const ROOT = path.join(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");
const sha256 = (buf) => crypto.createHash("sha256").update(buf).digest("hex");

/* ------------------------------------------------------------- 1. cutter */

test("JavaScript: comment markers inside strings, regexes and templates survive", () => {
  const src = [
    'var url = "https://example.org/a//b"; // trailing note',
    "var re = /\\/\\*[^/]*\\//g; /* a block */",
    "var re2 = /[/*]+\\/\\//;",
    "var t = `line // not a comment",
    "  /* nor this */ ${ 1 /* but this is */ + 2 }`;",
    "var s = '/* still a string */';",
    "var d = 4 / 2 / 1; // division, not a regex"
  ].join("\n");
  const out = strip.stripJs(src);
  assert.equal(strip.sameJs(src, out), null);
  assert.ok(out.includes('"https://example.org/a//b"'));
  assert.ok(out.includes("line // not a comment\n  /* nor this */ ${ 1  + 2 }"));
  assert.ok(out.includes("'/* still a string */'"));
  for (const gone of ["trailing note", "a block", "but this is", "division, not"]) {
    assert.ok(!out.includes(gone), "comment text left in the output: " + gone);
  }
  assert.equal(strip.jsComments(out).length, 0);
});

test("JavaScript: a multi-line comment keeps its line breaks (semicolon insertion, line numbers)", () => {
  const src = "function f() {\n  return /* the value\n     follows */ 1;\n}\nvar a = 1 /* x\n*/\n++a;\n";
  const out = strip.stripJs(src);
  assert.equal(out.split("\n").length, src.split("\n").length);
  assert.equal(strip.sameJs(src, out), null);
  /* `return` followed by a line break returns undefined: the stripped file
     must behave like the source, whatever that behaviour is. */
  const run = (code) => new Function(code + "; return f();")();
  assert.equal(run(out), run(src));
});

test("JavaScript: a comment that is the only thing between two tokens becomes a space", () => {
  const src = "var a=1;var b=typeof/**/a;function g(){return/* c */a}";
  const out = strip.stripJs(src);
  assert.equal(out, "var a=1;var b=typeof a;function g(){return a}");
  assert.equal(strip.sameJs(src, out), null);
});

test("JavaScript: whole-line and trailing comments leave no trailing spaces, and no line moves", () => {
  const src = "var a = 1;   // one\n    // a line of its own\n  /* block\n     of three\n     lines */\nvar b = 2;\n";
  const out = strip.stripJs(src);
  assert.equal(out, "var a = 1;\n\n\n\n\nvar b = 2;\n");
});

test("JavaScript: CRLF sources keep CRLF, and whitespace inside a template literal is not touched", () => {
  const src = "var t = `a   \r\n  b`; // note\r\nvar u = 1;\r\n";
  const out = strip.stripJs(src);
  assert.equal(out, "var t = `a   \r\n  b`;\r\nvar u = 1;\r\n");
});

test("a licence or tool-directive comment is kept, in both languages", () => {
  const js = "/*! Lib 1.0 | MIT */\n/** @license Apache-2.0 */\n// Copyright (c) 2009 Someone\nvar a = 1; // plain\n//# sourceMappingURL=a.js.map\n";
  const outJs = strip.stripJs(js);
  assert.ok(outJs.includes("/*! Lib 1.0 | MIT */"));
  assert.ok(outJs.includes("@license Apache-2.0"));
  assert.ok(outJs.includes("// Copyright (c) 2009 Someone"));
  assert.ok(outJs.includes("//# sourceMappingURL=a.js.map"));
  assert.ok(!outJs.includes("plain"));
  const css = "/*! normalize | MIT */\na { color: red; } /* plain */\n";
  const outCss = strip.stripCss(css);
  assert.ok(outCss.includes("/*! normalize | MIT */"));
  assert.ok(!outCss.includes("plain"));
});

test("CSS: comment markers inside strings and url() survive; comments go", () => {
  const src = [
    "/* header",
    "   comment */",
    'a::before { content: "/* not a comment */"; } /* trailing */',
    "b { background: url(https://example.org/x//y.png); }",
    "c { background: url('data:image/svg+xml,/*x*/'); }",
    "d /* between */ e { margin: 0 /* inline */ auto; }"
  ].join("\n");
  const out = strip.stripCss(src);
  assert.equal(strip.sameCss(src, out), null);
  assert.equal(out.split("\n").length, src.split("\n").length);
  assert.ok(out.includes('"/* not a comment */"'));
  assert.ok(out.includes("url(https://example.org/x//y.png)"));
  assert.ok(out.includes("url('data:image/svg+xml,/*x*/')"));
  for (const gone of ["header", "trailing", "between", "inline"]) {
    assert.ok(!out.includes(gone), "comment text left in the output: " + gone);
  }
});

test("CSS: a comment that is the only thing between two tokens does not become a space", () => {
  /* `a b` is a descendant selector and `ab` is another element: neither is
     what the source meant, so an empty comment stays in its place. */
  const src = "div/* x */span { color: red; }";
  const out = strip.stripCss(src);
  assert.equal(out, "div/**/span { color: red; }");
  assert.equal(strip.sameCss(src, out), null);
});

/* ------------------------------------------- 2. the checks are not vacuous */

test("sameJs refuses a different token, a moved line, and a changed line break", () => {
  assert.equal(strip.sameJs("var a = 1; // c", "var a = 1;"), null);
  assert.match(strip.sameJs("var a = 1;", "var a = 2;"), /token \d+ differs/);
  assert.match(strip.sameJs("var a = 'x';", 'var a = "x";') || "", /differ/);
  assert.match(strip.sameJs("var a = 1;\n\nvar b = 2;", "var a = 1;\nvar b = 2;"), /moved from line 3 to line 2/);
  assert.match(strip.sameJs("var a = 1; var b = 2;", "var a = 1;"), /token/);
  assert.match(strip.sameJs("return_ = 1 /x/ 2", "return_ = 1 / x / 3"), /differs/);
});

test("sameCss refuses a changed value, a lost space between tokens and a fused selector", () => {
  assert.equal(strip.sameCss("a { color: red; } /* c */", "a { color: red; }"), null);
  assert.match(strip.sameCss("a { color: red; }", "a { color: blue; }"), /differs/);
  assert.match(strip.sameCss("a b { color: red; }", "ab { color: red; }"), /differs/);
  assert.match(strip.sameCss("a/**/b { color: red; }", "a b { color: red; }"), /differs/);
});

/* ------------------------------------------------------ 3. the real build */

const OUT = fs.mkdtempSync(path.join(os.tmpdir(), "canamed-hosting-"));
const BUILT = builder.build({ out: OUT });
test.after(() => fs.rmSync(OUT, { recursive: true, force: true }));

const stripped = BUILT.files.filter((f) => f.kind !== "copy");
const copied = BUILT.files.filter((f) => f.kind === "copy");

test("the build strips the first-party files and only those", () => {
  const names = new Set(stripped.map((f) => f.rel));
  for (const expected of ["script.js", "lib.js", "i18n.js", "script-loader.js", "sw.js", "style.css", "tokens.css", "locales/ja.js"]) {
    assert.ok(names.has(expected), expected + " should be stripped");
  }
  const vendored = builder.vendoredFiles();
  assert.ok(vendored.size >= 4, "the vendored manifest lists the third-party files");
  for (const f of stripped) {
    assert.ok(!vendored.has(f.rel), f.rel + " is pinned as third-party and must not be stripped");
    assert.ok(!/\.min\.js$/.test(f.rel), f.rel + " is minified third-party code and must not be stripped");
    assert.match(f.rel, /\.(js|css)$/);
  }
  for (const f of copied) {
    if (/\.(js|css)$/.test(f.rel)) {
      assert.ok(vendored.has(f.rel) || /\.min\.js$/.test(f.rel), f.rel + " is .js/.css, copied unstripped, and not a known third-party file");
    }
  }
});

test("every stripped file is the same program or stylesheet as its source, line for line, with no comment left", () => {
  assert.ok(stripped.length >= 60, "expected the whole first-party set, got " + stripped.length);
  for (const f of stripped) {
    const src = fs.readFileSync(path.join(builder.SOURCE, f.rel), "utf8");
    const out = fs.readFileSync(path.join(OUT, f.rel), "utf8");
    const same = f.kind === "js" ? strip.sameJs(src, out) : strip.sameCss(src, out);
    assert.equal(same, null, f.rel + ": " + same);
    assert.equal(out.split("\n").length, src.split("\n").length, f.rel + " changed its number of lines");
    const left = (f.kind === "js" ? strip.jsComments(out) : strip.cssComments(out))
      .filter((c) => !strip.KEEP_RE.test(c.text) && c.text !== "");
    assert.equal(left.length, 0, f.rel + " still has a comment: " + (left[0] && left[0].text.slice(0, 60)));
    assert.ok(out.length <= src.length, f.rel + " grew");
  }
});

test("the three shell version markers read the same in the build as in the source", () => {
  const sw = (dir) => /const SHELL_VERSION = "(canamed-shell-v\d+)"/.exec(fs.readFileSync(path.join(dir, "sw.js"), "utf8"));
  const loader = (dir) => /var SHELL_VERSION = "(v\d+)"/.exec(fs.readFileSync(path.join(dir, "script-loader.js"), "utf8"));
  assert.ok(sw(builder.SOURCE) && loader(builder.SOURCE), "the markers are where this test looks for them");
  assert.equal(sw(OUT)[1], sw(builder.SOURCE)[1]);
  assert.equal(loader(OUT)[1], loader(builder.SOURCE)[1]);
  assert.ok(
    fs.readFileSync(path.join(OUT, "index.html")).equals(fs.readFileSync(path.join(builder.SOURCE, "index.html"))),
    "index.html (the ?v= query strings, the CSP meta, the SDK integrity attributes) is byte-identical"
  );
});

test("every file that is not first-party .js or .css is byte-identical, third-party libraries included", () => {
  assert.ok(copied.some((f) => f.rel === "purify.min.js") && copied.some((f) => f.rel === "index.html"));
  for (const f of copied) {
    const a = fs.readFileSync(path.join(builder.SOURCE, f.rel));
    const b = fs.readFileSync(path.join(OUT, f.rel));
    assert.ok(a.equals(b), f.rel + " differs from its source");
  }
});

test("the vendored files in the build still match tests/vendored-integrity.json", () => {
  const manifest = JSON.parse(read("tests/vendored-integrity.json"));
  for (const [rel, entry] of Object.entries(manifest.files)) {
    const buf = fs.readFileSync(path.join(OUT, rel));
    const asStored = entry.binary ? buf : Buffer.from(buf.toString("utf8").replace(/\r\n/g, "\n"), "utf8");
    assert.ok(
      sha256(buf) === entry.sha256 || sha256(asStored) === entry.sha256,
      rel + " in the build does not match its pinned hash"
    );
  }
});

test("the build holds exactly the files the source folder serves", () => {
  const inBuild = builder.listFiles(OUT, "", []).sort();
  const inSource = builder.listFiles(builder.SOURCE, "", []).sort();
  assert.deepEqual(inBuild, inSource);
  assert.ok(!fs.existsSync(path.join(OUT, "functions")), "functions/ is not copied");
  assert.ok(fs.existsSync(path.join(OUT, builder.MARKER)));
});

test("the generated firebase.json is the source's hosting block and nothing else", () => {
  const source = JSON.parse(fs.readFileSync(path.join(builder.SOURCE, "firebase.json"), "utf8"));
  const built = JSON.parse(fs.readFileSync(path.join(OUT, "firebase.json"), "utf8"));
  assert.deepEqual(Object.keys(built), ["hosting"]);
  assert.deepEqual(built.hosting, source.hosting);
  assert.equal(built.hosting.public, ".", "the build directory is itself the public root");
  assert.ok(built.hosting.ignore.includes("**/.*"), "the marker file is a dotfile and relies on this ignore entry");
});

test("the build refuses to write into the source folder or over a directory it did not make", () => {
  assert.throws(() => builder.build({ out: builder.SOURCE }), /must not be, contain or sit inside the source folder/);
  assert.throws(() => builder.build({ out: path.join(builder.SOURCE, "dist") }), /must not be, contain or sit inside the source folder/);
  assert.throws(() => builder.build({ out: path.dirname(builder.SOURCE) }), /must not be, contain or sit inside the source folder/);
  const foreign = fs.mkdtempSync(path.join(os.tmpdir(), "canamed-foreign-"));
  try {
    fs.writeFileSync(path.join(foreign, "keep.txt"), "someone else's file");
    assert.throws(() => builder.build({ out: foreign }), /was not made by this script/);
    assert.ok(fs.existsSync(path.join(foreign, "keep.txt")));
  } finally {
    fs.rmSync(foreign, { recursive: true, force: true });
  }
});

/* ----------------------------------------------------------- 4. the wiring */

test("the deploy workflow builds before any credential exists and deploys hosting from the build", () => {
  const yml = read(".github/workflows/firebase-deploy.yml");
  const install = yml.indexOf("run: npm ci --prefix tools/hosting-build --no-audit --no-fund --ignore-scripts");
  const build = yml.indexOf("run: node scripts/build-hosting.js");
  const credentials = yml.indexOf("- name: Write service-account credentials to a temp file");
  const hosting = yml.indexOf("- name: Deploy hosting");
  assert.ok(install > 0 && build > install, "the parsers are installed before the build");
  assert.ok(credentials > build, "the build runs before the service-account file is written");
  assert.ok(hosting > credentials);
  const hostingStep = yml.slice(hosting, yml.indexOf("- name:", hosting + 10));
  assert.match(hostingStep, /working-directory: build\/hosting\n/);
  assert.match(hostingStep, /--only hosting/);
  /* The rules still deploy from the source folder: the build has no
     `database` block to deploy. */
  const rules = yml.indexOf("- name: Deploy database rules");
  assert.match(yml.slice(rules), /working-directory: docs\/Third_session\/PBL_platform\n/);
});

test("the E2E matrix runs the suite against the build, and the deploy's gate requires it", () => {
  const e2e = read(".github/workflows/e2e.yml");
  const matrix = /\n\s+project: \[([^\]]+)\]/.exec(e2e);
  assert.ok(matrix, "the matrix line is where this test looks for it");
  const projects = matrix[1].split(",").map((s) => s.trim());
  assert.ok(projects.includes("chromium-stripped"));
  assert.ok(projects.includes("perf"));

  const deploy = read(".github/workflows/firebase-deploy.yml");
  assert.ok(deploy.includes('"Playwright (chromium-stripped)"'), "the gate requires the stripped run");
  assert.ok(deploy.includes('"Playwright (perf)"'));

});

/* The Playwright config is read as TEXT: requiring it would load
   @playwright/test, which the unit suite must not need (the same reason
   tests/lti-admin-guide.test.js gives). */
function projectBlocks(cfg) {
  const blocks = {};
  const re = /\n\s+name: "([a-z0-9-]+)",\n/g;
  const starts = [];
  let m;
  while ((m = re.exec(cfg))) starts.push([m[1], m.index]);
  const end = cfg.indexOf("\n  ],", starts[starts.length - 1][1]);
  starts.forEach(([name, at], i) => {
    blocks[name] = cfg.slice(at, i + 1 < starts.length ? starts[i + 1][1] : end);
  });
  return blocks;
}

test("playwright.config.js points chromium-stripped and perf at the build, and nothing else", () => {
  const cfg = read("playwright.config.js");
  const blocks = projectBlocks(cfg);
  const { BUILD_PROJECTS } = require("../scripts/ops/playwright-build-server.js");
  assert.deepEqual(BUILD_PROJECTS, ["chromium-stripped", "perf"]);
  assert.ok(Object.keys(blocks).length >= 10, "the project list was not read: " + Object.keys(blocks).join(", "));
  for (const [name, block] of Object.entries(blocks)) {
    if (BUILD_PROJECTS.includes(name)) {
      assert.match(block, /baseURL: BUILD_URL/, name + " must run against the build server");
    } else {
      assert.ok(!/baseURL/.test(block), name + " keeps running against the source");
    }
  }
  assert.match(cfg, /const BUILD_URL = `http:\/\/127\.0\.0\.1:\$\{BUILD_PORT\}`;/);
  assert.match(cfg, /const BUILD_PORT = parseInt\(process\.env\.BUILD_PORT \|\| String\(PORT \+ 1\), 10\);/);

  const ignore = (block) => /testIgnore:\s*(\/.+\/)\s*$/m.exec(block);
  assert.ok(ignore(blocks.chromium) && ignore(blocks["chromium-stripped"]), "both testIgnore patterns were read");
  assert.equal(ignore(blocks["chromium-stripped"])[1], ignore(blocks.chromium)[1], "the stripped run covers the same specs as chromium");

  const server = /const BUILD_SERVER = \{([^}]+\{[^}]+\}[^}]+)\};/.exec(cfg);
  assert.ok(server, "the build server's definition is where this test looks for it");
  assert.match(server[1], /CANAMED_SERVE_BUILD: "1"/);
  assert.match(server[1], /port: BUILD_PORT/);
  assert.match(server[1], /reuseExistingServer: false/, "a reused server could serve a build of older source");
  assert.match(
    cfg,
    /webServer: needsBuildServer\(process\.argv\.slice\(2\)\) \? \[SOURCE_SERVER, BUILD_SERVER\] : \[SOURCE_SERVER\]/,
    "the build server is started only for the runs that use it"
  );
});

test("the build server is started only when a project that uses it is going to run", () => {
  const { needsBuildServer, selectedProjects } = require("../scripts/ops/playwright-build-server.js");
  assert.equal(needsBuildServer([]), true, "no --project means every project");
  assert.equal(needsBuildServer(["tests-e2e/perf.spec.js"]), true);
  assert.equal(needsBuildServer(["--project=chromium-stripped"]), true);
  assert.equal(needsBuildServer(["--project=perf", "--workers=1"]), true);
  assert.equal(needsBuildServer(["--project", "firefox", "perf", "--reporter=list"]), true);
  assert.equal(needsBuildServer(["--project=CHROMIUM-*"]), true, "wildcards and case as Playwright reads them");
  assert.equal(needsBuildServer(["--project=*"]), true);
  for (const name of ["chromium", "firefox", "webkit", "a11y", "visual", "mobile-iphone", "mobile-ipad", "mobile-android"]) {
    assert.equal(needsBuildServer(["--project=" + name]), false, name + " alone must not start the build server");
  }
  assert.equal(needsBuildServer(["--project", "chromium", "firefox", "--grep", "perf"]), false);
  assert.equal(needsBuildServer(["--project=mobile-*"]), false);
  assert.deepEqual(selectedProjects(["--project", "a", "b", "-g", "x", "--project=c"]), ["a", "b", "c"]);
});

test("a failed build stops the build server with a message of its own", () => {
  const src = read("scripts/serve-platform.js");
  assert.match(src, /DEPLOY BUILD FAILED/);
  assert.match(src, /process\.exit\(1\)/);
});

test("the parsers come from tools/hosting-build, pinned, and the deploy job installs only that", () => {
  const pkg = JSON.parse(read("tools/hosting-build/package.json"));
  assert.deepEqual(Object.keys(pkg.dependencies).sort(), ["acorn", "css-tree"]);
  for (const [name, range] of Object.entries(pkg.dependencies)) {
    assert.match(range, /^\d+\.\d+\.\d+$/, name + " must be pinned to an exact version, got " + range);
  }
  const lock = JSON.parse(read("tools/hosting-build/package-lock.json"));
  const locked = Object.keys(lock.packages).filter(Boolean).sort();
  assert.deepEqual(
    locked,
    ["node_modules/acorn", "node_modules/css-tree", "node_modules/mdn-data", "node_modules/source-map-js"],
    "the build's tree grew: every package here is installed on the job that holds the production credentials"
  );
  for (const name of locked) {
    assert.ok(lock.packages[name].integrity, name + " has an integrity hash in the lock");
    assert.ok(!lock.packages[name].hasInstallScript, name + " must not need an install script");
  }
  /* One source for the parsers: the root package must not carry a second
     copy that the tests would run in place of the deploy's. */
  const root = JSON.parse(read("package.json"));
  for (const name of ["acorn", "css-tree"]) {
    assert.ok(!(root.devDependencies || {})[name] && !(root.dependencies || {})[name], name + " belongs in tools/hosting-build only");
  }
  assert.equal(path.resolve(strip.DEPS_DIR), path.join(ROOT, "tools", "hosting-build"));

  const deploy = read(".github/workflows/firebase-deploy.yml");
  const job = deploy.slice(deploy.indexOf("\n  deploy:"));
  const installs = job.split("\n").filter((l) => /^\s*run:\s*npm (ci|install|i)\b/.test(l)).map((l) => l.trim());
  assert.deepEqual(installs, [
    "run: npm ci --no-audit --no-fund",
    "run: npm ci --prefix tools/hosting-build --no-audit --no-fund --ignore-scripts"
  ], "the deploy job installs the pinned CLI and the build's parsers, and not the root dev tree");
  assert.match(job, /cache-dependency-path: \|\n\s+tools\/firebase-cli\/package-lock\.json\n\s+tools\/hosting-build\/package-lock\.json\n/);

  for (const wf of [".github/workflows/test.yml", ".github/workflows/e2e.yml"]) {
    assert.ok(read(wf).includes("npm ci --prefix tools/hosting-build --no-audit --no-fund --ignore-scripts"), wf + " installs the same parsers");
  }
  const dependabot = read(".github/dependabot.yml");
  assert.match(dependabot, /directory: "\/tools\/hosting-build"/, "Dependabot watches the build's lock");
});

test("the gitignore entry for the build is anchored to the repository root", () => {
  const lines = read(".gitignore").split("\n");
  assert.ok(lines.includes("/build/"));
  assert.ok(!lines.includes("build/"), "an unanchored build/ ignores every directory of that name");
});

test("the dev server serves the source folder unless told to serve the build", () => {
  const src = read("scripts/serve-platform.js");
  assert.match(src, /const SERVE_BUILD = process\.env\.CANAMED_SERVE_BUILD === "1";/);
  if (process.env.CANAMED_SERVE_BUILD !== "1") {
    assert.equal(require("../scripts/serve-platform.js").ROOT, builder.SOURCE);
  }
});
