/* lti-admin-guide.test.js
 *
 * docs/LTI_ADMIN_GUIDE.md is what an LMS administrator acts on: the values
 * they type into Moodle or Sakai, and the limits they plan a course around.
 * A guide that has drifted from the code sends a real registration to the
 * wrong address or promises a figure the deployment does not have. These
 * tests pin each such statement to its source. SECURITY.md's scope is pinned
 * here too, for the same reason: it is a promise about what is covered.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const PLATFORM = path.join(ROOT, "docs", "Third_session", "PBL_platform");
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), "utf8");
const GUIDE = read("docs", "LTI_ADMIN_GUIDE.md");

test("the guide is linked from the root README and from the gateway's README", () => {
  assert.match(read("README.md"), /\]\(docs\/LTI_ADMIN_GUIDE\.md\)/);
  assert.match(read("lti", "README.md"), /\]\(\.\.\/docs\/LTI_ADMIN_GUIDE\.md\)/);
});

test("every relative link in the guide points at a file that exists", () => {
  const links = [...GUIDE.matchAll(/\]\((?!https?:|#)([^)#\s]+)(?:#[^)]*)?\)/g)].map((m) => m[1]);
  assert.ok(links.length >= 5, "the guide's links were not found; the pattern has drifted");
  for (const link of links) {
    assert.ok(fs.existsSync(path.join(ROOT, "docs", link)), "docs/LTI_ADMIN_GUIDE.md links to a missing file: " + link);
  }
});

test("the gateway address in the guide is the one the platform itself calls", () => {
  const cfg = fs.readFileSync(path.join(PLATFORM, "firebase-config.js"), "utf8");
  const m = /window\.CANAMED_LTI_GATEWAY\s*=\s*\{\s*url:\s*"([^"]+)"/.exec(cfg);
  assert.ok(m, "firebase-config.js no longer sets CANAMED_LTI_GATEWAY.url; the guide's address has no source");
  assert.ok(GUIDE.includes(m[1]), "the guide does not give the deployed gateway address " + m[1]);
  const inGuide = [...GUIDE.matchAll(/https:\/\/[a-z0-9.-]+\.scw\.cloud[^\s`)]*/g)].map((x) => x[0]);
  assert.deepStrictEqual([...new Set(inGuide)], [m[1]], "the guide names a gateway address the platform does not use");
});

test("the registration values in the guide are the gateway's real paths", async () => {
  const gw = await import("../lti/src/gateway.mjs");
  const env = {
    LTI_BASE_URL: "https://lti.example.test", LTI_APP_ORIGIN: "https://app.example.test",
    LTI_STATE_SECRET: "s".repeat(48),
    LTI_REGISTRATIONS: JSON.stringify([{ issuer: "https://lms.example.test", clientId: "c",
      authLoginUrl: "https://lms.example.test/auth", jwksUrl: "https://lms.example.test/jwks",
      tokenUrl: "https://lms.example.test/token", deploymentIds: ["1"] }]),
    LTI_PUBLIC_JWKS: JSON.stringify({ keys: [{ kty: "RSA", n: "abc", e: "AQAB", kid: "tool-1" }] })
  };
  const deps = { log: () => {} };
  for (const name of ["launch", "login", "jwks"]) {
    assert.ok(GUIDE.includes("`<gateway>/" + name + "`"), "the guide does not give <gateway>/" + name);
  }
  // Each is an address the gateway answers (not 404); a path it does not have is the control.
  const status = async (p, method) => (await gw.handleRequest(new Request("https://lti.example.test" + p, { method }), env, deps)).status;
  assert.strictEqual(await status("/jwks", "GET"), 200);
  assert.notStrictEqual(await status("/login", "GET"), 404);
  assert.notStrictEqual(await status("/launch", "POST"), 404);
  assert.strictEqual(await status("/register", "GET"), 404);
});

test("the lifetimes in the guide are the gateway's", async () => {
  const { LIMITS } = await import("../lti/src/gateway.mjs");
  assert.ok(GUIDE.includes("lasts " + LIMITS.STATE_TTL_S / 60 + " minutes"), "launch cookie lifetime");
  assert.ok(GUIDE.includes("short-lived ticket (" + LIMITS.TICKET_TTL_S / 60 + " minutes)"), "ticket lifetime");
  assert.ok(GUIDE.includes("valid " + LIMITS.GRANT_TTL_S / 3600 + " hours"), "completion pass lifetime");
  assert.ok(GUIDE.includes("at most " + LIMITS.MAX_NAME_CHARS + " characters"), "first-name limit");
});

test("the sentences the guide quotes from the error page are the ones the gateway shows", () => {
  const src = read("lti", "src", "gateway.mjs");
  const quoted = [...GUIDE.matchAll(/^\| ([^|]+?) \| [^|]+ \|$/gm)].map((m) => m[1])
    .filter((cell) => /\.$/.test(cell) && /^[A-Z]/.test(cell));
  assert.ok(quoted.length >= 6, "the error table was not found in the guide");
  for (const sentence of quoted) {
    assert.ok(src.includes(sentence), "the gateway no longer says: \"" + sentence + "\"");
  }
  assert.ok(src.includes("This link could not be opened"));
  assert.ok(GUIDE.includes("This link could not be opened"));
});

test("the browsers the guide lists are the projects that run the LTI specs", () => {
  // Read as text: the config requires @playwright/test, which the unit suite
  // must not need.
  const cfg = read("playwright.config.js");
  const table = [...GUIDE.matchAll(/^\| `([a-z-]+)` \| (?:Playwright's )?"([^"]+)" profile/gm)];
  const guide = Object.fromEntries(table.map((m) => [m[1], m[2]]));
  assert.strictEqual(Object.keys(guide).length, 6, "the browser table was not read");
  const SPECS = ["lti-launch-handoff", "lti-completion-report"];
  for (const [project, device] of Object.entries(guide)) {
    const at = cfg.indexOf('name: "' + project + '"');
    assert.ok(at > 0, "playwright.config.js has no project " + project);
    const next = cfg.indexOf("name: \"", at + 1);
    const block = cfg.slice(at, next < 0 ? undefined : next);
    assert.ok(block.includes('devices["' + device + '"]'), project + " no longer uses the \"" + device + "\" profile");
    const match = /testMatch:\s*\/(.+)\/\s*$/m.exec(block);
    const ignore = /testIgnore:\s*\/(.+)\/\s*$/m.exec(block);
    assert.ok(match || ignore, project + ": neither testMatch nor testIgnore was read");
    for (const spec of SPECS) {
      const file = "tests-e2e/" + spec + ".spec.js";
      if (match) assert.ok(new RegExp(match[1]).test(file), project + " does not run " + file);
      if (ignore) assert.ok(!new RegExp(ignore[1]).test(file), project + " ignores " + file);
    }
  }
  assert.match(GUIDE, /not runs on a\s+real iPhone, iPad or Android phone/);
});

test("the capacity figures are the operator policy's", () => {
  const policy = fs.readFileSync(path.join(PLATFORM, "ARCHITECTURE", "OPERATOR_POLICY.md"), "utf8");
  assert.match(policy, /simultaneous connections \| 100 \| one tab = one connection; a 30-student session uses ~32/);
  assert.match(GUIDE, /\*\*100 simultaneous database connections\*\*/);
  assert.match(GUIDE, /a session of 30\s+students uses about 32/);
});

test("the guide states the limits plainly: alpha, no SLA, English only, attendance-grade", () => {
  assert.match(read("README.md"), /Status: alpha/);
  assert.match(GUIDE, /\*\*The platform is in alpha\*\*/);
  assert.match(GUIDE, /no service-level agreement/);
  assert.match(GUIDE, /\*\*The workshop interface is in English only\.\*\*/);
  assert.match(GUIDE, /attendance, not as assessment/);
  assert.match(GUIDE, /never reads the e-mail address/);
  assert.match(GUIDE, /self-attested/);
});

test("SECURITY.md lists the gateway and the proxy as in scope", () => {
  const sec = read("SECURITY.md");
  const inScope = sec.slice(sec.indexOf("**In scope:**"), sec.indexOf("**Out of scope:**"));
  assert.ok(inScope.length > 0, "SECURITY.md no longer has an In scope / Out of scope pair");
  for (const dir of ["lti", "proxy"]) {
    assert.ok(fs.existsSync(path.join(ROOT, dir, "README.md")), dir + "/README.md is gone");
    assert.ok(inScope.includes("`" + dir + "/`"), "SECURITY.md: `" + dir + "/` is not in scope");
    assert.ok(inScope.includes("(" + dir + "/README.md)"), "SECURITY.md: no link to " + dir + "/README.md");
  }
});

test("every sentence the gateway's error page can show has a row in the guide", () => {
  /* The other direction of the test above: an administrator looking up the
     sentence on the page must find it. */
  const src = read("lti", "src", "gateway.mjs");
  const shown = new Set([...src.matchAll(/(?:HttpError\(\d+,|errorPage\(\d+,) "([^"]+)"/g)].map((m) => m[1]));
  assert.ok(shown.size >= 9, "the gateway's error sentences were not found (" + shown.size + ")");
  for (const sentence of shown) {
    assert.ok(GUIDE.includes("| " + sentence + " |"), "the guide has no row for: " + sentence);
  }
});
