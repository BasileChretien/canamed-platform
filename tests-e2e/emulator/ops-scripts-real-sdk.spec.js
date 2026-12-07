/* tests-e2e/emulator/ops-scripts-real-sdk.spec.js
 *
 * The two hand-run ops scripts, through their REAL main(), with the real
 * firebase-admin SDK and the real REST readers, against the local Realtime
 * Database emulator:
 *
 *   scripts/ops/move-pool-consent.js       (phase 2 of the consent move, #512)
 *   scripts/ops/lock-unbound-client-ids.js (#508)
 *
 * Their unit tests (tests/move-pool-consent.test.js,
 * tests/lock-unbound-client-ids.test.js) drive run() with fakes; nothing there
 * shows that main() wires the SDK's transactions and the REST shallow reads
 * the way the fakes assume. Here each script is spawned as a child process,
 * pointed at the emulator by FIREBASE_DATABASE_EMULATOR_HOST and
 * FIREBASE_DATABASE_EMULATOR_NS (scripts/lib/db-target.js; with no production
 * credential or URL in its environment, which that module refuses to combine),
 * and run three times: a dry run (nothing changes, the counts are printed),
 * --apply (the data afterwards is asserted EXACTLY, and the exit code), and
 * --apply again (a no-op).
 *
 * Each test has a namespace of its own (`?ns=`), seeded as the emulator owner:
 * the scripts walk EVERY session in the database, so they must not see the
 * sessions the other specs leave in the shared namespace. The owner token
 * bypasses the rules, as the Admin SDK does in production; no allow/deny
 * verdict is settled here.
 */

// @ts-check
const { test, expect } = require("./fixtures.js");
const { execFile } = require("node:child_process");
const path = require("node:path");
const { effectiveConsent } = require("../../docs/Third_session/PBL_platform/lib.js");
const { LOCKED_CLIENT_MAPPING } = require("../../scripts/lib/locked-mapping.js");

const EMU_HOST = "127.0.0.1:9000";
const ROOT = path.join(__dirname, "..", "..");
const OWNER = { Authorization: "Bearer owner", "Content-Type": "application/json" };
const clone = (v) => JSON.parse(JSON.stringify(v));
const uniqNs = (tag) => "ops-sdk-" + tag + "-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

async function putRoot(ns, tree) {
  const r = await fetch(`http://${EMU_HOST}/.json?ns=${ns}`, { method: "PUT", headers: OWNER, body: JSON.stringify(tree) });
  if (!r.ok) throw new Error("owner PUT / -> HTTP " + r.status);
}
async function readRoot(ns) {
  const r = await fetch(`http://${EMU_HOST}/.json?ns=${ns}`, { headers: OWNER });
  if (!r.ok) throw new Error("owner GET / -> HTTP " + r.status);
  return r.json();
}

/* The script's environment: the emulator, and none of the production
   variables (db-target.js would refuse to start with any of them). */
function scriptEnv(ns) {
  const env = Object.assign({}, process.env);
  for (const k of ["GOOGLE_APPLICATION_CREDENTIALS_JSON", "GOOGLE_APPLICATION_CREDENTIALS", "FIREBASE_DATABASE_URL"]) delete env[k];
  env.FIREBASE_DATABASE_EMULATOR_HOST = EMU_HOST;
  env.FIREBASE_DATABASE_EMULATOR_NS = ns;
  return env;
}
/* The first line of every run says which database it is against (round 4). */
const targetLine = (ns) => "TARGET: LOCAL EMULATOR " + EMU_HOST + " ns=" + ns + " -- not production";
const firstLine = (out) => out.split(/\r?\n/)[0];

function runScript(script, args, env) {
  return new Promise((resolve) => {
    execFile(process.execPath, [path.join(ROOT, "scripts", "ops", script), ...args], { cwd: ROOT, env, timeout: 60_000 },
      (err, stdout, stderr) => resolve({
        code: err ? (typeof err.code === "number" ? err.code : -1) : 0,
        out: String(stdout), err: String(stderr)
      }));
  });
}

// ─────────────────────────────────────────── move-pool-consent.js

const YES = { workshop: true, research: true, transcript: true, verification: true, version: "PIS-v13-2026-12", at: 100 };
const NO = { workshop: true, research: false, transcript: false, verification: true, version: "PIS-v13-2026-12", at: 200 };
const OLD_YES = { workshop: true, research: true, version: "PIS-v12-2026-10", at: 50 };
const row = (name, consent) => Object.assign({ name, university: "Caen", year: 3, english: "B2", at: 1 },
  consent === undefined ? {} : { consent });

function moveSeed() {
  return {
    sessions: {
      OPEN01: {
        created: { at: 1 },
        pool: {
          cA: row("Ann", YES),          // no record at the node: copied
          cB: row("Ben", NO),           // the node says YES: merged (research false)
          cC: row("Cy", YES),           // the node already holds the merge: nothing to write
          cD: row("Di", "garbage"),     // not a record: left alone
          cE: row("Eve"),               // no pool copy at all
        },
      },
      SHUT01: { created: { at: 1 }, closed: { at: 9 }, pool: { cF: row("Fay", NO) } },   // a CLOSED session
    },
    orgs: { partner: { sessions: { ORG001: { created: { at: 1 }, pool: { cG: row("Gus", OLD_YES) } } } } },
    consents: { OPEN01: { cB: YES, cC: YES, cE: NO } },
  };
}
function moveExpected() {
  const t = moveSeed();
  for (const cid of ["cA", "cB", "cC"]) delete t.sessions.OPEN01.pool[cid].consent;
  delete t.sessions.SHUT01.pool.cF.consent;
  delete t.orgs.partner.sessions.ORG001.pool.cG.consent;
  t.consents.OPEN01.cA = YES;
  t.consents.OPEN01.cB = effectiveConsent(NO, YES);
  t.consents.SHUT01 = { cF: NO };
  t.consents.orgs = { partner: { ORG001: { cG: OLD_YES } } };
  return t;
}

test("move-pool-consent.js, real main() and SDK on the emulator: dry run, --apply, then a no-op", async () => {
  test.setTimeout(180_000);
  const ns = uniqNs("move");
  const env = scriptEnv(ns);
  await putRoot(ns, moveSeed());
  expect(await readRoot(ns), "fixture: the seed went in as written").toEqual(moveSeed());

  /* Dry run: nothing changes; the counts are printed. */
  const dry = await runScript("move-pool-consent.js", [], env);
  expect(dry.err, "stderr of the dry run").toBe("");
  expect(dry.code).toBe(0);
  expect(firstLine(dry.out), "the first line names the emulator").toBe(targetLine(ns));
  expect(dry.out).toContain("sessions: 3 (open and closed, both trees)");
  expect(dry.out).toContain("pool rows holding a consent record: 6 (to copy: 3, to merge: 1, already at their node: 1, left alone: 1)");
  expect(dry.out).toContain("dry run: nothing written");
  expect(await readRoot(ns), "the dry run changed the database").toEqual(moveSeed());

  /* --apply: every record at its node, every pool copy gone but the non-record. */
  const apply = await runScript("move-pool-consent.js", ["--apply"], env);
  expect(apply.err, "stderr of --apply").toBe("");
  expect(apply.code, "exit code of --apply").toBe(0);
  expect(firstLine(apply.out)).toBe(targetLine(ns));
  expect(apply.out).toContain("moved: 5");
  expect(apply.out).not.toMatch(/not verified/);
  const after = await readRoot(ns);
  expect(after).toEqual(moveExpected());
  expect(after.consents.OPEN01.cB.research, "the pool copy's refusal stands at the node").toBe(false);
  for (const secret of ["Ann", "Ben", "cA", "cB", "PIS-v1", "garbage", "OPEN01", "SHUT01", "ORG001"]) {
    expect(dry.out + apply.out, "printed " + secret).not.toContain(secret);
  }

  /* Again: nothing left to move but the non-record; the data is unchanged. */
  const again = await runScript("move-pool-consent.js", ["--apply"], env);
  expect(again.code).toBe(0);
  expect(again.out).toContain("pool rows holding a consent record: 1 (to copy: 0, to merge: 0, already at their node: 0, left alone: 1)");
  expect(again.out).toContain("moved: 0");
  expect(await readRoot(ns), "the second run changed something").toEqual(moveExpected());

  /* --list adds the session keys, and only those. */
  await putRoot(ns, moveSeed());
  const listed = await runScript("move-pool-consent.js", ["--list"], env);
  expect(listed.code).toBe(0);
  expect(listed.out).toMatch(/OPEN01: 3 record\(s\) in pool rows/);
  expect(listed.out).toMatch(/SHUT01: 1 record\(s\) in pool rows/);
  expect(listed.out).toMatch(/orgs\/partner\/ORG001: 1 record\(s\) in pool rows/);
});

// ─────────────────────────────────────── lock-unbound-client-ids.js

function lockSeed() {
  return {
    sessions: {
      LOCK01: {
        created: { at: 1 },
        clientMapping: { cMapped: "uid-real-0001" },                 // already bound: left alone
        pool: { cRow: row("Rowan"), cMapped: row("Mapped") },        // a pool row only
        poll: { cPoll: { q1: 3, at: 5 } },                           // the session-level poll
        rooms: {
          r1: {
            tests: { cTest: { pre: { score: 1 } } },
            survey: { cSurv: { a1: 4 } },
            answers: { sections: { s1: { e1: { cid: "cAns", text: "an answer", at: 7 } } } },
          },
        },
      },
      LOCK02: {                                                      // CLOSED: skipped
        created: { at: 1 }, closed: { at: 9 },
        pool: { cClosed: row("Cleo") },
        rooms: { r1: { tests: { cClosedT: { pre: { score: 2 } } } } },
      },
    },
    orgs: { partner: { sessions: { LORG01: { created: { at: 1 }, rooms: { r2: { tests: { cOrgT: { post: { score: 3 } } } } } } } } },
  };
}
function lockExpected() {
  const t = lockSeed();
  const L = LOCKED_CLIENT_MAPPING;
  t.sessions.LOCK01.clientMapping = { cMapped: "uid-real-0001", cAns: L, cPoll: L, cRow: L, cSurv: L, cTest: L };
  t.orgs.partner.sessions.LORG01.clientMapping = { cOrgT: L };
  return t;
}

test("lock-unbound-client-ids.js, real main() and SDK on the emulator: dry run, --apply, then a no-op", async () => {
  test.setTimeout(180_000);
  const ns = uniqNs("lock");
  const env = scriptEnv(ns);
  await putRoot(ns, lockSeed());
  expect(await readRoot(ns), "fixture: the seed went in as written").toEqual(lockSeed());

  const dry = await runScript("lock-unbound-client-ids.js", [], env);
  expect(dry.err, "stderr of the dry run").toBe("");
  expect(dry.code).toBe(0);
  expect(firstLine(dry.out), "the first line names the emulator").toBe(targetLine(ns));
  expect(dry.out).toContain("sessions: 3 (2 open, 1 closed, skipped)");
  expect(dry.out).toContain("in open sessions: 6");
  expect(dry.out).toContain("dry run: nothing written");
  expect(await readRoot(ns), "the dry run changed the database").toEqual(lockSeed());

  const apply = await runScript("lock-unbound-client-ids.js", ["--apply"], env);
  expect(apply.err, "stderr of --apply").toBe("");
  expect(apply.code, "exit code of --apply").toBe(0);
  expect(firstLine(apply.out)).toBe(targetLine(ns));
  expect(apply.out).toContain("locked: 6");
  expect(apply.out).not.toContain("left alone");
  expect(await readRoot(ns)).toEqual(lockExpected());

  const again = await runScript("lock-unbound-client-ids.js", ["--apply"], env);
  expect(again.code).toBe(0);
  expect(again.out).toContain("in open sessions: 0");
  expect(again.out).toContain("locked: 0");
  expect(await readRoot(ns), "the second run changed something").toEqual(lockExpected());
});

// ─────────────────────── the SDK's transaction, as tests/move-pool-consent.test.js models it

/* fakeDb.transaction there assumes: update() is first called with the cached
   value (null: nothing listens on these paths); undefined on that call aborts
   without reaching the server; otherwise, when the server holds something, it
   is called again with that. This checks the assumption on the real SDK. */
const PROBE = `
const { initializeApp } = require("firebase-admin/app");
const { getDatabase } = require("firebase-admin/database");
const { emulatorCredential } = require("./scripts/lib/db-target");
const ns = process.env.FIREBASE_DATABASE_EMULATOR_NS;
const app = initializeApp({ credential: emulatorCredential(), databaseURL: "http://" + process.env.FIREBASE_DATABASE_EMULATOR_HOST + "?ns=" + ns });
const db = getDatabase(app);
(async () => {
  const out = {};
  const probe = async (name, path, fn) => {
    const calls = [];
    const r = await db.ref(path).transaction((cur) => { calls.push(cur); return fn(cur); });
    out[name] = { calls, committed: r.committed, value: r.snapshot.val() };
  };
  await probe("held", "probe/held", (cur) => (cur === null ? "from-null" : cur + "+1"));
  await probe("empty", "probe/empty", (cur) => (cur === null ? "written" : "never"));
  await probe("abortOnNull", "probe/kept", (cur) => (cur === null ? undefined : "changed"));
  process.stdout.write(JSON.stringify(out));
  process.exit(0);
})().catch((e) => { process.stderr.write(String(e && e.stack)); process.exit(1); });
`;

test("the real SDK runs a transaction as the unit tests' fake assumes (null first, abort on undefined is local)", async () => {
  test.setTimeout(60_000);
  const ns = uniqNs("probe");
  await putRoot(ns, { probe: { held: "server", kept: "server" } });
  const r = await new Promise((resolve) => {
    execFile(process.execPath, ["-e", PROBE], { cwd: ROOT, env: scriptEnv(ns), timeout: 30_000 },
      (err, stdout, stderr) => resolve({ err, out: String(stdout), stderr: String(stderr) }));
  });
  expect(r.stderr).toBe("");
  const out = JSON.parse(r.out);
  expect(out.held, "a held path: null first, then the server's value").toEqual(
    { calls: [null, "server"], committed: true, value: "server+1" });
  expect(out.empty, "an empty path: one call, with null").toEqual({ calls: [null], committed: true, value: "written" });
  expect(out.abortOnNull.calls, "undefined on the null first call: no second call").toEqual([null]);
  expect(out.abortOnNull.committed).toBe(false);
  const after = await readRoot(ns);
  expect(after.probe.kept, "an abort on the null first call reached the server").toBe("server");
});

// ─────────────────────────────────────────────── the emulator branch's guards

test("the emulator branch refuses production credentials or a production URL, and a non-loopback host", async () => {
  test.setTimeout(60_000);
  const ns = uniqNs("guard");
  await putRoot(ns, moveSeed());
  for (const script of ["move-pool-consent.js", "lock-unbound-client-ids.js"]) {
    for (const [k, v] of [["GOOGLE_APPLICATION_CREDENTIALS_JSON", "{}"], ["GOOGLE_APPLICATION_CREDENTIALS", "x.json"],
      ["FIREBASE_DATABASE_URL", "https://canamed-69785-default-rtdb.europe-west1.firebasedatabase.app"]]) {
      const env = Object.assign(scriptEnv(ns), { [k]: v });
      const r = await runScript(script, ["--apply"], env);
      expect(r.code, script + " with " + k).toBe(2);
      expect(r.err).toMatch(/refusing to run/);
    }
    const remote = Object.assign(scriptEnv(ns), { FIREBASE_DATABASE_EMULATOR_HOST: "example.com:9000" });
    expect((await runScript(script, ["--apply"], remote)).code, script + " with a remote host").toBe(2);
    const noNs = scriptEnv(ns);
    delete noNs.FIREBASE_DATABASE_EMULATOR_NS;
    expect((await runScript(script, ["--apply"], noNs)).code, script + " with no namespace").toBe(2);
    /* A namespace with no host: refused, never read as production (round 4). */
    const noHost = scriptEnv(ns);
    delete noHost.FIREBASE_DATABASE_EMULATOR_HOST;
    const nh = await runScript(script, ["--apply"], noHost);
    expect(nh.code, script + " with a namespace and no host").toBe(2);
    expect(nh.err).toMatch(/FIREBASE_DATABASE_EMULATOR_HOST is not/);
    expect(nh.out, "a refused run printed a target or counts").toBe("");
  }
  expect(await readRoot(ns), "a refused run wrote").toEqual(moveSeed());
});
