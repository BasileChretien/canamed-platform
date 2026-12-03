/* workflow-action-pinning.test.js
 *
 * A workflow step `uses: owner/action@v7` runs whatever commit the tag `v7`
 * points to on the day the job starts. Tags can be moved, by the action's
 * maintainer or by whoever takes over their account, and these workflows hold
 * the deploy credentials and the database service account. A full commit SHA
 * cannot be moved.
 *
 * So every `uses:` under .github/ must name a 40-hex commit SHA, with the
 * release it corresponds to in a trailing comment (`# v7.0.1`), which is what
 * a reviewer reads and what Dependabot rewrites when it proposes an update.
 * Local actions (`./…`) live in this repository and are exempt.
 *
 * To add or bump an action by hand, take the SHA from GitHub, never from
 * memory or from a web page:
 *   gh api repos/<owner>/<repo>/git/ref/tags/<tag>        (.object.sha)
 *   gh api repos/<owner>/<repo>/git/tags/<sha>            (if .object.type is "tag")
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const GITHUB = path.join(__dirname, "..", ".github");

function yamlFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...yamlFiles(full));
    else if (/\.ya?ml$/.test(entry.name)) out.push(full);
  }
  return out;
}

/* Every `uses:` KEY in a YAML text: `uses: x` and `- uses: x`, quoted or not.
 * A commented-out line is not a step; `statuses: read` is not a `uses:`. */
function usesIn(text) {
  const found = [];
  text.split(/\r?\n/).forEach((line, i) => {
    const m = /^\s*(?:-\s+)?uses:\s*(.*)$/.exec(line);
    if (!m) return;
    const rest = m[1];
    const hash = rest.search(/\s#/);
    const ref = (hash < 0 ? rest : rest.slice(0, hash)).trim().replace(/^(["'])(.*)\1$/, "$2");
    const comment = hash < 0 ? "" : rest.slice(hash).trim();
    found.push({ line: i + 1, ref, comment });
  });
  return found;
}

const PINNED = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.\/-]+@[0-9a-f]{40}$/;
const VERSION_COMMENT = /^#\s*v\d+(\.\d+){0,2}\b/;

function problemWith(use) {
  if (use.ref.startsWith("./")) return null;                       // an action in this repository
  if (!PINNED.test(use.ref)) return "is not pinned to a full commit SHA";
  if (!VERSION_COMMENT.test(use.comment)) return "has no trailing `# vX.Y.Z` comment naming the release";
  return null;
}

const WORKFLOWS = yamlFiles(path.join(GITHUB, "workflows"));
const ALL = [...WORKFLOWS, ...yamlFiles(path.join(GITHUB, "actions"))];

test("the scan finds the workflows and their steps (it is not passing on nothing)", () => {
  assert.ok(WORKFLOWS.length >= 10, "only " + WORKFLOWS.length + " workflow files found under .github/workflows");
  const total = ALL.reduce((n, f) => n + usesIn(fs.readFileSync(f, "utf8")).length, 0);
  assert.ok(total >= 20, "only " + total + " `uses:` found; the parser has drifted from the workflow syntax");
  const checkouts = ALL.filter((f) => /uses:\s*actions\/checkout@/.test(fs.readFileSync(f, "utf8"))).length;
  assert.ok(checkouts >= 10, "actions/checkout was found in only " + checkouts + " files");
});

test("every third-party action is pinned to a full commit SHA, with its release in a comment", () => {
  const bad = [];
  for (const file of ALL) {
    for (const use of usesIn(fs.readFileSync(file, "utf8"))) {
      const why = problemWith(use);
      const where = path.relative(path.join(GITHUB, ".."), file).split(path.sep).join("/");
      if (why) bad.push(where + ":" + use.line + "  " + use.ref + "  " + why);
    }
  }
  assert.deepStrictEqual(bad, [],
    "\n" + bad.join("\n") + "\n\nPin each to the commit its tag points to, e.g.\n" +
    "  uses: actions/checkout@<40-hex sha> # v7.0.1\n" +
    "Get the SHA with: gh api repos/<owner>/<repo>/git/ref/tags/<tag>   (never guess one)");
});

test("the check tells a pinned step from a tag, a branch, a short SHA and a missing comment", () => {
  const sha = "3d3c42e5aac5ba805825da76410c181273ba90b1";
  const judge = (line) => {
    const uses = usesIn(line);
    assert.strictEqual(uses.length, 1, "not read as a step: " + line);
    return problemWith(uses[0]);
  };
  // The accepted forms.
  assert.strictEqual(judge("      - uses: actions/checkout@" + sha + " # v7.0.1"), null);
  assert.strictEqual(judge("        uses: \"github/codeql-action/init@" + sha + "\" # v4"), null);
  assert.strictEqual(judge("        uses: ./.github/actions/setup"), null);
  // Each refusal is an accepted form with one thing changed.
  assert.match(judge("      - uses: actions/checkout@v7"), /SHA/);
  assert.match(judge("      - uses: actions/checkout@main"), /SHA/);
  assert.match(judge("      - uses: actions/checkout@" + sha.slice(0, 7) + " # v7.0.1"), /SHA/);
  assert.match(judge("      - uses: actions/checkout@" + sha.toUpperCase() + " # v7.0.1"), /SHA/);
  assert.match(judge("      - uses: actions/checkout # v7.0.1"), /SHA/);
  assert.match(judge("      - uses: docker://alpine:3.20"), /SHA/);
  assert.match(judge("      - uses: actions/checkout@" + sha), /comment/);
  assert.match(judge("      - uses: actions/checkout@" + sha + " # pinned"), /comment/);
  // Not steps.
  assert.deepStrictEqual(usesIn("      # - uses: actions/checkout@v7"), []);
  assert.deepStrictEqual(usesIn("  statuses: read"), []);
});

test("Dependabot still watches the actions, so a pin does not become a freeze", () => {
  const cfg = fs.readFileSync(path.join(GITHUB, "dependabot.yml"), "utf8");
  // One `- package-ecosystem:` entry per block; find the github-actions one.
  const blocks = cfg.split(/^\s*-\s+package-ecosystem:\s*/m).slice(1);
  const actions = blocks.filter((b) => /^["']?github-actions["']?\s*$/m.test(b.split(/\r?\n/)[0]));
  assert.strictEqual(actions.length, 1, ".github/dependabot.yml must have one github-actions entry");
  assert.match(actions[0], /^\s*directory:\s*["']?\/["']?\s*$/m, "it must cover the repository root (.github/workflows)");
  assert.match(actions[0], /^\s*interval:\s*/m);
  assert.doesNotMatch(actions[0], /^\s*ignore:/m,
    "an ignore on the github-actions entry would leave SHA-pinned actions without updates");
});
