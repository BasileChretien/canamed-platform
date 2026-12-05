/* tests/admin-remove-student.test.js
 *
 * "Remove from the waiting list" (adminRemoveStudent, script-admin.js)
 * deleted the participant's pool row best-effort and dropped them from the
 * dashboard's local list whatever the database answered, so a refused delete
 * looked like a success. Review of #508, round 3, finding 7: the rules there
 * give facilitators a delete-only write on pool/$clientId, and the dashboard
 * now forgets the row only once the delete has landed; a refusal is said in a
 * toast and the row stays on screen.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ADMIN = fs.readFileSync(path.join(__dirname, "..", "docs", "Third_session",
  "PBL_platform", "script-admin.js"), "utf8");

function fnSource(src, name) {
  const at = src.indexOf("function " + name + "(");
  assert.ok(at >= 0, "function " + name + " must exist");
  let depth = 0, started = false;
  for (let i = at; i < src.length; i++) {
    const c = src[i];
    if (c === "{") { depth++; started = true; }
    else if (c === "}") { depth--; if (started && depth === 0) return src.slice(at, i + 1); }
  }
  throw new Error("unterminated " + name);
}

function run(removeResult) {
  const out = { toasts: [], renders: 0 };
  const sandbox = {
    adminSeenPool: { cA: { entry: { name: "Aiko" } } },
    confirm: () => true,
    refPool: { child: () => ({ remove: () => removeResult }) },
    renderPrestart: () => { out.renders++; },
    toast: (m) => out.toasts.push(m),
    console: { error() {} },
  };
  vm.createContext(sandbox);
  vm.runInContext(fnSource(ADMIN, "adminRemoveStudent"), sandbox);
  vm.runInContext("adminRemoveStudent('cA')", sandbox);
  return new Promise((r) => setTimeout(r, 10)).then(() => Object.assign(out, { seen: sandbox.adminSeenPool }));
}

test("a delete that lands: the row leaves the dashboard", async () => {
  const out = await run(Promise.resolve());
  assert.deepStrictEqual(Object.keys(out.seen), []);
  assert.strictEqual(out.renders, 1);
  assert.deepStrictEqual(out.toasts, []);
});

test("a refused delete: the row stays, and the facilitator is told", async () => {
  const out = await run(Promise.reject(Object.assign(new Error("denied"), { code: "PERMISSION_DENIED" })));
  assert.deepStrictEqual(Object.keys(out.seen), ["cA"], "the row is not dropped locally");
  assert.strictEqual(out.renders, 0);
  assert.strictEqual(out.toasts.length, 1);
  assert.match(out.toasts[0], /Could not remove Aiko from the waiting list/);
});
