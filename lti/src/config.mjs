/* config.mjs — read and validate the gateway's configuration, or refuse.
 *
 * Everything the gateway trusts comes from here: which LMS platforms may
 * launch it, where their keys live, and where a launch is sent afterwards.
 * Nothing in a request can add a platform or change a URL, which is what
 * keeps the key fetch from being a server-side request forgery and the final
 * redirect from being an open redirect.
 *
 *   LTI_BASE_URL        this gateway's public https URL (no trailing slash)
 *   LTI_APP_ORIGIN      the platform's origin, e.g. https://canamed-69785.web.app
 *   LTI_STATE_SECRET    >= 32 chars; signs the state and the tickets (SECRET)
 *   LTI_REGISTRATIONS   JSON array, one entry per LMS registration (see README)
 *   LTI_PUBLIC_JWKS     JSON { keys: [...] }: the tool's PUBLIC keys only
 *
 * Optional, and only while the state secret is being rotated (README,
 * "Rotating the keys"):
 *
 *   LTI_STATE_SECRET_PREVIOUS  the secret being retired (SECRET). Tokens it
 *                              signed are still ACCEPTED; nothing is signed
 *                              with it.
 *
 * Reporting completion to the LMS (POST /complete) needs three more, all or
 * none. Without them the gateway still launches; /complete answers 503.
 *
 *   LTI_PRIVATE_JWK     the tool's PRIVATE key, as a JWK (SECRET)
 *   FIREBASE_PROJECT_ID the project whose sign-in tokens are accepted
 *   RTDB_URL            the Realtime Database origin, read as the participant
 */

const MIN_SECRET_CHARS = 32;
const ORG_RE = /^[a-z0-9-]{1,40}$/;
const PRIVATE_JWK_FIELDS = ["d", "p", "q", "dp", "dq", "qi", "k"];

export class ConfigError extends Error {}

function httpsUrl(value, label) {
  let u;
  try { u = new URL(String(value)); } catch (_e) { throw new ConfigError(label + " is not a URL"); }
  if (u.protocol !== "https:") throw new ConfigError(label + " must be https");
  return u;
}

function parseJson(value, label) {
  try { return JSON.parse(String(value || "")); } catch (_e) { throw new ConfigError(label + " is not valid JSON"); }
}

function readRegistration(raw, i) {
  const label = "LTI_REGISTRATIONS[" + i + "]";
  if (!raw || typeof raw !== "object") throw new ConfigError(label + " is not an object");
  for (const f of ["issuer", "clientId"]) {
    if (typeof raw[f] !== "string" || !raw[f]) throw new ConfigError(label + "." + f + " is required");
  }
  httpsUrl(raw.issuer, label + ".issuer");
  const deploymentIds = raw.deploymentIds;
  if (!Array.isArray(deploymentIds) || !deploymentIds.length ||
      deploymentIds.some((d) => typeof d !== "string" || !d)) {
    throw new ConfigError(label + ".deploymentIds must be a non-empty list of strings");
  }
  if (raw.org !== undefined && !ORG_RE.test(String(raw.org))) throw new ConfigError(label + ".org is not a slug");
  return {
    issuer: raw.issuer,
    clientId: raw.clientId,
    authLoginUrl: httpsUrl(raw.authLoginUrl, label + ".authLoginUrl").href,
    jwksUrl: httpsUrl(raw.jwksUrl, label + ".jwksUrl").href,
    tokenUrl: httpsUrl(raw.tokenUrl, label + ".tokenUrl").href,
    deploymentIds,
    org: raw.org || null,
    shareName: raw.shareName === true
  };
}

function readPublicJwks(value) {
  const jwks = parseJson(value, "LTI_PUBLIC_JWKS");
  if (!jwks || !Array.isArray(jwks.keys) || !jwks.keys.length) {
    throw new ConfigError("LTI_PUBLIC_JWKS must be { keys: [...] }");
  }
  for (const k of jwks.keys) {
    // Served to the world at /jwks: a private key here would be published.
    if (!k || PRIVATE_JWK_FIELDS.some((f) => f in k)) {
      throw new ConfigError("LTI_PUBLIC_JWKS contains private key material");
    }
  }
  return { keys: jwks.keys };
}

function readCompletion(e, publicJwks) {
  const given = [e.LTI_PRIVATE_JWK, e.FIREBASE_PROJECT_ID, e.RTDB_URL].filter((v) => v !== undefined && v !== "");
  if (!given.length) return null;
  // Half a configuration is a mistake, not a choice: refuse it loudly.
  if (given.length !== 3) throw new ConfigError("completion needs LTI_PRIVATE_JWK, FIREBASE_PROJECT_ID and RTDB_URL together");
  const jwk = parseJson(e.LTI_PRIVATE_JWK, "LTI_PRIVATE_JWK");
  if (!jwk || jwk.kty !== "RSA" || typeof jwk.d !== "string" || typeof jwk.n !== "string") {
    throw new ConfigError("LTI_PRIVATE_JWK is not an RSA private key");
  }
  if (!/^[a-z0-9-]{4,40}$/.test(String(e.FIREBASE_PROJECT_ID))) throw new ConfigError("FIREBASE_PROJECT_ID is not a project id");
  const db = httpsUrl(e.RTDB_URL, "RTDB_URL");
  if (db.pathname !== "/" || db.search || db.hash) throw new ConfigError("RTDB_URL must be a bare origin");
  // Participants' sign-in tokens are sent to this host: a typo must not
  // send them to a third party.
  if (!/\.(firebasedatabase\.app|firebaseio\.com)$/.test(db.hostname)) {
    throw new ConfigError("RTDB_URL is not a Firebase Realtime Database host");
  }
  /* The LMS verifies our assertion with a key from the PUBLISHED set, found
   * by its id. So the id must be that of the published key which really is
   * this private key's other half, or every report would be rejected. */
  const published = publicJwks.keys.find((k) => k && k.n === jwk.n && k.e === jwk.e);
  if (!published) throw new ConfigError("LTI_PRIVATE_JWK has no matching key in LTI_PUBLIC_JWKS");
  const kid = published.kid;
  if (typeof kid !== "string" || !kid) throw new ConfigError("the tool's published key has no kid");
  return { privateJwk: jwk, kid, projectId: String(e.FIREBASE_PROJECT_ID), rtdbUrl: db.origin };
}

export function loadConfig(env) {
  const e = env || {};
  const secret = String(e.LTI_STATE_SECRET || "");
  if (secret.length < MIN_SECRET_CHARS) throw new ConfigError("LTI_STATE_SECRET is too short");

  /* Unset or empty is "not rotating". A short one is refused like the main
   * secret: it would be a weak key that still opens the door. */
  const previous = String(e.LTI_STATE_SECRET_PREVIOUS || "");
  if (previous && previous.length < MIN_SECRET_CHARS) throw new ConfigError("LTI_STATE_SECRET_PREVIOUS is too short");

  const app = httpsUrl(e.LTI_APP_ORIGIN, "LTI_APP_ORIGIN");
  if (app.pathname !== "/" || app.search || app.hash) throw new ConfigError("LTI_APP_ORIGIN must be a bare origin");

  const base = httpsUrl(e.LTI_BASE_URL, "LTI_BASE_URL");
  const registrations = parseJson(e.LTI_REGISTRATIONS, "LTI_REGISTRATIONS");
  if (!Array.isArray(registrations) || !registrations.length) {
    throw new ConfigError("LTI_REGISTRATIONS must list at least one platform");
  }

  const publicJwks = readPublicJwks(e.LTI_PUBLIC_JWKS);
  return {
    // `secret` signs. `verifySecrets` is what a state or a grant may be signed with.
    secret,
    verifySecrets: previous && previous !== secret ? [secret, previous] : [secret],
    appOrigin: app.origin,
    launchUrl: base.href.replace(/\/+$/, "") + "/launch",
    registrations: registrations.map(readRegistration),
    publicJwks,
    completion: readCompletion(e, publicJwks)
  };
}

/* A Moodle site is one issuer with a client id per tool, so the issuer alone
 * may be ambiguous; when the platform sends no client_id the issuer must
 * identify exactly one registration. */
export function findRegistration(cfg, issuer, clientId) {
  const byIssuer = cfg.registrations.filter((r) => r.issuer === issuer);
  if (clientId) return byIssuer.find((r) => r.clientId === clientId) || null;
  return byIssuer.length === 1 ? byIssuer[0] : null;
}
