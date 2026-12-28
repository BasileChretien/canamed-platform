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
 * A key handed to a helper is followed to the calls of that helper. Other ways to
 * write (a property, an alias of the storage object) are refused. IndexedDB and
 * the file cache are not scanned.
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

/** Writes that storageWrites() would not see. Comments count as code here. */
function unreadWrites(src) {
  src = src.replace(/\bif\s*\(\s*window\.(?:local|session)Storage\s*\)/g, "");   // "is there storage?"
  return [
    /\b(?:local|session)Storage\s*\[/g,                            // localStorage[k] = v
    /\b(?:local|session)Storage\s*(?:\?\.|\.)\s*\w+\s*(?:=(?!=)|(?:[-+*/%&|^]|\|\||&&|\?\?)=)/g,   // .k = v, .k ||= v
    /(?:=|\(|,|\?|:|\breturn)\s*(?:window\s*\.\s*)?(?:local|session)Storage\s*[;,}\])]/g,   // an alias, or an argument
    /(?<!\b(?:local|session)Storage\s*\.\s*)\bsetItem\b/g,         // setItem of anything else
    /\bsetItem\b(?!\s*\()/g,                                        // setItem not called: bound, passed on
  ].flatMap((re) => [...src.matchAll(re)].map((m) => m[0]));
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
    const missed = unreadWrites(src);
    assert.deepStrictEqual(missed, [], f + " may write to storage in a way this scan does not read: "
      + "call localStorage.setItem() or sessionStorage.setItem()");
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

/* Three writes take their key from elsewhere ("key", "STORAGE[set]"): every key
   that can reach them. */
test("the keys handed to a storage helper belong to its topic", () => {
  const args = (src, re) => [...src.matchAll(re)].map((m) => m[1].trim());
  const lti = read("lti-complete.js");
  const sent = args(lti, /(?<!function )\b_ltiSet\(\s*([^,]+),/g);
  assert.ok(sent.length >= 2, "_ltiSet() calls not found");
  assert.deepStrictEqual(sent.filter((a) => a !== "LTI_DONE_PREFIX + code"), []);
  assert.strictEqual(resolveKey(lti, lti.length, "LTI_DONE_PREFIX"), "canamed_lti_done:");

  const src = read("script.js");
  assert.deepStrictEqual(args(src, /(?<!function )\b_coachSetDismissed\(\s*([^)]*)\)/g), ["key"]);
  const init = src.match(/\nfunction initCoachDismiss\(\) \{\n([\s\S]*?)\n\}/);
  assert.ok(init && /_coachSetDismissed\(key\)/.test(init[1]), "initCoachDismiss() not found");
  assert.deepStrictEqual(
    args(init[1], /\bwire\(\s*[^,]+,\s*([^,]+),/g).map((a) => resolveKey(src, src.length, a)),
    ["canamed_coach_dismissed_modA", "canamed_coach_dismissed_modB"]);

  const tours = read("tour.js").match(/const STORAGE = \{([\s\S]*?)\n  \};/);
  assert.ok(tours, "tour.js: STORAGE not found");
  assert.deepStrictEqual(args(tours[1].replace(/\/\/.*/g, ""), /\w+:\s*([^,\n]+)/g),
    ['"canamed_tour_done"', '"canamed_tour_admin_done"', '"canamed_tour_student_done"', '"canamed_tour_student_moda_done"']);
  for (const f of fs.readdirSync(PLATFORM).filter((x) => x.endsWith(".js") && !VENDORED.test(x))) {
    if (f !== "script.js") assert.doesNotMatch(read(f), /\b_coachSetDismissed\b/, f);
    if (f !== "lti-complete.js") assert.doesNotMatch(read(f), /\b_ltiSet\b/, f);
  }
});

test("a write the scan cannot read is refused", () => {
  for (const bad of ['localStorage.canamed_new = myName;', 'localStorage["canamed_new"] = 1;',
    'const s = window.localStorage; s.setItem("canamed_new", 1);', 'keep(sessionStorage, "canamed_new");',
    'const { setItem } = localStorage;', 'localStorage?.setItem("canamed_new", 1);',
    'const put = localStorage.setItem.bind(localStorage);', 'localStorage.canamed_new ||= myName;',
    'localStorage.canamed_new += "x";', 'keep("canamed_new", localStorage);', 'keep(localStorage)']) {
    assert.notDeepStrictEqual(unreadWrites(bad), [], bad);
  }
  for (const good of ['localStorage.setItem("k", 1);', 'if (window.localStorage) {}', 'if (localStorage.k === "v1") {}',
    'sessionStorage.getItem("k")']) {
    assert.deepStrictEqual(unreadWrites(good), [], good);
  }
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
  en: [/"Leave" button removes/, /removes the saved session code, but until you close the tab, the tab keeps the rest of the first list, including the code of its last session, its client ID and the error log/,
    /lasting identifier is replaced with a new one, unless you are signed in with an account and choose to stay signed in/,
    /only close the tab, your joining details stay in the browser until another student joins/,
    /lasting identifier may stay longer: apart from clearing this site's data, only "Leave", or answering "No" to "Is this you\?", is sure to replace it, with the exception above for accounts/,
    /Your settings and the facilitator's items stay until you change or remove them in the platform, or clear this site's data/, /"No" to the question "Is this you\?"/,
    /session code may stay/, /On a shared computer, press "Leave"/],
  fr: [/bouton « Leave » \(Quitter\) efface/, /efface aussi le code de la séance enregistré, mais jusqu'à sa fermeture, l'onglet conserve le reste de la première liste, dont le code de sa dernière séance, son identifiant client et le journal d'erreurs/,
    /identifiant durable est remplacé par un nouveau, sauf si vous êtes connecté·e avec un compte et choisissez de le rester/,
    /fermez seulement l'onglet, vos informations d'inscription restent dans le navigateur jusqu'à ce qu'une autre personne/,
    /identifiant durable peut rester plus longtemps : hormis l'effacement des données de ce site, seul le bouton « Leave », ou la réponse « Non » à la question « Est-ce bien vous \? », garantit son remplacement, avec l'exception ci-dessus pour les comptes/,
    /Vos réglages et les éléments propres aux animateurs restent jusqu'à ce que vous les modifiiez ou les supprimiez dans la plateforme, ou que vous effaciez les données de ce site/, /« Non » à la question « Est-ce bien vous \? »/,
    /code de la séance peut rester/, /Sur un ordinateur partagé, appuyez sur « Leave »/],
  ja: [/「Leave」（退出）ボタンを押すと/, /保存されているセッションコードも削除されますが、タブを閉じるまでは、最後に開いたセッションのコード、クライアントID、エラーログなど、1つ目の一覧の残りのもの/,
    /長期の識別子は新しいものに置き換わります。ただし、アカウントでサインインしていて、サインアウトしないことを選んだ場合は変わりません/,
    /タブを閉じただけでは、参加時の情報は、他の人がそのブラウザで参加するか/,
    /長期の識別子は、さらに長く残ることがあります。\s*このサイトのデータを消去する場合を除き、確実に置き換わるのは、「Leave」（退出）ボタンを押したときか、「ご本人ですか？」という質問に「いいえ」と答えたときだけです（アカウントについては、上記の例外があります）/,
    /設定とファシリテーター用の項目は、本プラットフォーム内で変更または削除するか、このサイトのデータを消去するまで残ります/, /「ご本人ですか？」という質問に「いいえ」/,
    /セッションコードは残ることがあります/, /共用のコンピューターでは、席を離れる前に「Leave」/],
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

/* ...and what it says stays. If the code starts to clear one of these, that is
   good news, and section 17 has to say so. */
test("leaving keeps what section 17 says it keeps", () => {
  const src = read("script.js");
  // Every removal on the way out, by the expression it removes. The list that
  // forgetVisitor() goes through is pinned in the test above; clearLtiGrants()
  // goes through the completion passes only. So the tab's client ID, the code of
  // its last session, the error log and the "reported" marker stay.
  const removed = ["leaveAndReload", "forgetVisitor", "clearVisitorInput", "clearJoinForm", "clearRoomInput",
    "unknownVisitor", "clearLtiGrants", "reloadSignedOut"].flatMap((name) => {
    const m = src.match(new RegExp("\\nfunction " + name + "\\([^)]*\\) \\{\\n([\\s\\S]*?)\\n\\}"));
    assert.ok(m, name + "() not found");
    return [...m[1].matchAll(/(\w+)\.removeItem\(([^)]*)\)/g)].map((x) => name + ": " + x[1] + " " + x[2]);
  });
  assert.deepStrictEqual(removed, ["forgetVisitor: localStorage k", 'clearRoomInput: sessionStorage "canamed_obs_spikes"',
    'unknownVisitor: sessionStorage "canamed_tab_seen"', "clearLtiGrants: sessionStorage k"]);
  assert.match(src, /if \(k && k\.indexOf\(LTI_GRANT_PREFIX\) === 0\) sessionStorage\.removeItem\(k\)/);
  assert.doesNotMatch(src, /removeItem\("canamed_tab_session"\)/);
  assert.doesNotMatch(read("telemetry.js"), /sessionStorage\.removeItem/);
  assert.doesNotMatch(src, /sessionStorage\.clear\(|localStorage\.clear\(/);
  // A signed-in account that stays signed in gives its own identifier back.
  assert.match(src, /if \(currentUser && !currentUser\.isAnonymous && currentUser\.uid\) \{\s*stableId = currentUser\.uid;\s*try \{ localStorage\.setItem\(STABLE_ID_KEY, stableId\)/);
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
