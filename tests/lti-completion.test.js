/* lti-completion.test.js
 *
 * Reporting a finished post-test to the LTI gateway (lti-complete.js, a lazy
 * chunk; the decision table is ltiCompletionStep() in lib.js).
 *
 * Three things are pinned here:
 *   1. what each gateway answer leads to;
 *   2. that turning the feature on is done in three places at once: the URL in
 *      firebase-config.js and its origin in connect-src in BOTH index.html's
 *      meta CSP and firebase.json's header. When it is off (null),
 *      neither CSP may carry a source nobody owns;
 *   3. what the reporter sends, when it sends nothing, and what it keeps.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const PLATFORM = path.join(__dirname, "..", "docs", "Third_session", "PBL_platform");
const read = (f) => fs.readFileSync(path.join(PLATFORM, f), "utf8");
const lib = require(path.join(PLATFORM, "lib.js"));

/* ---------------------------------------------------------------- 1. answers */

test("the gateway's answers: reported, refused, or try again", () => {
  const step = lib.ltiCompletionStep;
  assert.strictEqual(step(200, "reported"), "reported");
  for (const http of [400, 401, 403, 413]) {
    assert.strictEqual(step(http, "refused"), "refused", "HTTP " + http);
  }
  assert.strictEqual(step(409, "not-complete"), "retry");
  assert.strictEqual(step(502, "lms-unavailable"), "retry");
  assert.strictEqual(step(503, "unavailable"), "retry");
  assert.strictEqual(step(500, "unavailable"), "retry");
});

test("an answer the contract does not list is never taken for success or refusal", () => {
  const step = lib.ltiCompletionStep;
  /* A 200 that does not say "reported" has reported nothing. */
  assert.strictEqual(step(200, "not-complete"), "retry");
  assert.strictEqual(step(200, undefined), "retry");
  assert.strictEqual(step(204, "reported"), "retry");
  /* The status text alone decides nothing: a proxy's 503 page can say anything. */
  assert.strictEqual(step(503, "reported"), "retry");
  assert.strictEqual(step(503, "refused"), "retry");
  /* The refusing codes refuse whatever the body says: the grant is dropped. */
  assert.strictEqual(step(403, "reported"), "refused");
  assert.strictEqual(step(401, undefined), "refused");
  /* Not listed: kept for a later try rather than thrown away. */
  for (const http of [0, 404, 408, 429, 504, NaN, undefined, "403"]) {
    assert.strictEqual(step(http, "refused"), "retry", "HTTP " + String(http));
  }
});

/* ----------------------------------------------------------- 2. config + CSP */

/* The configured value, read from the assignment at LINE START: the comment
   above it shows the enabled shape and must not be taken for the setting. */
function configuredGateway(src) {
  const m = /^window\.CANAMED_LTI_GATEWAY\s*=\s*([\s\S]*?);\s*$/m.exec(src);
  assert.ok(m, "firebase-config.js no longer declares window.CANAMED_LTI_GATEWAY");
  const literal = m[1].trim();
  if (literal === "null") return null;
  // eslint-disable-next-line no-new-func
  return new Function("return (" + literal + ");")();
}

function llmProxyOrigin(src) {
  const m = /^window\.CANAMED_LLM_PROXY\s*=\s*([\s\S]*?);\s*$/m.exec(src);
  if (!m || m[1].trim() === "null") return null;
  // eslint-disable-next-line no-new-func
  const cfg = new Function("return (" + m[1] + ");")();
  return (cfg && cfg.url) ? new URL(cfg.url).origin : null;
}

function connectSrc(text, file) {
  const m = /connect-src([^;]*);/.exec(text);
  assert.ok(m, file + " has no connect-src directive");
  return m[1].split(/\s+/).map((s) => s.trim()).filter(Boolean);
}

/* What the platform itself connects to. A source that is not here, and is not
   the LLM proxy or the LTI gateway named in firebase-config.js, has no owner. */
const PLATFORM_SOURCES = [
  "'self'",
  "https://www.gstatic.com",
  "https://*.firebaseio.com", "wss://*.firebaseio.com",
  "https://*.firebasedatabase.app", "wss://*.firebasedatabase.app",
  "https://*.googleapis.com",
  "https://*.cloudfunctions.net",
  "https://*.run.app",
  "https://accounts.google.com",
  "https://content-firebaseappcheck.googleapis.com",
  "https://www.google.com/recaptcha/",
  "https://www.recaptcha.net/recaptcha/"
];

/* Does a connect-src source allow `origin`, by CSP host-source rules? The
   exact origin, or an https wildcard whose suffix follows one or more leading
   labels: "https://*.run.app" allows https://x.run.app and https://a.b.run.app,
   not https://run.app and not https://evilrun.app (the dot is kept). */
function sourceAllows(source, origin) {
  if (source === origin) return true;
  if (!source.startsWith("https://*.")) return false;
  const u = new URL(origin);
  const suffix = source.slice("https://*".length);          // ".run.app"
  return u.protocol === "https:" && u.port === "" &&
    u.hostname.length > suffix.length && u.hostname.endsWith(suffix);
}

/* Every way the three places can disagree, as a list of messages. */
function lockstepProblems(configSrc, surfaces) {
  const problems = [];
  const cfg = configuredGateway(configSrc);
  let origin = null;
  if (cfg !== null) {
    const url = cfg && cfg.url;
    if (typeof url !== "string" || !/^https:\/\/[^\s/?#]+(\/[^\s?#]*[^\s/?#])?$/.test(url)) {
      problems.push("CANAMED_LTI_GATEWAY.url must be an https URL with no trailing slash, " +
        "query or fragment (the participant's ID token goes to it)");
    } else if (/example|placeholder|REPLACE|[<>…]/i.test(url)) {
      problems.push("CANAMED_LTI_GATEWAY.url still looks like a placeholder: " + url);
    } else {
      origin = new URL(url).origin;
    }
  }
  const owned = new Set(PLATFORM_SOURCES);
  const proxy = llmProxyOrigin(configSrc);
  if (proxy) owned.add(proxy);
  if (origin) owned.add(origin);
  for (const [label, sources] of Object.entries(surfaces)) {
    if (origin && !sources.some((s) => sourceAllows(s, origin))) {
      problems.push("CANAMED_LTI_GATEWAY points at " + origin + ", which connect-src in " +
        label + " does not name: the browser would block every completion report");
    }
    for (const s of sources) {
      if (!owned.has(s)) {
        problems.push("connect-src in " + label + " names " + s + ", which nothing in " +
          "firebase-config.js owns. If it is the LTI gateway, set CANAMED_LTI_GATEWAY to " +
          "it in the same change; if it is a new platform source, add it to " +
          "PLATFORM_SOURCES in this test");
      }
    }
  }
  return problems;
}

const surfacesOf = (indexHtml, firebaseJson) => ({
  "index.html (meta)": connectSrc(indexHtml, "index.html"),
  "firebase.json (header)": connectSrc(firebaseJson, "firebase.json")
});

test("the gateway URL and both CSPs agree, as committed", () => {
  const problems = lockstepProblems(read("firebase-config.js"),
    surfacesOf(read("index.html"), read("firebase.json")));
  assert.deepStrictEqual(problems, []);
});

test("the lockstep check fails on every half-enabled state", () => {
  /* The check above is only worth something if it can fail. Each case edits
     copies of today's files into a state someone could commit by mistake. */
  /* The cases start from OFF. Where the shipped files have the gateway on,
     the off state is today's files with the setting back at null and its
     origin taken out of both CSPs. */
  const shippedConfig = read("firebase-config.js");
  const shipped = configuredGateway(shippedConfig);
  const without = (text) => (shipped ? text.split(new URL(shipped.url).origin + " ").join("") : text);
  const config = shippedConfig.replace(/^window\.CANAMED_LTI_GATEWAY\s*=\s*[\s\S]*?;\s*$/m,
    "window.CANAMED_LTI_GATEWAY = null;");
  const index = without(read("index.html"));
  const hosting = without(read("firebase.json"));
  assert.strictEqual(configuredGateway(config), null);
  if (shipped) {
    assert.notStrictEqual(index, read("index.html"), "index.html does not name the shipped gateway");
    assert.notStrictEqual(hosting, read("firebase.json"), "firebase.json does not name the shipped gateway");
  }
  const GATEWAY = "https://lti.canamed.test";
  const on = (url) => config.replace(/^window\.CANAMED_LTI_GATEWAY\s*=\s*null;/m,
    "window.CANAMED_LTI_GATEWAY = { url: " + JSON.stringify(url) + " };");
  const allow = (text) => text.replace(/connect-src /, "connect-src " + GATEWAY + " ");
  assert.notStrictEqual(on(GATEWAY), config);
  assert.notStrictEqual(allow(index), index);
  assert.notStrictEqual(allow(hosting), hosting);
  const problems = (c, i, h) => lockstepProblems(c, surfacesOf(i, h));

  /* Fully on, and fully off, are the two valid states. */
  assert.deepStrictEqual(problems(on(GATEWAY), allow(index), allow(hosting)), []);
  assert.deepStrictEqual(problems(config, index, hosting), []);

  /* URL set, CSP not opened, in one place or both. */
  assert.match(problems(on(GATEWAY), index, hosting).join("\n"), /index\.html[\s\S]*firebase\.json/);
  assert.match(problems(on(GATEWAY), allow(index), hosting).join("\n"), /firebase\.json \(header\) does not name/);
  assert.match(problems(on(GATEWAY), index, allow(hosting)).join("\n"), /index\.html \(meta\) does not name/);
  /* CSP opened, URL still null. */
  assert.match(problems(config, allow(index), allow(hosting)).join("\n"), /nothing in firebase-config\.js owns/);
  assert.match(problems(config, index, allow(hosting)).join("\n"), /firebase\.json \(header\) names/);
  /* CSP opened for one origin, URL set to another. */
  assert.strictEqual(problems(on("https://other.canamed.test"), allow(index), allow(hosting)).length, 4);
  /* A gateway on a host a wildcard source already allows needs no new source,
     and naming its exact origin as well is not an error. */
  const CLOUD_RUN = "https://canamed-lti-abc123.run.app";
  assert.ok(connectSrc(index, "index.html").includes("https://*.run.app"));
  assert.deepStrictEqual(problems(on(CLOUD_RUN), index, hosting), []);
  assert.deepStrictEqual(problems(on("https://a.b.run.app"), index, hosting), []);
  const allowExact = (text) => text.replace(/connect-src /, "connect-src " + CLOUD_RUN + " ");
  assert.deepStrictEqual(problems(on(CLOUD_RUN), allowExact(index), allowExact(hosting)), []);
  /* The wildcard stops at the label boundary, the bare domain and the scheme. */
  for (const outside of ["https://evilrun.app", "https://run.app", "https://x.run.app:8443",
    "https://canamed.functions.fnc.fr-par.scw.cloud"]) {
    assert.strictEqual(problems(on(outside), index, hosting).length, 2, "allowed " + outside);
  }
  assert.strictEqual(sourceAllows("https://*.run.app", "http://x.run.app"), false);
  assert.strictEqual(sourceAllows("wss://*.firebaseio.com", "https://x.firebaseio.com"), false);
  /* Off stays strict: an exact origin under a wildcard is still nobody's. */
  assert.match(problems(config, allowExact(index), allowExact(hosting)).join("\n"),
    /nothing in firebase-config\.js owns/);

  /* Shapes the reporter would refuse to use, or must never be sent a token. */
  for (const bad of ["http://lti.canamed.test", GATEWAY + "/", GATEWAY + "/x?y=1",
    "https://lti.example.org", ""]) {
    assert.ok(problems(on(bad), allow(index), allow(hosting)).length > 0, "accepted " + bad);
  }
});

/* ------------------------------------------------------------- 3. the wiring */

const LOADER = read("script-loader.js");
const SCRIPT = read("script.js");
const CHUNK = read("lti-complete.js");

test("the reporter is a lazy chunk: loaded by the loader, precached, not on the splash", () => {
  assert.match(LOADER, /function ensureLtiComplete\(\)\s*\{\s*return loadScript\(v\("lti-complete\.js"\)\)/);
  assert.match(LOADER, /^\s*ensureLtiComplete,\s*$/m, "must be on the public CanamedLoader namespace");
  assert.match(read("sw.js"), /^\s*"\/lti-complete\.js",\s*$/m, "sw.js must precache the chunk");
  assert.ok(!/lti-complete\.js/.test(read("index.html")), "index.html must not load it eagerly");
  assert.ok(!/function ltiCompleteRun/.test(SCRIPT), "script.js must keep no copy of the reporter");
});

function fnSource(name) {
  const start = SCRIPT.indexOf("\nfunction " + name + "(");
  assert.ok(start >= 0, "script.js has no " + name + "()");
  const end = SCRIPT.indexOf("\n}", start);
  return SCRIPT.slice(start, end + 2);
}

test("script.js asks for a report only with a grant or a past outcome, and at the three moments it can be due", () => {
  const hook = fnSource("ltiReportCompletion");
  /* A grant marks the report pending. Without one, only a past outcome kept
     for this tab (canamed_lti_done:<code>, "1" reported / "0" refused) loads
     the chunk, so a reload still shows the student how it ended. Neither:
     nothing is loaded, nothing is marked: a participant who did not come from
     an LMS never fetches it. */
  assert.match(hook,
    /if \(sessionStorage\.getItem\(ltiGrantKey\(sessionNum\)\)\) document\.body\.dataset\.ltiCompletion = "pending";\s*else if \(!sessionStorage\.getItem\("canamed_lti_done:" \+ sessionNum\)\) return;/,
    "no grant and no past outcome for this session: nothing is loaded, nothing is marked");
  assert.match(CHUNK, /const LTI_DONE_PREFIX = "canamed_lti_done:";/,
    "script.js reads the outcome under the key the reporter writes");
  assert.match(hook, /myRoom && l && l\.ensureLtiComplete/,
    "an older cached loader without the method must not throw");
  assert.match(hook, /^\s*try \{[\s\S]*\} catch \(e\) \{\}\s*\}\s*$/m, "it must never throw into its caller");
  assert.match(hook, /\.catch\(/, "a chunk that fails to load must not reject unhandled");
  assert.ok(!/console\./.test(hook));

  /* After the post-test's completion write has LANDED, and only for "post". */
  assert.match(fnSource("_saveTestComplete"),
    /\.then\(\(\) => \{ if \(which === "post"\) ltiReportCompletion\(\); return true; \}\)/);
  /* A skip never asks. */
  assert.ok(!/ltiReportCompletion/.test(fnSource("_saveTestSkipped")));
  /* On entering a room (reload, resume), as a participant. */
  assert.match(fnSource("enterRoom"), /if \(!asAdmin\) ltiReportCompletion\(\);/);
  /* At every join, first or resumed, right after the grant is kept. */
  assert.match(fnSource("joinParticipant"),
    /\n  keepLtiGrant\(sessionNum\);[^\n]*\n  ltiReportCompletion\(\);\r?\n/);
  /* Leaving forgets the state with the grant. */
  assert.match(fnSource("clearLtiGrants"), /delete document\.body\.dataset\.ltiCompletion/);
});

test("the reporter never logs", () => {
  assert.ok(!/console\.|CanamedTelemetry|\.record\(/.test(CHUNK),
    "the grant and the ID token are credentials: no logging path in this file");
});

/* ----------------------------------------------------------- 4. the reporter */

const GATEWAY = "https://lti.canamed.test";
const CODE = "abc-def";
const GRANT_KEY = lib.ltiGrantKey(CODE);
const DONE_KEY = "canamed_lti_done:" + CODE;
const DONE_POST = { startedAt: 1, completedAt: 2, score: 7 };

/* The chunk in a sandbox that stands for a page in a room. `o` overrides:
     gateway   window.CANAMED_LTI_GATEWAY
     grant     the grant held for CODE ("" for none)
     post      the post-test record the database returns
     mode      "shared" | "local";  user: the Firebase user (null for none)
     answers   one per request: { http, body } | "network" | "html"        */
function page(o) {
  o = Object.assign({ gateway: { url: GATEWAY, retryMs: [0, 0] }, grant: "the-grant",
    post: DONE_POST, mode: "shared", user: { getIdToken: async () => "id-token-1" },
    room: "Room 1", answers: [] }, o || {});
  const store = {};
  if (o.grant) store[GRANT_KEY] = o.grant;
  if (o.done) store[DONE_KEY] = "1";
  const requests = [];
  const waits = [];
  const logged = [];
  const events = [];                       // what lti-status.js is told
  const log = (...a) => { logged.push(a); };
  const sandbox = {
    window: { CANAMED_LTI_GATEWAY: o.gateway, _test_ltiIdToken: o.hook,
      CanamedLoader: { ensureLtiStatus: () => Promise.resolve() },
      CanamedLtiStatus: { show: (ev) => { events.push(ev); } } },
    document: { body: { dataset: {} } },
    sessionStorage: {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: (k) => { delete store[k]; }
    },
    console: { log, info: log, warn: log, error: log, debug: log },
    setTimeout: (fn, ms) => { waits.push(ms); return setTimeout(fn, 0); },
    fetch: (url, init) => {
      requests.push({ url, init });
      const a = o.answers[requests.length - 1] || { http: 200, body: { ok: true, status: "reported" } };
      if (a === "network") return Promise.reject(new TypeError("Failed to fetch"));
      if (a === "html") {
        return Promise.resolve({ status: 502, json: () => Promise.reject(new SyntaxError("<")) });
      }
      if (a && a.html) {
        return Promise.resolve({ status: a.http, json: () => Promise.reject(new SyntaxError("<")) });
      }
      if (a && a.cut) {                    // headers arrived, then the body was cut off
        const e = a.cut === "abort" ? Object.assign(new Error("aborted"), { name: "AbortError" })
          : new TypeError("network error");
        return Promise.resolve({ status: a.http, json: () => Promise.reject(e) });
      }
      return Promise.resolve({ status: a.http, json: () => Promise.resolve(a.body) });
    },
    MODE: o.mode, auth: { currentUser: o.user },
    sessionNum: CODE, myRoom: o.room, clientId: "c0ffee01",
    ltiGrantKey: lib.ltiGrantKey, ltiCompletionStep: lib.ltiCompletionStep,
    _loadTestStatus: (which) => {
      assert.strictEqual(which, "post");
      return Promise.resolve(o.post);
    }
  };
  vm.createContext(sandbox);
  vm.runInContext(CHUNK, sandbox);
  return {
    sandbox, store, requests, waits, logged, events,
    run: () => sandbox.ltiCompleteRun().then(flush),
    retry: () => sandbox.ltiCompleteRetry().then(flush),
    state: () => sandbox.document.body.dataset.ltiCompletion
  };
}

const answer = (http, status) => ({ http, body: { ok: http === 200, status } });
/* _ltiUi() hands each event over after the status chunk's loader resolves. */
const flush = () => new Promise((resolve) => setImmediate(resolve));

test("a finished post-test is reported once, with the contract's body", async () => {
  const p = page();
  await p.run();
  assert.strictEqual(p.requests.length, 1);
  const { url, init } = p.requests[0];
  assert.strictEqual(url, GATEWAY + "/complete");
  assert.strictEqual(init.method, "POST");
  assert.deepStrictEqual(Object.assign({}, init.headers), { "Content-Type": "application/json" });
  assert.deepStrictEqual(JSON.parse(init.body),
    { grant: "the-grant", idToken: "id-token-1", cid: "c0ffee01" });
  assert.strictEqual(init.credentials, "omit");
  assert.strictEqual(p.state(), "reported");
  assert.strictEqual(p.store[DONE_KEY], "1");
  assert.ok(!(GRANT_KEY in p.store), "the grant is used up");

  /* Asked again (the room is re-entered): nothing more is sent. */
  await p.run();
  assert.strictEqual(p.requests.length, 1);
});

test("nothing is sent unless every condition holds", async () => {
  const silent = {
    "no grant": { grant: "" },
    "gateway not configured": { gateway: null },
    "gateway over http": { gateway: { url: "http://lti.canamed.test" } },
    "gateway with a trailing slash": { gateway: { url: GATEWAY + "/" } },
    "not in a room": { room: null },
    "post-test not started": { post: null },
    "post-test started, not finished": { post: { startedAt: 1 } },
    "post-test skipped": { post: { startedAt: 1, skipped: true } },
    "post-test finished without a numeric completedAt": { post: { startedAt: 1, completedAt: "2", score: 3 } },
    "no Firebase user": { user: null },
    "LOCAL mode": { mode: "local" },
    "LOCAL mode, even with a user object": { mode: "local", user: { getIdToken: async () => "x" } }
  };
  for (const [name, o] of Object.entries(silent)) {
    const p = page(o);
    await p.run();
    assert.strictEqual(p.requests.length, 0, name);
    assert.notStrictEqual(p.state(), "reported", name);
    if (o.grant !== "") assert.strictEqual(p.store[GRANT_KEY], "the-grant", name + ": the grant is kept");
  }
});

test("a post-test skipped and then taken is reported: completedAt alone decides", async () => {
  /* Skipping writes `skipped: true` and no completedAt; finishing afterwards
     writes completedAt and never clears the flag. */
  const p = page({ post: { startedAt: 1, skipped: true, completedAt: 2, score: 4 } });
  await p.run();
  assert.strictEqual(p.requests.length, 1);
  assert.strictEqual(p.state(), "reported");
});

test("already reported from this tab: a new grant for the session is dropped unsent", async () => {
  const p = page({ done: true });
  await p.run();
  assert.strictEqual(p.requests.length, 0);
  assert.ok(!(GRANT_KEY in p.store));
  assert.strictEqual(p.state(), "reported");
});

test("a refusal drops the grant, is kept as \"0\" for the tab, and is not retried", async () => {
  for (const http of [400, 401, 403, 413]) {
    const p = page({ answers: [answer(http, "refused")] });
    await p.run();
    assert.strictEqual(p.requests.length, 1, "HTTP " + http);
    assert.ok(!(GRANT_KEY in p.store), "HTTP " + http);
    assert.strictEqual(p.store[DONE_KEY], "0", "HTTP " + http + ": the refusal is remembered, not a report");
    assert.strictEqual(p.state(), "failed");
    await p.run();
    assert.strictEqual(p.requests.length, 1, "HTTP " + http + ": nothing is sent without a grant");
  }
});

test("anything else is tried three times, then left for the next load", async () => {
  const kinds = {
    "not-complete": answer(409, "not-complete"),
    "lms-unavailable": answer(502, "lms-unavailable"),
    "unavailable": answer(503, "unavailable"),
    "network error": "network",
    "not JSON": "html"
  };
  for (const [name, a] of Object.entries(kinds)) {
    const p = page({ answers: [a, a, a, a, a, a, a] });
    await p.run();
    assert.strictEqual(p.requests.length, 3, name);
    assert.strictEqual(p.store[GRANT_KEY], "the-grant", name + ": the grant stays");
    assert.ok(!(DONE_KEY in p.store), name);
    assert.strictEqual(p.state(), "failed", name);
    /* The same page asks again (a language change redraws the score panel
       and saves the completion again; script.js marks it pending first):
       this load's three attempts are spent. */
    p.sandbox.document.body.dataset.ltiCompletion = "pending";
    await p.run();
    await p.run();
    assert.strictEqual(p.requests.length, 3, name + ": no fourth attempt in the same load");
    assert.strictEqual(p.state(), "failed", name);
    /* The next load starts again from the grant it finds. */
    const next = page({ grant: p.store[GRANT_KEY], answers: [answer(200, "reported")] });
    await next.run();
    assert.strictEqual(next.requests.length, 1, name);
    assert.strictEqual(next.state(), "reported", name);
  }
});

test("the attempt budget is per session: another session in the same load has its own", async () => {
  const a = answer(503, "unavailable");
  const p = page({ answers: [a, a, a, answer(200, "reported")] });
  await p.run();
  assert.strictEqual(p.requests.length, 3);
  /* The tab switches to another session that has its own grant. */
  p.sandbox.sessionNum = "xyz-123";
  p.store[lib.ltiGrantKey("xyz-123")] = "other-grant";
  await p.run();
  assert.strictEqual(p.requests.length, 4);
  assert.strictEqual(JSON.parse(p.requests[3].init.body).grant, "other-grant");
  assert.strictEqual(p.state(), "reported");
  assert.strictEqual(p.store[GRANT_KEY], "the-grant", "the first session's grant is untouched");
});

test("an answer that arrives after the participant left writes nothing", async () => {
  /* Leaving runs clearLtiGrants(): the grant and the state are gone, and the
     page reloads or enters another session. Each answer below lands after. */
  for (const a of [answer(200, "reported"), answer(403, "refused"), answer(503, "unavailable")]) {
    for (const now of ["", "xyz-123"]) {
      const p = page({ answers: [a, a, a] });
      const send = p.sandbox.fetch;
      p.sandbox.fetch = (url, init) => send(url, init).then((res) => {
        delete p.store[GRANT_KEY];
        delete p.sandbox.document.body.dataset.ltiCompletion;
        p.sandbox.sessionNum = now;
        return res;
      });
      await p.run();
      const what = "HTTP " + a.http + ", now in " + JSON.stringify(now);
      assert.strictEqual(p.requests.length, 1, what);
      assert.strictEqual(p.state(), undefined, what + ": a state was written back");
      assert.deepStrictEqual(Object.keys(p.store), [], what + ": something was stored");
      /* Back in the session with a new grant, the same load can still report. */
      p.sandbox.fetch = send;
      p.sandbox.sessionNum = CODE;
      p.store[GRANT_KEY] = "new-grant";
      await p.run();
      assert.ok(p.requests.length >= 2, what + ": the load was left unable to report");
      assert.strictEqual(JSON.parse(p.requests[1].init.body).grant, "new-grant", what);
    }
  }
});

test("a retry that gets through ends it", async () => {
  const p = page({ answers: [answer(503, "unavailable"), "network", answer(200, "reported")] });
  await p.run();
  assert.strictEqual(p.requests.length, 3);
  assert.strictEqual(p.state(), "reported");
  assert.ok(!(GRANT_KEY in p.store));
});

test("the pauses are short and capped; each attempt mints its own token", async () => {
  let minted = 0;
  const user = { getIdToken: async () => "id-token-" + (++minted) };
  const slow = page({ gateway: { url: GATEWAY }, user,
    answers: [answer(503, "unavailable"), answer(503, "unavailable"), answer(503, "unavailable")] });
  await slow.run();
  assert.deepStrictEqual(slow.waits, [2000, 6000]);
  assert.deepStrictEqual(slow.requests.map((r) => JSON.parse(r.init.body).idToken),
    ["id-token-1", "id-token-2", "id-token-3"]);

  const capped = page({ gateway: { url: GATEWAY, retryMs: [1e9, -5] },
    answers: [answer(503, "unavailable"), answer(503, "unavailable"), answer(503, "unavailable")] });
  await capped.run();
  assert.deepStrictEqual(capped.waits, [15000, 6000]);
});

test("one report at a time, and a retry stops when the grant is gone", async () => {
  const p = page({ answers: [answer(503, "unavailable"), answer(200, "reported")] });
  const first = p.run();
  await p.run();                         // a second call while the first runs
  await first;
  assert.strictEqual(p.requests.length, 2, "the second call must not start its own requests");

  /* The participant leaves during the pause: clearLtiGrants() removes the grant. */
  const q = page({ answers: [answer(503, "unavailable"), answer(200, "reported")] });
  q.sandbox.setTimeout = (fn) => { delete q.store[GRANT_KEY]; return setTimeout(fn, 0); };
  await q.run();
  assert.strictEqual(q.requests.length, 1);
  assert.notStrictEqual(q.state(), "reported");
});

test("it never rejects and never logs, whatever breaks", async () => {
  const broken = [
    page({ user: { getIdToken: () => { throw new Error("auth/internal-error"); } } }),
    page({ user: { getIdToken: () => Promise.reject(new Error("auth/network-request-failed")) } }),
    page({ answers: ["network", "html", answer(500, "unavailable")] }),
    page({ answers: [{ http: 200, body: null }, { http: 200, body: "reported" }, { http: 403, body: [] }] })
  ];
  const dbDown = page();
  dbDown.sandbox._loadTestStatus = () => Promise.reject(new Error("PERMISSION_DENIED"));
  const noStore = page();
  noStore.sandbox.sessionStorage.getItem = () => { throw new Error("SecurityError"); };
  for (const p of broken.concat([dbDown, noStore])) {
    await assert.doesNotReject(async () => { await p.run(); });
    assert.deepStrictEqual(p.logged, []);
    await p.run();                       // and it is not left stuck "busy"
  }
  assert.ok(broken[2].requests.length >= 3);
});

test("LOCAL mode sends only through the e2e token hook", async () => {
  const p = page({ mode: "local", user: null, hook: () => "e2e-token" });
  await p.run();
  assert.strictEqual(p.requests.length, 1);
  assert.strictEqual(JSON.parse(p.requests[0].init.body).idToken, "e2e-token");
  /* The hook is read in LOCAL mode only: a real page never consults it. */
  const shared = page({ mode: "shared", user: null, hook: () => "e2e-token" });
  await shared.run();
  assert.strictEqual(shared.requests.length, 0);
});

/* ------------------------------------------------- 5. what the student is told
 * lti-complete.js tells lti-status.js when a report starts and how it ended;
 * lti-status.js words it (tests/lti-status.test.js). One "send" per run, one
 * result per run: the automatic attempts in between are not shown one by one,
 * so the status does not flicker "not sent" between two tries. */

const kinds = (p) => p.events.map((e) => e.type + (e.kind ? ":" + e.kind : "") +
  (e.http ? ":" + e.http : "") + (e.done ? ":" + e.done : ""));

test("status: a report is announced as sending, then as its answer", async () => {
  const p = page();
  await p.run();
  assert.deepStrictEqual(kinds(p), ["send", "result:200"]);
  assert.strictEqual(p.events[1].status, "reported");
});

test("status: three failed attempts give ONE result, the last answer", async () => {
  const p = page({ answers: [answer(503, "unavailable"), "network", answer(502, "lms-unavailable")] });
  await p.run();
  assert.strictEqual(p.requests.length, 3);
  assert.deepStrictEqual(kinds(p), ["send", "result:502"]);
  assert.strictEqual(p.events[1].status, "lms-unavailable");
});

test("status: a network failure, a failed token and a missing token are told apart", async () => {
  const net = page({ answers: ["network", "network", "network"] });
  await net.run();
  assert.deepStrictEqual(kinds(net), ["send", "result:network"]);

  const html = page({ answers: ["html", "html", "html"] });
  await html.run();
  assert.deepStrictEqual(kinds(html), ["send", "result:service"], "a proxy's HTML page is the service, not the network");

  const broken = page({ user: { getIdToken: () => Promise.reject(new Error("auth/internal-error")) } });
  await broken.run();
  assert.deepStrictEqual(kinds(broken), ["send", "result:signin"]);
  assert.strictEqual(broken.requests.length, 0);

  /* No user at all: nothing to retry automatically, but a Retry may work once
     the sign-in is back, so the run is not settled. */
  const none = page({ user: null });
  await none.run();
  assert.deepStrictEqual(kinds(none), ["send", "result:signin"]);
  none.sandbox.auth.currentUser = { getIdToken: async () => "late-token" };
  await none.retry();
  assert.strictEqual(none.requests.length, 1);
  assert.strictEqual(none.state(), "reported");
});

test("status: the gateway switched off is said once the post-test is finished, not before", async () => {
  const off = page({ gateway: null });
  await off.run();
  assert.deepStrictEqual(kinds(off), ["result:off"]);
  assert.strictEqual(off.requests.length, 0);
  assert.strictEqual(off.store[GRANT_KEY], "the-grant", "the grant is kept");

  const early = page({ gateway: null, post: { startedAt: 1 } });
  await early.run();
  assert.deepStrictEqual(kinds(early), []);
});

test("status: nothing is said before the post-test is finished, nor outside a room", async () => {
  for (const o of [{ post: null }, { post: { startedAt: 1, skipped: true } }, { room: null }, { grant: "" }]) {
    const p = page(o);
    await p.run();
    assert.deepStrictEqual(kinds(p), [], JSON.stringify(o));
  }
});

test("status: after a reload, a report is shown as sent and never sent again", async () => {
  /* The tab reported, then reloaded: the grant is gone, "1" is kept. */
  const p = page({ grant: "", done: true });
  await p.run();
  assert.strictEqual(p.requests.length, 0);
  assert.deepStrictEqual(kinds(p), ["past:1"]);
  assert.strictEqual(p.state(), "reported");
});

test("status: after a reload, a refusal is shown again; a new launch's grant clears it", async () => {
  const p = page({ answers: [answer(401, "refused"), answer(200, "reported")] });
  await p.run();
  assert.deepStrictEqual(kinds(p), ["send", "result:401"]);

  /* Reload: the same tab, "0" kept, no grant. The page state says failed,
     as the card says not sent. */
  const reloaded = page({ grant: "", answers: [answer(200, "reported")] });
  reloaded.store[DONE_KEY] = "0";
  await reloaded.run();
  assert.deepStrictEqual(kinds(reloaded), ["past:0"]);
  assert.strictEqual(reloaded.state(), "failed");
  assert.strictEqual(reloaded.requests.length, 0);

  /* The student opens the activity again and joins: keepLtiGrant() stores the
     new grant. It is newer than the refusal, so it is used. */
  reloaded.store[GRANT_KEY] = "new-grant";
  await reloaded.run();
  assert.strictEqual(reloaded.requests.length, 1);
  assert.strictEqual(JSON.parse(reloaded.requests[0].init.body).grant, "new-grant");
  assert.strictEqual(reloaded.store[DONE_KEY], "1");
  assert.deepStrictEqual(kinds(reloaded), ["past:0", "send", "result:200"]);
});

test("status: Retry gives the same load a fresh set of attempts; a refusal is not retried", async () => {
  const a = answer(409, "not-complete");
  const p = page({ answers: [a, a, a, answer(200, "reported")] });
  await p.run();
  assert.strictEqual(p.requests.length, 3);
  await p.run();                           // a redraw: the budget is spent
  assert.strictEqual(p.requests.length, 3);
  await p.retry();                         // the student's Retry
  assert.strictEqual(p.requests.length, 4);
  assert.strictEqual(p.state(), "reported");
  assert.deepStrictEqual(kinds(p), ["send", "result:409", "send", "result:200"]);
  await p.retry();                         // and once sent, never again
  assert.strictEqual(p.requests.length, 4);

  const refused = page({ answers: [answer(403, "refused"), answer(200, "reported")] });
  await refused.run();
  await refused.retry();
  assert.strictEqual(refused.requests.length, 1, "the grant is gone: a Retry has nothing to send");
});

test("status: the chunk tolerates a page without the status chunk or its loader", async () => {
  const p = page();
  delete p.sandbox.window.CanamedLoader;
  await p.run();
  assert.strictEqual(p.state(), "reported");
  const q = page();
  q.sandbox.window.CanamedLoader = { ensureLtiStatus: () => Promise.reject(new Error("offline")) };
  await assert.doesNotReject(q.run());
  assert.strictEqual(q.state(), "reported");
  assert.deepStrictEqual(q.logged, []);
});

test("status: a non-JSON answer is retried whatever its code, and worded as the service, not a refusal", async () => {
  /* A proxy in front of the gateway can answer an HTML page with any code,
     413 included. res.json() rejects, so the reporter retries (three
     attempts), keeps the grant and stores no "0". The words must agree:
     { kind: "service" }, which lti-status.js shows with a Retry. */
  const S = require(path.join(PLATFORM, "lti-status.js"));
  for (const http of [200, 400, 401, 403, 409, 413, 500, 502]) {
    const a = { http, html: true };
    const p = page({ answers: [a, a, a] });
    await p.run();
    const what = "HTTP " + http + " text/html";
    assert.strictEqual(p.requests.length, 3, what);
    assert.strictEqual(p.store[GRANT_KEY], "the-grant", what + ": the grant is kept");
    assert.ok(!(DONE_KEY in p.store), what + ": no outcome stored");
    assert.deepStrictEqual(kinds(p), ["send", "result:service"], what);
    const shown = p.events.reduce((s, ev) => S.next(s, ev), undefined);
    assert.deepStrictEqual(shown, { state: "notsent", reason: "service", retry: true }, what);
  }
});

test("status: every way a Retry's run can end without a result sends \"back\"", async () => {
  /* Retry has already moved the card to "Sending…". These exits tell nothing
     else, so ltiCompleteRetry() sends "back" and the card returns to the
     not-sent message, with its button. */
  const net = () => page({ answers: ["network", "network", "network"] });
  const exits = {
    "post-test unreadable (_loadTestStatus swallows a read error as null)": (p) => {
      p.sandbox._loadTestStatus = () => Promise.resolve(null);
    },
    "no longer in a room": (p) => { p.sandbox.myRoom = null; },
    "grant gone": (p) => { delete p.store[GRANT_KEY]; }
  };
  for (const [name, breakIt] of Object.entries(exits)) {
    const p = net();
    await p.run();
    const before = p.requests.length;
    breakIt(p);
    await p.retry();
    assert.strictEqual(p.requests.length, before, name + ": nothing sent");
    assert.deepStrictEqual(kinds(p).slice(-1), ["back"], name);
  }
  /* Another run in flight: the Retry's own run returns at once ("back"); the
     run in flight still ends with its result, which then wins. */
  const busy = page({ answers: ["network", answer(200, "reported")] });
  const first = busy.sandbox.ltiCompleteRun();
  await busy.retry();
  await first;
  await flush();
  assert.deepStrictEqual(kinds(busy), ["back", "send", "result:200"]);
  const S = require(path.join(PLATFORM, "lti-status.js"));
  const net0 = { state: "notsent", reason: "network", retry: true };
  const shown = [{ type: "retry" }].concat(busy.events).reduce((st, ev) => S.next(st, ev), net0);
  assert.deepStrictEqual(shown, { state: "sent" }, "the card ends on the in-flight run's result");
  /* A Retry that does get a result sends no "back". */
  const ok = page({ answers: ["network", "network", "network", answer(200, "reported")] });
  await ok.run();
  await ok.retry();
  assert.deepStrictEqual(kinds(ok), ["send", "result:network", "send", "result:200"]);
});

test("status: a body cut off while it is read is the network; a body that is not JSON is the service", async () => {
  /* The headers arrived (so the request itself got through), then res.json()
     rejected. A TypeError or AbortError there is the connection dropping
     mid-body: "network". A SyntaxError is a page that is not JSON: "service".
     Both are retried and keep the grant. */
  for (const [a, kind] of [[{ http: 200, cut: "type" }, "network"], [{ http: 403, cut: "abort" }, "network"],
    [{ http: 413, html: true }, "service"]]) {
    const p = page({ answers: [a, a, a] });
    await p.run();
    assert.strictEqual(p.requests.length, 3, JSON.stringify(a));
    assert.strictEqual(p.store[GRANT_KEY], "the-grant", JSON.stringify(a));
    assert.deepStrictEqual(kinds(p), ["send", "result:" + kind], JSON.stringify(a));
  }
});
