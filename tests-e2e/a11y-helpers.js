/* tests-e2e/a11y-helpers.js
 *
 * Shared axe-core helpers for the a11y project (a11y.spec.js,
 * a11y-states.spec.js, a11y-reduced-motion.spec.js). Not a spec: the a11y
 * project's testMatch only picks up files ending in ".spec.js".
 *
 * Failure threshold: serious + critical findings fail the test; moderate and
 * minor ones are attached to the report as "a11y-warning" annotations.
 *
 * No axe RULE is ever disabled here. When one node must be left out of a scan
 * (a known issue too large to fix in the PR that found it), pass it to runAxe
 * as { selector, rule, reason, followUp }: the node is excluded from that
 * scan only, the reason is printed in the report, and the same entry must be
 * listed under "Known issues" in ARCHITECTURE/ACCESSIBILITY_AUDIT.md.
 */

// @ts-check
const AxeBuilder = require("@axe-core/playwright").default;

const FAIL_IMPACTS = new Set(["serious", "critical"]);
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

/**
 * Wait for in-flight CSS animations to finish, so axe samples the settled
 * colours rather than a mid-fade blend (the view-in fade animates opacity,
 * and a half-faded foreground fails colour-contrast though the static design
 * clears it). Infinite animations are skipped; the wait is capped at 1.5 s.
 */
async function waitForAnimationsToSettle(page) {
  await page.evaluate(async () => {
    const all = (document.getAnimations && document.getAnimations()) || [];
    const finite = all.filter((a) => {
      const eff = a.effect && a.effect.getTiming ? a.effect.getTiming() : null;
      return !eff || eff.iterations !== Infinity;
    });
    const deadlines = finite.map((a) => a.finished.catch(() => {}));
    const cap = new Promise((r) => setTimeout(r, 1500));
    await Promise.race([Promise.all(deadlines), cap]);
  });
}

function formatViolations(list) {
  return list.flatMap((v) => {
    const head = `  [${v.impact}] ${v.id}: ${v.help}\n     ${v.helpUrl}`;
    const nodes = (v.nodes || []).map((n) => {
      const summary = (n.failureSummary || "").replace(/\s+/g, " ").trim();
      return `       - ${n.target.join(" ")}\n         ${summary}`;
    });
    return [head, ...nodes];
  }).join("\n");
}

/**
 * Run axe (WCAG 2.1 A + AA tags) and throw on any serious/critical finding.
 *
 * @param {import("@playwright/test").Page} page
 * @param {{ tags?: string[], include?: string,
 *           exclude?: { selector: string, rule: string, reason: string, followUp: string }[] }} [opts]
 * @returns {Promise<any[]>} every violation, for logWarnings()
 */
async function runAxe(page, opts) {
  const o = opts || {};
  await waitForAnimationsToSettle(page);
  let builder = new AxeBuilder({ page }).withTags(o.tags || WCAG_TAGS);
  if (o.include) builder = builder.include(o.include);
  for (const ex of o.exclude || []) {
    if (!ex.reason || !ex.followUp) {
      throw new Error(`runAxe: excluding ${ex.selector} needs a reason and a follow-up link`);
    }
    builder = builder.exclude(ex.selector);
  }
  const { violations } = await builder.analyze();
  const blocking = violations.filter((v) => FAIL_IMPACTS.has(v.impact));
  if (blocking.length > 0) {
    throw new Error(
      `axe-core found ${blocking.length} serious/critical violation(s) on ${page.url()}:\n` +
      formatViolations(blocking)
    );
  }
  return violations;
}

function logWarnings(testInfo, page, violations, label) {
  const warnings = violations.filter((v) => !FAIL_IMPACTS.has(v.impact));
  if (warnings.length > 0) {
    const summary = warnings.map((v) => `  [${v.impact || "n/a"}] ${v.id}: ${v.help}`).join("\n");
    testInfo.annotations.push({
      type: "a11y-warning",
      description: `${warnings.length} non-blocking axe finding(s) on ${label || page.url()}:\n${summary}`
    });
  }
}

/** runAxe + logWarnings in one call, labelled with the state's name. */
async function scan(page, testInfo, label, opts) {
  const v = await runAxe(page, opts);
  logWarnings(testInfo, page, v, label);
  return v;
}

module.exports = { FAIL_IMPACTS, WCAG_TAGS, waitForAnimationsToSettle, runAxe, logWarnings, scan };
