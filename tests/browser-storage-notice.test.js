/* tests/browser-storage-notice.test.js
 *
 * Section 17 of the privacy notice says what the platform keeps in the
 * participant's browser. Until PIS v17 it left out most of it: the name and the
 * other joining details, the identifier that outlives the tab, the observer's
 * notes, and the record of when the tab was last used.
 *
 * The list of what is stored is read from the code, never typed here: every
 * localStorage / sessionStorage write in a first-party script must belong to a
 * topic below, and section 17 must state that topic in English, French and
 * Japanese. A new key fails this test until somebody has decided what the notice
 * says about it. If that changes the notice, the notice version changes too.
 */

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const PLATFORM = path.join(__dirname, "..", "docs", "Third_session", "PBL_platform");
const read = (f) => fs.readFileSync(path.join(PLATFORM, f), "utf8").replace(/\r\n/g, "\n");
const LANGS = ["en", "fr", "ja"];

/* Not a participant's browser: the LOCAL mode of the tests, and a page for the
   operator whose two keys are removed in the same function. */
const NOT_SERVED_TO_PARTICIPANTS = new Set(["localdb.js", "healthcheck.js"]);
/* Third-party bundles and the font table. */
const VENDORED = /\.min\.js$|^vfs_fonts\.js$|-compat\.js$/;

// ---------------------------------------------------------------- the code

/** The key a write uses: the literal, or the value of the nearest constant
 *  declared, or the expression itself when it is computed. */
function resolveKey(src, at, arg) {
  const literal = /^["']([^"']+)["']$/.exec(arg);
  if (literal) return literal[1];
  const name = /^([A-Z][A-Z0-9_]*)(?:\s*\+.*)?$/.exec(arg);
  if (!name) return arg;
  const re = new RegExp("\\b(?:const|let|var)\\s+" + name[1] + "\\s*=\\s*[\"']([^\"']+)[\"']", "g");
  const here = [...src.matchAll(re)];
  const above = here.filter((m) => m.index < at).pop();
  // A function may use a constant declared further down, and the page's scripts
  // share their top-level constants: script-admin.js uses script.js's.
  const value = (above || here[0] || [...read("script.js").matchAll(re)][0] || [])[1];
  assert.ok(value, "cannot resolve the storage key " + arg);
  return value;
}

function storageWrites() {
  const out = new Map();   // "area:key" -> [files]
  const files = fs.readdirSync(PLATFORM)
    .filter((f) => f.endsWith(".js") && !VENDORED.test(f) && !NOT_SERVED_TO_PARTICIPANTS.has(f));
  for (const f of files) {
    const src = read(f);
    const re = /\b(local|session)Storage\s*\.\s*setItem\(\s*([^,]+?)\s*,/g;
    let m;
    while ((m = re.exec(src))) {
      const id = m[1] + ":" + resolveKey(src, m.index, m[2]);
      out.set(id, (out.get(id) || []).concat(f));
    }
    assert.ok(!/\b(?:local|session)Storage\s*\[/.test(src),
      f + " writes to storage with [ ], which this scan does not read: use setItem");
  }
  return out;
}

// -------------------------------------------------------------- the notice

const flat = (t) => String(t).replace(/<!--[\s\S]*?-->/g, "").replace(/<[^>]+>/g, "")
  .replace(/&mdash;/g, "—").replace(/\s+/g, " ");
const PRIVACY = read("privacy.html");

function section(lang, n) {
  const body = PRIVACY.match(new RegExp('<section data-priv-lang="' + lang + '"[^>]*>([\\s\\S]*?)</section>'));
  assert.ok(body, "no " + lang + " body");
  const start = body[1].indexOf("<h2>" + n + ".");
  const end = body[1].search(new RegExp("<h2[^>]*>" + (n + 1) + "\\."));
  assert.ok(start >= 0 && end > start, "section " + n + " not found in the " + lang + " body");
  return flat(body[1].slice(start, end));
}

/* What section 17 must say, by topic. */
const TOPICS = {
  tabId: { en: /client ID of this tab/, fr: /identifiant client de l'onglet/, ja: /タブのクライアントID/ },
  tabSession: { en: /code of the last session opened in it/, fr: /code de la dernière séance ouverte dans cet onglet/,
    ja: /このタブで最後に開いたセッションのコード/ },
  lastUsed: { en: /the time you last used this tab, with your name and the lasting identifier/,
    fr: /l'heure à laquelle vous avez utilisé cet onglet pour la dernière fois, avec votre nom et l'identifiant durable/,
    ja: /このタブを最後に使った時刻と、あなたの名前、および下記の長期の識別子/ },
  observer: { en: /ticks and notes of the observer's checklist/, fr: /cases cochées et les notes de la grille de l'observateur/,
    ja: /観察者用チェックリストのチェックとメモ/ },
  errors: { en: /error log/, fr: /journal d'erreurs/, ja: /エラーログ/ },
  oneOff: { en: /shows you a message once/, fr: /afficher un message une seule fois/, ja: /お知らせを一度だけ表示するための印/ },
  lti: { en: /completion pass described in section 19/, fr: /jeton d'achèvement décrit en section 19/, ja: /第19条に記載した完了証票/ },
  joining: { en: /your name, university, year of study, English level and consent choices, with the session code and your group/,
    fr: /votre nom, votre université, votre année d'études, votre niveau d'anglais et vos choix de consentement, avec le code de la séance et votre groupe/,
    ja: /名前、所属大学、学年、英語レベル、同意の選択と、セッションコードおよびグループ/ },
  lastingId: { en: /a lasting random identifier/, fr: /un identifiant aléatoire durable/, ja: /長期のランダムな識別子/ },
  settings: { en: /your settings and what you have already seen/, fr: /vos réglages et ce que vous avez déjà vu/, ja: /設定と、すでに表示した案内の記録/ },
  facilitator: { en: /for facilitators only/, fr: /pour les animateurs uniquement/, ja: /ファシリテーターのみ/ },
};

/* Which topic each stored key belongs to. */
const TOPIC_OF = {
  "session:canamed_client": "tabId",
  "session:canamed_tab_session": "tabSession",
  "session:canamed_tab_seen": "lastUsed",
  "session:canamed_obs_spikes": "observer",
  "session:canamed_telemetry_buf_v1": "errors",
  "session:canamed_db_unreachable": "oneOff",
  "session:canamed_just_ended_session": "oneOff",
  "session:ltiGrantKey(g.code)": "lti",
  "session:key": "lti",                          // lti-complete.js: _ltiSet()
  "local:canamed_name": "joining",
  "local:canamed_resume": "joining",
  "local:canamed_session": "joining",
  "local:canamed_stable_id": "lastingId",
  "local:canamed_lang": "settings",
  "local:canamed_sound": "settings",
  "local:canamed_theme": "settings",
  "local:canamed_reader": "settings",
  "local:canamed_modB_role": "settings",
  "local:canamedStageDetailsOpen": "settings",
  "local:canamedModALLM": "settings",
  "local:canamedModALLMConsent": "settings",
  "local:canamedModATriage": "settings",
  "local:canamed_appcheck_consent": "settings",
  "local:key": "settings",                       // script.js: the coach's dismissed tips
  "local:STORAGE[set]": "settings",              // tour.js: the tours already seen
  "local:canamed_last_workshop": "facilitator",
  "local:canamed_my_sessions": "facilitator",
  "local:canamed_program_sessions": "facilitator",
  "local:canamed_expected_": "facilitator",
  "local:canamed_help_alerts_muted": "facilitator",
};

test("every browser-storage write belongs to a topic of section 17", () => {
  const writes = storageWrites();
  assert.ok(writes.size >= 25, "the scan found only " + writes.size + " keys: it no longer reads the code");
  const unknown = [...writes].filter(([id]) => !TOPIC_OF[id]).map(([id, f]) => id + " (" + f.join(", ") + ")");
  assert.deepStrictEqual(unknown, [],
    "stored in the participant's browser, and nobody has said what section 17 tells them about it");
  const gone = Object.keys(TOPIC_OF).filter((id) => !writes.has(id));
  assert.deepStrictEqual(gone, [], "no longer stored: remove it here, and from section 17 if nothing else needs it");
  const files = [...new Set([].concat(...writes.values()))];
  assert.deepStrictEqual(writes.get("session:key"), ["lti-complete.js"]);
  assert.deepStrictEqual(writes.get("local:key"), ["script.js"]);
  assert.ok(files.length >= 8, files.join(", "));
});

for (const lang of LANGS) {
  test("section 17 states every topic (" + lang + ")", () => {
    const s17 = section(lang, 17);
    for (const topic of new Set(Object.values(TOPIC_OF))) {
      assert.match(s17, TOPICS[topic][lang], lang + ": section 17 does not state: " + topic);
    }
  });
}

/* The joining details are one record. The notice lists its fields. */
test("the stored joining details are the ones section 17 lists", () => {
  const m = read("script.js").match(/localStorage\.setItem\(RESUME_KEY, JSON\.stringify\(\{([\s\S]*?)\}\)\)/);
  assert.ok(m, "saveResume() not found");
  const fields = [...m[1].matchAll(/(\w+)\s*:/g)].map((x) => x[1]).sort();
  assert.deepStrictEqual(fields,
    ["consent", "english", "name", "room", "sessionNum", "university", "year"],
    "saveResume() stores other fields than section 17 lists");
});

/* What section 17 promises about leaving. */
const LEAVING = {
  en: [/"Leave" button removes/, /replaces the lasting identifier with a new one/, /"No" to the question "Is this you\?"/,
    /session code may stay/, /only close the tab/, /On a shared computer, press "Leave"/],
  fr: [/bouton « Leave » \(Quitter\) efface/, /remplace l'identifiant durable par un nouveau/, /« Non » à la question « Est-ce bien vous \? »/,
    /code de la séance peut rester/, /fermez seulement l'onglet/, /Sur un ordinateur partagé, appuyez sur « Leave »/],
  ja: [/「Leave」（退出）ボタンを押すと/, /長期の識別子は新しいものに置き換わります/, /「ご本人ですか？」という質問に「いいえ」/,
    /セッションコードは残ることがあります/, /タブを閉じただけでは/, /共用のコンピューターでは、席を離れる前に「Leave」/],
};
for (const lang of LANGS) {
  test("section 17 says what leaving removes (" + lang + ")", () => {
    const s17 = section(lang, 17);
    for (const re of LEAVING[lang]) assert.match(s17, re);
  });
}

test("leaving removes what section 17 says it removes", () => {
  const src = read("script.js");
  const body = (name) => {
    const m = src.match(new RegExp("\\nfunction " + name + "\\([^)]*\\) \\{\\n([\\s\\S]*?)\\n\\}"));
    assert.ok(m, name + "() not found");
    return m[1];
  };
  const forget = body("forgetVisitor");
  assert.match(forget, /\[RESUME_KEY, "canamed_name", STABLE_ID_KEY\]\.concat\(codeToo \? "canamed_session" : \[\]\)/);
  assert.match(forget, /clearVisitorInput\(\)/);
  assert.match(forget, /unknownVisitor\(\)/);
  assert.match(forget, /clearLtiGrants\(\)/);
  assert.match(body("clearVisitorInput"), /clearRoomInput\(\)/);
  assert.match(body("clearRoomInput"), /removeItem\("canamed_obs_spikes"\)/);
  assert.match(body("unknownVisitor"), /removeItem\("canamed_tab_seen"\)/);
  assert.match(body("leaveAndReload"), /forgetVisitor\(true\)/);
});

/* Section 17 says that these two never leave the device. */
test("the error log and the observer's notes are sent nowhere", () => {
  assert.doesNotMatch(read("telemetry.js"), /\bfetch\(|sendBeacon|XMLHttpRequest|WebSocket|\bdb\.ref/);
  const src = read("script.js");
  const m = src.match(/\nfunction initObserverChecklist\(\) \{\n([\s\S]*?)\n\}/);
  assert.ok(m, "initObserverChecklist() not found");
  assert.doesNotMatch(m[1], /\bfetch\(|sendBeacon|\bdb\b|\bref[A-Z]\w*|sPath\(/);
});

const CHANGED = {
  en: /section 17 now lists everything the platform keeps in your browser/,
  fr: /la section 17 énumère désormais tout ce que la plateforme conserve dans votre navigateur/,
  ja: /第17条に、本プラットフォームがブラウザに保存するものをすべて記載しました/,
};
for (const lang of LANGS) {
  test("section 16 records the change (" + lang + ")", () => assert.match(section(lang, 16), CHANGED[lang]));
}
