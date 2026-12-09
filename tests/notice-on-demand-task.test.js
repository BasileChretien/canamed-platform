/* tests/notice-on-demand-task.test.js
 *
 * The maintenance task the operator starts by hand (the lock workflow) reads
 * the answers of open sessions on a GitHub machine. The Art. 13 notice says so
 * since PIS v14, in sections 6 and 7, and section 16 records the change.
 *
 * tests/ops-transfer-notice.test.js derives its obligations from SCHEDULED
 * workflows, so a dispatch-only workflow is outside it, and nothing there
 * would notice these sentences being deleted. This file ties the two sides:
 *
 *   - enforced: .github/workflows/lock-unbound-client-ids.yml (started by
 *     hand, on a GitHub-hosted runner, never with --list) and what
 *     scripts/ops/lock-unbound-client-ids.js reads;
 *   - published: privacy.html sections 6, 7 and 16, EN/FR/JA.
 */

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const PLATFORM = path.join(ROOT, "docs", "Third_session", "PBL_platform");
const read = (...p) => fs.readFileSync(path.join(...p), "utf8").replace(/\r\n/g, "\n");
const flat = (t) => String(t).replace(/\s+/g, " ");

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

const WORKFLOW = path.join(ROOT, ".github", "workflows", "lock-unbound-client-ids.yml");
const SCRIPT = "scripts/ops/lock-unbound-client-ids.js";

test("the task the notice describes exists: started by hand, on a GitHub-hosted runner", () => {
  assert.ok(fs.existsSync(WORKFLOW), "the notice describes a task no workflow runs: merge the lock workflow first");
  const live = read(WORKFLOW).split("\n").map((l) => l.replace(/(^|\s)#.*$/, "")).join("\n");
  assert.match(live, /\n {2}workflow_dispatch:/);
  assert.doesNotMatch(live, /\bcron:/, "the notice says it runs only when the operator starts it");
  assert.match(live, /runs-on: ubuntu-latest/, "no longer a GitHub-hosted runner: sections 6 and 7 name GitHub machines");
  assert.ok(live.includes("node " + SCRIPT));
  assert.doesNotMatch(live, /--list/, "the notice says it reports only counts; --list prints session codes");
});

test("what the script reads is what the notice names: answers whole, and the mapping table", () => {
  const src = read(ROOT, SCRIPT);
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

// ---- the published side ----------------------------------------------------

const SAID = {
  en: {
    6: [/From 2026-12-09 the operator can also start a maintenance task by hand on the same GitHub machines/,
        /it reads, for each open session, the answers written in its groups, each with its author's name and university, and the list that links browser-tab identifiers to technical identifiers/,
        /That content is on the machine for as long as the task runs/,
        /It runs only when the operator starts it, writes nothing but those locks, and reports only counts/],
    7: [/The task that the operator starts by hand \(section 6\) is a further exception: while it runs, the answers of the open sessions, with their authors' names and universities, and the list that links browser-tab identifiers to technical identifiers cross too, on the days the operator starts it/],
    16: [/Material changes since PIS v13:<\/strong> sections 6 and 7 now describe a maintenance task that the operator starts by hand/,
         /it reads on a GitHub machine, outside the EEA, the answers of the open sessions with their authors' names and universities, and the list that links browser-tab identifiers to technical identifiers/]
  },
  fr: {
    6: [/Depuis le 09\/12\/2026, l'exploitant peut aussi lancer à la main une tâche de maintenance sur les mêmes machines GitHub/,
        /elle lit, pour chaque séance ouverte, les réponses écrites dans ses groupes, chacune avec le nom et l'université de son auteur·rice, ainsi que la liste qui relie les identifiants d'onglet aux identifiants techniques/,
        /Ce contenu se trouve sur la machine pendant toute la durée de la tâche/,
        /Elle ne s'exécute que lorsque l'exploitant la lance, n'écrit rien d'autre que ces verrous et ne consigne que des décomptes/],
    7: [/La tâche que l'exploitant lance à la main \(section 6\) est une autre exception : pendant sa durée, les réponses des séances ouvertes, avec le nom et l'université de leurs auteur·rices, et la liste qui relie les identifiants d'onglet aux identifiants techniques franchissent elles aussi la frontière, les jours où l'exploitant la lance/],
    16: [/Modifications substantielles depuis la version PIS v13 :<\/strong> les sections 6 et 7 décrivent désormais une tâche de maintenance que l'exploitant lance à la main/,
         /elle lit sur une machine GitHub, hors EEE, les réponses des séances ouvertes avec le nom et l'université de leurs auteur·rices, ainsi que la liste qui relie les identifiants d'onglet aux identifiants techniques/]
  },
  ja: {
    6: [/2026年12月9日からは、運営者が手動で始めるメンテナンス処理も、同じGitHubのマシン上で実行できます/,
        /この処理は開いているセッションごとに、各グループに書かれた回答を読み込みます/,
        /回答には、書いた人の名前と所属大学が付いています/,
        /ブラウザタブの識別子と技術的識別子を結び付ける一覧も読み込みます/,
        /処理が終わるまでのあいだ、その内容はそのマシン上にあります/,
        /この処理は運営者が始めたときにだけ実行されます。書き込むのはロックだけで、記録するのは件数だけです/],
    7: [/運営者が手動で始める処理（第6条）も例外です/,
        /この処理が動いているあいだ、開いているセッションの回答も国境を越えます/,
        /回答を書いた人の名前と所属大学、ブラウザタブの識別子と技術的識別子を結び付ける一覧も越えます/,
        /越えるのは、運営者が処理を始めた日だけです/],
    16: [/PIS v13からの重要な変更：<\/strong>第6条と第7条に、運営者が手動で始めるメンテナンス処理を記載しました/,
         /EEA域外にあるGitHubのマシン上で、開いているセッションの回答を読み込みます/,
         /回答を書いた人の名前と所属大学、ブラウザタブの識別子と技術的識別子を結び付ける一覧も読み込みます/]
  }
};
const NEXT = { 6: "7", 7: "8", 16: "17" };

for (const lang of ["en", "fr", "ja"]) {
  for (const n of [6, 7, 16]) {
    test("section " + n + " (" + lang + ") names the task the operator starts by hand, and what it reads", () => {
      const text = section(lang, String(n), NEXT[n]);
      for (const re of SAID[lang][n]) assert.match(text, re);
    });
  }
}

test("the task's paragraph in section 6 sits with the other GitHub jobs, in each language", () => {
  /* After the backup and the export, in the same paragraph: "the same GitHub
     machines" has to have machines to point back to. */
  const after = { en: /they were switched off on 2026-08-31\. From 2026-12-09 the operator/,
                  fr: /elles ont été désactivées le 31\/08\/2026\. Depuis le 09\/12\/2026, l'exploitant/,
                  ja: /2026年8月31日に停止しました。 2026年12月9日からは、運営者が/ };
  for (const lang of ["en", "fr", "ja"]) assert.match(section(lang, "6", "7"), after[lang], lang);
});

test("the change went out under a new notice version: PIS v14 or later", () => {
  const v = privacyHtml.match(/Notice version <strong>PIS v(\d+) ·/);
  assert.ok(v && Number(v[1]) >= 14, "the notice version is below v14");
  const stamp = read(PLATFORM, "script.js").match(/const CONSENT_NOTICE_VERSION = "PIS-v(\d+)-/);
  assert.ok(stamp && Number(stamp[1]) >= 14, "the consent stamp is below v14: nobody would be asked again");
  /* The task reads course activities too: their notice moved with it. */
  const teach = read(PLATFORM, "script.js").match(/const TEACHING_NOTICE_VERSION = "TEACH-v(\d+)-/);
  assert.ok(teach && Number(teach[1]) >= 4, "the teaching notice is below v4");
  assert.match(read(PLATFORM, "index.html"), new RegExp("Notice version TEACH v" + teach[1] + " &middot;"), "the lobby shows another teaching version than the stamp");
});
