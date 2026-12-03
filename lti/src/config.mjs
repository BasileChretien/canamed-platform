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

export function loadConfig(env) {
  const e = env || {};
  const secret = String(e.LTI_STATE_SECRET || "");
  if (secret.length < MIN_SECRET_CHARS) throw new ConfigError("LTI_STATE_SECRET is too short");

  const app = httpsUrl(e.LTI_APP_ORIGIN, "LTI_APP_ORIGIN");
  if (app.pathname !== "/" || app.search || app.hash) throw new ConfigError("LTI_APP_ORIGIN must be a bare origin");

  const base = httpsUrl(e.LTI_BASE_URL, "LTI_BASE_URL");
  const registrations = parseJson(e.LTI_REGISTRATIONS, "LTI_REGISTRATIONS");
  if (!Array.isArray(registrations) || !registrations.length) {
    throw new ConfigError("LTI_REGISTRATIONS must list at least one platform");
  }

  return {
    secret,
    appOrigin: app.origin,
    launchUrl: base.href.replace(/\/+$/, "") + "/launch",
    registrations: registrations.map(readRegistration),
    publicJwks: readPublicJwks(e.LTI_PUBLIC_JWKS)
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
