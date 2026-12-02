/* Scaleway Serverless Functions adapter for the LTI gateway.
 *
 * Same host and the same reasoning as proxy/scaleway/handler.js: Scaleway
 * `fr-par` keeps the launch (which carries an LMS user id, and a first name
 * where a registration opts in) inside the EEA.
 *
 * This file sits at the root of lti/ and is CommonJS, the core under src/ is
 * ESM (.mjs), and nothing is imported from outside this directory. So the
 * deployment package is simply a zip of lti/, with the function's handler set
 * to `handler.handle`. No build step.
 *
 * Unlike the proxy's adapter, this one must carry the QUERY STRING (the OIDC
 * login arrives as GET parameters) and pass Location and Set-Cookie back.
 */

"use strict";

let handleRequest;

async function core() {
  if (!handleRequest) ({ handleRequest } = await import("./src/gateway.mjs"));
  return handleRequest;
}

function toHeaders(raw) {
  const h = new Headers();
  for (const [k, v] of Object.entries(raw || {})) {
    if (v === undefined || v === null) continue;
    // Repeated cookie headers (HTTP/2 sends them apart) join with "; ", not ", ".
    const sep = k.toLowerCase() === "cookie" ? "; " : ", ";
    h.set(k, Array.isArray(v) ? v.join(sep) : String(v));
  }
  return h;
}

function toQuery(event) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(event.queryStringParameters || {})) {
    if (v === undefined || v === null) continue;
    for (const one of Array.isArray(v) ? v : [v]) q.append(k, String(one));
  }
  const s = q.toString();
  return s ? "?" + s : "";
}

function toRequest(event) {
  const headers = toHeaders(event.headers);
  const method = event.httpMethod || event.method || "GET";
  let body = event.body;
  if (body && event.isBase64Encoded) body = Buffer.from(body, "base64").toString("utf8");
  const canHaveBody = method !== "GET" && method !== "HEAD";
  /* Routing uses the path only; redirect targets come from configuration,
   * never from this host header. */
  const url = "https://" + (headers.get("host") || "gateway.invalid") + (event.path || "/") + toQuery(event);
  return new Request(url, { method, headers, body: canHaveBody ? (body || null) : undefined });
}

async function fromResponse(res) {
  const headers = {};
  res.headers.forEach((v, k) => { headers[k] = v; });
  return { statusCode: res.status, headers, body: await res.text() };
}

module.exports.handle = async (event, _context, _callback) => {
  try {
    const run = await core();
    return await fromResponse(await run(toRequest(event), process.env, {}));
  } catch (e) {
    console.error("[lti-gateway] unhandled:", e && e.message);
    return {
      statusCode: 500,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
      body: "CaNaMED is not available through this link at the moment."
    };
  }
};

module.exports._toRequest = toRequest;
