#!/usr/bin/env node
/* ensure-hosting-build-deps.js — install tools/hosting-build if it is missing
 * or behind its lock.
 *
 * scripts/build-hosting.js takes its two parsers (acorn, css-tree) from
 * tools/hosting-build, which has its own package and lock so the production
 * deploy job installs those and nothing else. A root `npm ci` therefore does
 * not install them. This runs as `pretest`, so `npm test` works in a fresh
 * checkout or worktree without a second command to remember. CI installs the
 * directory with an explicit step and does not rely on this.
 *
 * It installs only when it has to: nothing is run when every package the lock
 * names is present at the locked version.
 */

"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const DIR = path.resolve(__dirname, "..", "..", "tools", "hosting-build");

/* The names of the locked packages that are missing or at another version. */
function behind(dir) {
  const lock = JSON.parse(fs.readFileSync(path.join(dir, "package-lock.json"), "utf8"));
  const out = [];
  for (const [key, entry] of Object.entries(lock.packages)) {
    if (!key) continue;
    let installed = null;
    try {
      installed = JSON.parse(fs.readFileSync(path.join(dir, key, "package.json"), "utf8")).version;
    } catch (_) {
      installed = null;
    }
    if (installed !== entry.version) out.push(key.replace(/^node_modules\//, ""));
  }
  return out;
}

if (require.main === module) {
  const missing = behind(DIR);
  if (missing.length) {
    console.log("tools/hosting-build: installing " + missing.join(", ") + " from its lock");
    const result = spawnSync("npm", ["ci", "--no-audit", "--no-fund", "--ignore-scripts"], {
      cwd: DIR,
      stdio: "inherit",
      shell: process.platform === "win32"
    });
    if (result.status !== 0) {
      console.error("tools/hosting-build: install failed. Run by hand: npm ci --prefix tools/hosting-build --ignore-scripts");
      process.exit(result.status || 1);
    }
  }
}

module.exports = { behind, DIR };
