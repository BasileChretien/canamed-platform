/* tests/notice-on-demand-task.test.js
 *
 * (A third, older one, the sweep of orphaned recovery records, reads only
 * session identifiers; the notice names it in one sentence.)
 *
 * Two maintenance tasks are started by hand by the operator and run on a
 * GitHub machine: the lock of unbound client ids, which reads the answers of
 * open sessions, and the move of consent records out of waiting-list rows,
 * which reads those records. The Art. 13 notice says so since PIS v14, in
 * sections 6 and 7, and section 16 records the change.
 *
 * tests/ops-transfer-notice.test.js derives its obligations from SCHEDULED
 * workflows, so a dispatch-only workflow is outside it, and nothing there
 * would notice these sentences being deleted. This file ties the two sides:
 *
 *   - enforced: the two workflows (started by hand, on a GitHub-hosted
 *     runner, never with --list), that there is no third one, and what the
 *     two scripts read;
 *   - published: privacy.html sections 6, 7 and 16, EN/FR/JA.
 */

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const PLATFORM = path.join(ROOT, "docs", "Third_session", "PBL_platform");
const WORKFLOWS = path.join(ROOT, ".github", "workflows");
const read = (...p) => fs.readFileSync(path.join(...p), "utf8").replace(/\r\n/g, "\n");
const flat = (t) => String(t).replace(/\s+/g, " ");
/* A workflow without its comments. */
const live = (yml) => yml.split("\n").map((l) => l.replace(/(^|\s)#.*$/, "")).join("\n");

const privacyHtml = read(PLATFORM, "privacy.html");
function section(lang, from, to) {
  const body = privacyHtml.match(new RegExp('<section data-priv-lang="' + lang + '"[^>]*>([\\s\\S]*?)</section>'));
  assert.ok(body, "no " + lang + " body");
  const start = body[1].indexOf("<h2>" + from + ".");
  const end = to ? body[1].search(new RegExp("<h2[^>]*>" + to + "\\.")) : body[1].length;
  assert.ok(start >= 0 && end > start, "section " + from + " not found in the " + lang + " body");
  return flat(body[1].slice(start, end));
}

// ---- the enforced side -----------------------------------------------------

const TASKS = [
  { file: "lock-unbound-client-ids.yml", script: "scripts/ops/lock-unbound-client-ids.js" },
  { file: "move-pool-consent.yml", script: "scripts/ops/move-pool-consent.js" },
];

for (const t of TASKS) {
  test("the task the notice describes exists (" + t.file + "): started by hand, on a GitHub-hosted runner", () => {
    const p = path.join(WORKFLOWS, t.file);
    assert.ok(fs.existsSync(p), "the notice describes a task no workflow runs: merge " + t.file + " first");
    const yml = live(read(p));
    assert.match(yml, /\n {2}workflow_dispatch:/);
    assert.doesNotMatch(yml, /\bcron:/, "the notice says it runs only when the operator starts it");
    assert.match(yml, /runs-on: ubuntu-latest/, "no longer a GitHub-hosted runner: sections 6 and 7 name GitHub machines");
    assert.ok(yml.includes("node " + t.script));
    assert.doesNotMatch(yml, /--list/, "the notice says it reports only counts; --list prints session codes");
  });
}

const THIRD = "sweep-orphaned-recovery.yml";

test("the notice names every task started by hand only: the two above and the recovery sweep, no other", () => {
  /* One more dispatch-only ops workflow is a task the notice does not
     name. Scheduled workflows that can also be dispatched are the daily jobs
     the rest of sections 6 and 7 describes (tests/ops-transfer-notice.test.js). */
  /* Every workflow file, whatever its extension and however its `on:` is
     written; "on the database" = it is handed a secret and runs a script. */
  const byHandOnly = fs.readdirSync(WORKFLOWS).filter((f) => /\.ya?ml$/.test(f)).filter((f) => {
    const yml = live(read(WORKFLOWS, f));
    const on = yml.match(/(?:^|\n)["']?on["']?:([^\n]*)\n((?: [^\n]*\n|\n)*)/);
    assert.ok(on, f + ": no `on:` found");
    /* The events are the first level under `on:` and nothing deeper (an
       input may be called `delete`): what follows `on:` on its line, with
       nested values dropped, and the keys or list items at the smallest
       indentation below it. No list of event names to keep up to date. */
    let inline = on[1].trim().replace(/^\{([\s\S]*)\}$/, "$1");
    while (/\{[^{}]*\}/.test(inline)) inline = inline.replace(/\{[^{}]*\}/g, "");
    const fromLine = inline.match(/[a-z_]+/g) || [];
    const lines = on[2].split("\n").filter((l) => l.trim());
    const indent = Math.min(...lines.map((l) => l.match(/^ */)[0].length));
    const fromBlock = lines.filter((l) => l.match(/^ */)[0].length === indent)
      .map((l) => l.trim().replace(/^-\s*/, "").replace(/["']/g, "").replace(/:.*$/, ""));
    const triggers = [...new Set(fromLine.concat(fromBlock))];
    assert.ok(triggers.length, f + ": no event read from its `on:`");
    const secrets = [...yml.matchAll(/secrets\s*(?:\.|\[\s*['"])\s*(\w+)/g)].map((m) => m[1]).filter((n) => n !== "GITHUB_TOKEN");
    return triggers.length === 1 && triggers[0] === "workflow_dispatch" &&
      secrets.length > 0 && /node\s+(?:\.\/)?scripts\//.test(yml);
  });
  assert.deepStrictEqual(byHandOnly.sort(), TASKS.map((t) => t.file).concat(THIRD).sort());
});

test("the third task reads only session identifiers, as the notice says: every read is shallow, and it prints counts", () => {
  const yml = live(read(WORKFLOWS, THIRD));
  assert.doesNotMatch(yml, /\bcron:/);
  assert.match(yml, /node scripts\/sweep-orphaned-recovery\.js/);
  const lib = read(ROOT, "scripts", "lib", "recovery-orphans.js");
  assert.match(lib, /NOTHING HERE READS A RECOVERY CODE\. Every read is `\?shallow=true`/);
  /* No read of a value: the library reaches the database through the shallow reader only. */
  const code = lib.split("\n").filter((l) => !/^\s*(\*|\/\*|\/\/)/.test(l)).join("\n");
  assert.doesNotMatch(code, /\.once\(|\.get\(\)|io\.value\(/);
  const said = {
    en: [/A third task of this kind, in place since October 2026, deletes the recovery records of sessions that no longer exist; it reads only session identifiers/,
         /Section 6 also names a third task of this kind, in place since October 2026, which reads only session identifiers/],
    fr: [/Une troisième tâche de ce type, en place depuis octobre 2026, supprime les enregistrements de récupération des séances qui n'existent plus ; elle ne lit que des identifiants de séance/,
         /La section 6 mentionne aussi une troisième tâche de ce type, en place depuis octobre 2026, qui ne lit que des identifiants de séance/],
    ja: [/同じ種類の3つ目の処理は、2026年10月からあります。 すでに存在しないセッションの復旧用の記録を削除する処理で、読み込むのはセッション識別子だけです/,
         /第6条には、2026年10月からある3つ目の処理も記載しました。 この処理が読み込むのはセッション識別子だけです/]
  };
  for (const lang of ["en", "fr", "ja"]) {
    assert.match(section(lang, "6", "7"), said[lang][0], lang + " section 6");
    assert.match(section(lang, "16", "17"), said[lang][1], lang + " section 16");
  }
});

test("what the lock script reads is what the notice names: answers whole, and the mapping table", () => {
  const src = read(ROOT, TASKS[0].script);
  assert.match(src, /answers: await io\.value\(rp\("\/answers"\)\)/, "each room's answers are no longer read whole");
  assert.match(src, /clientMapping/);
  /* An answer entry carries its author's name and university. */
  const rules = read(PLATFORM, "database.rules.json");
  const answers = rules.slice(rules.indexOf('"answers"'));
  assert.match(answers, /"by":/);
  assert.match(answers, /"university":/);
  /* Without --list it prints counts only. */
  assert.match(src, /if \(opts\.list\) log\(/);
});

test("what the move script reads is what the notice names: the consent copies, of every session, and a row only to put a copy back", () => {
  const src = read(ROOT, TASKS[1].script);
  const header = src.slice(0, src.indexOf('"use strict"'));
  assert.match(header, /For every session in both trees, open AND closed/);
  assert.match(flat(header), /per row, only `pool\/<cid>\/consent`, the record at the node/);
  assert.match(flat(header), /never a name, an answer or anything else in \* the row, with one exception: a pool copy put back/);
  /* The row is loaded by the put-back only. */
  assert.match(src, /const putBack = \(poolCopy\) => \(row\) =>/);
  /* A consent record: choices, notice version, date. */
  const lib = read(ROOT, "scripts", "lib", "consent-record.js") + read(PLATFORM, "script.js");
  assert.match(lib, /version: CONSENT_NOTICE_VERSION/);
});

// ---- the published side ----------------------------------------------------

const SAID = {
  en: {
    6: [/From 2026-12-09 the operator can also start two maintenance tasks by hand on the same GitHub machines/,
        /The first locks browser-tab identifiers that were never linked to an account, so that no other member can take them over/,
        /it reads, for each open session, the answers written in its groups, each with its author's name and university, its earlier versions and the names of those who edited them, and the list that links browser-tab identifiers to technical identifiers/,
        /It writes nothing but those locks/,
        /The second moves the copies of consent choices that are still on the waiting list \(above\) to the place where only their author and the facilitators can read them/,
        /For every session, open or closed, it reads those consent choices and the choices already stored for the same people, with their notice version and date, each under a browser-tab identifier/,
        /It reads no name and no answer, except that a copy it cannot move is put back into its waiting-list entry, which the task then reads/,
        /What a task reads is on the machine for as long as the task runs/,
        /Each runs only when the operator starts it, and reports only counts/],
    7: [/The tasks that the operator starts by hand \(section 6\) are further exceptions, on the days the operator starts them/,
        /While the first runs, the answers of the open sessions, with their authors' names and universities, their earlier versions and the names of those who edited them, and the list that links browser-tab identifiers to technical identifiers cross too/,
        /While the second runs, the consent choices on the waiting list and those already stored for the same people cross, with their notice version and date; and, when a copy cannot be moved, the waiting-list entry it is put back into. The third task sends only session identifiers, including those of sessions already deleted/],
    16: [/Material changes since PIS v13(?:, carried forward)?:<\/strong> sections 6 and 7 now describe two maintenance tasks that the operator starts by hand/,
         /they read on a GitHub machine, outside the EEA: the first, the answers of the open sessions with their authors' names and universities, their earlier versions and the names of those who edited them, and the list that links browser-tab identifiers to technical identifiers; the second, the consent choices still kept on the waiting list and those already stored for the same people, with their notice version and date, and, when a copy cannot be moved, the waiting-list entry it is put back into\. Section 6 also names/]
  },
  fr: {
    6: [/Depuis le 09\/12\/2026, l'exploitant peut aussi lancer à la main deux tâches de maintenance sur les mêmes machines GitHub/,
        /La première verrouille les identifiants d'onglet qui n'ont jamais été rattachés à un compte, afin qu'aucun autre membre ne puisse se les approprier/,
        /elle lit, pour chaque séance ouverte, les réponses écrites dans ses groupes, chacune avec le nom et l'université de son auteur·rice, ses versions antérieures et le nom des personnes qui les ont modifiées, ainsi que la liste qui relie les identifiants d'onglet aux identifiants techniques/,
        /Elle n'écrit rien d'autre que ces verrous/,
        /La seconde déplace les copies des choix de consentement qui restent sur la liste d'attente \(ci-dessus\) vers l'endroit que seul·es leur auteur·rice et les animateur·rices peuvent lire/,
        /Pour chaque séance, ouverte ou clôturée, elle lit ces choix de consentement et ceux déjà enregistrés pour les mêmes personnes, avec la version de la notice et la date, chacun sous un identifiant d'onglet/,
        /Elle ne lit ni nom ni réponse, sauf lorsqu'une copie qu'elle ne peut pas déplacer est remise dans son entrée de la liste d'attente, que la tâche lit alors/,
        /Ce qu'une tâche lit se trouve sur la machine pendant toute la durée de la tâche/,
        /Chacune ne s'exécute que lorsque l'exploitant la lance et ne consigne que des décomptes/],
    7: [/Les tâches que l'exploitant lance à la main \(section 6\) sont d'autres exceptions, les jours où il les lance/,
        /Pendant la première, les réponses des séances ouvertes, avec le nom et l'université de leurs auteur·rices, leurs versions antérieures et le nom des personnes qui les ont modifiées, et la liste qui relie les identifiants d'onglet aux identifiants techniques franchissent elles aussi la frontière/,
        /Pendant la seconde, ce sont les choix de consentement de la liste d'attente et ceux déjà enregistrés pour les mêmes personnes, avec la version de la notice et la date, ainsi que, lorsqu'une copie ne peut pas être déplacée, l'entrée de la liste d'attente dans laquelle elle est remise. La troisième tâche n'envoie que des identifiants de séance, y compris ceux de séances déjà supprimées/],
    16: [/Modifications substantielles depuis la version PIS v13(?:, reprises)? :<\/strong> les sections 6 et 7 décrivent désormais deux tâches de maintenance que l'exploitant lance à la main/,
         /elles lisent sur une machine GitHub, hors EEE : la première, les réponses des séances ouvertes avec le nom et l'université de leurs auteur·rices, leurs versions antérieures et le nom des personnes qui les ont modifiées, ainsi que la liste qui relie les identifiants d'onglet aux identifiants techniques ; la seconde, les choix de consentement restés sur la liste d'attente et ceux déjà enregistrés pour les mêmes personnes, avec la version de la notice et la date, ainsi que, lorsqu'une copie ne peut pas être déplacée, l'entrée de la liste d'attente dans laquelle elle est remise\. La section 6 mentionne/]
  },
  ja: {
    6: [/2026年12月9日からは、運営者が手動で始める2つのメンテナンス処理も、同じGitHubのマシン上で実行できます/,
        /1つ目は、アカウントと結び付けられなかったブラウザタブの識別子をロックする処理です/,
        /この処理は開いているセッションごとに、各グループに書かれた回答を読み込みます/,
        /回答には、書いた人の名前と所属大学が付いています/,
        /回答の以前の版と、それを編集した人の名前も読み込みます/,
        /ブラウザタブの識別子と技術的識別子を結び付ける一覧も読み込みます/,
        /書き込むのはロックだけです/,
        /2つ目は、待機リストに残っている同意の選択の写し（上記）を、ご本人とファシリテーターだけが読める場所へ移す処理です/,
        /この処理は、開いているセッションと終了したセッションのすべてについて、同意の選択を、通知のバージョンと日付とともに読み込みます/,
        /同じ人についてすでに保存されている同意の選択も読み込みます/,
        /同意の選択は、ブラウザタブの識別子ごとに保存されています/,
        /名前や回答は読み込みません。ただし、移せなかった写しを待機リストの行に戻すときは、その行を読み込みます/,
        /どちらの処理でも、処理が終わるまでのあいだ、読み込んだ内容はそのマシン上にあります/,
        /どちらの処理も運営者が始めたときにだけ実行され、記録するのは件数だけです/],
    7: [/運営者が手動で始める2つの処理（第6条）も例外です/,
        /1つ目の処理が動いているあいだ、開いているセッションの回答も国境を越えます/,
        /回答を書いた人の名前と所属大学、回答の以前の版とそれを編集した人の名前も越えます/,
        /ブラウザタブの識別子と技術的識別子を結び付ける一覧も越えます/,
        /2つ目の処理が動いているあいだは、待機リストにある同意の選択と、同じ人についてすでに保存されている同意の選択が、通知のバージョンと日付とともに国境を越えます/,
        /写しを移せなかったときは、その写しを戻す待機リストの行も越えます/,
        /3つ目の処理が送るのはセッション識別子だけです/,
        /すでに削除されたセッションの識別子も含まれます/,
        /越えるのは、運営者が処理を始めた日だけです/],
    16: [/PIS v13からの重要な変更(?:（継続掲載）)?：<\/strong>第6条と第7条に、運営者が手動で始める2つのメンテナンス処理を記載しました/,
         /どちらの処理も、動いているあいだ、EEA域外にあるGitHubのマシン上でデータを読み込みます/,
         /1つ目は、開いているセッションの回答と、回答を書いた人の名前と所属大学、回答の以前の版とそれを編集した人の名前を読み込みます/,
        /ブラウザタブの識別子と技術的識別子を結び付ける一覧も読み込みます/,
         /2つ目は、待機リストに残っている同意の選択と、同じ人についてすでに保存されている同意の選択を、通知のバージョンと日付とともに読み込みます。 写しを移せなかったときは、その写しを戻す待機リストの行も読み込みます。 第6条には/]
  }
};
const NEXT = { 6: "7", 7: "8", 16: "17" };

for (const lang of ["en", "fr", "ja"]) {
  for (const n of [6, 7, 16]) {
    test("section " + n + " (" + lang + ") names the two tasks the operator starts by hand, and what each reads", () => {
      const text = section(lang, String(n), NEXT[n]);
      for (const re of SAID[lang][n]) assert.match(text, re);
    });
  }
}

test("the tasks' paragraph in section 6 sits with the other GitHub jobs, in each language", () => {
  /* After the backup and the export, in the same paragraph: "the same GitHub
     machines" has to have machines to point back to. */
  const after = { en: /they were switched off on 2026-08-31\. From 2026-12-09 the operator/,
                  fr: /elles ont été désactivées le 31\/08\/2026\. Depuis le 09\/12\/2026, l'exploitant/,
                  ja: /2026年8月31日に停止しました。 2026年12月9日からは、運営者が/ };
  for (const lang of ["en", "fr", "ja"]) assert.match(section(lang, "6", "7"), after[lang], lang);
});

test("section 6 still says where a consent choice's copy is, which the second task points back to", () => {
  assert.match(section("en", "6", "7"), /a copy also remains on the waiting list until it is moved/);
  assert.match(section("fr", "6", "7"), /une copie reste aussi sur la liste d'attente jusqu'à son déplacement/);
  assert.match(section("ja", "6", "7"), /移行が済むまで待機リストにも写しが残ります/);
});

test("the change went out under a new notice version: PIS v14 or later", () => {
  const v = privacyHtml.match(/Notice version <strong>PIS v(\d+) ·/);
  assert.ok(v && Number(v[1]) >= 14, "the notice version is below v14");
  const stamp = read(PLATFORM, "script.js").match(/const CONSENT_NOTICE_VERSION = "PIS-v(\d+)-/);
  assert.ok(stamp && Number(stamp[1]) >= 14, "the consent stamp is below v14: nobody would be asked again");
  /* The tasks read course activities too: their notice moved with it. */
  const teach = read(PLATFORM, "script.js").match(/const TEACHING_NOTICE_VERSION = "TEACH-v(\d+)-/);
  assert.ok(teach && Number(teach[1]) >= 4, "the teaching notice is below v4");
  assert.match(read(PLATFORM, "index.html"), new RegExp("Notice version TEACH v" + teach[1] + " &middot;"), "the lobby shows another teaching version than the stamp");
});

test("the teaching notice says the tasks read course data too, and sends to sections 6 and 7, in each language", () => {
  const flatFile = (...p) => flat(read(PLATFORM, ...p));
  const en = /remains in backups for up to 90 days after that\. Maintenance tasks that run on GitHub machines, outside the EEA, read it, in part or in whole, while they run: sections 6 and 7 of the privacy notice say what they read\./;
  assert.match(flatFile("index.html"), en, "the lobby's static copy");
  assert.match(flatFile("i18n.js"), en, "the English string");
  assert.match(flatFile("locales", "fr.js"), /Des tâches de maintenance exécutées sur des machines GitHub, hors EEE, les lisent, en tout ou partie, pendant leur exécution : les sections 6 et 7 de la politique de confidentialité précisent ce qu'elles lisent\./);
  assert.match(flatFile("locales", "ja.js"), /EEA域外にあるGitHubのマシン上で動くメンテナンス処理が、動いているあいだ、このデータの一部またはすべてを読み込みます。読み込む内容はプライバシーポリシーの第6条と第7条に記載しています。/);
});
