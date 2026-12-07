/* tests/erasure-ledger-shapes.test.js
 *
 * The suppression list (`erasures/`) as the restore reads it.
 *
 * A record's `records`, `clientIds` and `stableIds` are lists. Read with
 * .val(), a list comes back as an array or, for some keys, as a keyed object,
 * and both are read (lib/keyed.js). Anything ELSE is a malformed ledger: the
 * restore cannot tell which participant it was meant to keep out, so it stops
 * before writing anything (fail closed), and says which record and which field
 * without printing the value. An entry of a `records` list that is not a
 * record (a hole, a string) applies to no session: it is counted, and listed
 * as not applicable, never dropped without a word.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { applySuppression } = require("../scripts/lib/suppression");
const { runOpsScript, at } = require("./fixtures/run-ops-script");

const NOW = Date.UTC(2026, 11, 7, 12);
const DAY = 86400000;

function withDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "canamed-ledger-shapes-"));
  try { return fn(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
function snapshotFile(dir, sessions) {
  const file = path.join(dir, "snapshot.json");
  fs.writeFileSync(file, JSON.stringify({ backupTakenAt: new Date(NOW - 5 * DAY).toISOString(),
    databaseUrl: "https://fake-rtdb.example.test", sessions }));
  return file;
}
const restore = (file, tree, extraEnv) => runOpsScript("restore-sessions.js",
  { tree, now: NOW, args: ["--file", file], env: Object.assign({ RESTORE_CONFIRM: "1" }, extraEnv || {}) });

const SNAP = () => ({ K: { pool: [null, null, null, { name: "x" }], clientMapping: [null, null, null, "u1"] } });
const SNAP_UNMAPPED = () => ({ K: { pool: [null, null, null, { name: "x" }] } });

test("applySuppression: a clientIds or stableIds that is neither a list nor a map throws (fail closed), naming the field", () => {
  const payload = { sessions: SNAP_UNMAPPED() };
  for (const [field, bad] of [["clientIds", "3"], ["clientIds", 3], ["stableIds", "s1"], ["stableIds", true]]) {
    assert.throws(() => applySuppression(payload, [{ locationKey: "K", uid: null, [field]: bad }]),
      (e) => e.message.includes(field) && !e.message.includes(String(bad)), `${field}=${JSON.stringify(bad)}`);
  }
  /* Absent or null is "no ids", as it always was. */
  const ok = applySuppression(payload, [{ locationKey: "K", uid: null, clientIds: ["3"], stableIds: null }]);
  assert.deepStrictEqual(ok.applied[0].paths, ["pool/3"]);
});

test("REAL restore: a record whose clientIds is a string stops the restore before any write; pool/3 is not restored", () => {
  withDir((dir) => {
    const file = snapshotFile(dir, SNAP_UNMAPPED());
    for (const bad of ["3", 3, "cSECRETvalue0001"]) {
      const r = restore(file, { erasures: { e1: { records: [{ locationKey: "K", uid: null, clientIds: bad }] } } });
      assert.notStrictEqual(r.code, 0, r.out);
      assert.deepStrictEqual(r.writes, [], "something was written: " + r.out);
      assert.strictEqual(at(r.tree, "sessions/K/pool/3"), null);
      assert.match(r.out, /erasures\/e1/, "the message must name the erasures key");
      assert.match(r.out, /clientIds/, "the message must name the field");
      assert.ok(!r.out.includes("cSECRETvalue0001"), "the message printed the field's value");
    }
  });
});

test("REAL restore: a stableIds or a records value that is neither a list nor a map stops the restore too", () => {
  withDir((dir) => {
    const file = snapshotFile(dir, SNAP());
    const cases = [
      [{ e2: { records: [{ locationKey: "K", uid: "u1", stableIds: "sX" }] } }, /stableIds/],
      [{ e3: { records: "not-a-list" } }, /records/],
      [{ e4: { records: 7 } }, /records/],
    ];
    for (const [erasures, field] of cases) {
      const r = restore(file, { erasures });
      assert.notStrictEqual(r.code, 0, r.out);
      assert.deepStrictEqual(r.writes, [], "something was written: " + r.out);
      assert.match(r.out, new RegExp("erasures/" + Object.keys(erasures)[0]));
      assert.match(r.out, field);
      assert.ok(!r.out.includes("not-a-list"), "the message printed the field's value");
    }
  });
});

test("REAL restore: a hole or a non-record in a records list is counted and listed as not applicable, as at base", () => {
  withDir((dir) => {
    const file = snapshotFile(dir, SNAP());
    const r = restore(file, { erasures: { e1: { records: [null, { locationKey: "K", uid: "u1" }, "x"] } } });
    assert.strictEqual(r.code, 0, r.out);
    assert.match(r.out, /Suppression list: 3 record\(s\)/);
    assert.match(r.out, /Not applicable to this archive: 2 record\(s\)/);
    assert.strictEqual(at(r.tree, "sessions/K/pool/3"), null, "the real record was not applied");
  });
});

test("REAL restore: a malformed record is reported as MALFORMED, not as an unreadable list; same exit code", () => {
  withDir((dir) => {
    const file = snapshotFile(dir, SNAP_UNMAPPED());
    const r = restore(file, { erasures: { e1: { records: [{ locationKey: "K", uid: null, clientIds: "3" }] } } });
    assert.strictEqual(r.code, 3, r.out);
    assert.doesNotMatch(r.out, /could not read/i, "the list WAS read: the operator is told the wrong thing");
    assert.doesNotMatch(r.out, /looks exactly like an\s+empty one/, "the unreadable-list explanation does not apply");
    assert.match(r.out, /malformed/i);
    assert.match(r.out, /erasures\/e1/);
    assert.match(r.out, /clientIds/);
    assert.match(r.out, /[Nn]othing (was|has been) written/);
    assert.match(r.out, /repair/i, "the operator must be told what to do");
  });
});

test("REAL restore: a malformed record for ANOTHER session blocks this restore too (fail closed), dry run included, and says so", () => {
  withDir((dir) => {
    const file = snapshotFile(dir, SNAP());
    const erasures = { e9: { records: [{ locationKey: "OTHER", uid: null, clientIds: 3 }] } };
    for (const env of [{}, { RESTORE_CONFIRM: "0" }]) {
      const r = restore(file, { erasures }, env);
      assert.strictEqual(r.code, 3, r.out);
      assert.deepStrictEqual(r.writes, [], "something was written: " + r.out);
      assert.strictEqual(at(r.tree, "sessions/K"), null, "K was restored past a malformed ledger");
      assert.match(r.out, /every restore/i, "the message must say one malformed record blocks every restore");
    }
  });
  const src = fs.readFileSync(path.join(__dirname, "..", "scripts", "restore-sessions.js"), "utf8");
  assert.match(src.slice(0, src.indexOf('"use strict"')), /malformed[^]*every restore/i,
    "the header must say that one malformed record, for any session, blocks every restore");
});
