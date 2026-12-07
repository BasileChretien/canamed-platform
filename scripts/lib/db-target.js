"use strict";
/* Which Realtime Database an ops script talks to: production, or the local
 * emulator for the emulator suite (tests-e2e/emulator/ops-scripts-real-sdk.spec.js).
 *
 * PRODUCTION is the default and is unchanged: FIREBASE_DATABASE_URL or the
 * built-in URL, and the service account / application default credentials.
 * A FIREBASE_DATABASE_URL that does not parse as an https URL is refused,
 * and never echoed (it can carry a token); the target line names the host only.
 *
 * THE EMULATOR branch can only be reached by setting
 * FIREBASE_DATABASE_EMULATOR_HOST, the variable firebase-admin itself honours
 * (with it set, the SDK talks to that host whatever the URL says). Then:
 *   - the host must be a loopback address with a port (127.0.0.1, localhost
 *     or [::1]); anything else is refused;
 *   - FIREBASE_DATABASE_EMULATOR_NS names the namespace (required, so the
 *     scripts never pick one by default); set WITHOUT the host it is refused,
 *     never read as production;
 *   - it refuses to start when any production credential or URL is also set
 *     (GOOGLE_APPLICATION_CREDENTIALS_JSON, GOOGLE_APPLICATION_CREDENTIALS,
 *     FIREBASE_DATABASE_URL): the two are never combined;
 *   - the credential is the emulator's fixed owner token, which no production
 *     database accepts.
 * The REST readers (session-trees.js) take the emulator target only while the
 * same host variable is set, so a target object alone cannot redirect them.
 */

const LOOPBACK_HOST = /^(127\.0\.0\.1|localhost|\[::1\]):\d{2,5}$/;
const NAMESPACE = /^[a-z0-9][a-z0-9-]{0,62}$/;
const PRODUCTION_VARS = ["GOOGLE_APPLICATION_CREDENTIALS_JSON", "GOOGLE_APPLICATION_CREDENTIALS", "FIREBASE_DATABASE_URL"];

/**
 * @param {object} env  process.env
 * @param {string} productionUrl  the script's built-in database URL
 * @returns {{databaseURL: string, emulator: null|{host: string, ns: string}}}
 */
function dbTarget(env, productionUrl) {
  const host = env.FIREBASE_DATABASE_EMULATOR_HOST;
  if (!host) {
    /* A namespace with no host means the operator meant the emulator and
       left the host out: refused, never read as production. */
    if (env.FIREBASE_DATABASE_EMULATOR_NS) {
      throw new Error("refusing to run: FIREBASE_DATABASE_EMULATOR_NS is set but FIREBASE_DATABASE_EMULATOR_HOST is not " +
        "(set both for the emulator, neither for production)");
    }
    const databaseURL = env.FIREBASE_DATABASE_URL || productionUrl;
    if (!hostOf(databaseURL, "https:")) {
      /* Never echoed: a URL can carry a token (?auth=...). */
      throw new Error("refusing to run: FIREBASE_DATABASE_URL is not a valid https URL (not shown)");
    }
    return { databaseURL, emulator: null };
  }
  if (!LOOPBACK_HOST.test(host)) {
    throw new Error("FIREBASE_DATABASE_EMULATOR_HOST must be a loopback host:port, got: " + host);
  }
  const set = PRODUCTION_VARS.filter((k) => env[k]);
  if (set.length) {
    throw new Error("refusing to run: FIREBASE_DATABASE_EMULATOR_HOST is set together with " + set.join(", ") +
      " (the emulator and a production credential or URL are never combined)");
  }
  const ns = env.FIREBASE_DATABASE_EMULATOR_NS;
  if (!ns || !NAMESPACE.test(ns)) {
    throw new Error("FIREBASE_DATABASE_EMULATOR_NS must name the emulator namespace (lowercase letters, digits, -)");
  }
  return { databaseURL: "http://" + host + "?ns=" + ns, emulator: { host, ns } };
}

/* The first line each ops script prints: which database it is about to run
   against. The emulator line cannot be mistaken for a production run; the
   production line names the database host only (no credential, no path). */
function describeTarget(target) {
  if (target.emulator) return "TARGET: LOCAL EMULATOR " + target.emulator.host + " ns=" + target.emulator.ns + " -- not production";
  return "TARGET: production database " + (hostOf(target.databaseURL) || "(unreadable URL)");
}

/* The host of a URL (no credentials, path or query), or "" when it does not
   parse, has no host or, given `protocol`, uses another one. Never throws:
   URL's own error carries the input. */
function hostOf(url, protocol) {
  let u;
  try { u = new URL(String(url)); } catch (_) { return ""; }
  if (protocol && u.protocol !== protocol) return "";
  return u.host;
}

/* The emulator accepts "owner" as an admin token; production rejects it. */
function emulatorCredential() {
  return { getAccessToken: async () => ({ access_token: "owner", expires_in: 3600 }) };
}

/**
 * The firebase-admin app for a target: the emulator's owner credential on the
 * emulator, the production credentials otherwise (as the scripts did before).
 */
function adminAppFor(target, env) {
  const { initializeApp, getApps, cert } = require("firebase-admin/app");
  if (getApps().length) return getApps()[0];
  if (target.emulator) return initializeApp({ credential: emulatorCredential(), databaseURL: target.databaseURL });
  const raw = env.GOOGLE_APPLICATION_CREDENTIALS_JSON;
  return raw
    ? initializeApp({ credential: cert(JSON.parse(raw)), databaseURL: target.databaseURL })
    : initializeApp({ databaseURL: target.databaseURL });
}

module.exports = { dbTarget, describeTarget, emulatorCredential, adminAppFor, LOOPBACK_HOST };
