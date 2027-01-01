/* tests-e2e/emulator/fixtures.js
 *
 * Points the browser at the local Firebase emulator (RTDB :9000, Auth
 * :9099) instead of LOCAL mode — so writes/reads go through the REAL
 * database.rules.json. Mirrors the pin block in scripts/sim/simulate-session.js.
 *
 * App Check is pinned OFF (CANAMED_RECAPTCHA_SITE_KEY = null): App Check
 * can't attest against an emulator and is a production-Console concern, not
 * a rules concern. This suite tests the security RULES + the auth/membership
 * flow, which is the gap the LOCAL-mode suite leaves open.
 */

// @ts-check
const { test: base, expect } = require("@playwright/test");

const EMU_HOST = "127.0.0.1";
const EMU_DB_PORT = 9000;
const EMU_AUTH_PORT = 9099;
const PROJECT = "canamed-sim";
// CRITICAL: the emulator applies database.rules.json to the DEFAULT RTDB
// namespace ("<project>-default-rtdb"). A connection to any OTHER namespace
// (e.g. "?ns=canamed-sim") gets auto-created with OPEN (allow-all) rules —
// so the rules would never actually be exercised. We must target the default
// namespace for the rules to apply. (This also fixes a latent gap in the
// sim, which used "?ns=canamed-sim" and was therefore running rule-less.)
const DB_NAMESPACE = PROJECT + "-default-rtdb";

async function useEmulator(page) {
  await page.addInitScript((cfg) => {
    function pin(name, value) {
      Object.defineProperty(window, name, {
        get: () => value, set: () => {}, configurable: true, enumerable: true
      });
    }
    pin("CANAMED_FIREBASE", {
      apiKey: "fake-emulator-key",
      authDomain: cfg.host + ":" + cfg.authPort,
      databaseURL: "http://" + cfg.host + ":" + cfg.dbPort + "?ns=" + cfg.ns,
      projectId: cfg.project,
      appId: "1:0:web:emulator"
    });
    pin("CANAMED_EMULATOR", {
      host: cfg.host, dbPort: cfg.dbPort, authPort: cfg.authPort
    });
    pin("CANAMED_RECAPTCHA_SITE_KEY", null);   // App Check OFF
    /* firebase-config.js names the LIVE language-model proxy: a chat question
       asked here would go to production. Without it the chat calls the
       `hfPatient` Cloud Function, which no emulator serves, so the Functions
       SDK's entry point goes too. Then the stub patient answers. */
    pin("CANAMED_LLM_PROXY", null);
    document.addEventListener("DOMContentLoaded", () => {
      // @ts-ignore: the SDK's global
      if (window.firebase) delete window.firebase.functions;
    });
    window.CANAMED_SUPERADMIN_KEY = "e2e-emulator-super-admin";
    try {
      // Suppress tours so overlays don't cover the controls under test.
      localStorage.setItem("canamed_tour_done", "v1");
      localStorage.setItem("canamed_tour_admin_done", "v1");
      localStorage.setItem("canamed_tour_student_done", "v1");
      localStorage.setItem("canamed_tour_student_moda_done", "v1");
      localStorage.removeItem("canamed_session");
      localStorage.removeItem("canamed_resume");
      /* `canamed_name` too, and it is not cosmetic. A facilitator's admin join
         runs readName(), which PERSISTS the creator's name under this key; the
         lobby then prefills #name-input from it. A participant tab sharing that
         storage therefore gets the FACILITATOR's name written into the field —
         and if that prefill lands after the test typed the student's name, the
         join proceeds as the wrong person or stalls short of #waiting. Observed
         as an intermittent failure in rules-smoke's create → join → advance. */
      localStorage.removeItem("canamed_name");
    } catch (e) {}
  }, { host: EMU_HOST, dbPort: EMU_DB_PORT, authPort: EMU_AUTH_PORT, project: PROJECT, ns: DB_NAMESPACE });
}

const test = base.extend({
  page: async ({ page }, use) => {
    await useEmulator(page);
    await use(page);
  }
});

/* Read a path as the emulator OWNER (rules bypassed), from Node — not through
 * a page.
 *
 * This is for OBSERVING what a rules-gated write actually did. Checking a write
 * through the UI conflates three different failures — the write was rejected,
 * the write never fired, the write landed but never rendered — into one
 * "expected Stage 2, got Stage 1". Reading the node directly separates them.
 *
 * Deliberately NOT a substitute for the rules-gated assertions: the WRITES under
 * test still go through the client and the real rules. Only the observation is
 * privileged. Never assert an ALLOW/DENY verdict with this — that would bypass
 * the very thing the suite exists to check.
 */
async function dbReadAsOwner(path) {
  const url = "http://" + EMU_HOST + ":" + EMU_DB_PORT + "/" +
    String(path).replace(/^\/+/, "") + ".json?ns=" + DB_NAMESPACE;
  const res = await fetch(url, { headers: { Authorization: "Bearer owner" } });
  if (!res.ok) throw new Error("dbReadAsOwner(" + path + ") → HTTP " + res.status);
  return res.json();
}

/* The client id claimRoom() binds to `uid` when the caller names none. Exported
 * because an entry that carries an author (`cid` on an answer, a hypothesis, a
 * reply, a deleted-answer record) is accepted only under a client id its writer
 * owns: a test that writes one needs the id it claimed, sometimes before the
 * claim is made. */
function clientIdFor(uid) {
  return "c" + String(uid).replace(/[^A-Za-z0-9]/g, "").slice(0, 24);
}

/* Claim per-room membership the way the CLIENT does, in one place.
 *
 * Since 2026-08-03 (#268) the per-room `uidMembers` marker is GONE, replaced by
 * a SESSION-level `roomOf/<uid> = { room, cid }` claim — write-once, so a
 * participant holds exactly one room identity per session (the old marker was
 * write-once PER ROOM, so they could claim each room in turn: the self-claim
 * bypass). The claim is not self-asserted either: its `cid` must be a clientId
 * the claimant owns (`clientMapping/<cid> == auth.uid`) and that is assigned to
 * this room (`pool/<cid>/room == $roomId`), which is why all three writes below
 * are needed. Writing a bare `true` is REJECTED.
 *
 * `sessionBase` is the session subtree, e.g. `sessions/<code>` or
 * `orgs/<slug>/sessions/<id>`. Returns the clientId used, so a caller can
 * assert against it. Deliberately NOT tolerant of failure: if any of the three
 * writes is denied the test should fail loudly here rather than at some later
 * assertion that looks unrelated.
 */
async function claimRoom(page, sessionBase, roomId, uid, clientId) {
  const cid = clientId || clientIdFor(uid);
  const w = (p, v) => page.evaluate(async ({ p, v }) => {
    try { await firebase.database().ref(p).set(v); return "ALLOWED"; }
    catch (e) { return (e && (e.code || e.message)) || "DENIED"; }
  }, { p, v });

  const map = await w(`${sessionBase}/clientMapping/${cid}`, uid);
  if (map !== "ALLOWED") throw new Error("claimRoom: clientMapping write denied: " + map);
  /* A WHOLE pool entry, not just `room`: the `pool/$clientId` .validate requires
     hasChildren(['name','university','year','english','at']), so writing `room`
     alone fails the parent validator. This mirrors a real join, which is the
     point — the room assignment only means something as part of one. */
  const pool = await w(`${sessionBase}/pool/${cid}`, {
    name: "Emu Member", university: "Caen", year: 4, english: "B2",
    at: Date.now(), room: roomId
  });
  if (pool !== "ALLOWED") throw new Error("claimRoom: pool entry write denied: " + pool);
  /* SESSION-level and write-once: one room per participant for the whole
     session. The old per-room marker was write-once PER ROOM, so a participant
     could rewrite their own pool assignment and claim each room in turn. */
  const claim = await w(`${sessionBase}/roomOf/${uid}`, { room: roomId, cid });
  if (claim !== "ALLOWED") throw new Error("claimRoom: roomOf claim denied: " + claim);
  return cid;
}

/* Remove paths in ONE update as the OWNER, as an operator's erasure script does
 * (the Admin SDK bypasses the rules). For setting up what a client then meets. */
async function dbEraseAsOwner(paths) {
  const res = await fetch("http://" + EMU_HOST + ":" + EMU_DB_PORT + "/.json?ns=" + DB_NAMESPACE, {
    method: "PATCH",
    headers: { Authorization: "Bearer owner", "Content-Type": "application/json" },
    body: JSON.stringify(Object.fromEntries(paths.map((p) => [p, null])))
  });
  if (!res.ok) throw new Error("dbEraseAsOwner → HTTP " + res.status);
}

/* An update under somebody's own sign-in, through the rules: "ALLOWED" or
 * "DENIED". Any other answer is a broken test, not a verdict. */
async function dbUpdateAs(idToken, path, value) {
  const res = await fetch("http://" + EMU_HOST + ":" + EMU_DB_PORT + "/" + path.split("/").map(encodeURIComponent).join("/") +
    ".json?ns=" + DB_NAMESPACE + "&auth=" + encodeURIComponent(idToken), {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(value)
  });
  if (res.ok) return "ALLOWED";
  const body = await res.text();
  if (res.status === 401 && /permission denied/i.test(body)) return "DENIED";
  throw new Error("dbUpdateAs(" + path + ") → HTTP " + res.status + " " + body);
}

module.exports = { test, expect, useEmulator, PROJECT, claimRoom, clientIdFor, dbReadAsOwner, dbEraseAsOwner, dbUpdateAs };
