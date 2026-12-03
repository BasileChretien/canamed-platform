/* tests/lib.test.js
 *
 * Unit tests for the CaNaMED pure utility library (lib.js). Runs with
 * Node's built-in test runner: `node --test tests/`. No DOM, no
 * Firebase, no fixtures beyond what each test sets up inline.
 *
 * Every exported function is covered: input validation, the happy
 * path, and the security-sensitive edge cases that an attacker would
 * actually probe (XSS schemes, malformed inputs, length overflows,
 * timing-equal strings, brute-force resistance).
 */

const test = require("node:test");
const assert = require("node:assert");
const lib = require("../docs/Third_session/PBL_platform/lib.js");

// =============================================================
// safeHref
// =============================================================
test("safeHref accepts https URLs", () => {
  assert.equal(lib.safeHref("https://example.com"), "https://example.com/");
  assert.equal(lib.safeHref("https://forms.gle/abc?q=1"),
    "https://forms.gle/abc?q=1");
  assert.equal(lib.safeHref("  https://example.com/path  "),
    "https://example.com/path");
});

test("safeHref rejects every non-https scheme (defence in depth)", () => {
  for (const url of [
    "http://example.com",          // plain HTTP would leak in transit
    "javascript:alert(1)",         // XSS
    "JaVaScRiPt:alert(1)",         // XSS, mixed case
    "data:text/html,<script>",     // XSS via data URL
    "vbscript:msgbox(1)",          // legacy IE XSS
    "mailto:victim@example.com",   // phishing — auto-opens mail client
    "tel:+1-555-1234",
    "ftp://example.com/file",
    "file:///etc/passwd",
    "ws://example.com",
    "wss://example.com"            // websockets shouldn't end up in hrefs
  ]) {
    assert.equal(lib.safeHref(url), null,
      "Should reject scheme but didn't: " + url);
  }
});

test("safeHref rejects non-string / falsy / malformed input", () => {
  assert.equal(lib.safeHref(null), null);
  assert.equal(lib.safeHref(undefined), null);
  assert.equal(lib.safeHref(""), null);
  assert.equal(lib.safeHref(42), null);
  assert.equal(lib.safeHref({}), null);
  assert.equal(lib.safeHref([]), null);
  assert.equal(lib.safeHref("not a URL at all"), null);
  assert.equal(lib.safeHref("://broken"), null);
});

// =============================================================
// sanitizeCode
// =============================================================
test("sanitizeCode normalises typed session codes", () => {
  assert.equal(lib.sanitizeCode("ABC-DEF"), "abc-def");
  assert.equal(lib.sanitizeCode("  abc-def  "), "abc-def");
  assert.equal(lib.sanitizeCode("ABC-Def!@#$"), "abc-def");
  assert.equal(lib.sanitizeCode("abc def"), "abcdef");
  assert.equal(lib.sanitizeCode("abc_def"), "abc_def");
});

test("sanitizeCode handles bad input safely", () => {
  assert.equal(lib.sanitizeCode(null), "");
  assert.equal(lib.sanitizeCode(undefined), "");
  assert.equal(lib.sanitizeCode(""), "");
  assert.equal(lib.sanitizeCode(123), "123");           // coerced to string
  assert.equal(lib.sanitizeCode("../../etc/passwd"), "etcpasswd");
});

test("sanitizeCode caps length at 20 chars", () => {
  const long = "a".repeat(50);
  assert.equal(lib.sanitizeCode(long).length, 20);
});

// =============================================================
// sanitizeResume
// =============================================================
test("sanitizeResume accepts a well-formed resume and clamps strings", () => {
  const r = lib.sanitizeResume({
    sessionNum: "abc-def",
    name: "Alice",
    university: "Caen",
    year: 3,
    english: "B2",
    room: "Room 1"
  });
  assert.deepEqual(r, {
    sessionNum: "abc-def",
    name: "Alice",
    university: "Caen",
    year: 3,
    english: "B2",
    room: "Room 1",
    consent: null
  });
});

test("sanitizeResume rejects non-object / missing required fields", () => {
  assert.equal(lib.sanitizeResume(null), null);
  assert.equal(lib.sanitizeResume(undefined), null);
  assert.equal(lib.sanitizeResume("string"), null);
  assert.equal(lib.sanitizeResume({}), null);
  assert.equal(lib.sanitizeResume({ sessionNum: "abc" }), null);  // no name
  assert.equal(lib.sanitizeResume({ name: "x" }), null);           // no session
});

test("sanitizeResume rejects non-whitelisted universities", () => {
  const r = lib.sanitizeResume({
    sessionNum: "abc", name: "Alice", university: "Harvard"
  });
  assert.equal(r.university, "");
});

test("sanitizeResume accepts deployment-specific cohort IDs", () => {
  // a different deployment passes its own cohort IDs - we don't hard-code
  // Caen/Nagoya in the lib
  const r = lib.sanitizeResume(
    { sessionNum: "abc", name: "X", university: "Stanford" },
    ["Stanford", "Tokyo"]
  );
  assert.equal(r.university, "Stanford");
});

test("sanitizeResume strips overlong fields + invalid year/english", () => {
  const r = lib.sanitizeResume({
    sessionNum: "abc",
    name: "A".repeat(200),     // should clamp to 40
    university: "Caen",
    year: 99,                  // not 1..7
    english: "Z9",             // not in CEFR
    room: "x".repeat(100)      // clamp to 30
  });
  assert.equal(r.name.length, 40);
  assert.equal(r.year, 1);
  assert.equal(r.english, "B2");
  assert.equal(r.room.length, 30);
});

test("sanitizeResume strips a malformed consent block", () => {
  const r = lib.sanitizeResume({
    sessionNum: "abc", name: "A",
    consent: "not an object"        // attacker-written garbage
  });
  assert.equal(r.consent, null);
});

test("sanitizeResume preserves a valid consent block", () => {
  const r = lib.sanitizeResume({
    sessionNum: "abc", name: "A",
    consent: { workshop: true, research: false, version: "PIS-v1", at: 1234 }
  });
  assert.deepEqual(r.consent, {
    workshop: true, research: false, version: "PIS-v1", at: 1234
  });
});

test("sanitizeResume strips a partially-malformed consent block", () => {
  const r = lib.sanitizeResume({
    sessionNum: "abc", name: "A",
    consent: { workshop: "yes", research: true, version: "v1", at: 1234 }
  });
  assert.equal(r.consent, null);
});

/* The third consent box (`transcript`, PIS v3) used to be dropped here: the
   block was rebuilt as { workshop, research, version, at }, so a participant
   who had ticked it was recorded as transcript:false the moment they reloaded.
   The round trip through the running code is in tests/consent-records.test.js
   and tests-e2e/consent-records.spec.js; these pin the function itself. */
const consentWith = (extra) => lib.sanitizeResume({
  sessionNum: "abc", name: "A",
  consent: Object.assign(
    { workshop: true, research: false, version: "PIS-v3-2026-07", at: 1234 }, extra)
}).consent;

test("sanitizeResume keeps a boolean transcript consent, true or false", () => {
  assert.deepEqual(consentWith({ transcript: true }), {
    workshop: true, research: false, transcript: true,
    version: "PIS-v3-2026-07", at: 1234
  });
  /* false is a recorded REFUSAL, not an absent answer — it has to survive as
     false rather than be dropped along with the legacy "no field" case. */
  assert.strictEqual(consentWith({ transcript: false }).transcript, false);
});

test("sanitizeResume does not invent a transcript answer for a consent that has none", () => {
  /* A consent stored before the third box existed. It must still resume, and
     the missing answer must stay missing — never become true. */
  const c = consentWith({});
  assert.notStrictEqual(c, null, "a pre-box-C consent no longer resumes");
  assert.strictEqual("transcript" in c, false);
  assert.deepEqual(c, {
    workshop: true, research: false, version: "PIS-v3-2026-07", at: 1234
  });
});

test("sanitizeResume lets no non-boolean transcript through", () => {
  /* localStorage is attacker-writable. Same answer as for a malformed
     workshop/research: the whole block is refused, so the participant is asked
     again rather than rejoined on a consent record built from garbage. This is
     also what the database rule does (transcript absent, or a boolean). */
  for (const bad of ["true", "yes", 1, 0, null, {}, [], [true]]) {
    assert.strictEqual(consentWith({ transcript: bad }), null,
      "a consent whose transcript is " + JSON.stringify(bad) + " was accepted");
  }
});

test("sanitizeResume still carries nothing else out of the stored consent", () => {
  /* Keeping `transcript` must not turn into "copy the object": every other
     key in localStorage stays behind. */
  const c = consentWith({ transcript: true, verification: true, admin: true });
  assert.deepEqual(Object.keys(c).sort(), ["at", "research", "transcript", "version", "workshop"]);
});

// =============================================================
// entriesSorted
// =============================================================
test("entriesSorted returns objects ordered by `at`", () => {
  const input = { a: { at: 30, x: 1 }, b: { at: 10, x: 2 }, c: { at: 20, x: 3 } };
  const out = lib.entriesSorted(input);
  assert.deepEqual(out.map(e => e.id), ["b", "c", "a"]);
});

test("entriesSorted treats missing `at` as 0 (stable-ish)", () => {
  const input = { a: { x: 1 }, b: { at: 10 } };
  const out = lib.entriesSorted(input);
  assert.equal(out[0].id, "a");
});

test("entriesSorted handles null / empty", () => {
  assert.deepEqual(lib.entriesSorted(null), []);
  assert.deepEqual(lib.entriesSorted({}), []);
});

// =============================================================
// normalizeForScore
// =============================================================
test("normalizeForScore strips accents, lowercases, collapses whitespace", () => {
  assert.equal(lib.normalizeForScore("Hôpital  Universitaire"),
    "hopital universitaire");
  assert.equal(lib.normalizeForScore("PHYSIO-thérapie"), "physio-therapie");
  assert.equal(lib.normalizeForScore(""), "");
  assert.equal(lib.normalizeForScore(null), "");
});

// =============================================================
// tc — translatable-content accessor for { en, fr, ja } wrapped strings
// =============================================================
test("tc passes plain strings through unchanged (legacy back-compat)", () => {
  assert.equal(lib.tc("hello", "fr"), "hello");
  assert.equal(lib.tc("hello", "ja"), "hello");
  assert.equal(lib.tc("hello", "en"), "hello");
  // empty string is a string and passes through (matches the back-compat path)
  assert.equal(lib.tc("", "fr"), "");
});

test("tc selects the requested language from { en, fr, ja }", () => {
  const v = { en: "Hello", fr: "Bonjour", ja: "こんにちは" };
  assert.equal(lib.tc(v, "en"), "Hello");
  assert.equal(lib.tc(v, "fr"), "Bonjour");
  assert.equal(lib.tc(v, "ja"), "こんにちは");
});

test("tc falls back to en when the requested language is missing/empty", () => {
  const v = { en: "Hello", fr: "", ja: "" };
  assert.equal(lib.tc(v, "fr"), "Hello");
  assert.equal(lib.tc(v, "ja"), "Hello");
  // also when the requested key is simply absent from the object
  assert.equal(lib.tc({ en: "Hello" }, "fr"), "Hello");
});

test("tc falls back to first non-empty string when en is missing/empty too", () => {
  assert.equal(lib.tc({ en: "", fr: "Bonjour", ja: "" }, "ja"), "Bonjour");
  assert.equal(lib.tc({ fr: "Bonjour" }, "ja"), "Bonjour");
  assert.equal(lib.tc({ ja: "こんにちは" }, "fr"), "こんにちは");
});

test("tc returns '' for null/undefined/non-object/empty-object/unknown input", () => {
  assert.equal(lib.tc(null, "en"), "");
  assert.equal(lib.tc(undefined, "en"), "");
  assert.equal(lib.tc({}, "en"), "");
  assert.equal(lib.tc({ en: "", fr: "", ja: "" }, "en"), "");
  assert.equal(lib.tc(42, "en"), "");
  assert.equal(lib.tc(true, "en"), "");
  assert.equal(lib.tc([], "en"), "");
});

// =============================================================
// tc — R3 deep-i18n strict fallback priority (documented chain)
// =============================================================
// The documented priority chain in lib.js (PRIORITY 1..7) is the
// public contract; the cases below pin each step so a future "small
// refactor" can't silently change behaviour.

test("tc PRIORITY 1: defensive type guard — Array input always returns ''", () => {
  // Array is a typeof 'object' but a translation triplet is never an
  // array; treat as malformed (don't iterate elements as if they were
  // language keys).
  assert.equal(lib.tc(["en", "fr"], "en"), "");
  assert.equal(lib.tc([{ en: "Hello" }], "en"), "");
});

test("tc PRIORITY 1: defensive type guard — symbol/function input returns ''", () => {
  assert.equal(lib.tc(Symbol("x"), "en"), "");
  assert.equal(lib.tc(() => "Hello", "en"), "");
});

test("tc PRIORITY 2 vs 3: empty-string value at requested lang falls through to en", () => {
  // The critical distinction: value[lang] === "" means "translator
  // deliberately left this blank" => fall through, do NOT return "".
  // Only `value` itself being the string "" triggers PRIORITY 2.
  assert.equal(lib.tc("", "fr"), "");                                      // PRIORITY 2 — plain string
  assert.equal(lib.tc({ en: "Hello", fr: "" }, "fr"), "Hello");            // PRIORITY 3 falls through to 4
  assert.equal(lib.tc({ en: "Hello", fr: null }, "fr"), "Hello");          // non-string fr also falls through
});

test("tc PRIORITY 3 vs 4: requested lang wins over en when both non-empty", () => {
  const v = { en: "Hello", fr: "Bonjour", ja: "こんにちは" };
  assert.equal(lib.tc(v, "fr"), "Bonjour");
  assert.equal(lib.tc(v, "ja"), "こんにちは");
  // missing lang argument => only PRIORITY 4 (en) can fire
  assert.equal(lib.tc(v), "Hello");
  assert.equal(lib.tc(v, undefined), "Hello");
  assert.equal(lib.tc(v, null), "Hello");
});

test("tc PRIORITY 5: iterates known SUPPORTED languages when en is missing", () => {
  // Order across SUPPORTED is en, fr, ja, es, pt, de, ko, zh — once en
  // is gone, fr wins over ja, ja over es, etc.
  assert.equal(lib.tc({ fr: "Bonjour", ja: "こんにちは" }, "es"), "Bonjour");
  assert.equal(lib.tc({ ja: "こんにちは", es: "Hola" }, "fr"), "こんにちは");
  // also when the requested lang has an empty string
  assert.equal(lib.tc({ de: "", ko: "안녕", zh: "你好" }, "de"), "안녕");
});

test("tc PRIORITY 6: falls through to first non-empty string-valued key for exotic shapes", () => {
  // language not yet in SUPPORTED (e.g. Arabic) must still render
  // rather than vanish.
  assert.equal(lib.tc({ ar: "مرحبا" }, "fr"), "مرحبا");
  // mix of known-empty + exotic-populated
  assert.equal(lib.tc({ en: "", fr: "", ar: "مرحبا" }, "fr"), "مرحبا");
});

test("tc PRIORITY 7: ignores non-string values when looking for a fallback", () => {
  // A future extension might use { en: "...", meta: { ... } } — meta is
  // not a string and must not be returned as if it were a translation.
  assert.equal(lib.tc({ en: "", meta: { reviewed: true } }, "fr"), "");
  assert.equal(lib.tc({ en: "", count: 5 }, "fr"), "");
  assert.equal(lib.tc({ en: "", flag: true }, "fr"), "");
});

// =============================================================
// localCountryName + buildCohortPair — cohort-aware string templates
// =============================================================
// R3 deep-i18n fix: replace per-language "Franco-Japanese" / "deutsch-
// japanisch" hardcodes with a {cohortPair} placeholder rendered from
// COHORTS[].country at i18n-render time.

test("localCountryName: returns localised name for known country+lang pair", () => {
  assert.equal(lib.localCountryName("France", "ja"), "フランス");
  assert.equal(lib.localCountryName("Japan", "fr"), "Japon");
  assert.equal(lib.localCountryName("Germany", "ja"), "ドイツ");
  assert.equal(lib.localCountryName("Germany", "de"), "Deutschland");
  assert.equal(lib.localCountryName("Korea", "zh"), "韩国");
});

test("localCountryName: falls back to English when lang is unknown or missing", () => {
  assert.equal(lib.localCountryName("France", "ar"), "France");     // unknown lang
  assert.equal(lib.localCountryName("France", undefined), "France");
  assert.equal(lib.localCountryName("France", null), "France");
});

test("localCountryName: returns the input verbatim when the country is unknown", () => {
  // safer than "" — operator still sees something readable in the UI
  assert.equal(lib.localCountryName("Atlantis", "fr"), "Atlantis");
  assert.equal(lib.localCountryName("", "fr"), "");
});

test("buildCohortPair: renders Caen-Nagoya in every supported language", () => {
  const COHORTS = [
    { id: "Caen", country: "France", short: "Caen" },
    { id: "Nagoya", country: "Japan", short: "Nagoya" }
  ];
  assert.equal(lib.buildCohortPair(COHORTS, "en"), "France-Japan");
  assert.equal(lib.buildCohortPair(COHORTS, "fr"), "France-Japon");
  assert.equal(lib.buildCohortPair(COHORTS, "ja"), "フランス-日本");
  assert.equal(lib.buildCohortPair(COHORTS, "de"), "Frankreich-Japan");
  assert.equal(lib.buildCohortPair(COHORTS, "ko"), "프랑스-일본");
  assert.equal(lib.buildCohortPair(COHORTS, "zh"), "法国-日本");
});

test("buildCohortPair: renders Berlin-Tokyo without any code change beyond COHORTS", () => {
  // The single most-important Müller fix: a future Berlin-Tokyo
  // partnership must render "deutsch-japanisch" in DE and "ドイツ-日本"
  // in JA purely from editing the COHORTS list.
  const COHORTS = [
    { id: "Berlin", country: "Germany", short: "Berlin" },
    { id: "Tokyo",  country: "Japan",   short: "Tokyo" }
  ];
  assert.equal(lib.buildCohortPair(COHORTS, "en"), "Germany-Japan");
  assert.equal(lib.buildCohortPair(COHORTS, "de"), "Deutschland-Japan");
  assert.equal(lib.buildCohortPair(COHORTS, "ja"), "ドイツ-日本");
  assert.equal(lib.buildCohortPair(COHORTS, "fr"), "Allemagne-Japon");
});

test("buildCohortPair: supports 3+ cohorts and a custom separator", () => {
  const TRI = [
    { id: "Caen",   country: "France" },
    { id: "Nagoya", country: "Japan" },
    { id: "Seoul",  country: "Korea" }
  ];
  assert.equal(lib.buildCohortPair(TRI, "en"), "France-Japan-Korea");
  assert.equal(lib.buildCohortPair(TRI, "en", " × "), "France × Japan × Korea");
});

test("buildCohortPair: falls back to cohort.short / .id when country is missing", () => {
  const C = [{ id: "Lyon", short: "Lyon" }, { id: "Tokyo", country: "Japan" }];
  // Lyon has no country -> uses "Lyon"; Tokyo has country -> "Japan"
  assert.equal(lib.buildCohortPair(C, "en"), "Lyon-Japan");
  assert.equal(lib.buildCohortPair(C, "ja"), "Lyon-日本");
});

test("buildCohortPair: defensive — empty/null/malformed inputs return 'International'", () => {
  assert.equal(lib.buildCohortPair(null, "en"), "International");
  assert.equal(lib.buildCohortPair(undefined, "en"), "International");
  assert.equal(lib.buildCohortPair([], "en"), "International");
  assert.equal(lib.buildCohortPair([null, undefined, {}], "en"), "International");
});

test("applyTemplate: substitutes {cohortPair} and leaves unknown placeholders untouched", () => {
  assert.equal(
    lib.applyTemplate("Join a {cohortPair} room.", { cohortPair: "France-Japan" }),
    "Join a France-Japan room."
  );
  // unknown placeholder stays visible so the gap is greppable
  assert.equal(
    lib.applyTemplate("Join {cohortPair} - {unknown}.", { cohortPair: "X" }),
    "Join X - {unknown}."
  );
  // defensive
  assert.equal(lib.applyTemplate(null, { x: 1 }), "");
  assert.equal(lib.applyTemplate("no vars", null), "no vars");
});

// =============================================================
// decisionShort
// =============================================================
test("decisionShort returns the prompt verbatim if short", () => {
  assert.equal(lib.decisionShort({ prompt: "What do you do?" }),
    "What do you do?");
});

test("decisionShort truncates and ellipses if > 64 chars", () => {
  const long = "x".repeat(100);
  const short = lib.decisionShort({ prompt: long });
  assert.ok(short.length <= 62);
  assert.ok(short.endsWith("…"));
});

test("decisionShort handles null/empty", () => {
  assert.equal(lib.decisionShort(null), "");
  assert.equal(lib.decisionShort({}), "");
  assert.equal(lib.decisionShort({ prompt: null }), "");
});

test("decisionShort reads { en, fr, ja } prompts via tc()", () => {
  const d = { prompt: { en: "What do you do?", fr: "Que faites-vous ?", ja: "どうしますか?" } };
  assert.equal(lib.decisionShort(d, "en"), "What do you do?");
  assert.equal(lib.decisionShort(d, "fr"), "Que faites-vous ?");
  assert.equal(lib.decisionShort(d, "ja"), "どうしますか?");
  // missing lang argument defaults to en
  assert.equal(lib.decisionShort(d), "What do you do?");
  // missing fr falls back to en
  assert.equal(lib.decisionShort({ prompt: { en: "Hello", fr: "", ja: "" } }, "fr"),
    "Hello");
});

test("decisionShort truncates a wrapped prompt past 64 chars", () => {
  const long = "x".repeat(100);
  const out = lib.decisionShort({ prompt: { en: long, fr: "", ja: "" } }, "fr");
  assert.ok(out.length <= 62);
  assert.ok(out.endsWith("…"));
});

// =============================================================
// scoreTotal
// =============================================================
test("scoreTotal sums auto + min(manual, cap) − penalties, floored at 0", () => {
  const room = {
    score: {
      auto: { a: { points: 10 }, b: { points: 20 } },        // 30
      manual: { x: { points: 50 } },                          // 50 capped at 30
      penalties: { p: { points: 5 } }                         // -5
    }
  };
  assert.equal(lib.scoreTotal(room, 30), 55);                 // 30 + 30 - 5
});

test("scoreTotal floors at 0 when penalties exceed auto+manual", () => {
  const room = {
    score: {
      auto: { a: { points: 5 } },
      penalties: { p: { points: 50 } }
    }
  };
  assert.equal(lib.scoreTotal(room, 70), 0);
});

test("scoreTotal defaults manualCap to 70 when not provided", () => {
  const room = { score: { manual: { x: { points: 100 } } } };
  assert.equal(lib.scoreTotal(room), 70);
});

test("scoreTotal handles missing / malformed input", () => {
  assert.equal(lib.scoreTotal(null), 0);
  assert.equal(lib.scoreTotal({}), 0);
  assert.equal(lib.scoreTotal({ score: {} }), 0);
  assert.equal(lib.scoreTotal({ score: { auto: { x: { points: undefined } } } }), 0);
});

// =============================================================
// constantTimeEq
// =============================================================
test("constantTimeEq returns true only for byte-equal strings", () => {
  assert.equal(lib.constantTimeEq("abc", "abc"), true);
  assert.equal(lib.constantTimeEq("abc", "abd"), false);
  assert.equal(lib.constantTimeEq("", ""), true);
});

test("constantTimeEq returns false on length mismatch", () => {
  assert.equal(lib.constantTimeEq("abc", "abcd"), false);
  assert.equal(lib.constantTimeEq("abcd", "abc"), false);
});

test("constantTimeEq returns false on non-string input", () => {
  assert.equal(lib.constantTimeEq("abc", null), false);
  assert.equal(lib.constantTimeEq(null, "abc"), false);
  assert.equal(lib.constantTimeEq(123, 123), false);
});

// =============================================================
// hashPassword / verifyPassword / pbkdf2 / sha256Hex
// =============================================================
test("hashPassword returns the v2$iters$hex envelope", async () => {
  const h = await lib.hashPassword("hunter2", "abc-def");
  assert.match(h, /^v2\$\d+\$[0-9a-f]+$/);
  assert.ok(h.startsWith("v2$" + lib.PBKDF2_ITERS_DEFAULT + "$"));
});

test("hashPassword is deterministic for the same salt+password", async () => {
  const a = await lib.hashPassword("hunter2", "abc-def");
  const b = await lib.hashPassword("hunter2", "abc-def");
  assert.equal(a, b);
});

test("hashPassword differs for different salts (different sessions)", async () => {
  const a = await lib.hashPassword("hunter2", "abc-def");
  const b = await lib.hashPassword("hunter2", "xyz-123");
  assert.notEqual(a, b);
});

test("verifyPassword: round-trip with the current PBKDF2 format", async () => {
  const h = await lib.hashPassword("hunter2", "abc-def");
  assert.equal(await lib.verifyPassword("hunter2", "abc-def", h), true);
  assert.equal(await lib.verifyPassword("wrong",   "abc-def", h), false);
  assert.equal(await lib.verifyPassword("hunter2", "wrong",   h), false);
});

test("verifyPassword: accepts the legacy SHA-256 envelope (back-compat)", async () => {
  // produce a legacy hash exactly the way the old hashPassword did
  const legacy = await lib.sha256Hex("canamed:abc-def:hunter2");
  assert.equal(legacy.length, 64);
  assert.match(legacy, /^[0-9a-f]{64}$/);
  // verifyPassword should still accept it
  assert.equal(await lib.verifyPassword("hunter2", "abc-def", legacy), true);
  assert.equal(await lib.verifyPassword("wrong",   "abc-def", legacy), false);
});

test("verifyPassword rejects malformed stored hashes", async () => {
  assert.equal(await lib.verifyPassword("x", "y", null), false);
  assert.equal(await lib.verifyPassword("x", "y", ""), false);
  assert.equal(await lib.verifyPassword("x", "y", "v2$abc$def"), false);   // non-numeric iters
  assert.equal(await lib.verifyPassword("x", "y", "v2$100$abc"), false);   // iters too low
  assert.equal(await lib.verifyPassword("x", "y", "v2$badformat"), false); // wrong shape
});

// =============================================================
// generateSessionCode
// =============================================================
test("generateSessionCode matches the expected format", () => {
  // alphabet skips i/l/o/0/1; 3-char-dash-3-char layout
  const re = /^[abcdefghjkmnpqrstuvwxyz23456789]{3}-[abcdefghjkmnpqrstuvwxyz23456789]{3}$/;
  for (let i = 0; i < 50; i++) {
    const code = lib.generateSessionCode();
    assert.match(code, re,
      "Code " + code + " does not match the expected format");
  }
});

/* The test that used to sit here drew 1,000 codes and asserted NO duplicate,
 * on the premise "31^6 ≈ 887M combinations; in 1,000 draws expected collisions
 * ≈ 0". The expectation is ~0.00056, which does round to zero — but the
 * ASSERTION was about probability, not expectation, and the birthday bound
 * gives
 *
 *     P(>=1 collision) = 1 - exp(-K(K-1)/2N) = 0.0563%   (K=1000, N=31^6)
 *
 * i.e. ONE RED BUILD IN ~1,777. It duly fired on 2026-08-07, on a PR that had
 * nothing to do with lib.js. That is the worst kind of flake: it points at a
 * security-relevant generator, so it cannot be waved through, and it costs the
 * same diagnosis every time.
 *
 * The generator was checked at that point and is sound: `cutoff =
 * floor(256/31)*31 = 248` is correct rejection sampling, so the modulo is
 * unbiased. Over 20,000 independent trials of the old test there were 8
 * collisions against an ideal 11.3 ± 6.6 at 95%, and the alphabet came out
 * uniform (chi-square 31.92 on 30 df; 5% critical value 43.77).
 *
 * So the defect was the TEST. "Distinct draws come out distinct" is a property
 * of the entropy, not of this function. The first two tests below assert the
 * property that actually matters — no modulo bias — deterministically, and far
 * more strictly than sampling ever could. The third keeps an end-to-end draw
 * with thresholds the maths says cannot realistically fire.
 */

const SESSION_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
const SESSION_CUTOFF = Math.floor(256 / SESSION_ALPHABET.length) * SESSION_ALPHABET.length; // 248

/* `globalThis.crypto` in Node is an accessor with a GETTER AND NO SETTER, so a
 * plain `global.crypto = stub` silently does nothing and the code under test
 * keeps using real randomness — which turns a deterministic test into an
 * infinite loop rather than a failure. It is `configurable`, so defineProperty
 * is the way in; the original descriptor is restored either way. */
function withStubbedCrypto(getRandomValues, body) {
  const original = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  Object.defineProperty(globalThis, "crypto", {
    value: { getRandomValues }, configurable: true, writable: true
  });
  // Prove the stub actually took effect before relying on it, or the tests
  // below would silently assert nothing. Checked by IDENTITY, not by calling
  // it — a probe call would consume from the very byte supply the caller is
  // counting.
  assert.strictEqual(
    crypto.getRandomValues, getRandomValues,
    "the crypto stub did not take effect — globalThis.crypto is a getter-only " +
      "accessor, so plain assignment is silently ignored"
  );
  try {
    return body();
  } finally {
    Object.defineProperty(globalThis, "crypto", original);
  }
}

/* Both generators share one construction, and the flake investigation turned up
 * that only ONE of them was covered at all: generateRecoveryCode had tests for
 * format, length, charset, non-determinism and its documented entropy, but
 * nothing checked its sampling — and "31^12 ~ 59.5 bits" is only true while the
 * sampling is unbiased. It is also the higher-stakes of the two: the session
 * code is read aloud to a room and is not a secret, whereas the recovery code
 * is the only way to overwrite a forgotten admin password. So drive both from
 * one table; the shared invariant is the point.
 *
 * A third joined them: generateSessionPass(), the session password the create
 * form offers. It matters most of the three — nothing limits how often a
 * session password can be guessed online — and all three are now one helper
 * in lib.js (_code), so the table checks that helper at each length it is
 * called with. More on the password: tests/session-password.test.js.
 *
 * `accepted` is the byte served once the rejected stretch is over, and
 * `expected` what it must spell. Zeros for the two codes ("aaa-aaa"). Not for
 * the password: one repeated character fails the rule a password must pass
 * (five different characters), so the generator draws again, and on a source
 * that only ever says zero it gives up — which is right, and is its own test
 * in session-password.test.js. It is fed 0, 1, 2, … instead. */
const GENERATORS = [
  { name: "generateSessionCode", fn: () => lib.generateSessionCode(), chars: 6,
    accepted: () => 0, expected: "aaa-aaa" },
  { name: "generateRecoveryCode", fn: () => lib.generateRecoveryCode(), chars: 12,
    accepted: () => 0, expected: "aaaa-aaaa-aaaa" },
  { name: "generateSessionPass", fn: () => lib.generateSessionPass(), chars: 16,
    accepted: (k) => k % 31, expected: "abcd-efgh-jkmn-pqrs" }
];

for (const g of GENERATORS) {
  test(g.name + "'s rejection sampling admits no modulo bias", () => {
    // Deterministic, and it must sweep the FULL byte range. An earlier draft
    // fed only 0..247 and therefore could not see the cutoff being removed at
    // all — every byte it offered was acceptable either way. A control run
    // caught that; the bias lives entirely in 248..255.
    //
    // 256 is not a multiple of 31, so a naive `byte % 31` folds bytes 248..255
    // back onto the first 8 characters, making them 9/256 likely against 8/256
    // for the rest.
    //
    // CYCLES = 6 makes the accounting exact for all three generators: 6 x 256
    // bytes served, 6 x 248 = 1488 accepted, and 1488 divides by 6, 12 and 16
    // — so a whole number of codes consumes a whole number of cycles and every
    // character must appear EXACTLY 8 x 6 = 48 times. No tolerance needed.
    // (It was 3 while the longest code was 12 characters: 744 is not a
    // multiple of 16.)
    const CYCLES = 6;
    const ACCEPTED = SESSION_CUTOFF * CYCLES;            // 1488
    const PER_CHAR = (SESSION_CUTOFF / SESSION_ALPHABET.length) * CYCLES; // 48
    assert.strictEqual(ACCEPTED % g.chars, 0, "CYCLES must yield whole codes");

    const counts = Object.create(null);
    for (const ch of SESSION_ALPHABET) counts[ch] = 0;

    let served = 0;
    withStubbedCrypto(
      (buf) => { for (let i = 0; i < buf.length; i++) buf[i] = served++ % 256; return buf; },
      () => {
        let produced = 0;
        let guard = 0;
        while (produced < ACCEPTED) {
          assert.ok(++guard < 5000, "the byte supply is not being consumed — stub not in effect");
          for (const ch of g.fn().replace(/-/g, "")) {
            assert.ok(ch in counts, "produced a character outside the alphabet: " + ch);
            counts[ch]++;
            produced++;
          }
        }
        // Strictly MORE bytes consumed than characters produced — i.e. some
        // were thrown away. Not an exact count: the generator stops the moment
        // it has its last character, so the final run of rejected bytes may go
        // unconsumed (1528 rather than 1536 here). Equality would mean nothing
        // was ever rejected.
        assert.ok(
          served > ACCEPTED,
          "producing " + ACCEPTED + " characters consumed only " + served +
            " bytes, so nothing was rejected — bytes >= " + SESSION_CUTOFF +
            " are being folded in"
        );
      }
    );

    for (const ch of SESSION_ALPHABET) {
      assert.strictEqual(
        counts[ch], PER_CHAR,
        "character '" + ch + "' came out " + counts[ch] + " times, expected " + PER_CHAR +
          " — a full sweep of 0..255 must map evenly onto the 31 characters, so this is modulo bias"
      );
    }
  });

  test(g.name + " discards the bytes that would skew the alphabet", () => {
    // The other half of the contract: bytes >= 248 must be DISCARDED, not
    // folded in. Serve only rejected bytes for a long stretch, then only
    // accepted ones, and assert the rejected bytes reached nothing.
    let served = 0;
    const code = withStubbedCrypto(
      (buf) => {
        for (let i = 0; i < buf.length; i++) {
          buf[i] = served < 600 ? 248 + (served % 8) : g.accepted(served - 600);
          served++;
        }
        return buf;
      },
      g.fn
    );
    assert.ok(served > 600, "the rejected bytes must have been consumed and dropped");
    assert.strictEqual(
      code, g.expected,
      "only the accepted bytes may reach the output; got " + code +
        ", so a byte >= 248 was folded in"
    );
  });
}

test("generateSessionCode draws across the whole keyspace", () => {
  // End-to-end on the real crypto, with thresholds chosen so this cannot
  // become the flake it replaces:
  //   - ONE duplicate is allowed. P(>=1) = 0.0563% per run (1 in ~1,777) is
  //     not evidence of a defect; P(>=2) ~ 1.6e-7 (1 in ~6.3 million) is.
  //   - every alphabet character must appear somewhere in the 6,000 slots.
  //     P(a given one missing) = (30/31)^6000 ~ e^-193, i.e. never.
  const DRAWS = 1000;
  const seen = new Set();
  const chars = new Set();
  for (let i = 0; i < DRAWS; i++) {
    const code = lib.generateSessionCode();
    seen.add(code);
    for (const ch of code.replace("-", "")) chars.add(ch);
  }
  const duplicates = DRAWS - seen.size;
  assert.ok(
    duplicates <= 1,
    duplicates + " duplicate session codes in " + DRAWS + " draws. One is " +
      "expected about once per 1,777 runs and is fine; two means the keyspace " +
      "is not 31^6 — check the alphabet and the rejection cutoff in lib.js"
  );
  assert.strictEqual(chars.size, 31, "every alphabet character must be reachable");
});

test("generateSessionCode never returns a forbidden character", () => {
  // exhaustive sweep against the visually-ambiguous set we deliberately
  // excluded (i, l, o, 0, 1 — same alphabet, both halves of the dash)
  const forbidden = ["i", "l", "o", "0", "1"];
  for (let i = 0; i < 200; i++) {
    const code = lib.generateSessionCode();
    for (const f of forbidden) {
      assert.equal(code.indexOf(f), -1,
        "Code " + code + " contains the forbidden char '" + f + "'");
    }
  }
});

// =============================================================
// integration: hashPassword + verifyPassword resists obvious attacks
// =============================================================
test("a leaked hash is unusable to verify a different password (timing- and value-wise)", async () => {
  const h = await lib.hashPassword("correct horse battery staple", "abc-def");
  // even a one-character-off attempt fails
  for (const guess of [
    "Correct horse battery staple",
    "correct horse battery stapl",
    "correct horse battery staple ",
    "",
    "v2$100000$" + "0".repeat(64)
  ]) {
    assert.equal(await lib.verifyPassword(guess, "abc-def", h), false,
      "Wrongly accepted guess: " + JSON.stringify(guess));
  }
});

// =============================================================
// computeCohortCounts — facilitator waiting-room chip tallies
// (SIMULATION_FACILITATOR.md finding: Caen-vs-Nagoya live count)
// =============================================================
const CAEN_NAGOYA = [
  { id: "Caen", short: "Caen", color: "#b45309" },
  { id: "Nagoya", short: "Nagoya", color: "#1763a6" }
];

test("computeCohortCounts: empty waiting room returns zeros for every cohort", () => {
  const counts = lib.computeCohortCounts([], CAEN_NAGOYA);
  assert.deepStrictEqual(counts, { Caen: 0, Nagoya: 0 });
  assert.ok(!("__other__" in counts), "no __other__ bucket when nothing is buckets");
});

test("computeCohortCounts: tallies a mixed Franco-Japanese cohort", () => {
  const waiting = [
    { name: "Alice",   university: "Caen" },
    { name: "Bob",     university: "Caen" },
    { name: "Yuki",    university: "Nagoya" },
    { name: "Hiro",    university: "Nagoya" },
    { name: "Sakura",  university: "Nagoya" }
  ];
  const counts = lib.computeCohortCounts(waiting, CAEN_NAGOYA);
  assert.deepStrictEqual(counts, { Caen: 2, Nagoya: 3 });
});

test("computeCohortCounts: unknown universities bucket under __other__", () => {
  const waiting = [
    { name: "Alice", university: "Caen" },
    { name: "Bob",   university: "Lyon" },     // not in CAEN_NAGOYA
    { name: "Chao",  university: "Beijing" }   // not in CAEN_NAGOYA
  ];
  const counts = lib.computeCohortCounts(waiting, CAEN_NAGOYA);
  assert.deepStrictEqual(counts, { Caen: 1, Nagoya: 0, __other__: 2 });
});

test("computeCohortCounts: ignores blank / missing university values", () => {
  const waiting = [
    { name: "Alice", university: "Caen" },
    { name: "Bob" },                   // no university field at all
    { name: "Chao", university: "" },  // empty string
    { name: "Yuki", university: "Nagoya" }
  ];
  const counts = lib.computeCohortCounts(waiting, CAEN_NAGOYA);
  assert.deepStrictEqual(counts, { Caen: 1, Nagoya: 1 },
    "blank university must NOT inflate __other__ or any cohort");
});

test("computeCohortCounts: handles arbitrary cohort registries (Lyon × Tokyo)", () => {
  const LYON_TOKYO = [
    { id: "Lyon",  short: "Lyon" },
    { id: "Tokyo", short: "Tokyo" }
  ];
  const waiting = [
    { university: "Lyon" }, { university: "Lyon" }, { university: "Lyon" },
    { university: "Tokyo" }
  ];
  assert.deepStrictEqual(
    lib.computeCohortCounts(waiting, LYON_TOKYO),
    { Lyon: 3, Tokyo: 1 }
  );
});

test("computeCohortCounts: defensive — bad inputs do not throw", () => {
  assert.deepStrictEqual(lib.computeCohortCounts(null, CAEN_NAGOYA), { Caen: 0, Nagoya: 0 });
  assert.deepStrictEqual(lib.computeCohortCounts(undefined, CAEN_NAGOYA), { Caen: 0, Nagoya: 0 });
  assert.deepStrictEqual(lib.computeCohortCounts([{ university: "Caen" }], null), { __other__: 1 });
  assert.deepStrictEqual(lib.computeCohortCounts([{ university: "Caen" }], []), { __other__: 1 });
  // bad cohort entries are filtered out, not treated as ids
  assert.deepStrictEqual(
    lib.computeCohortCounts([{ university: "Caen" }],
      [{ id: "" }, null, { id: "Caen" }]),
    { Caen: 1 }
  );
});

// =============================================================
// pseudoCode + pseudonymiseTree (R2-23)
// =============================================================
// The full JSON archive download used to ship raw participant names.
// pseudonymiseTree() is the shared walker that the admin checkbox
// invokes when the "Pseudonymise names in export" toggle is on. It follows
// the nightly research export (scripts/lib/pseudonymise.js) on names and
// account uids, and on nothing else: no consent filter, no university
// buckets. The two outputs are NOT interchangeable.
test("pseudoCode: deterministic Student-A..Z then AA, AB, ...", () => {
  assert.equal(lib.pseudoCode(0), "Student-A");
  assert.equal(lib.pseudoCode(1), "Student-B");
  assert.equal(lib.pseudoCode(25), "Student-Z");
  assert.equal(lib.pseudoCode(26), "Student-AA");
  assert.equal(lib.pseudoCode(27), "Student-AB");
  assert.equal(lib.pseudoCode(51), "Student-AZ");
  assert.equal(lib.pseudoCode(52), "Student-BA");
});

test("pseudonymiseTree: pool names rewritten + ordered by join time", () => {
  const tree = {
    pool: {
      c2: { name: "Bob",     university: "Caen",   at: 200 },
      c1: { name: "Alice",   university: "Caen",   at: 100 },
      c3: { name: "Chiyoko", university: "Nagoya", at: 300 }
    }
  };
  const { tree: out, linkage } = lib.pseudonymiseTree(tree);
  // ordered by `at` ascending, regardless of insertion order
  assert.equal(linkage["Alice"],   "Student-A");
  assert.equal(linkage["Bob"],     "Student-B");
  assert.equal(linkage["Chiyoko"], "Student-C");
  assert.equal(out.pool.c1.name, "Student-A");
  assert.equal(out.pool.c2.name, "Student-B");
  assert.equal(out.pool.c3.name, "Student-C");
  // non-name fields untouched
  assert.equal(out.pool.c1.university, "Caen");
  assert.equal(out.pool.c3.university, "Nagoya");
});

test("pseudonymiseTree: rewrites `by` fields in answers / score / calls", () => {
  const tree = {
    pool: {
      c1: { name: "Alice", university: "Caen", at: 100 },
      c2: { name: "Bob",   university: "Caen", at: 200 }
    },
    rooms: {
      "Room 1": {
        answers: {
          moduleA: {
            a1: { by: "Alice", text: "ask about red flags", at: 150 },
            a2: { by: "Bob",   text: "neuro exam",          at: 160 }
          }
        },
        score: {
          manual: {
            m1: { by: "Alice", points: 5, tag: "good answer", at: 170 }
          }
        },
        calls: {
          k1: { by: "Bob", at: 180 }
        }
      }
    }
  };
  const { tree: out } = lib.pseudonymiseTree(tree);
  assert.equal(out.rooms["Room 1"].answers.moduleA.a1.by, "Student-A");
  assert.equal(out.rooms["Room 1"].answers.moduleA.a2.by, "Student-B");
  // the actual answer text is preserved — it's content, not a name
  assert.equal(out.rooms["Room 1"].answers.moduleA.a1.text,
    "ask about red flags");
  assert.equal(out.rooms["Room 1"].score.manual.m1.by, "Student-A");
  assert.equal(out.rooms["Room 1"].calls.k1.by, "Student-B");
});

test("pseudonymiseTree: does not mutate the input tree", () => {
  const tree = {
    pool: { c1: { name: "Alice", university: "Caen", at: 100 } },
    rooms: { "Room 1": { answers: { moduleA: { a1: { by: "Alice", text: "x" } } } } }
  };
  const before = JSON.stringify(tree);
  lib.pseudonymiseTree(tree);
  assert.equal(JSON.stringify(tree), before,
    "pseudonymiseTree must NOT mutate the input — researchers may " +
    "re-use the same tree object for other downstream calls");
});

test("pseudonymiseTree: strips adminPasswordHash defence-in-depth", () => {
  const tree = {
    pool: { c1: { name: "Alice", at: 100 } },
    adminPasswordHash: "v2$100000$deadbeef"
  };
  const { tree: out } = lib.pseudonymiseTree(tree);
  assert.ok(!("adminPasswordHash" in out),
    "the pseudonymised export must never carry the admin password hash");
});

test("pseudonymiseTree: no real name survives a deep walk", () => {
  // The acceptance test: take a realistic tree, pseudonymise, then
  // JSON.stringify the result and assert that no real name appears
  // anywhere in the output. Mirrors the e2e expectation.
  const tree = {
    pool: {
      c1: { name: "Marie-Laure", university: "Caen",   at: 100 },
      c2: { name: "Yamada Hiro", university: "Nagoya", at: 200 }
    },
    rooms: {
      "Room 1": {
        teamName: "Team",
        presence:   { c1: { name: "Marie-Laure", at: 101 } },
        answers: {
          moduleA: {
            a1: { by: "Marie-Laure", text: "history first", at: 102 },
            a2: { by: "Yamada Hiro", text: "exam systematic", at: 103 }
          }
        }
      }
    }
  };
  const { tree: out } = lib.pseudonymiseTree(tree);
  const json = JSON.stringify(out);
  assert.ok(!json.includes("Marie-Laure"),
    "raw participant name leaked through the walker: Marie-Laure");
  assert.ok(!json.includes("Yamada Hiro"),
    "raw participant name leaked through the walker: Yamada Hiro");
  // and the pseudonyms ARE present
  assert.ok(json.includes("Student-A"));
  assert.ok(json.includes("Student-B"));
});

// The archive stopped matching the nightly research export when that export
// changed (2026-05-30, then version 2 on 2026-10-14). Three things it kept,
// each run here on what the client writes:
//   - names inside an event's `payload`, a JSON object in a string — the
//     walk replaced whole string values only;
//   - a `by` / `name` that is no participant's: the facilitator's (stage
//     events, manual scores, audit) and a participant's whose pool row is
//     gone (Leave removes it);
//   - account uids: creatorUid, scenarioRef.ownerUid, roomOf, both mapping
//     tables, the keys of members / uidMembers, and the root `mail` queue of
//     the mail function removed on 2026-09-24.
// What it still does NOT do, unlike that export, on purpose: apply a consent
// filter (this is the facilitator's own archive of their session, not a
// research dataset), bucket `university`, or rewrite `stableId` (nor does
// that export: it is the study's join key — DPA R8/R10). The explanation
// lives here rather than in lib.js because lib.js is on the splash budget.
const PSEUDO_LEAK_TREE = () => ({
  creatorUid: "uidFacilitator",
  scenarioRef: { id: "s1", source: "shared", ownerUid: "uidAuthor" },
  pool: {
    c1: { name: "Marie-Laure Dupont", university: "Caen", at: 100 },
    c2: { name: "Yamada Hiroshi", university: "Nagoya", at: 200 },
    c3: { name: "Yamada Hiroshi", university: "Nagoya", at: 300 }   // the same student, a second tab
  },
  clientMapping: { c1: "uidMarie", c2: "uidYamada", c3: "uidYamada" },
  stableIdMapping: { sMarie: "uidMarie" },
  members: { uidMarie: true, uidYamada: true, uidFacilitator: true },
  roomOf: { uidMarie: { room: "Room 1", cid: "c1" } },
  mail: { m1: { to: "teacher@example.test", subject: "Room 1", text: "Marie-Laure Dupont asked" } },
  rooms: {
    "Room 1": {
      uidMembers: { uidMarie: true },
      // logEvent(): { kind, by: myName, at, payload: JSON.stringify({…}).slice(0, 500) }
      events: {
        e1: { kind: "answer", by: "Marie-Laure Dupont", at: 150,
          payload: JSON.stringify({ by: "Marie-Laure Dupont", university: "Caen", len: 24 }) },
        // logAdminAction(): the FACILITATOR's name, outside and inside the payload
        e2: { kind: "score", by: "Dr Claire Martin", at: 160,
          payload: JSON.stringify({ room: "Room 1", points: 5, by: "Dr Claire Martin" }) },
        e3: { kind: "x", by: "system", at: 161, payload: "not json {" },
        e4: { kind: "x", by: "system", at: 162, payload: "[\"Marie-Laure Dupont\"]" },
        e5: { kind: "x", by: "Admin", at: 163, payload: "[".repeat(240) + "]".repeat(240) },
        e6: { kind: "x", by: "system", at: 164, payload: JSON.stringify({ t: "y".repeat(600) }) }
      },
      answers: {
        moduleA: {
          // a participant whose pool row is gone (Leave removes it)
          a1: { by: "Pierre Leroy", cid: "c9", text: "red flags first", at: 170 }
        }
      }
    }
  },
  created: { by: "Dr Claire Martin", at: 1 },
  closed: { by: "Dr Claire Martin", at: 2 }
});

test("pseudonymiseTree: names inside an event's payload are replaced, and a payload that is not a client's is removed", () => {
  const { tree: out } = lib.pseudonymiseTree(PSEUDO_LEAK_TREE());
  const ev = out.rooms["Room 1"].events;
  assert.deepStrictEqual(JSON.parse(ev.e1.payload), { by: "Student-A", university: "Caen", len: 24 });
  assert.deepStrictEqual(JSON.parse(ev.e2.payload), { room: "Room 1", points: 5, by: "REDACTED-NAME" });
  for (const id of ["e3", "e4", "e5", "e6"]) {
    assert.ok(!("payload" in ev[id]), id + ": a payload that is not a JSON object of at most 500 characters must go");
    assert.ok("kind" in ev[id], id + ": the event itself stays");
  }
});

test("pseudonymiseTree: a `by` or `name` that is no participant's is redacted; `system` and `Admin` are not names", () => {
  const { tree: out } = lib.pseudonymiseTree(PSEUDO_LEAK_TREE());
  const room = out.rooms["Room 1"];
  assert.strictEqual(room.events.e2.by, "REDACTED-NAME", "the facilitator's name on a manual score");
  assert.strictEqual(room.answers.moduleA.a1.by, "REDACTED-NAME", "a participant whose pool row is gone");
  assert.strictEqual(room.events.e3.by, "system");
  assert.strictEqual(room.events.e5.by, "Admin");
  assert.strictEqual(out.created.by, "Admin");
  assert.strictEqual(out.closed.by, "Admin");
  const json = JSON.stringify(out);
  for (const real of ["Marie-Laure", "Yamada", "Claire Martin", "Pierre Leroy"]) {
    assert.ok(!json.includes(real), "a real name survived: " + real);
  }
});

test("pseudonymiseTree: no account uid survives, and the membership maps are keyed by pseudonym", () => {
  const { tree: out } = lib.pseudonymiseTree(PSEUDO_LEAK_TREE());
  const json = JSON.stringify(out);
  for (const uid of ["uidFacilitator", "uidAuthor", "uidMarie", "uidYamada"]) {
    assert.ok(!json.includes(uid), "an account uid survived: " + uid);
  }
  for (const k of ["creatorUid", "clientMapping", "stableIdMapping", "roomOf", "mail"]) {
    assert.ok(!(k in out), k + " must not be in the archive");
  }
  assert.ok(!("ownerUid" in out.scenarioRef));
  assert.strictEqual(out.scenarioRef.id, "s1", "the rest of scenarioRef stays");
  // one account, two rows with one name: one pseudonym. The facilitator's
  // account has no pool row, so it has no pseudonym, and goes.
  assert.deepStrictEqual(out.members, { "Student-A": true, "Student-B": true });
  assert.deepStrictEqual(out.rooms["Room 1"].uidMembers, { "Student-A": true });
  assert.ok(!json.includes("teacher@example.test"));
});

test("pseudonymiseTree: the `by` of a role assignment is a client id, and stays as written", () => {
  /* shuffleRoles(): refRoleAssign.set({ assignments, by: clientId, at }) —
     under moduleB and under a section; the sections may arrive as an array
     (`.val()` renders an integer-keyed node as one). Found in review. */
  const ra = () => ({ assignments: { c1: "patient", c2: "physician" }, by: "c2", at: 5 });
  const tree = {
    pool: { c1: { name: "Ann", at: 1 }, c2: { name: "Bea", at: 2 } },
    rooms: { R: { moduleB: { roleAssign: ra() }, sections: [null, { roleAssign: ra() }] } }
  };
  const out = lib.pseudonymiseTree(tree).tree.rooms.R;
  assert.strictEqual(out.moduleB.roleAssign.by, "c2");
  assert.strictEqual(out.sections[1].roleAssign.by, "c2");
  assert.deepStrictEqual(out.moduleB.roleAssign.assignments, { c1: "patient", c2: "physician" });
});

test("pseudonymiseTree: a node called `mail` below the root is content, and stays", () => {
  const tree = { pool: { c1: { name: "Ann", at: 1 } }, rooms: { R: { notes: { mail: "x" } } } };
  assert.strictEqual(lib.pseudonymiseTree(tree).tree.rooms.R.notes.mail, "x");
});

test("pseudonymiseTree: defensive — null / non-object inputs return safely", () => {
  assert.deepStrictEqual(lib.pseudonymiseTree(null),
    { tree: null, linkage: {} });
  assert.deepStrictEqual(lib.pseudonymiseTree(undefined),
    { tree: undefined, linkage: {} });
  assert.deepStrictEqual(lib.pseudonymiseTree("a string"),
    { tree: "a string", linkage: {} });
  // empty pool ⇒ empty linkage, but the walker still runs cleanly
  const { tree: out, linkage } = lib.pseudonymiseTree({ pool: {}, rooms: {} });
  assert.deepStrictEqual(linkage, {});
  assert.deepStrictEqual(out, { pool: {}, rooms: {} });
});

test("pseudonymiseTree: cids (object keys) are NEVER rewritten", () => {
  // Only string VALUES that match a real name get rewritten. Object keys
  // like cids must stay intact, otherwise the per-tab live state would
  // be misrouted.
  const tree = {
    pool: { Alice: { name: "Alice", at: 100 } }
    // ^^ contrived: someone has a cid that happens to equal a name
  };
  const { tree: out } = lib.pseudonymiseTree(tree);
  // the cid key "Alice" is preserved; only the .name value is rewritten
  assert.ok(Object.prototype.hasOwnProperty.call(out.pool, "Alice"),
    "cid key must not be rewritten — would orphan all references");
  assert.equal(out.pool.Alice.name, "Student-A");
});

test("pseudonymiseTree: linkage table excludes empty / missing names", () => {
  const tree = {
    pool: {
      c1: { name: "", at: 100 },
      c2: { at: 200 },                // no name field at all
      c3: { name: "Alice", at: 300 }
    }
  };
  const { linkage } = lib.pseudonymiseTree(tree);
  // only Alice gets a pseudonym; empty/missing names are skipped
  assert.deepStrictEqual(linkage, { Alice: "Student-A" });
});


// =============================================================
// assignRooms — Caen × Nagoya pairing at session start
// =============================================================
// Sim 2026-05-18 surfaced "Room 2 had 0 people" on the admin dashboard
// after Start; investigation showed the dashboard read was stale
// (cross-tab propagation lag) but the underlying assignment WAS
// correct: 8 students × 4 rooms landed exactly 2 per room with one
// Caen + one Nagoya in each. These tests lock that behaviour in so a
// future refactor can't regress to "each student in their own room".
function mkP(clientId, university, english, year) {
  return { clientId, university, english, year };
}

test("assignRooms — 8 students × 4 rooms = exactly 2 per room", () => {
  const pool = [
    mkP("c1", "Caen",   "C2", 5),
    mkP("c2", "Caen",   "C1", 4),
    mkP("c3", "Caen",   "C2", 6),
    mkP("c4", "Caen",   "B2", 3),
    mkP("n1", "Nagoya", "B2", 5),
    mkP("n2", "Nagoya", "B1", 4),
    mkP("n3", "Nagoya", "C1", 6),
    mkP("n4", "Nagoya", "A2", 4)
  ];
  const out = lib.assignRooms(pool, 4);
  const sizes = {};
  Object.values(out).forEach(r => { sizes[r] = (sizes[r] || 0) + 1; });
  // Every room must end up with EXACTLY 2 students.
  assert.deepStrictEqual(sizes,
    { "Room 1": 2, "Room 2": 2, "Room 3": 2, "Room 4": 2 },
    "expected 2 students per room, got " + JSON.stringify(sizes));
});

test("assignRooms — every room is a Franco-Japanese pair (no same-uni doubles)", () => {
  const pool = [
    mkP("c1", "Caen",   "C2", 5),
    mkP("c2", "Caen",   "C1", 4),
    mkP("c3", "Caen",   "C2", 6),
    mkP("c4", "Caen",   "B2", 3),
    mkP("n1", "Nagoya", "B2", 5),
    mkP("n2", "Nagoya", "B1", 4),
    mkP("n3", "Nagoya", "C1", 6),
    mkP("n4", "Nagoya", "A2", 4)
  ];
  const out = lib.assignRooms(pool, 4);
  const roomToUnis = {};
  pool.forEach(p => {
    (roomToUnis[out[p.clientId]] = roomToUnis[out[p.clientId]] || []).push(p.university);
  });
  Object.entries(roomToUnis).forEach(([room, unis]) => {
    const unique = new Set(unis);
    assert.ok(unique.size === 2,
      room + " is mono-university (" + unis.join(", ") +
      ") — workshop must keep a Caen × Nagoya pair per room");
  });
});

test("assignRooms — English level is spread, not stacked in one room", () => {
  // Build 6 students with deliberately skewed levels: C2,C2,C2 Caen +
  // A2,A2,A2 Nagoya. With 3 rooms, no single room should hold both
  // C2s from one uni and an A2 from the other — the round-robin sort
  // by english-rank-desc + interleave keeps the distribution flat.
  const pool = [
    mkP("c1", "Caen",   "C2", 5),
    mkP("c2", "Caen",   "C2", 4),
    mkP("c3", "Caen",   "C2", 3),
    mkP("n1", "Nagoya", "A2", 5),
    mkP("n2", "Nagoya", "A2", 4),
    mkP("n3", "Nagoya", "A2", 3)
  ];
  const out = lib.assignRooms(pool, 3);
  const sizes = {};
  Object.values(out).forEach(r => { sizes[r] = (sizes[r] || 0) + 1; });
  assert.deepStrictEqual(sizes,
    { "Room 1": 2, "Room 2": 2, "Room 3": 2 },
    "expected exactly 2/room with 6 students + 3 rooms");
  // every room is a Caen+Nagoya pair
  const unisPerRoom = {};
  pool.forEach(p => {
    (unisPerRoom[out[p.clientId]] = unisPerRoom[out[p.clientId]] || []).push(p.university);
  });
  Object.values(unisPerRoom).forEach(u => {
    assert.deepStrictEqual([...new Set(u)].sort(), ["Caen", "Nagoya"]);
  });
});

test("assignRooms — odd cohort sizes balance within ±1 across rooms", () => {
  // 9 students × 4 rooms => sizes should be {3,2,2,2} (no room has >3 or <2).
  const pool = [];
  for (let i = 0; i < 5; i++) pool.push(mkP("c" + i, "Caen",   "B2", 4));
  for (let i = 0; i < 4; i++) pool.push(mkP("n" + i, "Nagoya", "B2", 4));
  const out = lib.assignRooms(pool, 4);
  const sizes = Object.values(out).reduce((acc, r) => {
    acc[r] = (acc[r] || 0) + 1; return acc;
  }, {});
  const counts = Object.values(sizes).sort();
  assert.ok(counts.length === 4, "expected 4 rooms, got " + counts.length);
  const min = Math.min.apply(null, counts);
  const max = Math.max.apply(null, counts);
  assert.ok(max - min <= 1,
    "expected room sizes within ±1, got [" + counts.join(",") + "]");
});

test("assignRooms — empty pool returns empty assignment (no crash)", () => {
  assert.deepStrictEqual(lib.assignRooms([],     4), {});
  assert.deepStrictEqual(lib.assignRooms(null,   4), {});
  assert.deepStrictEqual(lib.assignRooms(undefined, 4), {});
});

test("assignRooms — degenerate roomCount falls back to 1 room (never throws)", () => {
  const pool = [
    mkP("c1", "Caen",   "C2", 5),
    mkP("n1", "Nagoya", "B2", 5)
  ];
  // every weird input must place everyone in "Room 1" rather than crash
  for (const rc of [0, -1, NaN, null, undefined, "garbage"]) {
    const out = lib.assignRooms(pool, rc);
    const rooms = new Set(Object.values(out));
    assert.deepStrictEqual([...rooms], ["Room 1"],
      "rc=" + String(rc) + " should fall back to a single room");
  }
});

test("assignRooms — deterministic: same input twice → same assignment", () => {
  const pool = [
    mkP("c1", "Caen",   "C2", 5),
    mkP("c2", "Caen",   "B2", 4),
    mkP("n1", "Nagoya", "C1", 6),
    mkP("n2", "Nagoya", "B1", 3)
  ];
  const a = lib.assignRooms(pool, 2);
  const b = lib.assignRooms(pool, 2);
  assert.deepStrictEqual(a, b,
    "assignRooms must be deterministic so admins see the same preview as the runtime");
});

test("assignRooms — entries without clientId are silently dropped", () => {
  const pool = [
    mkP("c1", "Caen",   "C2", 5),
    { university: "Caen", english: "B2", year: 4 }, // no clientId
    null,
    undefined,
    mkP("n1", "Nagoya", "B2", 5)
  ];
  const out = lib.assignRooms(pool, 2);
  assert.deepStrictEqual(Object.keys(out).sort(), ["c1", "n1"]);
});
