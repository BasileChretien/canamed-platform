/* playwright-build-server.js — does this Playwright run need the server that
 * builds and serves the deploy build?
 *
 * playwright.config.js starts two servers: one on the source folder, and one
 * on the output of scripts/build-hosting.js for the projects that test what
 * is deployed. The second one is not reused and has a port of its own, so
 * starting it for a run that never uses it would make that run depend on a
 * free port and on a build it does not test. This decides, from the command
 * line, whether one of the build's projects is going to run.
 *
 * Kept out of the config so the unit suite can test it without loading
 * @playwright/test.
 */

"use strict";

/* The projects whose baseURL is the build server. playwright.config.js must
   give exactly these the build URL; tests/build-hosting.test.js checks it. */
const BUILD_PROJECTS = ["chromium-stripped", "perf"];

/* The projects named on a Playwright command line: `--project=a`,
   `--project a b`. An empty list means none was named, which is all of them. */
function selectedProjects(argv) {
  const names = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith("--project=")) {
      names.push(arg.slice("--project=".length));
    } else if (arg === "--project") {
      while (i + 1 < argv.length && !argv[i + 1].startsWith("-")) names.push(argv[++i]);
    }
  }
  return names;
}

/* Playwright matches a project name case-insensitively and lets `*` stand
   for any run of characters. */
function matchesProject(pattern, name) {
  const parts = pattern.toLowerCase().split("*");
  const text = name.toLowerCase();
  if (parts.length === 1) return text === parts[0];
  if (!text.startsWith(parts[0])) return false;
  let at = parts[0].length;
  for (let i = 1; i < parts.length - 1; i++) {
    const found = text.indexOf(parts[i], at);
    if (found < 0) return false;
    at = found + parts[i].length;
  }
  const last = parts[parts.length - 1];
  return text.length - last.length >= at && text.endsWith(last);
}

function needsBuildServer(argv) {
  const names = selectedProjects(argv);
  if (names.length === 0) return true;
  return names.some((pattern) => BUILD_PROJECTS.some((name) => matchesProject(pattern, name)));
}

module.exports = { BUILD_PROJECTS, selectedProjects, matchesProject, needsBuildServer };
