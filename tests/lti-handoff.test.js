/* tests/lti-handoff.test.js
 *
 * readLtiHandoff() in lib.js reads what the LTI gateway (lti/) leaves in the
 * URL fragment after an LMS launch:
 *
 *   /?s=<code>#lti=<ticket>[&ltig=<grant>]
 *
 * Both are HS256 JWTs signed with a secret only the gateway holds, so the
 * browser CANNOT verify them. The helper therefore treats every field as a
 * hint the user could have typed: it checks type, version, expiry and that
 * the code is the one in ?s=, and returns nothing more than a role, a first
 * name and the opaque grant string. It must never throw.
 *
 * `problem` says why a launch that IS present gave nothing usable, so the
 * join screen can tell the student (lti-status.js): "expired" when the token
 * is well formed, of the right kind, for this session, and past its expiry;
 * "unreadable" for anything else. The grant decides when there is one (it is
 * what a completion mark needs); otherwise the ticket. A ticket that expired
 * beside a good grant is no problem: a device clock a few minutes fast drops
 * the 5-minute ticket while the 12-hour grant still works.
 */

const test = require("node:test");
const assert = require("node:assert");
const path = require("node:path");

const lib = require(path.join(__dirname, "..", "docs", "Third_session",
  "PBL_platform", "lib.js"));
const { readLtiHandoff, ltiGrantKey, ltiCanonCode, LTI_GRANT_PREFIX } = lib;

const NOW = 1_800_000_000_000;            // ms
const SOON = NOW / 1000 + 300;            // exp, in seconds
const PAST = NOW / 1000 - 1;

function b64url(str) {
  return Buffer.from(str, "utf8").toString("base64url");
}
/** A token shaped like the gateway's: header.payload.signature. The signature
 *  is junk on purpose — the client has no way to check it. */
function token(payload) {
  return b64url(JSON.stringify({ alg: "HS256", typ: "JWT" })) + "." +
    b64url(typeof payload === "string" ? payload : JSON.stringify(payload)) +
    ".c2lnbmF0dXJl";
}
function ticket(over) {
  return token(Object.assign({ v: 1, typ: "lti-launch", code: "ABC-DEF",
    role: "student", exp: SOON }, over));
}
function grant(over) {
  return token(Object.assign({ v: 1, typ: "lti-grant", iss: "https://lms.example",
    cid: "client", sub: "user-1", code: "ABC-DEF",
    lineitem: "https://lms.example/li/1", exp: NOW / 1000 + 43200 }, over));
}
const NONE = { present: false, hint: null, grant: "", problem: "" };
const IGNORED = { present: true, hint: null, grant: "", problem: "unreadable" };
const EXPIRED = { present: true, hint: null, grant: "", problem: "expired" };

test("lti handoff: a good ticket yields the role and name hints", () => {
  const out = readLtiHandoff("#lti=" + ticket({ role: "facilitator", name: "Aiko" }),
    "abc-def", NOW);
  assert.deepStrictEqual(out,
    { present: true, hint: { role: "facilitator", name: "Aiko" }, grant: "", problem: "" });
});

test("lti handoff: the code is compared after sanitizeCode on both sides", () => {
  const t = ticket({ code: " abc-DEF " });
  assert.ok(readLtiHandoff("#lti=" + t, "ABC-DEF", NOW).hint);
  assert.ok(readLtiHandoff("lti=" + t, "abc-def", NOW).hint, "leading # is optional");
});

test("lti handoff: no name in the ticket means an empty name hint", () => {
  assert.deepStrictEqual(readLtiHandoff("#lti=" + ticket(), "abc-def", NOW).hint,
    { role: "student", name: "" });
});

test("lti handoff: a non-ASCII name survives (UTF-8, not Latin-1)", () => {
  const out = readLtiHandoff("#lti=" + ticket({ name: "愛子 Éloïse" }), "abc-def", NOW);
  assert.strictEqual(out.hint.name, "愛子 Éloïse");
});

test("lti handoff: the name is trimmed, stripped of control characters, capped at 40", () => {
  const out = readLtiHandoff("#lti=" + ticket({ name: "  A\u0000l\nex\u007f  " }), "abc-def", NOW);
  assert.strictEqual(out.hint.name, "Alex");
  const long = readLtiHandoff("#lti=" + ticket({ name: "x".repeat(200) }), "abc-def", NOW);
  assert.strictEqual(long.hint.name.length, 40);
  const notString = readLtiHandoff("#lti=" + ticket({ name: { toString: 1 } }), "abc-def", NOW);
  assert.strictEqual(notString.hint.name, "");
});

test("lti handoff: C1 controls and format characters (bidi overrides) are removed from the name", () => {
  const name = (n) => readLtiHandoff("#lti=" + ticket({ name: n }), "abc-def", NOW).hint.name;
  assert.strictEqual(name("A\u0085‮b"), "Ab");
  assert.strictEqual(name("‮⁦A\u009f​‏b﻿⁩"), "Ab");
  assert.strictEqual(name("‮\u0085"), "");
});

test("lti handoff: the name is clipped at a whole character, within 40 UTF-16 units", () => {
  const name = (n) => readLtiHandoff("#lti=" + ticket({ name: n }), "abc-def", NOW).hint.name;
  assert.strictEqual(name("x".repeat(39) + "\u{1F600}"), "x".repeat(39));
  assert.strictEqual(name("x".repeat(38) + "\u{1F600}" + "y"), "x".repeat(38) + "\u{1F600}");
  assert.strictEqual(name("\u{1F600}".repeat(30)), "\u{1F600}".repeat(20));
  // A lone surrogate is not a character: it is dropped, not passed on.
  const lone = readLtiHandoff("#lti=" + token('{"v":1,"typ":"lti-launch","code":"abc-def","exp":' +
    SOON + ',"name":"A\\ud83dB"}'), "abc-def", NOW);
  assert.strictEqual(lone.hint.name, "AB");
});

test("lti handoff: a 6-character code matches its dashed form, as on the splash", () => {
  // The splash retries "abcdef" as "abc-def"; the gateway passes the code on
  // as the teacher typed it in the LMS.
  const g = grant({ code: "ABCDEF" });
  const out = readLtiHandoff("#lti=" + ticket({ code: "ABCDEF", name: "Aiko" }) + "&ltig=" + g,
    "ABCDEF", NOW);
  assert.deepStrictEqual(out, { present: true, hint: { role: "student", name: "Aiko" }, grant: g, problem: "" });
  assert.ok(readLtiHandoff("#lti=" + ticket({ code: "ABCDEF" }), "abc-def", NOW).hint);
  assert.ok(readLtiHandoff("#lti=" + ticket({ code: "abc-def" }), "ABCDEF", NOW).hint);
  assert.strictEqual(readLtiHandoff("#lti=" + ticket({ code: "ABCDEG" }), "abc-def", NOW).hint, null);
  assert.strictEqual(ltiCanonCode("ABCDEF"), "abc-def");
  assert.strictEqual(ltiCanonCode(" abc-def "), "abc-def");
  assert.strictEqual(ltiCanonCode("abcdefg"), "abcdefg");
  assert.strictEqual(ltiCanonCode("ab-cdef"), "ab-cdef");
  assert.strictEqual(ltiCanonCode(null), "");
});

test("lti handoff: an unknown role is read as student, never as a privilege", () => {
  for (const role of ["admin", "superadmin", "", 1, null, ["facilitator"]]) {
    assert.strictEqual(
      readLtiHandoff("#lti=" + ticket({ role: role }), "abc-def", NOW).hint.role, "student");
  }
});

test("lti handoff: wrong typ, wrong version, expired or mismatched code are ignored", () => {
  const bad = [
    ticket({ typ: "lti-grant" }),
    ticket({ typ: "lti-state" }),
    ticket({ typ: undefined }),
    ticket({ v: 2 }),
    ticket({ v: "1" }),
    ticket({ exp: String(SOON) }),
    ticket({ exp: Infinity }),              // JSON turns it into null
    ticket({ exp: undefined }),
    ticket({ code: "ZZZ-ZZZ" }),
    ticket({ code: "" }),
    ticket({ code: 123 }),
    ticket({ code: undefined })
  ];
  for (const t of bad) {
    assert.deepStrictEqual(readLtiHandoff("#lti=" + t, "abc-def", NOW), IGNORED);
  }
  // Right kind, right session, past its expiry: "expired", not "unreadable".
  for (const exp of [PAST, NOW / 1000]) {    // the second is not strictly in the future
    assert.deepStrictEqual(readLtiHandoff("#lti=" + ticket({ exp }), "abc-def", NOW), EXPIRED);
  }
});

test("lti handoff: without a ?s= code nothing is accepted", () => {
  const frag = "#lti=" + ticket({ code: "" }) + "&ltig=" + grant({ code: "" });
  for (const code of ["", null, undefined]) {
    assert.deepStrictEqual(readLtiHandoff(frag, code, NOW), IGNORED);
  }
  assert.deepStrictEqual(
    readLtiHandoff("#lti=" + ticket() + "&ltig=" + grant(), "", NOW), IGNORED);
});

test("lti handoff: malformed base64, JSON and token shapes are ignored", () => {
  const head = b64url('{"alg":"HS256"}');
  const bad = [
    "garbage",
    "a.b",                                   // two segments
    "a.b.c.d",                               // four
    head + ".!!!!.sig",                      // not base64url
    head + "." + b64url("{not json") + ".sig",
    head + "." + b64url("null") + ".sig",
    head + "." + b64url("[1,2]") + ".sig",
    head + "." + b64url('"lti-launch"') + ".sig",
    head + "." + Buffer.from([0xff, 0xfe, 0xfd]).toString("base64url") + ".sig",
    head + ".." + "sig",
    ""
  ];
  for (const t of bad) {
    assert.deepStrictEqual(readLtiHandoff("#lti=" + t, "abc-def", NOW), IGNORED);
  }
});

test("lti handoff: an oversized ticket or fragment is ignored but still reported present", () => {
  const big = ticket({ name: "x", pad: "y".repeat(8000) });
  assert.deepStrictEqual(readLtiHandoff("#lti=" + big, "abc-def", NOW), IGNORED);
  const hugeFragment = "#lti=" + ticket() + "&pad=" + "z".repeat(40000);
  assert.deepStrictEqual(readLtiHandoff(hugeFragment, "abc-def", NOW), IGNORED);
});

test("lti handoff: a fragment that is not ours is left alone", () => {
  for (const frag of ["", "#", "#main", "#section=lti", "#xlti=abc", "#multi=1&altig=2",
    null, undefined, 42, {}]) {
    assert.deepStrictEqual(readLtiHandoff(frag, "abc-def", NOW), NONE);
  }
});

test("lti handoff: present is true for either key, anywhere in the fragment", () => {
  assert.strictEqual(readLtiHandoff("#lti=", "abc-def", NOW).present, true);
  assert.strictEqual(readLtiHandoff("#ltig=x", "abc-def", NOW).present, true);
  assert.strictEqual(readLtiHandoff("#a=b&lti=x", "abc-def", NOW).present, true);
});

test("lti handoff: a good grant is returned verbatim, whatever the ticket's fate", () => {
  const g = grant();
  const both = readLtiHandoff("#lti=" + ticket() + "&ltig=" + g, "abc-def", NOW);
  assert.strictEqual(both.grant, g);
  assert.ok(both.hint);
  // A device clock a few minutes fast drops the 5-minute ticket; the 12-hour
  // grant is judged alone, so completion can still be reported.
  const late = readLtiHandoff("#lti=" + ticket({ exp: PAST }) + "&ltig=" + g, "abc-def", NOW);
  assert.deepStrictEqual(late, { present: true, hint: null, grant: g, problem: "" });
  assert.strictEqual(readLtiHandoff("#ltig=" + g, "abc-def", NOW).grant, g);
});

test("lti handoff: a grant with the wrong typ, code, version or expiry is not kept", () => {
  const bad = [
    grant({ typ: "lti-launch" }),
    grant({ typ: "lti-state" }),
    grant({ code: "ZZZ-ZZZ" }),
    grant({ v: 2 }),
    grant({ exp: PAST }),
    "not.a.token!"
  ];
  for (const g of bad) {
    const out = readLtiHandoff("#lti=" + ticket() + "&ltig=" + g, "abc-def", NOW);
    assert.strictEqual(out.grant, "");
    assert.ok(out.hint, "a bad grant does not cost the ticket its hints");
    assert.strictEqual(out.problem, g === bad[4] ? "expired" : "unreadable",
      "a pass that cannot be used is the problem, even beside a good ticket");
  }
});

test("lti handoff: problem is empty for every launch that can be used as it is", () => {
  assert.strictEqual(readLtiHandoff("#lti=" + ticket(), "abc-def", NOW).problem, "",
    "a ticket alone (the course offers no completion mark) is not a problem");
  assert.strictEqual(readLtiHandoff("#lti=" + ticket() + "&ltig=" + grant(), "abc-def", NOW).problem, "");
  assert.strictEqual(readLtiHandoff("#ltig=" + grant(), "abc-def", NOW).problem, "");
  assert.strictEqual(readLtiHandoff("#lti=" + ticket({ exp: PAST }) + "&ltig=" + grant(), "abc-def", NOW).problem, "");
});

test("lti handoff: both expired is expired; expired beside garbage follows the pass", () => {
  assert.strictEqual(readLtiHandoff("#lti=" + ticket({ exp: PAST }) + "&ltig=" + grant({ exp: PAST }),
    "abc-def", NOW).problem, "expired");
  assert.strictEqual(readLtiHandoff("#lti=" + ticket({ exp: PAST }) + "&ltig=..", "abc-def", NOW).problem,
    "unreadable");
  assert.strictEqual(readLtiHandoff("#lti=..&ltig=" + grant({ exp: PAST }), "abc-def", NOW).problem,
    "expired");
});

test("lti handoff: a ticket cannot pass as a grant, nor a grant as a ticket", () => {
  const out = readLtiHandoff("#lti=" + grant() + "&ltig=" + ticket(), "abc-def", NOW);
  assert.deepStrictEqual(out, IGNORED);
});

test("lti handoff: the first occurrence of a key wins", () => {
  const out = readLtiHandoff(
    "#lti=" + ticket({ name: "First" }) + "&lti=" + ticket({ name: "Second" }), "abc-def", NOW);
  assert.strictEqual(out.hint.name, "First");
});

test("lti handoff: prototype keys in the payload grant nothing", () => {
  const t = token('{"__proto__":{"typ":"lti-launch","v":1,"code":"abc-def","exp":' + SOON + "}}");
  assert.deepStrictEqual(readLtiHandoff("#lti=" + t, "abc-def", NOW), IGNORED);
});

test("lti handoff: never throws, whatever it is given", () => {
  const inputs = [undefined, null, 0, NaN, {}, [], () => {}, Symbol.iterator,
    "#lti=%E0%A4%A", "#lti=" + "a".repeat(100000), "#&&&=&lti&ltig",
    { toString() { throw new Error("no"); } }];
  for (const a of inputs) {
    for (const b of inputs) {
      assert.doesNotThrow(() => readLtiHandoff(a, b, NOW));
      assert.doesNotThrow(() => readLtiHandoff(a, b));
    }
  }
  assert.doesNotThrow(() => readLtiHandoff("#lti=" + ticket(), "abc-def", "soon"));
});

test("lti handoff: without a clock argument, expiry is judged by serverNow()", () => {
  const live = token({ v: 1, typ: "lti-launch", code: "abc-def", role: "student",
    exp: Math.floor(Date.now() / 1000) + 300 });
  assert.ok(readLtiHandoff("#lti=" + live, "abc-def").hint);
  assert.strictEqual(readLtiHandoff("#lti=" + ticket({ exp: 1 }), "abc-def").hint, null);
});

test("lti grant key: one sessionStorage key per session code, empty for no code", () => {
  assert.strictEqual(ltiGrantKey("ABC-DEF"), LTI_GRANT_PREFIX + "abc-def");
  assert.strictEqual(ltiGrantKey(" abc-def "), ltiGrantKey("ABC-DEF"));
  assert.strictEqual(ltiGrantKey(""), "");
  assert.strictEqual(ltiGrantKey(null), "");
  assert.ok(LTI_GRANT_PREFIX.length > 0);
});
