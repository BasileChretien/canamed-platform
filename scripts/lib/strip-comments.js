/* strip-comments.js — remove comments from first-party JavaScript and CSS for
 * the deployed copy of the site (scripts/build-hosting.js).
 *
 * The source files keep their comments; only the copy Firebase Hosting serves
 * loses them. Nothing is reprinted: a real tokenizer (acorn for JavaScript,
 * css-tree for CSS) reports where each comment starts and ends, and those
 * ranges are cut out of the original text. Apart from the comments, the only
 * bytes removed are the spaces and tabs that stood before a comment ending
 * its line (see below); no code byte changes, so there is no renaming, no
 * reordering and no syntax change.
 *
 * LINE NUMBERS ARE KEPT. A comment is replaced by the line breaks it
 * contained, so line N of the served file is line N of the source file and a
 * stack trace from production points at the right source line. Line breaks
 * also matter to JavaScript itself (automatic semicolon insertion treats a
 * multi-line comment as a line break), which is a second reason to keep them.
 * COLUMNS can move: a comment in the middle of a line is removed, so code
 * after it on that line shifts left.
 *
 * What replaces a comment:
 *   - the line breaks it contained, if any;
 *   - otherwise nothing, when there is whitespace (or the file's edge) on
 *     either side of it;
 *   - otherwise a single space in JavaScript, where a space between two
 *     tokens never changes meaning, and an empty comment in CSS, where a
 *     space can (`a b` is a descendant selector).
 * Spaces and tabs left at the end of a line by a removed comment are removed
 * with it. They sat between tokens: a comment cannot start inside a string, a
 * template literal or a regular expression, which is what the tokenizer is
 * there to decide.
 *
 * Kept: a comment that carries a licence or a directive a tool reads
 * (`/*!`, @license, @preserve, @cc_on, a copyright line, SPDX, source maps).
 *
 * `sameJs` / `sameCss` are the checks that the result means the same as the
 * source. The build runs them on every file and refuses to write a file that
 * fails; the unit tests run them again.
 */

"use strict";

const path = require("node:path");

/* The two parsers come from tools/hosting-build (its own package and lock)
   and from nowhere else: the production deploy job installs that directory
   only, and the tests must run the versions the deploy runs. */
const DEPS_DIR = path.join(__dirname, "..", "..", "tools", "hosting-build");
const INSTALL_HINT = "npm ci --prefix tools/hosting-build --ignore-scripts";
function dep(name) {
  let file;
  try {
    file = require.resolve(name, { paths: [DEPS_DIR] });
  } catch (_) {
    file = null;
  }
  /* A copy hoisted higher up (a root node_modules that happens to hold one)
     is not the pinned one. */
  if (!file || path.relative(DEPS_DIR, file).startsWith("..")) {
    throw new Error(
      "strip-comments: \"" + name + "\" is not installed in tools/hosting-build. Run: " + INSTALL_HINT
    );
  }
  return require(file);
}
const acorn = dep("acorn");
const csstree = dep("css-tree");

const KEEP_RE = /^!|@license|@preserve|@cc_on|copyright|SPDX-License|[#@]\s*source(?:Mapping)?URL/i;
const LINE_BREAK_RE = /\r\n|[\n\r\u2028\u2029]/g;
/* Whitespace as either language's tokenizer sees it between tokens. */
const WS_RE = /[\s\uFEFF]/;

/* Parse as a classic script, and as a module only if that fails. `makeExtra`
   is called once per attempt so a collector (comments, tokens) never keeps
   what a failed attempt put in it. */
function parseJs(src, makeExtra) {
  const options = (sourceType) => Object.assign(
    { ecmaVersion: "latest", allowHashBang: true, sourceType },
    makeExtra ? makeExtra() : null
  );
  try {
    return acorn.parse(src, options("script"));
  } catch (scriptError) {
    /* The script error is the one worth reporting when neither works: every
       file here is loaded by a classic <script> or importScripts. */
    try {
      return acorn.parse(src, options("module"));
    } catch (_) {
      throw scriptError;
    }
  }
}

/* [{ start, end, text }] for every comment in a JavaScript source. */
function jsComments(src) {
  let found;
  parseJs(src, () => ({ onComment: (found = []) }));
  return found.map((c) => ({ start: c.start, end: c.end, text: c.value }));
}

/* [{ start, end, text }] for every comment in a CSS source. */
function cssComments(src) {
  const found = [];
  csstree.tokenize(src, (type, start, end) => {
    if (type !== csstree.tokenTypes.Comment) return;
    found.push({ start, end, text: src.slice(start + 2, Math.max(start + 2, end - 2)) });
  });
  return found;
}

/* Cut the comment ranges out of `src`. `glue` is what stands in for a
   comment that had a token touching it on both sides and no line break. */
function cut(src, comments, glue) {
  let out = "";
  let pos = 0;
  for (const c of comments) {
    out += src.slice(pos, c.start);
    pos = c.end;
    if (KEEP_RE.test(c.text)) {
      out += src.slice(c.start, c.end);
      continue;
    }
    const breaks = (src.slice(c.start, c.end).match(LINE_BREAK_RE) || []).join("");
    const before = out.length ? out[out.length - 1] : "";
    const after = c.end < src.length ? src[c.end] : "";
    const openBefore = before === "" || WS_RE.test(before);
    const openAfter = after === "" || WS_RE.test(after);
    let stand = breaks;
    if (!openBefore && !openAfter) {
      stand = glue === " " ? (breaks || " ") : "/*" + breaks + "*/";
    }
    const endsLine = after === "" || /[\n\r\u2028\u2029]/.test(stand ? stand[0] : after);
    if (endsLine) {
      let keep = out.length;
      while (keep > 0 && (out[keep - 1] === " " || out[keep - 1] === "\t")) keep--;
      if (keep < out.length) out = out.slice(0, keep);
    }
    out += stand;
  }
  return out + src.slice(pos);
}

function stripJs(src) {
  return cut(src, jsComments(src), " ");
}

function stripCss(src) {
  return cut(src, cssComments(src), "");
}

/* ---- equivalence checks ------------------------------------------------ */

function jsTokens(src) {
  let tokens;
  parseJs(src, () => {
    tokens = [];
    return {
      locations: true,
      onToken: (t) => {
        tokens.push([
          t.type.label,
          t.value && t.value.pattern !== undefined ? "/" + t.value.pattern + "/" + t.value.flags : t.value,
          t.loc.start.line
        ]);
      }
    };
  });
  return tokens;
}

/* The syntax tree without positions (and without the raw-text mirrors that
   positions index into, which are covered by the token comparison). */
function jsTree(src) {
  const drop = new Set(["start", "end", "loc", "range"]);
  return JSON.stringify(parseJs(src), (key, value) => {
    if (drop.has(key)) return undefined;
    if (typeof value === "bigint") return value.toString() + "n";
    if (value instanceof RegExp) return String(value);
    return value;
  });
}

/* null when `stripped` is the same program as `src`, else a sentence saying
   where they part. Same tokens, on the same lines, and the same tree. */
function sameJs(src, stripped) {
  const a = jsTokens(src);
  const b = jsTokens(stripped);
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    if (a[i][0] !== b[i][0] || a[i][1] !== b[i][1]) {
      return "token " + i + " differs: source " + JSON.stringify(a[i]) + ", stripped " + JSON.stringify(b[i]);
    }
    if (a[i][2] !== b[i][2]) {
      return "token " + i + " (" + JSON.stringify(a[i][1]) + ") moved from line " + a[i][2] + " to line " + b[i][2];
    }
  }
  if (a.length !== b.length) return "token count differs: source " + a.length + ", stripped " + b.length;
  if (jsTree(src) !== jsTree(stripped)) return "syntax trees differ";
  return null;
}

/* CSS tokens with comments dropped and each run of whitespace reduced to one
   marker: whether there IS whitespace between two tokens can matter (a
   descendant selector), how much never does. */
function cssTokens(src) {
  const tokens = [];
  csstree.tokenize(src, (type, start, end) => {
    if (type === csstree.tokenTypes.Comment) return;
    if (type === csstree.tokenTypes.WhiteSpace) {
      if (tokens.length && tokens[tokens.length - 1] !== " ") tokens.push(" ");
      return;
    }
    tokens.push(csstree.tokenNames[type] + ":" + src.slice(start, end));
  });
  while (tokens.length && tokens[tokens.length - 1] === " ") tokens.pop();
  if (tokens[0] === " ") tokens.shift();
  return tokens;
}

function cssTree(src) {
  const errors = [];
  const ast = csstree.parse(src, { onParseError: (e) => errors.push(e.message) });
  return JSON.stringify({ css: csstree.generate(ast), errors });
}

function sameCss(src, stripped) {
  const a = cssTokens(src);
  const b = cssTokens(stripped);
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    if (a[i] !== b[i]) return "token " + i + " differs: source " + JSON.stringify(a[i]) + ", stripped " + JSON.stringify(b[i]);
  }
  if (a.length !== b.length) return "token count differs: source " + a.length + ", stripped " + b.length;
  if (cssTree(src) !== cssTree(stripped)) return "parsed stylesheets differ";
  return null;
}

module.exports = { stripJs, stripCss, sameJs, sameCss, jsComments, cssComments, KEEP_RE, DEPS_DIR, INSTALL_HINT };
