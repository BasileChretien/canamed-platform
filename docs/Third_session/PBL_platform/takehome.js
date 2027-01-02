/* takehome.js — the wrap-up TAKE-HOME block (lazy chunk)
 *
 * SPLIT OUT OF script.js 2026-08-04 to repay part of the reclaim debt the perf
 * budget header has recorded since 2026-06-28. Everything here runs at the
 * WRAP-UP stage, behind an explicit download click: the student's takeaway
 * Markdown (buildRoomTakeawayMarkdown + downloadMyRoomAnswers), the
 * certificate-of-attendance PDF (downloadCertificatePdf + _verifyUrl) and the
 * study booklet (the _booklet* collectors + downloadStudyBookletPdf). None of
 * it is reachable from the splash — the entry view ~100% of users hit first —
 * so none of it belongs on that critical path. This is slice 1 ("Take-out") of
 * ARCHITECTURE/eager-bundle-reclaim-plan.md.
 *
 * Loaded via CanamedLoader.ensureTakeHome(), from initEndPoll()'s three click
 * handlers — the single place the wrap-up download buttons are wired. The load
 * happens ON CLICK, not on room entry: the two PDF paths already pull ~2.2 MB
 * of pdfmake on click, so a 3 KB chunk in front of them costs nothing, and a
 * student who never downloads never fetches it at all. script.js keeps NO
 * copies (tests/takehome-lazy-split.test.js pins that), only typeof-guarded
 * call sites, so a failed load degrades to a toast rather than a
 * ReferenceError out of a click handler.
 *
 * Deliberately a CLASSIC script, not an IIFE module — the same reasoning as
 * section-picker.js, and it is what dissolves the obstacle that stopped an
 * earlier attempt at this split. The block reads TEN script.js top-level `let`
 * bindings, none of which is a window property (clientId, myRoom, sessionNum,
 * myName, roomScore, allRooms, roomCount, teamName, db, SYNTH_ID) — that is the
 * "eleven bindings, none on window" the perf-budget header cited as the reason
 * this split was too expensive. Classic scripts SHARE the global script scope, so a
 * top-level `let` in script.js is visible here under its bare name exactly as
 * it was when this code lived there — no context object, no window.* rewrite,
 * no rewiring of the five unit tests that read these function bodies. (See
 * script-loader.js's header: "classic scripts share the global script-scope so
 * the existing function/let/const declarations remain reachable cross-file".)
 * The bindings are in their TDZ until script.js evaluates; this chunk only
 * ever loads from a wrap-up click, long after that, so the ordering is safe.
 *
 * The block below is moved VERBATIM. Its outbound dependencies on script.js —
 * el, toast, tc, _curLang, sPath, entriesSorted, itemById, scoreTotal,
 * scoreEventMeta, penaltyMeta, moduleSet, stageForModule, roomNames,
 * sessionRunsCaseWork — resolve the same way, as do the ones on other chunks
 * (canamedCertId / randomCredentialId / credentialNameHash / certIdPath in
 * pure-utils.js, CASE / DECISIONS in case-content.js, window.CanamedPdf in
 * student-pdf.js).
 */

/* A shell cached before serverNow() existed can still load this chunk: there,
   dates come from the device clock, as they did before. */
if (typeof serverNow !== "function") window.serverNow = function () { return Date.now(); };

/* Escape the markdown control chars (incl. the table pipe) so a free-text
   answer can never break the document structure. */
function _mdEsc(s) {
  return String(s == null ? "" : s).replace(/([*_`#|\[\]])/g, "\\$1");
}
/* Resolve a revealed item id ("history:2", "exam:0", "labs:0") back to the
   case content (button label + result text) in the active language, so the
   student's takeaway carries the actual clinical information, not just ids. */
function _caseItemById(itemId, lang) {
  const m = /^([a-zA-Z]+):(\d+)$/.exec(itemId || "");
  if (!m) return null;
  const group = (typeof CASE !== "undefined" && CASE) ? CASE[m[1]] : null;
  const item = Array.isArray(group) ? group[parseInt(m[2], 10)] : null;
  if (!item) return null;
  return { q: tc(item.q, lang), a: tc(item.a, lang) };
}

/* Student-facing end-of-session takeaway. Round-4 began as a plain group-answer
 * dump; the dry-run (2026-05-26) asked for the FULL record a student can revise
 * from: the clinical information the team gathered (historical context), the
 * discussion guidelines, the team's committed decisions + teaching points, the
 * student's OWN responses (answers / hypotheses / votes), the whole group's
 * answers, and the recap. Exports ONLY the participant's own room as Markdown,
 * read fresh from the room subtree (the student is a member, so the read is
 * allowed). Distinct from the admin export above, which dumps every room. */
/* A status line under a take-away button, for a wait the button alone does
   not explain (the Japanese font: about 47 s at 400 kbit/s). One
   polite live region per button, made on the first click so it exists
   before its text is set; set once per wait, emptied when it ends. */
function _pdfStatusLine(btn) {
  if (!btn || !btn.parentNode) return { status: function () {} };
  let line = document.getElementById(btn.id + "-status");
  if (!line) {
    line = document.createElement("p");
    line.id = btn.id + "-status";
    line.className = "hint pdf-status";
    line.setAttribute("role", "status");
    btn.insertAdjacentElement("afterend", line);
  }
  return { status: function (text) { line.textContent = text || ""; } };
}

/* Student certificate of attendance (PDF). Lazy-loads pdfmake (~2.2 MB) then
   our generator, only on click. Best-effort: a network failure (e.g. offline)
   surfaces a toast rather than a dead button. */
function downloadCertificatePdf() {
  const btn = el("wrapup-cert-btn");
  if (btn) btn.disabled = true;
  const statusLine = _pdfStatusLine(btn);
  const loader = window.CanamedLoader || {};

  // ID + verification strategy (verifiable by DEFAULT, privacy-preserving):
  //   • The certificate carries a CRYPTO-RANDOM id, persisted per participant at
  //     certIds/<code>/<clientId> (write-once, owner-only, OUTSIDE the sessions/
  //     read-cascade — see certIdPath). A re-download reuses it, and the
  //     facilitator research export reads it from that map, so the cert, the
  //     public registry and the export still agree — now WITHOUT a guessable
  //     join key. (The old id was a deterministic hash of (session|clientId);
  //     every input is readable by any session member from the pool keys, so a
  //     classmate could recompute a peer's id and read their credentials/<id>.)
  //   • Whenever a certificate is generated we publish ONLY a one-way hash of
  //     (name, session) to /credentials/<id> (write-once). The public verify
  //     page confirms a (name, id) match without the name ever being stored or
  //     returned — it only answers "valid" / "no match".
  //   • The QR encodes the verify-page URL (id pre-filled) so a scan opens a
  //     real link, not bare text.
  // detId is the OFFLINE-ONLY fallback: deterministic, so a cert still renders an
  // id when there is no DB/crypto to mint+persist a random one. Nothing is
  // published in that case (the cert is unverifiable regardless, same as any
  // offline generation); detId is NOT published as a credential id anymore.
  const detId = (typeof canamedCertId === "function")
    ? canamedCertId((sessionNum || "") + "|" + (clientId || "")) : "";
  const detVerifyUrl = detId ? _verifyUrl(detId) : "";
  const CID_RE = /^CNM-[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$/;

  // Publish the (name, session) hash under credentials/<certId>. Write-once: a
  // re-download is denied because the entry exists, which is success (already
  // published). Resolves {certId, verifyUrl} either way.
  function _publishCredential(certId) {
    const done = { certId: certId, verifyUrl: _verifyUrl(certId) };
    if (typeof credentialNameHash !== "function") return Promise.resolve(done);
    return credentialNameHash(myName || "", sessionNum || "").then(function (nameHash) {
      const sessionLabel = (typeof CANAMED_CONFIG !== "undefined" && CANAMED_CONFIG &&
        typeof CANAMED_CONFIG.workshopName === "string")
        ? String(CANAMED_CONFIG.workshopName).slice(0, 80) : "";
      const payload = {
        nameHash: nameHash,
        session: (sessionNum || "").slice(0, 40),
        sessionLabel: sessionLabel,
        at: serverNow(),
        // Keep inside the DB rule's ~5-year retention cap (5y minus a margin for
        // clock skew). The previous 10-year value exceeded the cap, so the rule
        // rejected every write — leaving the id absent from the registry.
        retentionUntil: serverNow() + (5 * 365 - 30) * 24 * 60 * 60 * 1000
      };
      return firebase.database().ref("credentials/" + certId).set(payload).then(
        function () { return done; },
        function (err) { console.warn("credential publish skipped", err && err.code); return done; }
      );
    }, function () { return done; });
  }

  function resolveCertId() {
    const fallback = { certId: detId, verifyUrl: detVerifyUrl };
    // No session/client to bind to, no DB, or no crypto to mint a random id →
    // hand back the deterministic offline id so the cert renders; nothing is
    // published (unverifiable, same as any offline generation).
    if (!(sessionNum || "").length || !(clientId || "") ||
        typeof firebase === "undefined" || typeof randomCredentialId !== "function") {
      return Promise.resolve(fallback);
    }
    const idRef = firebase.database().ref(certIdPath(sessionNum, clientId));
    // Reuse an already-minted id (idempotent re-download); else mint a fresh
    // crypto-random one and persist it write-once. A lost write-once race
    // (another tab of the same participant minted first) re-reads theirs.
    return idRef.once("value").then(function (snap) {
      const existing = (snap && snap.exists()) ? String(snap.val() || "") : "";
      if (CID_RE.test(existing)) return _publishCredential(existing);
      let minted;
      try { minted = randomCredentialId(); }
      catch (e) { return fallback; }
      return idRef.set(minted).then(
        function () { return _publishCredential(minted); },
        function () {
          // Denied/raced — re-read; use a valid id if one landed, else give up.
          return idRef.once("value").then(function (s2) {
            const now = (s2 && s2.exists()) ? String(s2.val() || "") : "";
            return CID_RE.test(now) ? _publishCredential(now) : fallback;
          }, function () { return fallback; });
        }
      );
    }, function () {
      // certIds read failed/denied → can't safely mint/persist; fall back to the
      // offline id (nothing published) rather than reuse a guessable id.
      return fallback;
    });
  }

  if (typeof toast === "function") toast("Preparing your certificate…");
  Promise.resolve()
    .then(() => loader.ensurePdfmake ? loader.ensurePdfmake() : Promise.reject(new Error("loader")))
    .then(() => loader.ensureStudentPdf())
    .then(resolveCertId)
    .then(function (id) {
      const data = {
        name: myName || "",
        sessionCode: sessionNum || "",
        sessionLabel: "",
        // The record's `at` is the server's clock, so the PDF's date is taken
        // from it too. Same day as verify.html on a first download only: the
        // record is write-once and keeps the day it was first published.
        // A time, not a string: the builder prints it in English with Latin
        // digits whatever this device's locale (pdfDate in student-pdf.js).
        date: serverNow(),
        partnership: "Université de Caen Normandie × Nagoya University",
        // Competencies omitted on purpose: the builder has its own set, cut to
        // what was played (parts). (A caller may still pass competencies.) No `lang`
        // either: both PDFs are built in English whatever language is selected
        // (student-pdf.js says why).
        parts: _sessionParts(),
        certId: id.certId,
        verifyUrl: id.verifyUrl
      };
      if (window.CanamedPdf && typeof window.CanamedPdf.certificate === "function") {
        return window.CanamedPdf.certificate(data, statusLine);   // resolves once the PDF is handed over
      }
    })
    .catch(() => {
      if (typeof toast === "function") toast("Couldn't prepare the PDF — check your connection and try again.", "", "loss");
    })
    .then(() => { if (btn) btn.disabled = false; });
}

// Verify-page URL for a given credential id. Pegs to the live host (the cert
// is taken offline + scanned anywhere), with a sensible fallback to whatever
// origin served the platform — useful for staging and local dev.
//
// Uses the short "/v?id=" path (a Firebase Hosting rewrite to verify.html, see
// firebase.json) rather than "/verify.html?id=". Dropping the 10-char filename
// from the URL keeps the QR-encoded payload low enough to render as a sparser,
// easier-to-scan QR version (~29x29 instead of 33x33). verify.html still works
// directly, so certificates printed before this change keep verifying.
function _verifyUrl(id) {
  const host = (typeof CANAMED_CONFIG !== "undefined" && CANAMED_CONFIG &&
    typeof CANAMED_CONFIG.verifyOrigin === "string" && CANAMED_CONFIG.verifyOrigin)
    ? CANAMED_CONFIG.verifyOrigin
    : (typeof location !== "undefined" && location.origin) ? location.origin
    : "https://canamed-69785.web.app";
  return host.replace(/\/+$/, "") + "/v?id=" + encodeURIComponent(id);
}

/* Gather the session's reference cards (historical context, guidelines, recap
   tables) from the LIVE DOM into structured booklet sections — single source of
   truth (the same cards students read in-session), so no per-scenario content
   is duplicated in the PDF code. */
/* node.textContent, but with any link that isn't already spelled out in the
   text appended as a bare URL in parentheses — so the booklet's DOI/website
   links survive the DOM→PDF crossing and the PDF builder can make them
   clickable (links in the live cards are <a href> whose visible text is often
   a human label, e.g. "HAS 2019", that would otherwise lose its URL). */
function _textWithLinks(node) {
  let txt = node.textContent.replace(/\s+/g, " ").trim();
  try {
    const anchors = node.querySelectorAll ? node.querySelectorAll("a[href]") : [];
    anchors.forEach(a => {
      const href = (a.getAttribute("href") || "").trim();
      if (!/^https?:\/\//i.test(href)) return;
      const bare = href.replace(/^https?:\/\//i, "").replace(/\/+$/, "");
      if (txt.indexOf(bare) >= 0 || txt.indexOf(href) >= 0) return;  // already shown
      txt += " (" + href + ")";
    });
  } catch (_) { /* best-effort link capture */ }
  return txt;
}
function _bookletBlocks(node, blocks) {
  const tag = node.tagName;
  if (!tag) return;
  if (tag === "P") {
    const t = _textWithLinks(node);
    if (t) blocks.push({ type: "p", text: t });
  } else if (tag === "H4" || tag === "H5") {
    const t = node.textContent.replace(/\s+/g, " ").trim();
    if (t) blocks.push({ type: "sub", text: t });
  } else if (tag === "DL") {
    // a country's answers to the same questions: "question: answer"
    Array.from(node.children).forEach(row => {
      const lines = Array.from(row.querySelectorAll("dd")).map(_textWithLinks).filter(Boolean);
      const dt = row.querySelector("dt");
      if (lines.length) blocks.push({ type: "p", text: (dt ? dt.textContent.trim() + ": " : "") + lines.join(" ") });
    });
  } else if (tag === "UL" || tag === "OL") {
    const items = Array.from(node.querySelectorAll(":scope > li"))
      .map(li => _textWithLinks(li)).filter(Boolean);
    if (items.length) blocks.push({ type: "ul", items: items });
  } else if (tag === "TABLE") {
    const rows = Array.from(node.querySelectorAll("tr")).map(tr =>
      Array.from(tr.querySelectorAll("th,td")).map(c => c.textContent.replace(/\s+/g, " ").trim()));
    if (rows.length) blocks.push({ type: "table", rows: rows, header: !!node.querySelector("thead") });
  } else if (node.children && node.children.length) {
    Array.from(node.children).forEach(c => _bookletBlocks(c, blocks));
  }
}
/* The section a slot runs. An older session names none: it runs the one case
   applyScenario() put in place, the back-pain one unless it chose another. */
function _slotSection(slot) {
  if (slot.sectionId) return (window.CANAMED_SECTIONS || {})[slot.sectionId] || {};
  const id = window.CURRENT_SCENARIO_ID;
  return {
    caseId: id === window.CANAMED_DEFAULT_SCENARIO_ID ? "chronic-pain"
      : id === "respiratory-stewardship" ? "sore-throat" : id,
    roleplay: window.CURRENT_SECTION_ROLEPLAY
  };
}
/* What this session ran, which decides what the two PDFs may say: a work-up, a
   role-play, the breaking-bad-news one (SPIKES), the back-pain case. */
function _sessionParts() {
  const out = { workup: false, talk: false, badNews: false, backPain: false };
  sectionSlots().forEach(slot => {
    const sec = _slotSection(slot);
    if (slot.type !== "roleplay") {
      out.workup = true;
      if (slot.type === "pbl" && sec.caseId === "chronic-pain") out.backPain = true;
      return;
    }
    out.talk = true;
    /* The sore-throat role-play has no block of its own, and is about a request
       for antibiotics. */
    const own = sec.roleplay || {};
    if (sec.caseId !== "sore-throat" && (!own.framework || own.framework === "spikes")) out.badNews = true;
  });
  return out;
}
/* Slot by slot, the reference panels each section showed: its own, or the
   shipped ones for a section that has none. Not the panels now in the page: two
   sections of one type share them, and the last one shown would stand for both.
   The shipped work-up panels are about back pain, so only that case takes them. */
function _collectBookletSections() {
  const PANELS = ["history", "guidelines", "recap"];
  const kept = window._shippedPanels || {};
  const taken = {};
  const out = [];
  sectionSlots().forEach(slot => {
    const talk = slot.type === "roleplay";
    if (!talk && slot.type !== "pbl") return;
    const sec = _slotSection(slot);
    const own = talk ? sec.roleplay && sec.roleplay.panels : sec.content && sec.content.references;
    if (!own && !talk && sec.caseId !== "chronic-pain") return;
    const ref = talk ? "refB" : "refA";
    PANELS.forEach(id => {
      const blocks = [];
      let nodes = [];
      if (own) {
        if (!own[id] || typeof _fillRoleplayPanel !== "function") return;
        const box = document.createElement("div");
        _fillRoleplayPanel(box, own[id]);
        nodes = Array.from(box.children);
      } else {
        const node = document.getElementById(ref + "-panel-" + id);
        if (!node || taken[node.id]) return;
        taken[node.id] = true;
        nodes = (kept[node.id] || Array.from(node.children)).filter(n => n.nodeType === 1);
      }
      nodes.forEach(n => _bookletBlocks(n, blocks));
      const btn = document.getElementById(ref + "-btn-" + id);
      const name = btn ? btn.textContent.replace(/\s+/g, " ").trim() : "";
      if (blocks.length) out.push({ title: _slotLabel(slot.position) + (name ? ": " + name : ""), blocks: blocks });
    });
  });
  return out;
}
/* This team's points, headline (non-micro) achievements, and the cross-room
   comparison — all read from the live roomScore / allRooms, no new schema. */
function _bookletTeamData() {
  const wins = [];
  try {
    const earned = (roomScore && roomScore.auto) || {};
    Object.keys(earned).forEach(ev => {
      const meta = (typeof scoreEventMeta === "function") ? scoreEventMeta(ev) : null;
      if (meta && meta.tier !== "micro" && meta.title) wins.push(meta.title);
    });
  } catch (_) { /* roomScore not ready — booklet still renders without wins */ }
  let cohort = [];
  try {
    const rooms = (typeof roomNames === "function") ? roomNames(roomCount) : [];
    cohort = rooms
      .filter(r => allRooms[r] != null)
      .map(r => ({ label: r, score: (typeof scoreTotal === "function") ? scoreTotal(allRooms[r]) : 0, you: r === myRoom }))
      .sort((a, b) => (b.score || 0) - (a.score || 0));
  } catch (_) { /* leaderboard not ready */ }
  return {
    name: (typeof teamName === "string" && teamName) ? teamName : (myRoom || ""),
    score: (typeof scoreTotal === "function" && roomScore) ? scoreTotal({ score: roomScore }) : 0,
    wins: wins.slice(0, 8),
    cohort: cohort
  };
}
/* Student study-booklet (PDF) — designed multi-page revision aid. Lazy-loads
   pdfmake on click, like the certificate. */
function downloadStudyBookletPdf() {
  const btn = el("wrapup-booklet-btn");
  if (btn) btn.disabled = true;
  const statusLine = _pdfStatusLine(btn);
  const loader = window.CanamedLoader || {};
  const data = {
    name: myName || "",
    sessionCode: sessionNum || "",
    date: serverNow(),   // printed by the builder, in English (pdfDate)
    partnership: "Université de Caen Normandie × Nagoya University",
    parts: _sessionParts(),
    sections: _collectBookletSections(),
    team: _bookletTeamData()
  };
  if (typeof toast === "function") toast("Preparing your study booklet…");
  Promise.resolve()
    .then(() => loader.ensurePdfmake ? loader.ensurePdfmake() : Promise.reject(new Error("loader")))
    .then(() => loader.ensureStudentPdf())
    .then(() => {
      if (window.CanamedPdf && typeof window.CanamedPdf.booklet === "function") {
        return window.CanamedPdf.booklet(data, statusLine);   // resolves once the PDF is handed over
      }
    })
    .catch(() => {
      if (typeof toast === "function") toast("Couldn't prepare the PDF — check your connection and try again.", "", "loss");
    })
    .then(() => { if (btn) btn.disabled = false; });
}

/* ── Slot-scoped presentation for the take-home ───────────────────────────────
 * Every list in the document is grouped by the SLOT the work was done in. Two
 * sections of the same TYPE are supported (two PBL sections is the ordinary
 * case), so grouping by module key would merge two different patients' answers
 * under one "Module A" heading and lose which case each belonged to — the same
 * reason the archive export is keyed by slot.
 *
 * The heading is the stage label the student already read at the top of that
 * stage ("Section 2 — Jaundice"), so the take-home names the section the same
 * way the session did. */
function _slotLabel(slot) {
  try {
    const sl = (typeof sectionSlots === "function" ? sectionSlots() : [])
      .find(s => s && s.position === slot);
    if (sl && typeof stageLabel === "function") {
      const lbl = stageLabel(sl.stage);
      if (lbl) return lbl;
    }
  } catch (_) { /* fall through to the positional label */ }
  return "Section " + slot;
}
/* The slots that actually produced something, in running order. */
function _slotOrder(rows) {
  const seen = [];
  rows.forEach(r => { if (seen.indexOf(r.slot) < 0) seen.push(r.slot); });
  return seen.sort((a, b) => a - b);
}
/* One slot's entries, oldest first — entriesSorted() wants the raw keyed map,
   so rebuild it from the flattened rows rather than re-reading the snapshot. */
function _rowsForSlot(rows, slot) {
  const m = {};
  rows.forEach(r => { if (r.slot === slot) m[r.key] = r.entry; });
  return entriesSorted(m);
}

/* The take-home markdown itself, extracted from the download plumbing so the
   document a student actually receives can be asserted in a test without a
   live room. Reads the same room `data` snapshot the download path reads, and
   the same ambient globals (clientId, myRoom, sessionNum, myName, the score
   helpers) it always did. */
function buildRoomTakeawayMarkdown(data) {
  data = data || {};
  const lang = (typeof _curLang === "function") ? _curLang() : "en";
  /* S6 — a room's work lives PER SLOT (rooms/<room>/sections/<slot> and
     answers/sections/<slot>), never on the module-literal nodes this used to
     address. Reading `data.answers.moduleA` here did not fail: it read
     `undefined`, so "My responses" and "Group answers" both printed their empty
     placeholder while the student's answers sat on screen beside the download
     button. Resolve through roomEntries()/roomSlotBuckets(), the address
     resolver the dashboard, the archive and the GDPR export already share. */
  const _flat = (k) => (typeof roomEntries === "function") ? roomEntries(data, k) : [];
  const ansRows = _flat("answers");
  const votes = data.votes || {};
  const me = (typeof myName === "string" && myName) ? myName : "";
  const decList = []
    .concat((typeof window !== "undefined" && Array.isArray(window.DECISIONS)) ? window.DECISIONS
      : (typeof DECISIONS !== "undefined" && Array.isArray(DECISIONS)) ? DECISIONS : [])
    .concat((typeof DECISIONS_B !== "undefined" && Array.isArray(DECISIONS_B)) ? DECISIONS_B : []);
  const decById = {};
  decList.forEach(d => { if (d && d.id) decById[d.id] = d; });
  const decPrompt = (dec, id) => _mdEsc(dec && dec.prompt ? tc(dec.prompt, lang) : id);

  const lines = [];
  lines.push("# CaNaMED — my session takeaway");
  lines.push("");
  lines.push("- **Session:** " + _mdEsc(sessionNum));
  lines.push("- **Room / team:** " + _mdEsc(myRoom) + (data.teamName ? " — " + _mdEsc(data.teamName) : ""));
  if (me) lines.push("- **Name:** " + _mdEsc(me));
  lines.push("- **Exported:** " + new Date().toLocaleString());
  lines.push("");

  /* S7 — sections 1, 1b and 2 below all read the ambient CASE / SYNTH_ID
     globals, which a session with no PBL section never sets:
     applySectionContent() deliberately skips `c.case` when a section has none
     (blanking CASE would strip the board a PBL slot next door still needs), so
     they keep applyDefaultScenario()'s chronic-pain values. No roleplay stage
     renders a workup, so the screen never showed it — but the TAKE-HOME did,
     handing every roleplay-only student a chronic-pain model synthesis and
     chronic-pain discussion prompts for a case they never opened. */
  if (sessionRunsCaseWork()) {
    // 1. Historical context — the clinical information the team gathered, in
    //    the order it was opened.
    lines.push("## The case — clinical information gathered");
    const revealSeq = _flat("revealed")
      .map(r => ({ id: r.key, by: (r.entry || {}).by || "", at: (r.entry || {}).at || 0 }))
      .sort((a, b) => a.at - b.at);
    if (!revealSeq.length) {
      lines.push("_(nothing was opened)_");
    } else {
      revealSeq.forEach((e, i) => {
        const it = _caseItemById(e.id, lang);
        if (it) lines.push("- **" + (i + 1) + ". " + _mdEsc(it.q) + "** — " + _mdEsc(it.a) +
          (e.by ? "  _(opened by " + _mdEsc(e.by) + ")_" : ""));
      });
    }
    lines.push("");

    // 1b. Clinical synthesis — the model write-up (same for everyone). The
    //     on-screen synthesis card was removed 2026-06-02, so this take-home is
    //     now the only place it lands. SYNTH_ID stays defined in
    //     case-content.js; prefer its labelled aParts, fall back to flat `a`.
    const synItem = (typeof itemById === "function") ? itemById(SYNTH_ID) : null;
    if (synItem && (synItem.a || (Array.isArray(synItem.aParts) && synItem.aParts.length))) {
      lines.push("## Clinical synthesis (model summary)");
      if (Array.isArray(synItem.aParts) && synItem.aParts.length) {
        synItem.aParts.forEach(part => {
          const label = (part && part.label) ? tc(part.label, lang) : "";
          const body = (part && part.body) ? tc(part.body, lang) : "";
          if (label || body) lines.push("- **" + _mdEsc(label) + ":** " + _mdEsc(body));
        });
      } else {
        lines.push(_mdEsc(tc(synItem.a, lang)));
      }
      lines.push("");
    }

    // 2. Discussion guidelines — the prompts that framed the debate.
    const prompts = (typeof CASE !== "undefined" && CASE && Array.isArray(CASE.prompts)) ? CASE.prompts : [];
    if (prompts.length) {
      lines.push("## Discussion guidelines");
      prompts.forEach(p => lines.push("- " + _mdEsc(tc(p, lang))));
      lines.push("");
    }
  }

  // 3. The team's committed decisions (group common responses) + teaching points.
  const decIds = Object.keys(votes);
  if (decIds.length) {
    lines.push("## Your team's decisions");
    lines.push("");
    lines.push("| Decision | Team's choice | Recommended? |");
    lines.push("| --- | --- | --- |");
    decIds.forEach(decId => {
      const dec = decById[decId] || {};
      const v = votes[decId] || {};
      const ci = (v.committed && typeof v.committed.choice === "number") ? v.committed.choice : null;
      const opt = (ci != null && dec.options) ? dec.options[ci] : null;
      lines.push("| " + decPrompt(dec, decId) + " | " + _mdEsc(opt ? tc(opt.text, lang) : "—") +
        " | " + (opt ? (opt.correct ? "yes" : "no") : "—") + " |");
    });
    lines.push("");
    const teaching = [];
    decIds.forEach(decId => {
      const dec = decById[decId] || {};
      const v = votes[decId] || {};
      const ci = (v.committed && typeof v.committed.choice === "number") ? v.committed.choice : null;
      const opt = (ci != null && dec.options) ? dec.options[ci] : null;
      const why = (opt && opt.why) ? tc(opt.why, lang) : (dec.why ? tc(dec.why, lang) : "");
      if (why) teaching.push("- **" + decPrompt(dec, decId) + ":** " + _mdEsc(why));
    });
    if (teaching.length) { lines.push("### Teaching points"); teaching.forEach(t => lines.push(t)); lines.push(""); }
  }

  // 4. The student's OWN responses.
  lines.push("## My responses");
  let mineAny = false;
  /* Grouped by SLOT, not by module key: a session can run two PBL sections, and
     "Module A" would silently merge two different patients' work into one list.
     The stage label is the same "Section N — <case>" heading the student saw. */
  _slotOrder(ansRows).forEach(slot => {
    const mine = _rowsForSlot(ansRows, slot).filter(e => e.cid === clientId);
    if (mine.length) {
      mineAny = true;
      lines.push("### " + _slotLabel(slot) + " — my answers");
      mine.forEach(e => lines.push("- " + _mdEsc(e.text)));
    }
  });
  const myHyps = _flat("hypotheses").map(r => r.entry).filter(h => h && h.cid === clientId);
  if (myHyps.length) {
    mineAny = true;
    lines.push("### My hypotheses");
    myHyps.forEach(h => lines.push("- " + _mdEsc(h.text)));
  }
  const myVotes = [];
  decIds.forEach(decId => {
    const dec = decById[decId] || {};
    const b = ((votes[decId] || {}).ballots || {})[clientId];
    if (b && typeof b.choice === "number" && dec.options) {
      const opt = dec.options[b.choice];
      myVotes.push("- **" + decPrompt(dec, decId) + ":** " + _mdEsc(opt ? tc(opt.text, lang) : "?") +
        (opt && opt.correct ? " (recommended)" : ""));
    }
  });
  if (myVotes.length) { mineAny = true; lines.push("### My votes"); myVotes.forEach(l => lines.push(l)); }
  if (!mineAny) lines.push("_(no individual responses recorded)_");
  lines.push("");

  // 5. The whole group's answers (everyone in the room).
  lines.push("## Group answers (everyone in the room)");
  const _groupSlots = _slotOrder(ansRows);
  if (!_groupSlots.length) {
    lines.push("_(no points recorded)_");
    lines.push("");
  }
  _groupSlots.forEach(slot => {
    lines.push("### " + _slotLabel(slot));
    const entries = _rowsForSlot(ansRows, slot);
    if (!entries.length) lines.push("_(no points recorded)_");
    else entries.forEach(e => lines.push("- **" + _mdEsc(e.by || "?") +
      (e.university ? " / " + _mdEsc(e.university) : "") + ":** " + _mdEsc(e.text)));
    lines.push("");
  });

  // 6. Recap — the team's score, what went well, what to remember.
  lines.push("## Recap");
  try {
    const sc = data.score || (typeof roomScore !== "undefined" ? roomScore : null) || {};
    lines.push("- **Team score:** " + scoreTotal({ score: sc }) + " points");
    const wins = Object.keys(sc.auto || {}).map(scoreEventMeta)
      .filter(m => m && m.tier !== "micro").map(m => m.title);
    if (wins.length) { lines.push("- **What your team did well:**"); wins.forEach(w => lines.push("  - " + _mdEsc(w))); }
    const lessons = Object.keys(sc.penalties || {}).map(penaltyMeta).filter(Boolean);
    if (lessons.length) {
      lines.push("- **Worth remembering for next time:**");
      lessons.forEach(m => lines.push("  - " + _mdEsc(m.title) + (m.why ? " — " + _mdEsc(m.why) : "")));
    }
  } catch (_) { /* recap is best-effort — never block the download */ }
  lines.push("");
  return lines.join("\n");
}

/* Only the children the take-away uses: `rooms/<room>` whole would carry the
   room's tests and survey (tests/participant-reads-narrow.test.js). */
const TAKEAWAY_CHILDREN = ["answers", "sections", "moduleA", "moduleB", "votes", "teamName", "score"];
function readTakeawayRoom(room) {
  return Promise.all(TAKEAWAY_CHILDREN.map(c =>
    db.ref(sPath("rooms/" + room + "/" + c)).once("value").then(snap => [c, snap.val()])))
    .then(pairs => Object.fromEntries(pairs.filter(([, v]) => v != null)));
}

function downloadMyRoomAnswers() {
  if (!db || !myRoom) return;
  readTakeawayRoom(myRoom).then(data => {
    const text = buildRoomTakeawayMarkdown(data);
    const blob = new Blob([text], { type: "text/markdown;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "CaNaMED_" + myRoom + "_my-takeaway.md";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(a.href);
  }).catch(e => { try { console.warn("room export failed", e); } catch (_) {} });
}
