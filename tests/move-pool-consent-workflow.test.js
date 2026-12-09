/* tests/move-pool-consent-workflow.test.js
 *
 * .github/workflows/move-pool-consent.yml runs an ops script with the
 * production credential, in a repository whose Actions logs are public. What
 * must stay true of it:
 *   - it runs only when the operator starts it (no schedule, no push, no PR);
 *   - a dry run unless the operator ticked "apply", and the input reaches the
 *     shell through the environment, never spliced into the command;
 *   - `--list` (session codes, and client ids of "gone meanwhile" cases) is
 *     never passed;
 *   - read-only repository permissions, pinned actions, the committed lockfile,
 *     the same secret and database as the other ops workflows.
 */

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const WF = fs.readFileSync(path.join(ROOT, ".github", "workflows", "move-pool-consent.yml"), "utf8").replace(/\r\n/g, "\n");
/* The YAML without its comments: a comment may name what the workflow must
   not do. */
const LIVE = WF.split("\n").map((l) => l.replace(/(^|\s)#.*$/, "")).join("\n");
const SCRIPT = "scripts/ops/move-pool-consent.js";

test("it starts only by hand: workflow_dispatch, and no other trigger", () => {
  const on = LIVE.match(/\non:\n([\s\S]*?)\n\S/);
  assert.ok(on, "no `on:` block");
  const triggers = on[1].split("\n").filter((l) => /^  \S/.test(l)).map((l) => l.trim().replace(/:.*$/, ""));
  assert.deepStrictEqual(triggers, ["workflow_dispatch"]);
  assert.doesNotMatch(LIVE, /\bcron:/, "a schedule");
});

test("a dry run by default: `apply` is a boolean input, false unless ticked", () => {
  assert.match(LIVE, /apply:\n\s+description: [^\n]+\n\s+type: boolean\n\s+required: true\n\s+default: false/);
});

test("--apply is passed only when the input is true, through the environment", () => {
  assert.match(LIVE, /MOVE_APPLY: \$\{\{ github\.event\.inputs\.apply == 'true' && '1' \|\| '0' \}\}/);
  const run = LIVE.match(/run: \|\n((?:\s{10,}[^\n]*\n?)+)$/);
  assert.ok(run, "the last step is no longer the script's run block");
  const lines = run[1].split("\n").map((l) => l.trim()).filter(Boolean);
  assert.deepStrictEqual(lines, [
    'if [ "$MOVE_APPLY" = "1" ]; then',
    "node " + SCRIPT + " --apply",
    "else",
    "node " + SCRIPT,
    "fi",
  ]);
  /* No expression is spliced into a shell line anywhere. */
  for (const m of LIVE.matchAll(/run: \|\n((?:\s{10,}[^\n]*\n?)+)/g)) assert.doesNotMatch(m[1], /\$\{\{/);
  for (const m of LIVE.matchAll(/run: (?!\|)([^\n]+)/g)) assert.doesNotMatch(m[1], /\$\{\{/);
});

test("--list is never passed: it prints session codes and client ids, and the log is public", () => {
  assert.doesNotMatch(LIVE, /--list/);
  const calls = [...LIVE.matchAll(/node\s+scripts\/[^\n]*/g)].map((m) => m[0].trim());
  assert.deepStrictEqual(calls.sort(), ["node " + SCRIPT, "node " + SCRIPT + " --apply"].sort());
});

test("the script it runs is dry by default, and without --list prints counts only", () => {
  const src = fs.readFileSync(path.join(ROOT, SCRIPT), "utf8");
  assert.match(src, /DRY RUN BY DEFAULT/);
  assert.match(src, /a === "--apply"/);
  /* Every line that prints a session key or a client id is behind --list. */
  for (const l of src.split("\n").filter((x) => /safeLabel\(/.test(x) && /log\(/.test(x))) {
    assert.match(l, /opts\.list/, "printed without --list: " + l.trim());
  }
});

/* The scopes of the (one) `permissions:` block: every non-empty line after it
   that is indented deeper, blank lines included in the walk, up to the next
   line at its indent or less. null when there is no such block. */
function permissionScopes(yml) {
  const lines = yml.split("\n");
  const at = lines.findIndex((l) => /^ *permissions:\s*$/.test(l));
  if (at < 0) return null;
  const indent = lines[at].match(/^ */)[0].length;
  const out = [];
  for (const l of lines.slice(at + 1)) {
    if (!l.trim()) continue;
    if (l.match(/^ */)[0].length <= indent) break;
    out.push(l.trim());
  }
  return out;
}

test("least privilege and pinned inputs, as in the other ops workflows", () => {
  assert.deepStrictEqual(permissionScopes(LIVE), ["contents: read"]);
  assert.deepStrictEqual(permissionScopes("jobs:\n  a:\n    permissions:\n      contents: read\n\n      id-token: write\n    steps:\n      - run: x\n"),
    ["contents: read", "id-token: write"]);
  assert.strictEqual(permissionScopes("jobs:\n  a:\n    permissions: write-all\n    steps:\n"), null, "an inline value is not a block of scopes");
  assert.strictEqual((LIVE.match(/permissions:/g) || []).length, 1);
  const uses = [...LIVE.matchAll(/uses: ([^\s]+)/g)].map((m) => m[1]);
  assert.ok(uses.length >= 2);
  for (const u of uses) assert.match(u, /@[0-9a-f]{40}$/, u + " is not pinned to a commit");
  assert.match(LIVE, /run: npm ci --no-audit --no-fund/);
  assert.match(LIVE, /secrets\.FIREBASE_SERVICE_ACCOUNT_CANAMED_69785/);
  assert.match(LIVE, /FIREBASE_DATABASE_URL: https:\/\/canamed-69785-default-rtdb\.europe-west1\.firebasedatabase\.app/);
  assert.match(LIVE, /cancel-in-progress: false/);
  assert.match(LIVE, /runs-on: ubuntu-latest/);
});

test("the pinned actions are the ones the other ops workflows use", () => {
  const other = fs.readFileSync(path.join(ROOT, ".github", "workflows", "cleanup-expired-credentials.yml"), "utf8");
  for (const m of LIVE.matchAll(/uses: ([^\s]+)/g)) assert.ok(other.includes("uses: " + m[1]), m[1] + " differs from cleanup-expired-credentials.yml");
});
