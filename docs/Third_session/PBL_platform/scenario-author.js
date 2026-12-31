/* scenario-author.js — scenario-authoring form logic for CaNaMED.
 *
 * Standalone offline tool: no Firebase, no network, no framework. Pure DOM
 * manipulation against scenario-author.html. CSP-safe (no inline scripts).
 *
 * Architecture:
 *   STATE: a single mutable JS object mirroring the scenario shape:
 *     { meta: {id, name, summary, moduleAName, moduleBName},
 *       history: [{q,a}, ...], exam: [...], labs: [{q,a,key}, ...],
 *       prompts: [{en,fr,ja}, ...],
 *       scoringA: [{id, points, label, any, cohorts}, ...],
 *       scoringB: [...],
 *       penalties: [{id, item, points, title, why}, ...],
 *       decisions: [{id, module, prompt, points, penalty, options:[{text,correct,why}]}, ...],
 *       synthId, synthPrereqs }
 *
 *   RENDER cycle: any user input updates STATE in place, then calls
 *   refreshOutput() which:
 *     - rebuilds the JSON-friendly object via toScenarioJson(),
 *     - serialises it into the live preview textarea.
 *   We DON'T re-render the form on each keystroke — too jarring. We re-render
 *   only when rows are added/removed/loaded, and we update STATE directly from
 *   input event listeners that carry a (rowIndex, fieldPath) reference.
 *
 *   ROUND-TRIP: scenarioJsonToState() parses a pasted snippet (either bare
 *   { id, name, ... } or the full `window.CANAMED_SCENARIOS["id"] = { ... };`
 *   wrapper) into STATE, then renderAll() rebuilds the form.
 */
(function () {
  "use strict";

  /* ------------------------------------------------------------------ */
  /* helpers                                                            */
  /* ------------------------------------------------------------------ */

  // a translatable triplet — every user-facing string in the scenario.
  function emptyTrio() { return { en: "", fr: "", ja: "" }; }
  function trio(en, fr, ja) { return { en: en || "", fr: fr || "", ja: ja || "" }; }

  // Accept legacy plain-string values: case-content.js's tc() does, so we do too.
  function asTrio(v) {
    if (v == null) return emptyTrio();
    if (typeof v === "string") return { en: v, fr: "", ja: "" };
    if (typeof v === "object") {
      return { en: v.en || "", fr: v.fr || "", ja: v.ja || "" };
    }
    return emptyTrio();
  }

  function el(tag, attrs, children) {
    var n = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === "class") n.className = attrs[k];
        else if (k === "text") n.textContent = attrs[k];
        // No `html` key on purpose — never set innerHTML from caller data (it
        // was dead code and a latent XSS sink). Use `text` (2026-05-30 R3).
        else if (k.indexOf("data-") === 0) n.setAttribute(k, attrs[k]);
        else n[k] = attrs[k];
      });
    }
    if (children) children.forEach(function (c) { if (c) n.appendChild(c); });
    return n;
  }

  /* ------------------------------------------------------------------ */
  /* default STATE                                                      */
  /* ------------------------------------------------------------------ */

  function emptyHistoryRow() { return { q: emptyTrio(), a: emptyTrio() }; }
  function emptyLabRow() { return { q: emptyTrio(), a: emptyTrio(), key: false }; }
  function emptyScoringRow() {
    return { id: "", points: 5, label: emptyTrio(), any: "", cohorts: false, unlocks: "" };
  }
  function emptyPenaltyRow() {
    return { id: "", item: "", points: 5, title: emptyTrio(), why: emptyTrio() };
  }
  function emptyOption() {
    return { text: emptyTrio(), correct: false, why: emptyTrio(), branch: null };
  }
  function emptyDecision() {
    return {
      id: "", module: "A", prompt: emptyTrio(), points: 10, penalty: 5,
      unlockWhen: null,
      options: [emptyOption(), emptyOption()]
    };
  }
  /* ── a decision's MODULE SET ───────────────────────────────────────────────
     `module` names ONE module ("A") or SEVERAL (["A","B"]). The array form is
     not decoration: section-registry.js byModule() publishes such a decision
     into BOTH derived sections, so it genuinely runs on two stages — and the
     author's own byModule() copies it into both halves of a split legacy save.
     The form used to read only the first id of the array and write a single
     string back, so loading, tweaking and re-exporting such a scenario dropped
     the decision from the OTHER section without a word — the same class as the
     fields the section split used to destroy (#275, #279).
     Every module value is read through here, so the select, the export and the
     validator cannot disagree on "which sections is this decision in". */
  var MULTI_MODULE_VALUE = "A,B";
  function decisionModuleSet(d) {
    var m = d && d.module;
    if (Array.isArray(m)) return m.slice();
    return (m == null || m === "") ? [] : [m];
  }
  /* Which of the select's three options a stored value displays as. Both ids
     present is the "A + B" pick; anything else falls back to a single id so an
     unexpected value still renders an editable control — validate() is what
     reports it, and the value itself is preserved until the author edits it. */
  function moduleSelectValue(mod) {
    var set = decisionModuleSet({ module: mod });
    if (set.indexOf("A") !== -1 && set.indexOf("B") !== -1) return MULTI_MODULE_VALUE;
    return set.indexOf("B") !== -1 ? "B" : "A";
  }

  function emptyTestOption() { return { text: emptyTrio(), correct: false }; }
  function emptyTestQuestion() {
    return { id: "", q: emptyTrio(), options: [emptyTestOption(), emptyTestOption()], explanation: emptyTrio() };
  }
  // A character's persona/example may be a translatable trio OR a plain English
  // string (both occur in the built-ins). Model as a trio for editing, but
  // remember which form it started in so the round-trip stays lossless.
  function readFreeText(v) {
    if (typeof v === "string") return { t: { en: v, fr: "", ja: "" }, wasString: true };
    return { t: asTrio(v), wasString: false };
  }
  function writeFreeText(t, wasString) {
    // A string-origin field with still-empty fr/ja stays a string; add a
    // translation and it upgrades to a trio.
    if (wasString && !(t.fr || t.ja)) return t.en || "";
    return { en: t.en || "", fr: t.fr || "", ja: t.ja || "" };
  }
  /* ── roleplay vocabulary (S5) ──────────────────────────────────────────────
     Declared here, not beside the roleplay editor below, because defaultState()
     builds an empty roleplay block and `var STATE = defaultState()` runs at load
     — a `var` read before its assignment is undefined, not a ReferenceError, so
     placing these lower turned every page load into a silent TypeError.
     The values mirror section-content.js, which is the authority: ROLEPLAY_CARDS'
     keys, ROLEPLAY_PANEL_IDS, OBSERVATION_FRAMEWORKS' ids, and its two id
     patterns (role/phase ids are DOM + RTDB keys; a framework step id is a
     sessionStorage key). */
  var ROLEPLAY_CARD_KEYS = ["vignette", "roles", "exchange", "decisions", "swap", "replay", "reflect"];
  var ROLEPLAY_PANEL_DEFS = [
    { id: "history",    hint: "Background the team may consult during the scene." },
    { id: "guidelines", hint: "The guideline or protocol the conversation should respect." },
    { id: "recap",      hint: "What happened so far — useful when this section follows another." },
    { id: "useful",     hint: "Sentences to reach for: openings, and what to say in a silence." }
  ];
  var OBSERVATION_FRAMEWORK_IDS = ["spikes", "calgary-cambridge", "pause-explore-explain-realign"];
  var ROLE_ID_RE = /^[a-z][a-z0-9_-]{0,23}$/;
  var FRAMEWORK_STEP_ID_RE = /^[a-z0-9_-]{1,16}$/i;

  function emptyCharacter() {
    return {
      id: "", role: "patient", module: "A", present: "start",
      name: emptyTrio(), blurb: emptyTrio(),
      persona: emptyTrio(), personaWasString: true,
      example: emptyTrio(), exampleWasString: true,
      _extra: {}
    };
  }
  // Branched-format editor state: English-only, FORWARD edges (option.next is a
  // target node id; "" = ends the case). buildBranchedScenario translates these
  // to the runtime's reverse unlockWhen.afterDecision gates.
  /* `why`/`branchExtra`/`extra` are the branched editor's passthrough bag — the
     branched twin of the standard editor's `_extra` (see extraKeys/mergeExtra).
     The editor has no control for them; they exist so a loaded case is not
     destroyed on re-export. */
  function emptyBranchedOption() {
    return { text: "", consequence: "", correct: false, next: "",
      why: "", branchExtra: {}, extra: {} };
  }
  function emptyBranchedNode() {
    return { id: "", stem: "", points: 20, penalty: 15,
      hideWhenLocked: null, unlockWhenExtra: {}, extra: {},
      options: [emptyBranchedOption(), emptyBranchedOption()] };
  }
  /* M5 — the module ids a STANDARD scenario may declare, in the runtime's stage
     order (script.js MODULE_REGISTRY: A→1, B→2, branched→3). "branched" here is
     a COMPOSED module: the scenario references a standalone branched scenario by
     id (`branchedRef`) and the runtime merges its nodes in — the node graph is
     never inlined, so `decisions[].module` stays A|B. */
  var AUTHOR_MODULE_IDS = ["A", "B", "branched"];
  var BRANCHED_MODULE = "branched";
  function emptyModuleSelection() { return { A: false, B: false, branched: false }; }

  function defaultState() {
    return {
      format: "pbl",
      branchedNodes: [emptyBranchedNode()],
      /* Branched passthrough. `branchedShell` is the non-graph half of a LOADED
         branched case (case/scoring/penalties/synthPrereqs/moduleBName) re-emitted
         verbatim — null means "authored here", so buildBranchedScenario supplies
         its own empty stand-ins. `branchedExtra` is every OTHER top-level key the
         branch editor does not model (finalStep, characters, documents, preTest…).
         Kept separate from the standard editor's `_extra` so switching format
         cannot leak a branched case's keys into a PBL export. */
      branchedShell: null,
      branchedExtra: {},
      // A fresh form offers both PBL modules (both name fields are on screen);
      // ticking/unticking is what overrides the name-based inference.
      modules: { A: true, B: true, branched: false },
      branchedRef: "",
      meta: {
        id: "",
        name: emptyTrio(),
        summary: emptyTrio(),
        moduleAName: emptyTrio(),
        moduleBName: emptyTrio()
      },
      roleplay: emptyRoleplay(),
      history: [emptyHistoryRow()],
      exam:    [emptyHistoryRow()],
      labs:    [(function () { var r = emptyLabRow(); r.key = true; return r; })()],
      prompts: [emptyTrio()],
      scoringA: [emptyScoringRow()],
      scoringB: [emptyScoringRow()],
      // Module A LLM-chat consultation scoring (optional; empty by default).
      // moduleA_questions = points earned for good questions; the _penalties
      // variant = deductions for harmful/opioid-seeking prompts. Same row shape
      // as scoringA/B (id/points/label/any/unlocks).
      scoringAQ: [],
      scoringAQP: [],
      penalties: [emptyPenaltyRow()],
      decisions: [emptyDecision()],
      // in-platform knowledge checks (optional; empty by default)
      preTest: [],
      postTest: [],
      // LLM chat characters (optional; the Module A patient persona lives here)
      characters: [],
      synthId: "labs:0",
      synthPrereqs: ""
    };
  }

  var STATE = defaultState();

  /* ------------------------------------------------------------------ */
  /* trio block builder (label + en/fr/ja inputs)                       */
  /* ------------------------------------------------------------------ */

  /* ENGLISH ONLY — the fr/ja cells were removed 2026-08-03.
   *
   * They had been dead input since 2026-06-25, when the platform went
   * English-canonical: script.js `_curLang()` is PINNED to "en" (see its
   * comment quoting the request — "delete all the French and Japanese inside
   * the website; keep only the dictionaries"), and EVERY case-content string
   * renders through `tc(value, _curLang())`. So a facilitator who translated a
   * whole scenario into French was doing work no learner could ever see, while
   * the help text promised the opposite ("partial translations are safe").
   * The only FR/JA left in the product is the hover reading aid, which glosses
   * ENGLISH words from a shipped dictionary — it does not read these fields.
   *
   * The emitted shape is UNCHANGED: values still live under `.en` of an
   * { en, fr, ja } object, because tc()'s fallback chain, the validators and
   * every built-in scenario expect that shape. And an imported scenario KEEPS
   * its fr/ja: `trioObj` is only ever mutated by an input handler, so with no
   * fr/ja inputs rendered those values pass through import → export untouched
   * rather than being silently dropped on a round-trip.
   *
   * Kept as a trio helper (not renamed/inlined) so re-adding a language later
   * is a one-line change to LANGS, not a sweep of ~40 call sites. */
  var TRIO_LANGS = ["en"];

  function buildTrio(label, trioObj, onChange, multiline) {
    var wrap = el("div", { class: "trio-block" });
    wrap.appendChild(el("span", { class: "trio-label", text: label }));
    var grid = el("div", { class: "trio-grid" });
    TRIO_LANGS.forEach(function (lang) {
      var cell = el("div");
      /* The per-cell "EN" tag only ever disambiguated one language from
         another; with a single column it is noise above every field. */
      if (TRIO_LANGS.length > 1) cell.appendChild(el("label", { text: lang.toUpperCase() }));
      var input = multiline
        ? el("textarea", { value: trioObj[lang] || "" })
        : el("input", { type: "text", value: trioObj[lang] || "" });
      /* The visible .trio-label is a <span>, so name the field after it
         (WCAG 1.3.1 / 4.1.2; axe "label", a11y-states.spec.js). */
      input.setAttribute("aria-label", TRIO_LANGS.length > 1 ? label + " (" + lang.toUpperCase() + ")" : label);
      input.addEventListener("input", function () {
        trioObj[lang] = input.value;
        onChange();
      });
      cell.appendChild(input);
      grid.appendChild(cell);
    });
    wrap.appendChild(grid);
    return wrap;
  }

  /* ------------------------------------------------------------------ */
  /* dynamic-row builders                                               */
  /* ------------------------------------------------------------------ */

  function rowShell(title, onRemove) {
    var row = el("div", { class: "dyn-row" });
    var head = el("div", { class: "row-header" });
    head.appendChild(el("span", { class: "row-title", text: title }));
    var rm = el("button", { type: "button", class: "remove-btn", text: "× remove" });
    rm.addEventListener("click", onRemove);
    head.appendChild(rm);
    row.appendChild(head);
    return row;
  }

  function renderHistoryLike(listId, arr, label /* "history" | "exam" */) {
    var container = document.getElementById(listId);
    container.innerHTML = "";
    arr.forEach(function (row, i) {
      var shell = rowShell(label + ":" + i, function () {
        arr.splice(i, 1);
        renderAll();
      });
      shell.appendChild(buildTrio("Question / button label (q)", row.q, refreshOutput));
      shell.appendChild(buildTrio("Answer / revealed text (a)", row.a, refreshOutput, true));
      container.appendChild(shell);
    });
  }

  function renderLabs() {
    var container = document.getElementById("list-labs");
    container.innerHTML = "";
    STATE.labs.forEach(function (row, i) {
      var shell = rowShell("labs:" + i, function () {
        STATE.labs.splice(i, 1);
        renderAll();
      });
      // key checkbox row
      var keyRow = el("div", { class: "row-flex" });
      var cell = el("div", { class: "check-cell" });
      var cb = el("input", { type: "checkbox", id: "lab-key-" + i, checked: !!row.key });
      cb.addEventListener("change", function () {
        if (cb.checked) {
          // only one key allowed
          STATE.labs.forEach(function (r, j) { r.key = (j === i); });
          STATE.synthId = "labs:" + i;
          document.getElementById("synth-id").value = STATE.synthId;
        } else {
          row.key = false;
        }
        renderAll();
      });
      var lbl = el("label", { htmlFor: "lab-key-" + i, text: "key (gates the synthesis)" });
      cell.appendChild(cb); cell.appendChild(lbl);
      keyRow.appendChild(cell);
      shell.appendChild(keyRow);
      shell.appendChild(buildTrio("Question / button label (q)", row.q, refreshOutput));
      shell.appendChild(buildTrio("Answer / revealed text (a)", row.a, refreshOutput, true));
      container.appendChild(shell);
    });
  }

  function renderPrompts() {
    var container = document.getElementById("list-prompts");
    container.innerHTML = "";
    STATE.prompts.forEach(function (p, i) {
      var shell = rowShell("prompts:" + i, function () {
        STATE.prompts.splice(i, 1);
        renderAll();
      });
      shell.appendChild(buildTrio("Discussion prompt", p, refreshOutput, true));
      container.appendChild(shell);
    });
  }

  function renderScoring(listId, arr) {
    var container = document.getElementById(listId);
    container.innerHTML = "";
    arr.forEach(function (row, i) {
      var shell = rowShell((listId === "list-scoringA" ? "moduleA[" : "moduleB[") + i + "]", function () {
        arr.splice(i, 1);
        renderAll();
      });
      var top = el("div", { class: "row-flex" });

      // id
      var idCell = el("div", { class: "field-row" });
      idCell.appendChild(el("label", { class: "field-label", text: "id" }));
      var idIn = el("input", { type: "text", value: row.id });
      idIn.addEventListener("input", function () { row.id = idIn.value; refreshOutput(); });
      idCell.appendChild(idIn);
      top.appendChild(idCell);

      // points
      var ptCell = el("div", { class: "field-row narrow" });
      ptCell.appendChild(el("label", { class: "field-label", text: "points" }));
      var ptIn = el("input", { type: "number", value: row.points });
      ptIn.addEventListener("input", function () {
        row.points = parseInt(ptIn.value, 10) || 0;
        refreshOutput();
      });
      ptCell.appendChild(ptIn);
      top.appendChild(ptCell);

      // cohorts checkbox
      var cohCell = el("div", { class: "check-cell" });
      var cohCb = el("input", { type: "checkbox", id: listId + "-coh-" + i, checked: !!row.cohorts });
      cohCb.addEventListener("change", function () {
        row.cohorts = cohCb.checked;
        refreshOutput();
      });
      cohCell.appendChild(cohCb);
      cohCell.appendChild(el("label", { htmlFor: listId + "-coh-" + i, text: "cohorts (named ≥2 partner universities)" }));
      top.appendChild(cohCell);

      shell.appendChild(top);

      shell.appendChild(buildTrio("Label (what learners see in the points panel)", row.label, refreshOutput));

      // any stems
      var anyRow = el("div", { class: "field-row" });
      anyRow.appendChild(el("label", { class: "field-label", text: "any (English keyword stems, comma-separated)" }));
      var anyIn = el("input", { type: "text", value: row.any || "",
        placeholder: "e.g. activ, exercise, walk, mobil" });
      anyIn.addEventListener("input", function () { row.any = anyIn.value; refreshOutput(); });
      anyRow.appendChild(anyIn);
      anyRow.appendChild(el("p", { class: "field-hint",
        text: "Stems are matched against the team's typed English answer (accent-stripped, " +
              "case-insensitive, word-prefix). Leave blank if this row uses cohorts instead. " +
              "Put a stem in \"double quotes\" to keep a space at its start or end." }));
      shell.appendChild(anyRow);

      // unlocks — optional reveal-id opened when this family is earned
      var unlRow = el("div", { class: "field-row" });
      unlRow.appendChild(el("label", { class: "field-label", text: "unlocks (optional)" }));
      var unlIn = el("input", { type: "text", value: row.unlocks || "",
        placeholder: "e.g. labs:0" });
      unlIn.addEventListener("input", function () { row.unlocks = unlIn.value; refreshOutput(); });
      unlRow.appendChild(unlIn);
      unlRow.appendChild(el("p", { class: "field-hint",
        text: "Optional. When this family is scored, this reveal-id (group:index) is unlocked. Leave blank for none." }));
      shell.appendChild(unlRow);

      container.appendChild(shell);
    });
  }

  function renderPenalties() {
    var container = document.getElementById("list-penalties");
    container.innerHTML = "";
    STATE.penalties.forEach(function (row, i) {
      var shell = rowShell("penalties[" + i + "]", function () {
        STATE.penalties.splice(i, 1);
        renderAll();
      });
      var top = el("div", { class: "row-flex" });

      var idCell = el("div", { class: "field-row" });
      idCell.appendChild(el("label", { class: "field-label", text: "id" }));
      var idIn = el("input", { type: "text", value: row.id });
      idIn.addEventListener("input", function () { row.id = idIn.value; refreshOutput(); });
      idCell.appendChild(idIn);
      top.appendChild(idCell);

      var itemCell = el("div", { class: "field-row" });
      itemCell.appendChild(el("label", { class: "field-label", text: "item (e.g. labs:4)" }));
      var itemIn = el("input", { type: "text", value: row.item, placeholder: "group:index" });
      itemIn.addEventListener("input", function () { row.item = itemIn.value; refreshOutput(); });
      itemCell.appendChild(itemIn);
      top.appendChild(itemCell);

      var ptCell = el("div", { class: "field-row narrow" });
      ptCell.appendChild(el("label", { class: "field-label", text: "points" }));
      var ptIn = el("input", { type: "number", value: row.points });
      ptIn.addEventListener("input", function () {
        row.points = parseInt(ptIn.value, 10) || 0;
        refreshOutput();
      });
      ptCell.appendChild(ptIn);
      top.appendChild(ptCell);

      shell.appendChild(top);
      shell.appendChild(buildTrio("Title (shown to learners as the deduction header)", row.title, refreshOutput));
      shell.appendChild(buildTrio("Why (the teaching explanation)", row.why, refreshOutput, true));
      container.appendChild(shell);
    });
  }

  function renderDecisions() {
    var container = document.getElementById("list-decisions");
    container.innerHTML = "";
    STATE.decisions.forEach(function (dec, i) {
      var shell = rowShell("decisions[" + i + "]", function () {
        STATE.decisions.splice(i, 1);
        renderAll();
      });
      var top = el("div", { class: "row-flex" });

      var idCell = el("div", { class: "field-row" });
      idCell.appendChild(el("label", { class: "field-label", text: "id" }));
      var idIn = el("input", { type: "text", value: dec.id });
      idIn.addEventListener("input", function () { dec.id = idIn.value; refreshOutput(); });
      idCell.appendChild(idIn);
      top.appendChild(idCell);

      var modCell = el("div", { class: "field-row narrow" });
      modCell.appendChild(el("label", { class: "field-label", text: "module" }));
      var sel = el("select", { class: "module-select" });
      /* Three picks, not two: a decision may run in BOTH sections (see
         decisionModuleSet). The option is offered rather than merely preserved
         because a select showing "A" over a stored ["A","B"] would be a form
         that lies about its own value — and an author who loads such a scenario
         must be able to see, keep or deliberately collapse the pair. */
      [["A", "A"], ["B", "B"], [MULTI_MODULE_VALUE, "A + B"]].forEach(function (pair) {
        var opt = el("option", { value: pair[0], text: pair[1] });
        if (moduleSelectValue(dec.module) === pair[0]) opt.selected = true;
        sel.appendChild(opt);
      });
      sel.addEventListener("change", function () {
        dec.module = (sel.value === MULTI_MODULE_VALUE) ? ["A", "B"] : sel.value;
        refreshOutput();
      });
      modCell.appendChild(sel);
      top.appendChild(modCell);

      var ptCell = el("div", { class: "field-row narrow" });
      ptCell.appendChild(el("label", { class: "field-label", text: "points (correct)" }));
      var ptIn = el("input", { type: "number", value: dec.points });
      ptIn.addEventListener("input", function () {
        dec.points = parseInt(ptIn.value, 10) || 0; refreshOutput();
      });
      ptCell.appendChild(ptIn);
      top.appendChild(ptCell);

      var penCell = el("div", { class: "field-row narrow" });
      penCell.appendChild(el("label", { class: "field-label", text: "penalty (wrong)" }));
      var penIn = el("input", { type: "number", value: dec.penalty });
      penIn.addEventListener("input", function () {
        dec.penalty = parseInt(penIn.value, 10) || 0; refreshOutput();
      });
      penCell.appendChild(penIn);
      top.appendChild(penCell);

      shell.appendChild(top);
      shell.appendChild(buildTrio("Prompt (the question put to the team)", dec.prompt, refreshOutput, true));

      // unlockWhen gate (optional) — leave all blank for "always available".
      var uwWrap = el("div", { class: "unlockwhen-row" });
      uwWrap.appendChild(el("p", { class: "field-hint",
        text: "unlockWhen (optional) — gate this decision. Leave blank for always available. " +
              "Counts require at least that many hypotheses / revealed history / revealed exam " +
              "items; afterDecision waits until another decision id is committed." }));
      var uwGrid = el("div", { class: "row-flex" });
      function uwNumCell(key, lbl) {
        var cell = el("div", { class: "field-row narrow" });
        cell.appendChild(el("label", { class: "field-label", text: lbl }));
        var cur = (dec.unlockWhen && typeof dec.unlockWhen[key] === "number") ? dec.unlockWhen[key] : "";
        var inp = el("input", { type: "number", value: cur, min: "0" });
        inp.addEventListener("input", function () {
          if (!dec.unlockWhen) dec.unlockWhen = {};
          var n = parseInt(inp.value, 10);
          if (inp.value !== "" && !isNaN(n) && n > 0) dec.unlockWhen[key] = n;
          else delete dec.unlockWhen[key];
          refreshOutput();
        });
        cell.appendChild(inp);
        return cell;
      }
      uwGrid.appendChild(uwNumCell("hypotheses", "min hypotheses"));
      uwGrid.appendChild(uwNumCell("historyRevealed", "min history"));
      uwGrid.appendChild(uwNumCell("examRevealed", "min exam"));
      uwWrap.appendChild(uwGrid);
      var afCell = el("div", { class: "field-row" });
      afCell.appendChild(el("label", { class: "field-label", text: "afterDecision (decision id)" }));
      var afIn = el("input", { type: "text",
        value: (dec.unlockWhen && dec.unlockWhen.afterDecision) || "",
        placeholder: "e.g. dec_prognosis" });
      afIn.addEventListener("input", function () {
        if (!dec.unlockWhen) dec.unlockWhen = {};
        if (afIn.value.trim()) dec.unlockWhen.afterDecision = afIn.value.trim();
        else delete dec.unlockWhen.afterDecision;
        refreshOutput();
      });
      afCell.appendChild(afIn);
      uwWrap.appendChild(afCell);
      shell.appendChild(uwWrap);

      // options
      var optsWrap = el("div", { class: "decision-options" });
      optsWrap.appendChild(el("p", { class: "field-hint",
        text: "Options — tick the correct one(s). At least 2 options recommended." }));
      var optsList = el("div", { class: "decision-options-list" });
      dec.options.forEach(function (opt, j) {
        var optRow = el("div", { class: "opt-row" });
        var oh = el("div", { class: "row-header" });
        oh.appendChild(el("span", { class: "row-title", text: "option[" + j + "]" }));
        var rm = el("button", { type: "button", class: "remove-btn", text: "× remove" });
        rm.addEventListener("click", function () {
          dec.options.splice(j, 1); renderAll();
        });
        oh.appendChild(rm);
        optRow.appendChild(oh);

        var corrCell = el("div", { class: "check-cell" });
        var corrCb = el("input", { type: "checkbox",
          id: "opt-corr-" + i + "-" + j, checked: !!opt.correct });
        corrCb.addEventListener("change", function () {
          opt.correct = corrCb.checked; refreshOutput();
        });
        corrCell.appendChild(corrCb);
        corrCell.appendChild(el("label", { htmlFor: "opt-corr-" + i + "-" + j,
          text: "correct" }));
        optRow.appendChild(corrCell);

        optRow.appendChild(buildTrio("Option text", opt.text, refreshOutput));
        optRow.appendChild(buildTrio("Why (shown after the vote)", opt.why, refreshOutput, true));
        // branch.reveal — optional "what happens next" narrative. Ensure a
        // mutable trio for editing; an empty one is dropped on export.
        if (!opt.branch || typeof opt.branch !== "object") opt.branch = {};
        if (!opt.branch.reveal || typeof opt.branch.reveal !== "object") opt.branch.reveal = emptyTrio();
        optRow.appendChild(buildTrio("Branch reveal — what happens next (optional)", opt.branch.reveal, refreshOutput, true));
        optsList.appendChild(optRow);
      });
      optsWrap.appendChild(optsList);
      var addOpt = el("button", { type: "button", class: "add-btn",
        text: "+ Add option" });
      addOpt.addEventListener("click", function () {
        dec.options.push(emptyOption()); renderAll();
      });
      optsWrap.appendChild(addOpt);
      shell.appendChild(optsWrap);

      container.appendChild(shell);
    });
  }

  function renderTests(listId, arr) {
    var container = document.getElementById(listId);
    container.innerHTML = "";
    arr.forEach(function (qq, i) {
      var shell = rowShell(listId + "[" + i + "]", function () { arr.splice(i, 1); renderAll(); });

      var idCell = el("div", { class: "field-row" });
      idCell.appendChild(el("label", { class: "field-label", text: "id" }));
      var idIn = el("input", { type: "text", value: qq.id });
      idIn.addEventListener("input", function () { qq.id = idIn.value; refreshOutput(); });
      idCell.appendChild(idIn);
      shell.appendChild(idCell);

      shell.appendChild(buildTrio("Question", qq.q, refreshOutput, true));

      var optsWrap = el("div", { class: "decision-options" });
      optsWrap.appendChild(el("p", { class: "field-hint", text: "Answer options — tick the correct one(s)." }));
      var optsList = el("div", { class: "decision-options-list" });
      qq.options.forEach(function (o, j) {
        var optRow = el("div", { class: "opt-row" });
        var oh = el("div", { class: "row-header" });
        oh.appendChild(el("span", { class: "row-title", text: "option[" + j + "]" }));
        var rm = el("button", { type: "button", class: "remove-btn", text: "× remove" });
        rm.addEventListener("click", function () { qq.options.splice(j, 1); renderAll(); });
        oh.appendChild(rm);
        optRow.appendChild(oh);

        var corrCell = el("div", { class: "check-cell" });
        var corrCb = el("input", { type: "checkbox", id: listId + "-corr-" + i + "-" + j, checked: !!o.correct });
        corrCb.addEventListener("change", function () { o.correct = corrCb.checked; refreshOutput(); });
        corrCell.appendChild(corrCb);
        corrCell.appendChild(el("label", { htmlFor: listId + "-corr-" + i + "-" + j, text: "correct" }));
        optRow.appendChild(corrCell);

        optRow.appendChild(buildTrio("Option text", o.text, refreshOutput));
        optsList.appendChild(optRow);
      });
      optsWrap.appendChild(optsList);
      var addOpt = el("button", { type: "button", class: "add-btn", text: "+ Add option" });
      addOpt.addEventListener("click", function () { qq.options.push(emptyTestOption()); renderAll(); });
      optsWrap.appendChild(addOpt);
      shell.appendChild(optsWrap);

      shell.appendChild(buildTrio("Explanation (shown after answering)", qq.explanation, refreshOutput, true));

      container.appendChild(shell);
    });
  }

  /* ------------------------------------------------------------------ */
  /* ROLEPLAY CONTENT (S5)                                              */
  /* ------------------------------------------------------------------ */
  /* Until now the only authorable roleplay field was its section NAME. The
   * scene, the cast, the observer's framework and the timing all had to come
   * from a pasted skeleton — so "author a roleplay" meant "edit JSON by hand",
   * which is exactly what this tool exists to avoid. The block survived a
   * round-trip only because `_extra` carried it opaquely; it is modeled here, so
   * it also LEAVES the `_extra` known-list (same move as M5's `modules` —
   * leaving it in both would resurrect the old value the moment the author
   * cleared a field, since mergeExtra only skips keys the export already set).
   *
   * The contract is section-content.js's, and every constraint below is ITS
   * constraint, not a new one invented here:
   *   - role + phase ids are DOM data- values and RTDB keys, hence
   *     /^[a-z][a-z0-9_-]{0,23}$/; a malformed or duplicate one is DROPPED at
   *     runtime, silently. validate() surfaces that here instead.
   *   - a custom framework step id is a sessionStorage key for the observer's
   *     private scratchpad, validated a touch more loosely.
   *   - `shows` names CARDS BY KEY, never by selector — a raw selector from a
   *     facilitator can be malformed or reach chrome it has no business
   *     touching. Offered as tick boxes so an unknown key cannot be typed.
   *
   * OMISSION IS MEANINGFUL, and it is the trap in this whole block. Declaring
   * nothing keeps the shipped built-in content; declaring something opts into
   * FULL control. `roleplayPanels()` returns `rp.panels` whenever it is an
   * object — and `{}` is an object — so emitting an empty panels bag would hide
   * all four reference panels AND their toolbar buttons rather than leaving the
   * shipped ones alone. Hence: a panel is emitted only when ticked on AND
   * carrying content, and `panels` itself only when at least one panel does.
   * (`phases: []`, `roles: []` and a blank framework are all safely ignored by
   * the runtime's own length/falsy checks, so only panels needs the guard.) */
  /* The vocabulary constants are declared ABOVE defaultState() — `var STATE =
     defaultState()` runs at load, and a `var` is hoisted as undefined, so
     emptyRoleplay() mapping ROLEPLAY_PANEL_DEFS from down here threw on every
     page load. */

  /* The runtime accepts a string OR an array of paragraphs for `vignette` and
     the panel bodies. One line per paragraph in a textarea is the least
     surprising editor for that, and it round-trips both shapes. */
  function linesToText(v) {
    if (Array.isArray(v)) return v.map(function (x) { return String(x == null ? "" : x); }).join("\n");
    return v == null ? "" : String(v);
  }
  function textToLines(s) {
    return String(s == null ? "" : s).split("\n")
      .map(function (x) { return x.trim(); })
      .filter(function (x) { return !!x; });
  }

  function emptyRoleplayRole()  { return { id: "", name: "", brief: "", _extra: {} }; }
  function emptyRoleplayPhase() { return { id: "", label: "", minutes: "", shows: [], expanded: false, _extra: {} }; }
  function emptyFrameworkStep() { return { id: "", label: "" }; }
  function emptyRoleplay() {
    return {
      title: "", vignette: "", roles: [],
      framework: "spikes",
      custom: { label: "", steps: [] },
      phases: [],
      panels: ROLEPLAY_PANEL_DEFS.map(function (d) {
        return { id: d.id, on: false, label: "", paragraphs: "", bullets: "" };
      }),
      _extra: {}
    };
  }

  function roleplayToState(rp) {
    var out = emptyRoleplay();
    if (!rp || typeof rp !== "object") return out;
    out.title = rp.title || "";
    out.vignette = linesToText(rp.vignette);
    out.roles = (Array.isArray(rp.roles) ? rp.roles : []).map(function (r) {
      r = r || {};
      return { id: r.id || "", name: r.name || "", brief: r.brief || "",
               _extra: extraKeys(r, ["id", "name", "brief"]) };
    });
    var f = rp.framework;
    if (typeof f === "string" && OBSERVATION_FRAMEWORK_IDS.indexOf(f) > -1) {
      out.framework = f;
    } else if (f && typeof f === "object") {
      out.framework = "custom";
      out.custom.label = f.label || "";
      out.custom.steps = (Array.isArray(f.steps) ? f.steps : []).map(function (st) {
        st = st || {};
        return { id: st.id || "", label: st.label || "" };
      });
    }
    out.phases = (Array.isArray(rp.phases) ? rp.phases : []).map(function (ph) {
      ph = ph || {};
      return {
        id: ph.id || "", label: ph.label || "",
        minutes: (typeof ph.minutes === "number" && ph.minutes > 0) ? String(ph.minutes) : "",
        shows: (Array.isArray(ph.shows) ? ph.shows : []).filter(function (k) {
          return ROLEPLAY_CARD_KEYS.indexOf(k) > -1;
        }),
        expanded: !!ph.expanded,
        _extra: extraKeys(ph, ["id", "label", "minutes", "shows", "expanded"])
      };
    });
    if (rp.panels && typeof rp.panels === "object") {
      out.panels.forEach(function (p) {
        var spec = rp.panels[p.id];
        if (!spec || typeof spec !== "object") return;
        p.on = true;
        p.label = spec.label || "";
        p.paragraphs = linesToText(spec.paragraphs);
        p.bullets = linesToText(spec.bullets);
      });
    }
    out._extra = extraKeys(rp, ["title", "vignette", "roles", "framework", "phases", "panels"]);
    return out;
  }

  /* Returns null when nothing is authored, so a PBL scenario never grows an
     empty `roleplay` key it did not have. */
  function roleplayToJson() {
    var rp = STATE.roleplay || emptyRoleplay();
    var out = {};
    if (String(rp.title).trim()) out.title = String(rp.title).trim();
    var vig = textToLines(rp.vignette);
    if (vig.length) out.vignette = vig;

    var roles = rp.roles.filter(function (r) { return String(r.id).trim(); })
      .map(function (r) {
        var o = { id: String(r.id).trim() };
        if (String(r.name).trim()) o.name = String(r.name).trim();
        if (String(r.brief).trim()) o.brief = String(r.brief).trim();
        return mergeExtra(o, r._extra);
      });
    if (roles.length) out.roles = roles;

    var phases = rp.phases.filter(function (ph) { return String(ph.id).trim(); })
      .map(function (ph) {
        var o = { id: String(ph.id).trim(),
                  label: String(ph.label || "").trim() || String(ph.id).trim() };
        var mins = parseInt(ph.minutes, 10);
        if (mins > 0) o.minutes = mins;
        o.shows = (ph.shows || []).slice();
        if (ph.expanded) o.expanded = true;
        return mergeExtra(o, ph._extra);
      });
    if (phases.length) out.phases = phases;

    var panels = {};
    var anyPanel = false;
    rp.panels.forEach(function (p) {
      if (!p.on) return;
      var spec = {};
      if (String(p.label).trim()) spec.label = String(p.label).trim();
      var paras = textToLines(p.paragraphs);
      if (paras.length) spec.paragraphs = paras;
      var bl = textToLines(p.bullets);
      if (bl.length) spec.bullets = bl;
      /* A ticked-but-empty panel would render as an empty region behind a
         toolbar button — worse than an absent one. */
      if (!Object.keys(spec).length) return;
      panels[p.id] = spec;
      anyPanel = true;
    });
    if (anyPanel) out.panels = panels;

    /* The framework is emitted LAST, and conditionally, because it is the one
       field with a non-empty default. Writing `framework: "spikes"` from an
       untouched block would make every PBL scenario sprout a `roleplay` key it
       never had — which is how the first cut of this failed. So the default is
       emitted only alongside other authored content (where it is a deliberate,
       readable statement of the checklist); a NON-default choice is authored
       content in its own right and always emitted. */
    if (rp.framework === "custom") {
      var steps = rp.custom.steps.filter(function (st) { return String(st.id).trim(); })
        .map(function (st) {
          return { id: String(st.id).trim(),
                   label: String(st.label || "").trim() || String(st.id).trim() };
        });
      /* A custom framework with no usable step is ignored by the runtime rather
         than emptying the checklist — so don't write one at all. */
      if (steps.length) {
        out.framework = { label: String(rp.custom.label || "").trim() || "Observation", steps: steps };
      }
    } else if (rp.framework && (rp.framework !== "spikes" || Object.keys(out).length)) {
      out.framework = rp.framework;
    }
    /* …then put it back in its canonical place. Deciding emission last but
       emitting last too would move `framework` after `panels`, so every
       re-export of an unchanged scenario would produce a reordered diff. */
    if ("framework" in out) {
      var ordered = {};
      ["title", "vignette", "roles", "framework", "phases", "panels"].forEach(function (k) {
        if (Object.prototype.hasOwnProperty.call(out, k)) ordered[k] = out[k];
      });
      out = ordered;
    }

    out = mergeExtra(out, rp._extra);
    return Object.keys(out).length ? out : null;
  }

  function renderRoleplay() {
    var rp = STATE.roleplay || (STATE.roleplay = emptyRoleplay());

    function textField(parent, label, get, set, hint, multiline) {
      var cell = el("div", { class: "field-row" });
      cell.appendChild(el("label", { class: "field-label", text: label }));
      var inp = multiline ? el("textarea", { value: get() }) : el("input", { type: "text", value: get() });
      inp.addEventListener("input", function () { set(inp.value); refreshOutput(); });
      cell.appendChild(inp);
      if (hint) cell.appendChild(el("p", { class: "field-hint", text: hint }));
      parent.appendChild(cell);
      return inp;
    }
    function idCell(parent, label, obj, key, placeholder, numeric) {
      var cell = el("div", { class: "field-row" });
      cell.appendChild(el("label", { class: "field-label", text: label }));
      var inp = el("input", { type: numeric ? "number" : "text",
                              value: obj[key] || "", placeholder: placeholder || "" });
      inp.addEventListener("input", function () { obj[key] = inp.value; refreshOutput(); });
      cell.appendChild(inp);
      parent.appendChild(cell);
    }

    /* ---- the scene ---- */
    var scene = document.getElementById("rp-scene");
    if (scene) {
      scene.innerHTML = "";
      textField(scene, "Title (shown on the roleplay stage)",
        function () { return rp.title; }, function (v) { rp.title = v; },
        "Leave blank to keep the section name.");
      textField(scene, "Vignette — the situation, read once together",
        function () { return rp.vignette; }, function (v) { rp.vignette = v; },
        "One paragraph per line.", true);
    }

    /* ---- cast ---- */
    var cast = document.getElementById("list-rp-roles");
    if (cast) {
      cast.innerHTML = "";
      rp.roles.forEach(function (r, i) {
        var shell = rowShell("role[" + i + "]", function () { rp.roles.splice(i, 1); renderAll(); });
        var top = el("div", { class: "row-flex" });
        idCell(top, "id", r, "id", "e.g. physician");
        idCell(top, "name", r, "name", "Shown to the team");
        shell.appendChild(top);
        textField(shell, "Private brief (only this role sees it)",
          function () { return r.brief; }, function (v) { r.brief = v; }, "", true);
        cast.appendChild(shell);
      });
    }

    /* ---- observation framework ---- */
    var fwWrap = document.getElementById("rp-framework");
    if (fwWrap) {
      fwWrap.innerHTML = "";
      var row = el("div", { class: "field-row" });
      row.appendChild(el("label", { class: "field-label", text: "Observer's checklist" }));
      var sel = el("select", { id: "rp-framework-select" });
      var LABELS = {
        spikes: "SPIKES (breaking bad news)",
        "calgary-cambridge": "Calgary–Cambridge (general consultation)",
        "pause-explore-explain-realign": "Pause / Explore / Explain / Realign (a difficult request)",
        custom: "Custom — write your own steps"
      };
      OBSERVATION_FRAMEWORK_IDS.concat(["custom"]).forEach(function (id) {
        var o = el("option", { value: id });
        o.textContent = LABELS[id];
        sel.appendChild(o);
      });
      sel.value = rp.framework || "spikes";
      sel.addEventListener("change", function () { rp.framework = sel.value; renderAll(); });
      row.appendChild(sel);
      fwWrap.appendChild(row);

      if (rp.framework === "custom") {
        var customBox = el("div", { class: "dyn-list", id: "list-rp-steps" });
        textField(customBox, "Checklist heading",
          function () { return rp.custom.label; }, function (v) { rp.custom.label = v; },
          "Defaults to “Observation”.");
        rp.custom.steps.forEach(function (st, i) {
          var shell = rowShell("step[" + i + "]", function () { rp.custom.steps.splice(i, 1); renderAll(); });
          var top = el("div", { class: "row-flex" });
          idCell(top, "id", st, "id", "e.g. cc1");
          idCell(top, "label", st, "label", "What the observer looks for");
          shell.appendChild(top);
          customBox.appendChild(shell);
        });
        var addStep = el("button", { type: "button", class: "add-btn", text: "+ Add step" });
        addStep.addEventListener("click", function () { rp.custom.steps.push(emptyFrameworkStep()); renderAll(); });
        customBox.appendChild(addStep);
        fwWrap.appendChild(customBox);
      }
    }

    /* ---- phases ---- */
    var phases = document.getElementById("list-rp-phases");
    if (phases) {
      phases.innerHTML = "";
      rp.phases.forEach(function (ph, i) {
        var shell = rowShell("phase[" + i + "]", function () { rp.phases.splice(i, 1); renderAll(); });
        var top = el("div", { class: "row-flex" });
        idCell(top, "id", ph, "id", "e.g. play");
        idCell(top, "label", ph, "label", "Shown on the stepper");
        idCell(top, "minutes", ph, "minutes", "e.g. 12", true);
        shell.appendChild(top);

        var showsWrap = el("div", { class: "field-row" });
        showsWrap.appendChild(el("label", { class: "field-label", text: "Cards this phase shows" }));
        var chips = el("div", { class: "check-row" });
        ROLEPLAY_CARD_KEYS.forEach(function (key) {
          var lab = el("label", { class: "check-cell" });
          var cb = el("input", { type: "checkbox" });
          cb.checked = ph.shows.indexOf(key) > -1;
          cb.addEventListener("change", function () {
            var at = ph.shows.indexOf(key);
            if (cb.checked && at === -1) ph.shows.push(key);
            if (!cb.checked && at > -1) ph.shows.splice(at, 1);
            refreshOutput();
          });
          lab.appendChild(cb);
          lab.appendChild(el("span", { text: key }));
          chips.appendChild(lab);
        });
        showsWrap.appendChild(chips);
        shell.appendChild(showsWrap);

        var expLab = el("label", { class: "check-cell" });
        var exp = el("input", { type: "checkbox" });
        exp.checked = !!ph.expanded;
        exp.addEventListener("change", function () { ph.expanded = exp.checked; refreshOutput(); });
        expLab.appendChild(exp);
        expLab.appendChild(el("span", { text: "start with its cards expanded" }));
        shell.appendChild(expLab);
        phases.appendChild(shell);
      });
    }

    /* ---- reference panels ---- */
    var panelBox = document.getElementById("list-rp-panels");
    if (panelBox) {
      panelBox.innerHTML = "";
      rp.panels.forEach(function (p) {
        var def = ROLEPLAY_PANEL_DEFS.filter(function (d) { return d.id === p.id; })[0] || {};
        var shell = el("div", { class: "dyn-row" });
        var head = el("div", { class: "row-header" });
        var onLab = el("label", { class: "check-cell" });
        var cb = el("input", { type: "checkbox" });
        cb.checked = !!p.on;
        cb.addEventListener("change", function () { p.on = cb.checked; renderAll(); });
        onLab.appendChild(cb);
        onLab.appendChild(el("span", { class: "row-title", text: p.id }));
        head.appendChild(onLab);
        shell.appendChild(head);
        shell.appendChild(el("p", { class: "field-hint", text: def.hint || "" }));
        if (p.on) {
          textField(shell, "Heading", function () { return p.label; }, function (v) { p.label = v; });
          textField(shell, "Paragraphs", function () { return p.paragraphs; },
            function (v) { p.paragraphs = v; }, "One per line.", true);
          textField(shell, "Bullets", function () { return p.bullets; },
            function (v) { p.bullets = v; }, "One per line.", true);
        }
        panelBox.appendChild(shell);
      });
    }
  }

  function renderCharacters(listId, arr) {
    var container = document.getElementById(listId);
    container.innerHTML = "";
    arr.forEach(function (ch, i) {
      var shell = rowShell(listId + "[" + i + "]", function () { arr.splice(i, 1); renderAll(); });
      var top = el("div", { class: "row-flex" });
      function txtCell(lbl, key, ph) {
        var cell = el("div", { class: "field-row" });
        cell.appendChild(el("label", { class: "field-label", text: lbl }));
        var inp = el("input", { type: "text", value: ch[key] || "", placeholder: ph || "" });
        inp.addEventListener("input", function () { ch[key] = inp.value; refreshOutput(); });
        cell.appendChild(inp);
        return cell;
      }
      top.appendChild(txtCell("id", "id", "e.g. patient"));
      top.appendChild(txtCell("role", "role", "patient / relative / colleague"));
      top.appendChild(txtCell("module", "module", defaultCharacterModules().join(", ")));
      top.appendChild(txtCell("present", "present", "e.g. start"));
      shell.appendChild(top);
      /* `module` decides which section this character reaches, and a value that
         matches none drops them without a word (the chat then invents a generic
         patient). Say what the vocabulary is, and what an empty box means. */
      shell.appendChild(el("p", { class: "field-hint",
        text: "module = which section this character appears in: A (PBL workup), " +
              "B (roleplay), or a comma list such as “A, B”. Leave it empty and it " +
              "follows this scenario's own module (" +
              defaultCharacterModules().join(", ") + "). Anything else matches no " +
              "section — Validate will tell you rather than let the character vanish." }));
      shell.appendChild(buildTrio("Name (shown in the chat header)", ch.name, refreshOutput));
      shell.appendChild(buildTrio("Blurb (one-line description)", ch.blurb, refreshOutput));
      shell.appendChild(el("p", { class: "field-hint",
        text: "Persona = this character's system prompt for the Module A chat — who they are, why " +
              "they're here, how they behave — written in the second person (“You are …”). The " +
              "server prepends an un-overridable safety guard, so keep this to in-character content." }));
      shell.appendChild(buildTrio("Persona (LLM system prompt)", ch.persona, refreshOutput, true));
      shell.appendChild(buildTrio("Example exchange (optional few-shot; sets the tone)", ch.example, refreshOutput, true));
      container.appendChild(shell);
    });
  }

  /* ------------------------------------------------------------------ */
  /* branched-format editor (English-only node graph)                   */
  /* ------------------------------------------------------------------ */

  function isBranched() { return (STATE.format || "pbl") === "branched"; }

  // small single-input field (English) — label + input/textarea, live onInput.
  function enField(label, value, multiline, onInput) {
    var wrap = el("div", { class: "field-row" });
    wrap.appendChild(el("label", { class: "field-label", text: label }));
    var inp = multiline
      ? el("textarea", { value: value || "" })
      : el("input", { type: "text", value: value || "" });
    inp.addEventListener("input", function () { onInput(inp.value); });
    wrap.appendChild(inp);
    return wrap;
  }
  function numField(label, value, onInput) {
    var cell = el("div", { class: "field-row narrow" });
    cell.appendChild(el("label", { class: "field-label", text: label }));
    var inp = el("input", { type: "number", value: value });
    inp.addEventListener("input", function () { onInput(parseInt(inp.value, 10) || 0); });
    cell.appendChild(inp);
    return cell;
  }

  function renderBranchedNodes() {
    var container = document.getElementById("list-branched");
    if (!container) return;
    container.innerHTML = "";
    var nodes = STATE.branchedNodes;
    nodes.forEach(function (node, i) {
      var shell = rowShell("node[" + i + "]" + (node.id ? " — " + node.id : ""),
        function () { nodes.splice(i, 1); renderAll(); });

      var top = el("div", { class: "row-flex" });
      var idCell = el("div", { class: "field-row" });
      idCell.appendChild(el("label", { class: "field-label", text: "node id" }));
      var idIn = el("input", { type: "text", value: node.id });
      idIn.addEventListener("input", function () { node.id = idIn.value; refreshOutput(); });
      // Re-render on blur so the "Then →" target dropdowns pick up a node id
      // the moment it is named (input alone would not refresh the other rows).
      idIn.addEventListener("change", function () { renderAll(); });
      idCell.appendChild(idIn);
      top.appendChild(idCell);
      top.appendChild(numField("points (best)", node.points, function (v) { node.points = v; refreshOutput(); }));
      top.appendChild(numField("penalty (other)", node.penalty, function (v) { node.penalty = v; refreshOutput(); }));
      shell.appendChild(top);

      shell.appendChild(enField("The situation / question (English)", node.stem, true,
        function (v) { node.stem = v; refreshOutput(); }));

      var optsWrap = el("div", { class: "decision-options" });
      node.options.forEach(function (opt, j) {
        var optRow = el("div", { class: "opt-row bn-opt" });
        var oh = el("div", { class: "row-header" });
        oh.appendChild(el("span", { class: "row-title", text: "choice[" + j + "]" }));
        var rm = el("button", { type: "button", class: "remove-btn", text: "× remove" });
        rm.addEventListener("click", function () { node.options.splice(j, 1); renderAll(); });
        oh.appendChild(rm);
        optRow.appendChild(oh);

        var cc = el("div", { class: "check-cell" });
        var cb = el("input", { type: "checkbox", id: "bn-corr-" + i + "-" + j, checked: !!opt.correct });
        cb.addEventListener("change", function () { opt.correct = cb.checked; refreshOutput(); });
        cc.appendChild(cb);
        cc.appendChild(el("label", { htmlFor: "bn-corr-" + i + "-" + j,
          text: "best choice (scores the points)" }));
        optRow.appendChild(cc);

        optRow.appendChild(enField("Choice text (English)", opt.text, false,
          function (v) { opt.text = v; refreshOutput(); }));
        optRow.appendChild(enField("What happens next — consequence (English)", opt.consequence, true,
          function (v) { opt.consequence = v; refreshOutput(); }));

        var thenWrap = el("div", { class: "bn-then" });
        thenWrap.appendChild(el("label", { class: "field-label", text: "Then →" }));
        var sel = el("select");
        sel.appendChild(el("option", { value: "", text: "— ends the case —" }));
        var matched = false;
        nodes.forEach(function (other, oi) {
          if (oi === i || !other.id) return;
          var o = el("option", { value: other.id, text: other.id });
          if (opt.next === other.id) { o.selected = true; matched = true; }
          sel.appendChild(o);
        });
        // A target that no longer resolves (renamed/removed) stays selectable so
        // the author sees the break (the validator also flags it).
        if (opt.next && !matched) {
          var dang = el("option", { value: opt.next, text: opt.next + " (missing!)" });
          dang.selected = true;
          sel.appendChild(dang);
        }
        sel.addEventListener("change", function () { opt.next = sel.value; refreshOutput(); });
        thenWrap.appendChild(sel);
        optRow.appendChild(thenWrap);

        optsWrap.appendChild(optRow);
      });
      var addOpt = el("button", { type: "button", class: "add-btn", text: "+ Add choice" });
      addOpt.addEventListener("click", function () { node.options.push(emptyBranchedOption()); renderAll(); });
      optsWrap.appendChild(addOpt);
      shell.appendChild(optsWrap);

      container.appendChild(shell);
    });
  }

  // meta → buildBranchedScenario input (English strings, not trios).
  function branchedMeta() {
    var m = STATE.meta;
    return {
      id: m.id,
      name: (m.name && m.name.en) || "",
      summary: (m.summary && m.summary.en) || "",
      title: (m.moduleAName && m.moduleAName.en) || (m.name && m.name.en) || "",
      // Round-trip fidelity for everything the branch editor does not model.
      shell: STATE.branchedShell || null,
      extra: STATE.branchedExtra || null
    };
  }
  function buildBranched() {
    if (!window.CanamedBranchedAuthor || !window.CanamedBranchedAuthor.buildBranchedScenario) {
      return { scenario: { id: STATE.meta.id, format: "branched", decisions: [] }, warnings: [] };
    }
    return window.CanamedBranchedAuthor.buildBranchedScenario(branchedMeta(), STATE.branchedNodes);
  }
  function toBranchedJson() { return buildBranched().scenario; }

  // Live validation panel under the branch editor (errors + warnings).
  function refreshBranchedValidation() {
    var box = document.getElementById("branched-validation");
    if (!box) return;
    var built = buildBranched();
    var msgs = [];
    var m = STATE.meta;
    if (!m.id) msgs.push("✗ Scenario id is required.");
    else if (!/^[a-z0-9][a-z0-9-]*$/.test(m.id)) msgs.push("✗ Scenario id must be lowercase kebab-case.");
    if (!(m.name && m.name.en)) msgs.push("✗ Scenario name (English) is required.");
    if (window.CanamedBranched && window.CanamedBranched.validateBranchedGraph) {
      var r = window.CanamedBranched.validateBranchedGraph(built.scenario);
      r.errors.forEach(function (e) { msgs.push("✗ " + e); });
      r.warnings.forEach(function (w) { msgs.push("⚠ " + w); });
    }
    built.warnings.forEach(function (w) { msgs.push("⚠ " + w); });
    var hasErr = msgs.some(function (s) { return s.charAt(0) === "✗"; });
    box.className = "validation-output" + (hasErr ? " error" : " success");
    box.textContent = msgs.length ? msgs.join("\n") : "✓ Valid branch tree — ready to copy.";
  }

  /* Reverse buildBranchedScenario (afterDecision gates → forward next) so a
     branched scenario round-trips back into the editor via Load JSON.

     EVERYTHING the node/option/scenario model does not name is captured into a
     passthrough bag here and re-emitted by buildBranchedScenario. Without it,
     loading the shipped ward-escalation case and re-exporting it DESTROYED 41%
     of the file — all five evidence `documents` panels, all sixteen option
     `why` rationales and one whole gate — with validate() reporting nothing,
     because "this node has no documents" is a legitimate state. */
  var BRANCHED_SHELL_KEYS = ["moduleBName", "case", "scoring", "penalties", "synthPrereqs"];
  var BRANCHED_TOP_KEYS = ["id", "format", "name", "summary", "moduleAName", "decisions"]
    .concat(BRANCHED_SHELL_KEYS);
  function branchedJsonToState(json) {
    var st = defaultState();
    st.format = "branched";
    st.meta.id = json.id || "";
    st.meta.name = asTrio(json.name);
    st.meta.summary = asTrio(json.summary);
    st.meta.moduleAName = asTrio(json.moduleAName);
    st.meta.moduleBName = asTrio(json.moduleBName);
    /* The non-graph shell, captured verbatim INCLUDING which keys were absent —
       a case with no `moduleBName` must not grow one, and one with a real
       workup must not have it replaced by an empty stand-in. */
    st.branchedShell = {};
    BRANCHED_SHELL_KEYS.forEach(function (k) {
      if (Object.prototype.hasOwnProperty.call(json, k)) st.branchedShell[k] = json[k];
    });
    st.branchedExtra = extraKeys(json, BRANCHED_TOP_KEYS);
    var decisions = Array.isArray(json.decisions) ? json.decisions : [];
    st.branchedNodes = decisions.map(function (d) {
      var w = d.unlockWhen;
      return {
        id: d.id || "",
        stem: (d.prompt && d.prompt.en) || "",
        points: typeof d.points === "number" ? d.points : 20,
        penalty: typeof d.penalty === "number" ? d.penalty : 15,
        // Modeled so a case that deliberately keeps a gated node VISIBLE while
        // locked is not silently flipped back to hidden on export.
        hideWhenLocked: (typeof d.hideWhenLocked === "boolean") ? d.hideWhenLocked : null,
        /* The stage the node renders in. The branched editor only ever AUTHORS
           module "A" — a branched case is a single-stage decision flow, which
           is why branched-seed.js puts every node in stage 1's decision column
           — but "A" is not an invariant of the DATA: script.js's
           composeBranchedModule() stamps `module:"branched"` on the nodes it
           merges into a mixed session, and branched-render.js keys two
           behaviours off exactly that value (`branchedDecisions()` filters the
           graph by it, and `branchedAnswerBucket()` routes deliverables to
           answers/moduleBranched instead of answers/moduleA). Hardcoding "A" on
           export therefore silently re-routed a composed case's answers. So the
           value is MODELLED and preserved; "A" is only the default for a node
           that arrives without one. */
        module: (typeof d.module === "string" && d.module) ? d.module : "A",
        // Gate conditions with no arrow in this editor (hypotheses, …).
        unlockWhenExtra: extraKeys(w, ["afterDecision"]),
        extra: extraKeys(d, ["id", "module", "points", "penalty", "prompt",
          "options", "unlockWhen", "hideWhenLocked"]),
        options: (Array.isArray(d.options) ? d.options : []).map(function (o) {
          o = o || {};
          return {
            text: (o.text && o.text.en) || "",
            consequence: (o.branch && o.branch.reveal && o.branch.reveal.en) || "",
            correct: !!o.correct,
            next: "",
            // Emitted by buildBranchedScenario since day one but never READ
            // back, so every rationale died on the first round-trip.
            why: (o.why && o.why.en) || "",
            branchExtra: extraKeys(o.branch, ["reveal"]),
            extra: extraKeys(o, ["text", "correct", "why", "branch"])
          };
        })
      };
    });
    var byId = {};
    st.branchedNodes.forEach(function (n) { byId[n.id] = n; });
    function edgesFor(d) {
      var w = d.unlockWhen && d.unlockWhen.afterDecision;
      if (!w) return null;
      if (typeof w === "string") return { parent: w, opts: null };
      if (w && w.id) {
        if (w.option == null) return { parent: w.id, opts: null };
        return { parent: w.id, opts: Array.isArray(w.option) ? w.option : [w.option] };
      }
      return null;
    }
    /* ── gates → forward edges, ALL-OR-NOTHING ────────────────────────────────
       An option carries exactly ONE forward edge, but the gate model it reverses
       is strictly richer: branched-validate.js's childrenOf() returns EVERY node
       whose afterDecision matches a parent+option, so two nodes may legally open
       on the same choice. The forward model simply cannot hold that, and neither
       can it hold a gate whose parent id does not resolve or whose option index
       is out of range.

       Every one of those used to be dropped in silence, and the result was worse
       than a lost field: a graph validateBranchedGraph() ACCEPTS went in and one
       it REJECTS came out ("Multiple entry nodes"), so the editor broke the case
       and the panel then blamed the author for it.

       So a gate is drawn only when it can be drawn IN FULL — every option it
       names exists and is still free. Anything else is kept verbatim in
       `unlockWhenExtra`, which buildBranchedScenario re-emits unchanged. Partial
       drawing is deliberately NOT an option: claiming a subset would make
       gateFor() derive a NARROWER gate than the author wrote (an "any option"
       gate whose parent is half-claimed would come back as `option:[1,2]`,
       quietly dropping choice 0) — a silent semantic change, which is the exact
       class of defect this whole path is being fixed for.

       Indexed gates run FIRST so a precise { id, option } gate owns its slot
       before an "any option of X" gate is considered. */
    function keepGate(d) {
      var n = byId[d.id];
      if (n && d.unlockWhen) n.unlockWhenExtra.afterDecision = d.unlockWhen.afterDecision;
    }
    decisions.forEach(function (d) {
      var e = edgesFor(d);
      if (!e || !e.opts) return;
      var p = byId[e.parent];
      var canDraw = !!p && e.opts.length > 0 && e.opts.every(function (k) {
        return p.options[k] && !p.options[k].next;
      });
      if (canDraw) e.opts.forEach(function (k) { p.options[k].next = d.id; });
      else keepGate(d);
    });
    decisions.forEach(function (d) {
      var e = edgesFor(d);
      if (!e || e.opts) return;
      var p = byId[e.parent];
      // "Any option" means EVERY option, so a parent with even one option
      // already spoken for cannot express this gate as forward edges.
      var canDraw = !!p && p.options.length > 0 && p.options.every(function (o) {
        return !o.next;
      });
      if (canDraw) p.options.forEach(function (o) { o.next = d.id; });
      else keepGate(d);
    });
    if (!st.branchedNodes.length) st.branchedNodes = [emptyBranchedNode()];
    return st;
  }

  /* ------------------------------------------------------------------ */
  /* meta-section binding (top form fields + synth gate)                */
  /* ------------------------------------------------------------------ */

  function bindMeta() {
    var idIn = document.getElementById("meta-id");
    idIn.value = STATE.meta.id;
    idIn.addEventListener("input", function () {
      STATE.meta.id = idIn.value;
      refreshOutput();
    });

    document.querySelectorAll(".trio-block[data-trio]").forEach(function (host) {
      host.innerHTML = "";
      var path = host.getAttribute("data-trio"); // e.g. "meta.name"
      var label = host.getAttribute("data-label") || path;
      var multiline = host.getAttribute("data-multiline") === "true";
      var parts = path.split(".");
      var obj = STATE;
      for (var i = 0; i < parts.length - 1; i++) obj = obj[parts[i]];
      var leaf = obj[parts[parts.length - 1]];
      host.appendChild(buildTrio(label, leaf, refreshOutput, multiline));
    });

    var synthIn = document.getElementById("synth-id");
    synthIn.value = STATE.synthId || "";
    synthIn.addEventListener("input", function () {
      STATE.synthId = synthIn.value; refreshOutput();
    });
    var prereqIn = document.getElementById("synth-prereqs");
    prereqIn.value = STATE.synthPrereqs || "";
    prereqIn.addEventListener("input", function () {
      STATE.synthPrereqs = prereqIn.value; refreshOutput();
    });

    // Format toggle. onchange (assignment, not addEventListener) so re-binding
    // on every renderAll never stacks duplicate handlers.
    var fmtSel = document.getElementById("meta-format");
    if (fmtSel) {
      /* "combined" is the LEGACY both-modules shape. It is not offered as a
         choice — you cannot newly author one, because a session composes
         sections instead — but a scenario that already has both must still load
         and round-trip, so the option is added only when the state is in it. */
      if (STATE.format === "combined" && !fmtSel.querySelector('option[value="combined"]')) {
        var legacy = document.createElement("option");
        legacy.value = "combined";
        legacy.textContent = "PBL workup + roleplay (combined — legacy)";
        fmtSel.appendChild(legacy);
      }
      fmtSel.value = STATE.format || "pbl";
      fmtSel.onchange = function () {
        STATE.format = fmtSel.value;
        applyFormatToModules();
        renderAll();
      };
    }

    // M5 — module-set tick boxes. Same onchange-assignment discipline as the
    // format toggle. A full renderAll() because ticking `branched` reveals the
    // case picker (and the decision-module validation depends on the set).
    AUTHOR_MODULE_IDS.forEach(function (id) {
      var cb = document.getElementById("mod-" + id);
      if (!cb) return;
      if (!STATE.modules) STATE.modules = emptyModuleSelection();
      cb.checked = !!STATE.modules[id];
      cb.onchange = function () {
        STATE.modules[id] = cb.checked;
        renderAll();
      };
    });
    syncBranchedRefRow();
  }

  /* Show/populate the "Branched case to run" picker whenever a branched module
     is selected. The registry is fetched lazily on FIRST reveal, so a
     facilitator who never composes a branched case never pays the download. */
  function syncBranchedRefRow() {
    var row = document.getElementById("branched-ref-row");
    var sel = document.getElementById("branched-ref");
    if (!row || !sel) return;
    var on = branchedSelected();
    if (on) row.classList.remove("hidden");
    else row.classList.add("hidden");
    if (!on) return;
    fillBranchedRefSelect(sel);
    sel.onchange = function () {
      STATE.branchedRef = sel.value;
      refreshOutput();
    };
    if (_branchedRefs !== null) return;
    ensureBranchedRefs().then(function () {
      // Re-read the node: a renderAll() may have replaced the row meanwhile.
      var live = document.getElementById("branched-ref");
      if (live && branchedSelected()) fillBranchedRefSelect(live);
    }, function (err) {
      var status = document.getElementById("branched-ref-status");
      if (status) {
        status.textContent = "Could not load the list of branched cases (" +
          (err && err.message ? err.message : "unknown error") +
          "). The id you already picked is kept.";
      }
    });
  }
  function fillBranchedRefSelect(sel) {
    var cur = STATE.branchedRef || "";
    sel.innerHTML = "";
    sel.appendChild(el("option", { value: "",
      text: _branchedRefs === null ? "— loading branched cases… —" : "— pick a branched case —" }));
    var matched = false;
    (_branchedRefs || []).forEach(function (r) {
      var o = el("option", { value: r.id, text: r.label });
      if (cur === r.id) { o.selected = true; matched = true; }
      sel.appendChild(o);
    });
    // An id that does not resolve stays SELECTABLE so the author sees the break
    // (validate() flags it too) — same treatment as a dangling "Then →" target.
    if (cur && !matched) {
      var dangling = el("option", { value: cur,
        text: cur + (_branchedRefs === null ? "" : " (not found!)") });
      dangling.selected = true;
      sel.appendChild(dangling);
    }
    sel.value = cur;
  }

  /* ------------------------------------------------------------------ */
  /* STATE -> scenario JSON object                                      */
  /* ------------------------------------------------------------------ */

  function parsePrereqs(str) {
    if (!str) return [];
    return String(str).split(",").map(function (s) { return s.trim(); })
      .filter(function (s) { return s.length > 0; });
  }
  /* A stem in "double quotes" keeps the spaces at its ends (and its commas):
     " in 4 weeks" must not become "in 4 weeks", which "within 4 weeks" holds.
     A quote inside one is written twice. */
  function parseStems(str) {
    return (String(str || "").match(/\s*"(?:[^"]|"")*"\s*(?=,|$)|[^,]+/g) || []).map(function (s) {
      var q = /^\s*"((?:[^"]|"")*)"\s*$/.exec(s);
      return q ? q[1].replace(/""/g, '"') : s.trim();
    }).filter(function (s) { return s.trim().length > 0; });
  }
  function stemsToText(list) {
    return list.map(function (s) {
      s = String(s);
      return s !== s.trim() || /[",]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    }).join(", ");
  }

  /* Passthrough bag — round-trip fidelity for fields the standard editor does
     NOT yet model. Loading a built-in scenario, tweaking it, and re-exporting
     must not silently DROP fields the UI has no control for. extraKeys()
     captures every key of a parsed sub-object that isn't in the modeled set;
     mergeExtra() re-emits those captured keys on export WITHOUT clobbering the
     fields the editor did set. Covers: item group/cite/narratorOnly, decision
     unlockWhen, option branch.reveal, scoring-family unlocks, whole-object
     scoring.moduleA_questions / moduleA_question_penalties, and top-level
     persona / preTest / postTest (Phase 3 will add real UI for these). */
  function extraKeys(obj, known) {
    var out = {};
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return out;
    Object.keys(obj).forEach(function (k) {
      if (known.indexOf(k) === -1) out[k] = obj[k];
    });
    return out;
  }
  function mergeExtra(base, extra) {
    if (extra && typeof extra === "object") {
      Object.keys(extra).forEach(function (k) {
        if (!(k in base)) base[k] = extra[k];
      });
    }
    return base;
  }

  /* ── M5 — module set + the referenced branched case ───────────────────────
     The runtime (script.js scenarioModuleSet()) resolves the module set with a
     precedence the author must MIRROR exactly, or a round-trip would silently
     change which stages a session runs:
       1. an explicit top-level `modules: [...]` wins (unknown ids ignored);
       2. otherwise the module NAMES decide (name-first — this is what keeps
          every pre-existing scenario on A+B with no migration);
       3. only when NO module is named do the scoring families decide.
     `branched` is outside all of that: it has no name field and no scoring
     family, so it can ONLY arrive as an explicit declaration. */
  function declaredModules() {
    var sel = STATE.modules || {};
    return AUTHOR_MODULE_IDS.filter(function (id) { return !!sel[id]; });
  }
  function branchedSelected() { return declaredModules().indexOf(BRANCHED_MODULE) !== -1; }

  /* What the runtime would infer for A/B from this scenario body alone. */
  /* The FORMAT is the single statement of which section this scenario authors,
     so it owns the A/B module selection rather than leaving two controls that
     can disagree. The branched TICK is untouched: that is the M4c composition
     (a standard scenario referencing a branched case), which is orthogonal to
     which of A/B this scenario is. */
  function applyFormatToModules() {
    if (!STATE.modules) STATE.modules = emptyModuleSelection();
    var f = STATE.format;
    if (f === "branched") return;                 // the branched EDITOR, not a module set
    STATE.modules.A = (f === "pbl" || f === "combined");
    STATE.modules.B = (f === "roleplay" || f === "combined");
  }
  /* Which format a PARSED scenario is, so an existing one opens in the right
     shape instead of defaulting to PBL and appearing to have lost its roleplay. */
  function formatForParsed(body) {
    if (body && body.format === "branched") return "branched";
    var mods = (body && Array.isArray(body.modules) && body.modules.length)
      ? body.modules : inferredABModules(body || {});
    var hasA = mods.indexOf("A") > -1, hasB = mods.indexOf("B") > -1;
    if (hasA && hasB) return "combined";
    if (hasB) return "roleplay";
    return "pbl";
  }
  function inferredABModules(body) {
    var names = ["A", "B"].filter(function (id) {
      var t = body[id === "A" ? "moduleAName" : "moduleBName"];
      return !!(t && (typeof t === "string" ? t : t.en));
    });
    if (names.length) return names;
    var sc = body.scoring || {};
    return ["A", "B"].filter(function (id) { return (sc["module" + id] || []).length > 0; });
  }
  function sameModuleSet(a, b) {
    return a.length === b.length && a.every(function (id, i) { return id === b[i]; });
  }
  /* Which module-selection reader the form should use for a parsed scenario:
     an explicit declaration if it names anything we know, else the inference. */
  function moduleSelectionFromJson(obj) {
    var sel = emptyModuleSelection();
    var declared = Array.isArray(obj && obj.modules) ? obj.modules : null;
    var known = declared && declared.filter(function (id) {
      return AUTHOR_MODULE_IDS.indexOf(id) !== -1;
    });
    if (known && known.length) {
      known.forEach(function (id) { sel[id] = true; });
      return sel;
    }
    inferredABModules(obj || {}).forEach(function (id) { sel[id] = true; });
    return sel;
  }

  function toScenarioJson() {
    if (isBranched()) return toBranchedJson();
    var m = STATE.meta;
    var caseObj = {
      history: STATE.history.map(function (r) { return mergeExtra({ q: r.q, a: r.a }, r._extra); }),
      exam:    STATE.exam.map(function (r) { return mergeExtra({ q: r.q, a: r.a }, r._extra); }),
      labs:    STATE.labs.map(function (r) {
        var out = { q: r.q };
        if (r.key) out.key = true;
        out.a = r.a;
        return mergeExtra(out, r._extra);
      }),
      prompts: STATE.prompts.map(function (p) { return p; })
    };
    var scoring = {
      moduleA: STATE.scoringA.filter(notBlankScoringRow).map(scoringRowToJson),
      moduleB: STATE.scoringB.filter(notBlankScoringRow).map(scoringRowToJson)
    };
    // Module A LLM-chat scoring families — emit only when the author defined
    // some, so scenarios that don't use chat scoring stay clean.
    if (STATE.scoringAQ && STATE.scoringAQ.length) {
      scoring.moduleA_questions = STATE.scoringAQ.map(scoringRowToJson);
    }
    if (STATE.scoringAQP && STATE.scoringAQP.length) {
      scoring.moduleA_question_penalties = STATE.scoringAQP.map(scoringRowToJson);
    }
    scoring = mergeExtra(scoring, STATE._scoringExtra);
    var penalties = STATE.penalties.map(function (p) {
      return mergeExtra({
        id: p.id, item: p.item, points: p.points,
        title: p.title, why: p.why
      }, p._extra);
    });
    var decisions = STATE.decisions.map(function (d) {
      var dOut = {
        // A multi-module set is emitted as its own array, never the live state
        // one, so the exported JSON cannot be mutated by later editing.
        id: d.id,
        module: Array.isArray(d.module) ? d.module.slice() : d.module,
        points: d.points, penalty: d.penalty,
        prompt: d.prompt,
        options: d.options.map(function (o) {
          var oOut = { text: o.text, correct: !!o.correct, why: o.why };
          var b = branchToJson(o.branch);
          if (b) oOut.branch = b;
          return mergeExtra(oOut, o._extra);
        })
      };
      // unlockWhen gate — emitted whole (preserving any keys the editor doesn't
      // model) only when it carries at least one key; a blank gate is dropped.
      if (d.unlockWhen && typeof d.unlockWhen === "object" &&
          !Array.isArray(d.unlockWhen) && Object.keys(d.unlockWhen).length) {
        dOut.unlockWhen = d.unlockWhen;
      }
      return mergeExtra(dOut, d._extra);
    });

    var scenarioOut = {
      id: m.id,
      name: m.name,
      summary: m.summary,
      moduleAName: m.moduleAName,
      moduleBName: m.moduleBName
    };
    /* M5 — emit `modules` only when it CARRIES INFORMATION: whenever a branched
       module is declared (the runtime can never infer that one), or when the
       A/B pick differs from what the names/scoring already imply. Otherwise the
       list is redundant, and omitting it keeps every existing scenario
       byte-identical through a round-trip. (An inference of NOTHING is a
       malformed scenario that validate() rejects anyway — writing a list for it
       would only entrench the mistake.)
       An EMPTY list is never written either: `modules: []` says nothing the
       runtime acts on — scenarioModuleSet() ignores a declaration that names no
       registered module and falls through to inference — so emitting it would
       be a lie the form could not read back (and "no module selected" is itself
       a validate() error, so there is no legitimate state to preserve). */
    var declared = declaredModules();
    var branchedOn = declared.indexOf(BRANCHED_MODULE) !== -1;
    var inferredAB = inferredABModules({
      moduleAName: m.moduleAName, moduleBName: m.moduleBName, scoring: scoring
    });
    var declaredAB = declared.filter(function (id) { return id !== BRANCHED_MODULE; });
    if (declared.length &&
        (branchedOn || (inferredAB.length && !sameModuleSet(declaredAB, inferredAB)))) {
      scenarioOut.modules = declared;
    }
    // Emitted even when still blank, so the preview shows the field the author
    // must fill (validate() reports the missing pick).
    if (branchedOn) scenarioOut.branchedRef = STATE.branchedRef || "";
    scenarioOut.synthId = STATE.synthId;
    scenarioOut.synthPrereqs = parsePrereqs(STATE.synthPrereqs);
    scenarioOut.case = caseObj;
    scenarioOut.scoring = scoring;
    scenarioOut.penalties = penalties;
    scenarioOut.decisions = decisions;
    // pre/post knowledge tests — optional; emit only when authored.
    if (STATE.preTest && STATE.preTest.length) scenarioOut.preTest = STATE.preTest.map(testQuestionToJson);
    if (STATE.postTest && STATE.postTest.length) scenarioOut.postTest = STATE.postTest.map(testQuestionToJson);
    // LLM chat characters — optional; emit only when authored.
    if (STATE.characters && STATE.characters.length) scenarioOut.characters = STATE.characters.map(characterToJson);
    // S5 — the roleplay scene/cast/framework/phases/panels. Null when nothing
    // is authored, so a PBL scenario never grows a key it did not have.
    var rpOut = roleplayToJson();
    if (rpOut) scenarioOut.roleplay = rpOut;
    return mergeExtra(scenarioOut, STATE._extra);
  }

  /* M1 — was this scoring row ever actually filled in? scenarioJsonToState()
     seeds ONE blank row per module so the form always renders an editable line.
     Emitting that blank row (a) made an empty scoring family round-trip as
     [ {blank} ] instead of [], and (b) blocked single-module scenarios outright:
     the unused module's blank row failed validate() with "missing an id", so a
     Module-A-only scenario could never be saved.
     `points` is NOT a signal — emptyScoringRow() defaults it to 5. Anything the
     author really typed (id, label in any language, keyword stems, cohorts,
     unlocks, or a preserved unknown key) keeps the row. */
  function notBlankScoringRow(r) {
    if (!r) return false;
    if (r.id || r.cohorts || r.unlocks) return true;
    if (r.any && String(r.any).trim()) return true;
    var L = r.label || {};
    if (L.en || L.fr || L.ja) return true;
    return !!(r._extra && Object.keys(r._extra).length);
  }

  function scoringRowToJson(r) {
    var out = { id: r.id, points: r.points, label: r.label };
    if (r.cohorts) {
      out.cohorts = true;
    } else {
      out.any = parseStems(r.any);
    }
    if (r.unlocks) out.unlocks = r.unlocks;
    return mergeExtra(out, r._extra);
  }

  /* Serialise a decision-option branch to JSON, or null if there's nothing to
     emit. Models `reveal` (the "what happens next" trio) explicitly while
     preserving any OTHER branch keys verbatim (e.g. future group-vote forks),
     so round-trip stays lossless. An empty reveal with no other keys is dropped
     — the editor may create a blank branch object just for editing. */
  function branchToJson(branch) {
    if (!branch || typeof branch !== "object" || Array.isArray(branch)) return null;
    var reveal = branch.reveal;
    var hasReveal = reveal && typeof reveal === "object" &&
      (reveal.en || reveal.fr || reveal.ja);
    var otherKeys = Object.keys(branch).filter(function (k) { return k !== "reveal"; });
    if (!hasReveal && otherKeys.length === 0) return null;
    var out = {};
    if (hasReveal) out.reveal = reveal;
    otherKeys.forEach(function (k) { out[k] = branch[k]; });
    return out;
  }

  /* Serialise one pre/post-test question, modeling id/q/options/explanation and
     preserving any unmodeled keys per question/option (round-trip fidelity). */
  function testQuestionToJson(qq) {
    return mergeExtra({
      id: qq.id,
      q: qq.q,
      options: qq.options.map(function (o) {
        return mergeExtra({ text: o.text, correct: !!o.correct }, o._extra);
      }),
      explanation: qq.explanation
    }, qq._extra);
  }

  /* ── the character `module` field ─────────────────────────────────────────
     `module` is the ONLY thing that decides which section a character reaches:
     section-registry.js byModule() does an EXACT string match, and a character
     that matches nothing is dropped everywhere — the Module A chat then falls
     back to a GENERIC patient, with no error at authoring time and none at run
     time, because "this section declares no character" is a legitimate state.
     The box was free text, so "", "a" and "branched" all silently emptied the
     cast of a roleplay section whose whole point is its persona.

     Two guards, both needed:
      - canonicalCharacterModule() folds CASE ("a" → "A"). The vocabulary is
        three ids that differ by more than case, so a case-only difference is
        unambiguous — repairing it is strictly better than rejecting the author
        over a shift key. A token that is not a module at all returns null and
        is REPORTED by validate() rather than repaired, because there is no
        single obvious thing the author meant.
      - defaultCharacterModules() gives a BLANK box the section's own module, so
        clearing the field means "this section" instead of "nowhere". */
  function canonicalCharacterModule(tok) {
    var t = String(tok == null ? "" : tok).trim();
    if (!t) return "";
    for (var i = 0; i < AUTHOR_MODULE_IDS.length; i++) {
      if (AUTHOR_MODULE_IDS[i].toLowerCase() === t.toLowerCase()) return AUTHOR_MODULE_IDS[i];
    }
    return null; // not a module — validate() reports it
  }
  /* Which module a character with an EMPTY module box belongs to: whatever this
     scenario itself runs (pbl → A, roleplay → B, legacy combined → both, which
     keeps the character reachable from either half of the auto-split). The
     A-only fallback is for the transient "nothing ticked" state, which
     validate() already reports on its own line. */
  function defaultCharacterModules() {
    var mods = declaredModules().filter(function (id) { return id !== BRANCHED_MODULE; });
    return mods.length ? mods : ["A"];
  }

  /* Serialise one chat character, modeling id/role/module/present/name/blurb/
     persona/example and preserving any unmodeled keys (e.g. a future
     schemaVersion:2 secrets/contradicts) via the per-character passthrough. */
  function characterToJson(ch) {
    var out = { id: ch.id, role: ch.role };
    /* Unrecognised tokens are emitted VERBATIM, not quietly dropped: the JSON
       preview must show exactly what would ship, and validate() blocks it. */
    var mods = parseStems(ch.module).map(function (t) {
      return canonicalCharacterModule(t) || t;
    });
    if (!mods.length) mods = defaultCharacterModules();
    if (mods.length) out.module = mods;
    if (ch.present) out.present = ch.present;
    out.name = ch.name;
    if (ch.blurb && (ch.blurb.en || ch.blurb.fr || ch.blurb.ja)) out.blurb = ch.blurb;
    var pv = writeFreeText(ch.persona, ch.personaWasString);
    if (pv && (typeof pv === "string" ? pv : (pv.en || pv.fr || pv.ja))) out.persona = pv;
    var ev = writeFreeText(ch.example, ch.exampleWasString);
    if (ev && (typeof ev === "string" ? ev : (ev.en || ev.fr || ev.ja))) out.example = ev;
    return mergeExtra(out, ch._extra);
  }

  function refreshOutput() {
    var json = toScenarioJson();
    var pretty = JSON.stringify(json, null, 2);
    document.getElementById("json-preview").value = pretty;
    if (isBranched()) refreshBranchedValidation();
  }

  /* ------------------------------------------------------------------ */
  /* validation                                                         */
  /* ------------------------------------------------------------------ */

  // Branched: the graph validator is the source of truth (hard errors only;
  // warnings live in the always-on #branched-validation panel).
  function validateBranchedForm() {
    var errs = [];
    var m = STATE.meta;
    if (!m.id) errs.push("Scenario id is required.");
    else if (!/^[a-z0-9][a-z0-9-]*$/.test(m.id))
      errs.push("Scenario id must be lowercase kebab-case (e.g. acute-asthma).");
    if (!(m.name && m.name.en)) errs.push("Scenario name (English) is required.");
    var built = buildBranched();
    if (window.CanamedBranched && window.CanamedBranched.validateBranchedGraph) {
      window.CanamedBranched.validateBranchedGraph(built.scenario)
        .errors.forEach(function (e) { errs.push(e); });
    }
    return errs;
  }

  /* The runtime DROPS a malformed or duplicate role/phase/step id without a
     word — the roleplay simply runs with a cast or a timetable the author did
     not write. Surfacing it here is the whole point of validate(). */
  function validateRoleplay(errs) {
    var rp = STATE.roleplay;
    if (!rp) return;
    function checkIds(rows, what, re, hint) {
      var seen = {};
      rows.forEach(function (r, i) {
        var id = String(r.id || "").trim();
        if (!id) return;                       // an empty row is simply not emitted
        if (!re.test(id)) {
          errs.push(what + " " + (i + 1) + ": id \"" + id + "\" is not usable — " + hint);
        } else if (seen[id]) {
          errs.push(what + " " + (i + 1) + ": duplicate id \"" + id + "\" (the second one is ignored)");
        }
        seen[id] = true;
      });
    }
    checkIds(rp.roles, "Roleplay role", ROLE_ID_RE,
             "lower-case, starting with a letter, max 24 chars (it becomes a database key)");
    checkIds(rp.phases, "Roleplay phase", ROLE_ID_RE,
             "lower-case, starting with a letter, max 24 chars (it becomes a database key)");
    if (rp.framework === "custom") {
      checkIds(rp.custom.steps, "Checklist step", FRAMEWORK_STEP_ID_RE,
               "letters, digits, - or _, max 16 chars");
      if (!rp.custom.steps.filter(function (s) { return String(s.id || "").trim(); }).length) {
        errs.push("Custom observation framework: add at least one step, or pick a library " +
                  "checklist — a custom framework with no usable step is ignored and the " +
                  "shipped SPIKES list is shown instead.");
      }
    }
    /* Ticking a panel opts into controlling the SET, so an author who ticks one
       and writes nothing in it silently hides the other three. */
    rp.panels.forEach(function (p) {
      if (!p.on) return;
      if (!String(p.label).trim() && !textToLines(p.paragraphs).length && !textToLines(p.bullets).length) {
        errs.push("Reference panel \"" + p.id + "\" is ticked but empty — write something in it " +
                  "or untick it (an empty panel is dropped, and ticking any panel hides every " +
                  "panel you did not write).");
      }
    });
  }

  /* A character whose `module` reaches no section is dropped in silence and the
     chat falls back to a generic patient — the same class of failure as a
     malformed roleplay id above, and the reason validate() has to say it. The
     defaulting in characterToJson() covers a BLANK box; this covers the two
     cases that cannot be repaired without guessing. */
  function validateCharacters(errs) {
    var runs = declaredModules().filter(function (id) { return id !== BRANCHED_MODULE; });
    var runsLabel = runs.length ? runs.join(" and ") : "no module yet";
    (STATE.characters || []).forEach(function (ch, i) {
      var label = "Character " + (i + 1) + (ch.id ? " (" + ch.id + ")" : "");
      parseStems(ch.module).forEach(function (tok) {
        var canon = canonicalCharacterModule(tok);
        if (canon === null) {
          errs.push(label + ": module \"" + tok + "\" is not a module. Write A, B, " +
            "or a comma list like \"A, B\" — anything else matches no section, so " +
            "the character never appears and the chat silently uses a generic patient. " +
            "Leave the box empty to follow this scenario's own module (" +
            defaultCharacterModules().join(", ") + ").");
        } else if (canon === BRANCHED_MODULE) {
          errs.push(label + ": module \"branched\" only applies to a scenario whose " +
            "own format is branched — those carry their whole cast, so the field is " +
            "not read there. This scenario runs " + runsLabel + ", where \"branched\" " +
            "matches nothing and the character is dropped. Use A and/or B.");
        } else if (runs.indexOf(canon) === -1) {
          errs.push(label + ": module \"" + canon + "\" is not a module this scenario " +
            "runs (" + runsLabel + "), so the character would be dropped. Tick Module " +
            canon + ", or point the character at " + runsLabel + ".");
        }
      });
    });
  }

  function validate() {
    if (isBranched()) return validateBranchedForm();
    var errs = [];
    var json = toScenarioJson();
    validateRoleplay(errs);
    validateCharacters(errs);

    /* S5 — does this section run a PBL module? Everything workup-shaped (the
       case rows, the prompts, the penalties) is meaningless without one, and a
       Roleplay section must not be blocked from saving because the shared form
       carries blank starter rows for a board it does not have.

       Precedence MIRRORS the runtime's scenarioModuleSet(): explicit `modules`
       → module NAMES → scoring family. Keying off `modules` alone would be
       wrong, because the author deliberately omits that key when it carries no
       information beyond the names. */
    var _runsPbl;
    if (Array.isArray(json.modules) && json.modules.length) {
      _runsPbl = json.modules.indexOf("A") !== -1;
    } else if ((json.moduleAName && json.moduleAName.en) ||
               (json.moduleBName && json.moduleBName.en)) {
      _runsPbl = !!(json.moduleAName && json.moduleAName.en);
    } else {
      _runsPbl = !!((json.scoring || {}).moduleA || []).length ||
                 !((json.scoring || {}).moduleB || []).length;
    }

    // scenario meta
    if (!json.id) errs.push("Scenario id is required.");
    else if (!/^[a-z0-9][a-z0-9-]*$/.test(json.id))
      errs.push("Scenario id must be lowercase kebab-case (e.g. acute-asthma-er).");
    if (!json.name.en) errs.push("Scenario name (English) is required.");
    if (!json.summary.en) errs.push("Scenario summary (English) is required.");
    /* M1 — a scenario may run Module A only, Module B only, or both. NAMING a
       module is what declares it: the runtime's moduleSet() infers presence from
       the name or a non-empty scoring family, and the session's stage flow drops
       the stages of absent modules. So require AT LEAST ONE rather than both.
       M5 — the module tick boxes are now the authority (they default to the same
       inference), because a branched module can only ever be declared. */
    const declared = declaredModules();
    const modsPresent = declared.filter((id) => id !== BRANCHED_MODULE);
    if (!declared.length) {
      errs.push("Select at least one module (Module A, Module B and/or a branched " +
        "decision case) — that is what decides which stages the session runs.");
    }
    // A ticked PBL module with neither a name nor a scoring family would render
    // an empty stage the session still walks the team through.
    modsPresent.forEach((id) => {
      const named = (id === "A" ? json.moduleAName : json.moduleBName);
      const fam = (id === "A" ? json.scoring.moduleA : json.scoring.moduleB) || [];
      if (!(named && named.en) && !fam.length) {
        errs.push("Module " + id + " is selected but has no name and no scoring family — " +
          "name it, give it a scoring family, or untick it.");
      }
    });
    /* M5 — a branched module is COMPOSED by reference: the session resolves
       `branchedRef` against the built-in scenario registry at runtime
       (composeBranchedModule()), so an id that does not resolve there yields an
       empty branched stage with only a console warning. Catch it here instead.
       The registry is lazily fetched by the picker, so the resolution check runs
       only once it is loaded — never report "unknown" for a registry we simply
       have not downloaded. */
    if (declared.indexOf(BRANCHED_MODULE) !== -1) {
      const ref = String(json.branchedRef || "").trim();
      const reg = (typeof window !== "undefined" && window.CANAMED_SCENARIOS) || null;
      if (!ref) {
        errs.push("A branched decision case is selected but none is picked — choose one " +
          "under “Branched case to run”, or untick the branched module.");
      } else if (reg) {
        const target = reg[ref];
        if (!target) {
          errs.push("branchedRef '" + ref + "' is not one of the branched scenarios " +
            "shipped with the platform, so the branched stage would render empty.");
        } else if (target.format !== "branched") {
          errs.push("branchedRef '" + ref + "' is not a branched scenario (its format is '" +
            (target.format || "standard") + "').");
        }
      }
    }

    /* The whole workup block is PBL-only: a Roleplay section has no history /
       examination / investigations, and the shared form's blank starter rows
       must not block it from saving. */
    if (_runsPbl) {
      // history / exam / labs / prompts non-empty
      if (json.case.history.length === 0) errs.push("CASE.history must have at least one item.");
      if (json.case.exam.length === 0)    errs.push("CASE.exam must have at least one item.");
      if (json.case.labs.length === 0)    errs.push("CASE.labs must have at least one item.");
      if (json.case.prompts.length === 0) errs.push("CASE.prompts must have at least one item.");

      // each q/a must have English
      ["history", "exam", "labs"].forEach(function (g) {
        json.case[g].forEach(function (r, i) {
          if (!r.q || !r.q.en) errs.push(g + ":" + i + " — question (English) is required.");
          if (!r.a || !r.a.en) errs.push(g + ":" + i + " — answer (English) is required.");
        });
      });
      json.case.prompts.forEach(function (p, i) {
        if (!p || !p.en) errs.push("prompts:" + i + " — English text is required.");
      });
    }

    // exactly one labs row with key
    var keyRows = STATE.labs.filter(function (r) { return r.key; });
    if (keyRows.length === 0) errs.push("Exactly one labs row must have the key checkbox ticked (the synthesis item).");
    else if (keyRows.length > 1) errs.push("Only one labs row may have the key checkbox ticked.");

    // synthId references the key row
    var synthOk = /^labs:(\d+)$/.exec(json.synthId || "");
    if (!synthOk) errs.push("synthId must look like 'labs:N'.");
    else {
      var idx = parseInt(synthOk[1], 10);
      if (idx < 0 || idx >= json.case.labs.length)
        errs.push("synthId 'labs:" + idx + "' does not point to an existing lab item.");
      else if (!json.case.labs[idx].key)
        errs.push("synthId 'labs:" + idx + "' does not have the key flag set on that lab row.");
    }

    // synthPrereqs all resolve
    var groupLen = {
      history: json.case.history.length,
      exam:    json.case.exam.length,
      labs:    json.case.labs.length
    };
    json.synthPrereqs.forEach(function (p) {
      var m = /^(history|exam|labs):(\d+)$/.exec(p);
      if (!m) {
        errs.push("synthPrereqs entry '" + p + "' must look like history:N, exam:N or labs:N.");
        return;
      }
      var n = parseInt(m[2], 10);
      if (n < 0 || n >= groupLen[m[1]])
        errs.push("synthPrereqs entry '" + p + "' does not resolve (only " + groupLen[m[1]] + " " + m[1] + " items).");
    });

    // unique ids across scoring, penalties, decisions
    function checkUnique(list, label) {
      var seen = {};
      list.forEach(function (r, i) {
        if (!r.id) { errs.push(label + "[" + i + "] is missing an id."); return; }
        if (seen[r.id]) errs.push(label + " has duplicate id '" + r.id + "'.");
        seen[r.id] = true;
      });
    }
    checkUnique(json.scoring.moduleA, "scoring.moduleA");
    checkUnique(json.scoring.moduleB, "scoring.moduleB");
    /* Same reasoning as the penalties loop below: a non-PBL section carries no
       penalties, so the shared form's blank starter row is not a missing id. */
    checkUnique(_runsPbl ? json.penalties : [], "penalties");
    checkUnique(json.decisions, "decisions");

    // scoring rows: either cohorts or any must be present
    function checkScoring(list, label) {
      list.forEach(function (r, i) {
        if (!r.cohorts && (!r.any || r.any.length === 0))
          errs.push(label + "[" + i + "] (id='" + r.id + "') needs either cohorts:true or at least one 'any' stem.");
        if (!r.label || !r.label.en)
          errs.push(label + "[" + i + "] (id='" + r.id + "') needs an English label.");
      });
    }
    checkScoring(json.scoring.moduleA, "scoring.moduleA");
    checkScoring(json.scoring.moduleB, "scoring.moduleB");

    // Module A LLM-chat scoring families (present only when authored)
    if (json.scoring.moduleA_questions) {
      checkUnique(json.scoring.moduleA_questions, "scoring.moduleA_questions");
      checkScoring(json.scoring.moduleA_questions, "scoring.moduleA_questions");
    }
    if (json.scoring.moduleA_question_penalties) {
      checkUnique(json.scoring.moduleA_question_penalties, "scoring.moduleA_question_penalties");
      checkScoring(json.scoring.moduleA_question_penalties, "scoring.moduleA_question_penalties");
    }

    // unlocks (optional, any scoring family) must resolve to a group:index item
    [["moduleA", json.scoring.moduleA], ["moduleB", json.scoring.moduleB],
     ["moduleA_questions", json.scoring.moduleA_questions],
     ["moduleA_question_penalties", json.scoring.moduleA_question_penalties]
    ].forEach(function (pair) {
      (pair[1] || []).forEach(function (r, i) {
        if (!r.unlocks) return;
        var mm = /^(history|exam|labs):(\d+)$/.exec(r.unlocks);
        if (!mm) {
          errs.push("scoring." + pair[0] + "[" + i + "] unlocks '" + r.unlocks +
            "' must look like history:N, exam:N or labs:N.");
          return;
        }
        var n = parseInt(mm[2], 10);
        if (n < 0 || n >= groupLen[mm[1]])
          errs.push("scoring." + pair[0] + "[" + i + "] unlocks '" + r.unlocks + "' does not resolve.");
      });
    });

    // penalties: item must resolve
    /* A penalty's `item` is a workup id (history:N / exam:N / labs:N), so
       penalties are inherently PBL-scoped: a roleplay section carries none, and
       the shared form's blank starter row must not be reported as an error. */
    (_runsPbl ? json.penalties : []).forEach(function (p, i) {
      if (!p.item) { errs.push("penalties[" + i + "] (id='" + p.id + "') missing item."); return; }
      var m = /^(history|exam|labs):(\d+)$/.exec(p.item);
      if (!m) {
        errs.push("penalties[" + i + "] item '" + p.item + "' must look like history:N, exam:N or labs:N.");
        return;
      }
      var n = parseInt(m[2], 10);
      if (n < 0 || n >= groupLen[m[1]])
        errs.push("penalties[" + i + "] item '" + p.item + "' does not resolve.");
      if (!p.title || !p.title.en) errs.push("penalties[" + i + "] (id='" + p.id + "') needs an English title.");
      if (!p.why   || !p.why.en)   errs.push("penalties[" + i + "] (id='" + p.id + "') needs an English why.");
    });

    // decisions
    json.decisions.forEach(function (d, i) {
      /* A decision may declare several modules, and then runs in each of their
         sections — so the check is over the SET, and an unreachable decision is
         one that shares NO module with what the scenario runs. */
      var dMods = decisionModuleSet(d);
      var dBad = dMods.filter(function (m) { return m !== "A" && m !== "B"; });
      if (!dMods.length || dBad.length)
        errs.push("decisions[" + i + "] (id='" + d.id + "') module must be 'A' or 'B'" +
          " — or a list of them, e.g. [\"A\",\"B\"] to run it in both sections.");
      // M1 — a decision in a module this scenario does NOT run would render into
      // a stage the session never visits, so it would be silently unreachable.
      // M5 — a branched-only scenario runs NO PBL module, so every A/B decision
      // there is unreachable too (hence `declared.length`, not modsPresent's).
      else if (declared.length && !dMods.some(function (m) { return modsPresent.indexOf(m) !== -1; }))
        errs.push("decisions[" + i + "] (id='" + d.id + "') is module '" + dMods.join("/") +
          "', but this scenario only runs " + (modsPresent.length
            ? "Module " + modsPresent.join(" + Module ")
            : "a branched decision case") +
          " — select that module, or move the decision.");
      if (!d.prompt || !d.prompt.en)
        errs.push("decisions[" + i + "] (id='" + d.id + "') needs an English prompt.");
      if (!d.options || d.options.length < 2)
        errs.push("decisions[" + i + "] (id='" + d.id + "') needs at least 2 options.");
      else {
        var anyCorrect = false;
        d.options.forEach(function (o, j) {
          if (!o.text || !o.text.en)
            errs.push("decisions[" + i + "].options[" + j + "] needs English text.");
          if (!o.why || !o.why.en)
            errs.push("decisions[" + i + "].options[" + j + "] needs an English why.");
          if (o.correct) anyCorrect = true;
        });
        if (!anyCorrect)
          errs.push("decisions[" + i + "] (id='" + d.id + "') has no option marked correct.");
      }
    });

    // unlockWhen gates must resolve: afterDecision → an existing decision id
    // (never itself); count gates can't exceed the available case items — a typo
    // or self-reference otherwise yields a decision that can never unlock.
    /* NULL-PROTOTYPE: keyed by AUTHORED ids, so a plain {} would report
       inherited names (toString, constructor, valueOf, __proto__…) as existing
       decisions and wave a gate on an absent one straight through. */
    var decisionIds = Object.create(null);
    var decisionById = Object.create(null);
    json.decisions.forEach(function (d) {
      if (d.id) { decisionIds[d.id] = true; decisionById[d.id] = d; }
    });
    /* The runtime accepts TWO spellings of the same gate — a bare id ("any
       committed option opens it") and { id, option } ("only these options do",
       which is what the branch editor's gateFor() emits). Read the id out of
       whichever was written, so both are checked the same way. Comparing the
       raw value used to stringify the object form to "[object Object]": a valid
       { id, option } gate on a standard scenario was reported as a dangling id,
       and a genuinely dangling one produced the same useless message. */
    var gateTargetId = function (spec) {
      if (typeof spec === "string") return spec;
      if (spec && typeof spec === "object" && typeof spec.id === "string") return spec.id;
      return null;
    };
    /* Which sections can a decision appear in? The section model splits a
       scenario's decisions by MODULE onto separate stages, so a decision's
       module set is exactly the set of sections that publish it —
       decisionModuleSet() is the one reader of that, shared with the form and
       the export so an array cannot mean different things in three places. */
    json.decisions.forEach(function (d, i) {
      var uw = d.unlockWhen;
      if (!uw || typeof uw !== "object") return;
      if (uw.afterDecision != null && uw.afterDecision !== "") {
        var dep = gateTargetId(uw.afterDecision);
        if (dep == null)
          errs.push("decisions[" + i + "] (id='" + d.id + "') unlockWhen.afterDecision must be a decision id, or { id, option } naming one.");
        else if (dep === d.id)
          errs.push("decisions[" + i + "] (id='" + d.id + "') unlockWhen.afterDecision refers to itself.");
        else if (!decisionIds[dep])
          errs.push("decisions[" + i + "] (id='" + d.id + "') unlockWhen.afterDecision '" + dep + "' is not an existing decision id.");
        else {
          /* CROSS-MODULE GATE — accepted here until now, and dead at runtime.
             A session is built from independently picked SECTIONS, and a
             scenario's decisions are split across them by module. Decision ids
             are namespaced per section (they become RTDB vote keys, and two
             sections routinely carry the same ids), so a gate can only ever see
             the decisions of its OWN section. Written across modules it names
             an id that stage never publishes: the decision stays locked for the
             whole session, and `hideWhenLocked` hides it entirely. Nothing
             warned, at authoring time or at runtime.

             Modules INTERSECT rather than match, because a decision declaring
             module ["A","B"] is published in both sections — so it can legally
             gate, or be gated by, either one. */
          var mine = decisionModuleSet(d);
          var theirs = decisionModuleSet(decisionById[dep]);
          var shared = mine.filter(function (m) { return theirs.indexOf(m) !== -1; });
          if (mine.length && theirs.length && !shared.length)
            errs.push("decisions[" + i + "] (id='" + d.id + "') is module '" + mine.join("/") +
              "' but unlockWhen.afterDecision names '" + dep + "', which is module '" +
              theirs.join("/") + "'. Those run as SEPARATE sections on separate stages, and a " +
              "gate only works inside one section — so this decision would never unlock. " +
              "Gate it on a decision in module '" + mine.join("/") + "', or move one of them.");
        }
      }
      if (typeof uw.historyRevealed === "number" && uw.historyRevealed > groupLen.history)
        errs.push("decisions[" + i + "] unlockWhen.historyRevealed (" + uw.historyRevealed + ") exceeds the " + groupLen.history + " history item(s).");
      if (typeof uw.examRevealed === "number" && uw.examRevealed > groupLen.exam)
        errs.push("decisions[" + i + "] unlockWhen.examRevealed (" + uw.examRevealed + ") exceeds the " + groupLen.exam + " exam item(s).");
      if (uw.revealedAny != null) {
        if (!Array.isArray(uw.revealedAny) || !uw.revealedAny.length)
          errs.push("decisions[" + i + "] unlockWhen.revealedAny must be a list of at least one item.");
        [].concat(uw.revealedAny).forEach(function (id) {
          var m = /^(history|exam|labs):(\d+)$/.exec(String(id));
          if (!m || Number(m[2]) >= groupLen[m[1]])
            errs.push("decisions[" + i + "] unlockWhen.revealedAny names '" + id + "', which is not an item of this case.");
          else if (String(id) === json.synthId)
            errs.push("decisions[" + i + "] unlockWhen.revealedAny names '" + id + "', the answer key, which students never open.");
        });
      }
    });

    // pre/post knowledge tests (optional; validated only when present)
    [["preTest", json.preTest], ["postTest", json.postTest]].forEach(function (pair) {
      checkUnique(pair[1] || [], pair[0]);
      (pair[1] || []).forEach(function (qq, i) {
        var lbl = pair[0] + "[" + i + "]";
        if (!qq.q || !qq.q.en) errs.push(lbl + " needs an English question.");
        if (!qq.options || qq.options.length < 2) {
          errs.push(lbl + " needs at least 2 options.");
        } else {
          var anyC = false;
          qq.options.forEach(function (o, j) {
            if (!o.text || !o.text.en) errs.push(lbl + ".options[" + j + "] needs English text.");
            if (o.correct) anyC = true;
          });
          if (!anyC) errs.push(lbl + " has no option marked correct.");
        }
      });
    });

    // chat characters (optional; the LLM patient persona lives here)
    checkUnique(json.characters || [], "characters");
    (json.characters || []).forEach(function (ch, i) {
      var lbl = "characters[" + i + "]";
      if (!ch.name || !ch.name.en) errs.push(lbl + " needs an English name.");
      if (ch.role === "patient") {
        var pOk = (typeof ch.persona === "string") ? ch.persona.trim() : (ch.persona && ch.persona.en);
        if (!pOk) errs.push(lbl + " (role=patient) needs a persona (English) — it is the chat system prompt.");
      }
    });

    return errs;
  }

  function showValidation(errs) {
    var out = document.getElementById("validation-output");
    out.className = "validation-output";
    out.innerHTML = "";
    if (errs.length === 0) {
      out.classList.add("success");
      out.appendChild(el("strong", { text: "Validation passed — the scenario JSON is well-formed and self-consistent." }));
      return;
    }
    out.classList.add("error");
    out.appendChild(el("strong", { text: errs.length + " issue" + (errs.length === 1 ? "" : "s") + " found:" }));
    var ul = el("ul");
    errs.forEach(function (e) { ul.appendChild(el("li", { text: e })); });
    out.appendChild(ul);
  }

  /* Human-readable preview of the authored scenario — how it reads to
     participants, not raw JSON. Text goes through el()'s textContent (no
     innerHTML of user input). */
  function renderPreview() {
    var json = toScenarioJson();
    var out = document.getElementById("preview-output");
    if (!out) return;
    out.innerHTML = "";
    function line(label, val) {
      var p = el("p");
      p.appendChild(el("strong", { text: label + ": " }));
      p.appendChild(document.createTextNode(val));
      return p;
    }
    out.appendChild(el("h3", { text: (json.name && json.name.en) || "(untitled scenario)" }));
    if (json.summary && json.summary.en) out.appendChild(el("p", { text: json.summary.en }));
    out.appendChild(line("Module A", (json.moduleAName && json.moduleAName.en) || "—"));
    out.appendChild(line("Module B", (json.moduleBName && json.moduleBName.en) || "—"));
    // M5 — the stages this session will actually run, in order.
    var runs = declaredModules().map(function (id) {
      return id === BRANCHED_MODULE
        ? "branched decision case → " + (json.branchedRef || "(none picked)")
        : "Module " + id;
    });
    out.appendChild(line("Stages", runs.length ? runs.join(" · ") : "—"));
    out.appendChild(line("Case items", json.case.history.length + " history · " +
      json.case.exam.length + " exam · " + json.case.labs.length + " labs · " +
      json.case.prompts.length + " prompts"));
    out.appendChild(line("Scoring stems", json.scoring.moduleA.length + " (A) · " +
      json.scoring.moduleB.length + " (B)"));
    out.appendChild(line("Penalties", String(json.penalties.length)));
    var pre = (json.preTest && json.preTest.length) || 0;
    var post = (json.postTest && json.postTest.length) || 0;
    out.appendChild(line("Pre/post test", pre + " pre · " + post + " post" +
      ((pre === 0 || post === 0)
        ? "  ⚠ add a pre/post test (edit the JSON) to enable knowledge-gain measurement"
        : "")));
    out.appendChild(el("h4", { text: "Team decisions (" + json.decisions.length + ")" }));
    if (!json.decisions.length) {
      out.appendChild(el("p", { class: "field-hint", text: "No team decisions yet." }));
    }
    json.decisions.forEach(function (d) {
      var card = el("div", { class: "preview-decision" });
      card.appendChild(el("p", { class: "preview-dec-prompt",
        // "A/B" for a decision that runs in both sections — an array would
        // otherwise render as the bare "A,B" of an implicit toString().
        text: "[" + (decisionModuleSet(d).join("/") || "?") + "] " +
          ((d.prompt && d.prompt.en) || "(no prompt)") }));
      var ul = el("ul");
      (d.options || []).forEach(function (o) {
        var li = el("li", { text: (o.text && o.text.en) || "(no text)" });
        if (o.correct) {
          li.appendChild(document.createTextNode("  "));
          li.appendChild(el("span", { class: "preview-correct",
            text: d.options.filter(function (x) { return x.correct; }).length > 1 ? "✓ recommended" : "✓ safest" }));
        }
        ul.appendChild(li);
      });
      card.appendChild(ul);
      out.appendChild(card);
    });
  }

  /* ------------------------------------------------------------------ */
  /* JSON -> STATE (round-trip)                                         */
  /* ------------------------------------------------------------------ */

  function tryParseScenarioInput(text) {
    // Accept either a bare JSON object or a snippet that looks like
    //   window.CANAMED_SCENARIOS["my-id"] = { ... };
    var trimmed = String(text || "").trim();
    if (!trimmed) throw new Error("Empty input.");
    // Strip optional trailing semicolons and leading assignments.
    var m = trimmed.match(/=\s*({[\s\S]*})\s*;?\s*$/);
    var body = m ? m[1] : trimmed;
    // JSON only. We used to fall back to Function() eval to accept raw JS
    // object-literal syntax (unquoted keys, `+` concatenation), but that is a
    // code-execution sink (a facilitator could be socially-engineered into
    // pasting a snippet that exfiltrates their auth token) and its keyword
    // blocklist was bypassable (globalThis, bracket access, hex escapes). The
    // tool EXPORTS valid JSON, so the normal round-trip is unaffected; raw JS
    // must be converted to JSON first (2026-05-30 R3 review).
    try {
      return JSON.parse(body);
    } catch (jsonErr) {
      throw new Error("Could not parse the input as JSON. Paste the scenario as JSON " +
        "(the format this tool exports) — not raw JavaScript. Details: " + jsonErr.message);
    }
  }

  function scenarioJsonToState(obj) {
    if (obj && obj.format === "branched") return branchedJsonToState(obj);
    var s = defaultState();
    s.format = formatForParsed(obj);
    s.meta.id = obj.id || "";
    s.meta.name        = asTrio(obj.name);
    s.meta.summary     = asTrio(obj.summary);
    s.meta.moduleAName = asTrio(obj.moduleAName);
    s.meta.moduleBName = asTrio(obj.moduleBName);
    /* M5 — the module set + the referenced branched case. These already SURVIVED
       a round-trip through the passthrough bag, but they are modeled now that
       the form controls them: leaving them in `_extra` as well would resurrect
       the old value the moment the author unticked a module (mergeExtra only
       skips keys the export already set). So they also leave the known-list
       below. */
    s.modules = moduleSelectionFromJson(obj);
    s.branchedRef = (typeof obj.branchedRef === "string") ? obj.branchedRef : "";

    var c = obj.case || {};
    s.history = (c.history || []).map(function (r) {
      return { q: asTrio(r.q), a: asTrio(r.a), _extra: extraKeys(r, ["q", "a"]) };
    });
    if (s.history.length === 0) s.history = [emptyHistoryRow()];

    s.exam = (c.exam || []).map(function (r) {
      return { q: asTrio(r.q), a: asTrio(r.a), _extra: extraKeys(r, ["q", "a"]) };
    });
    if (s.exam.length === 0) s.exam = [emptyHistoryRow()];

    s.labs = (c.labs || []).map(function (r) {
      return { q: asTrio(r.q), a: asTrio(r.a), key: !!r.key, _extra: extraKeys(r, ["q", "a", "key"]) };
    });
    if (s.labs.length === 0) {
      var lr = emptyLabRow(); lr.key = true; s.labs = [lr];
    }

    s.prompts = (c.prompts || []).map(asTrio);
    if (s.prompts.length === 0) s.prompts = [emptyTrio()];

    var sc = obj.scoring || {};
    s.scoringA = (sc.moduleA || []).map(scoringJsonToState);
    s.scoringB = (sc.moduleB || []).map(scoringJsonToState);
    if (s.scoringA.length === 0) s.scoringA = [emptyScoringRow()];
    if (s.scoringB.length === 0) s.scoringB = [emptyScoringRow()];
    // Module A LLM-chat scoring families (optional — kept empty, not seeded
    // with a blank row, so a scenario without chat scoring round-trips clean).
    s.scoringAQ = (sc.moduleA_questions || []).map(scoringJsonToState);
    s.scoringAQP = (sc.moduleA_question_penalties || []).map(scoringJsonToState);
    // Any OTHER scoring families the editor still doesn't model — preserve verbatim.
    s._scoringExtra = extraKeys(sc, ["moduleA", "moduleB", "moduleA_questions", "moduleA_question_penalties"]);

    s.penalties = (obj.penalties || []).map(function (p) {
      return {
        id: p.id || "", item: p.item || "", points: p.points || 0,
        title: asTrio(p.title), why: asTrio(p.why),
        _extra: extraKeys(p, ["id", "item", "points", "title", "why"])
      };
    });
    if (s.penalties.length === 0) s.penalties = [emptyPenaltyRow()];

    s.decisions = (obj.decisions || []).map(function (d) {
      return {
        id: d.id || "",
        /* A declared module SET survives as an array (it is what puts the
           decision in both sections); a single value keeps the old coercion. */
        module: Array.isArray(d.module) ? d.module.slice() : (d.module === "B" ? "B" : "A"),
        points: d.points || 0,
        penalty: d.penalty || 0,
        prompt: asTrio(d.prompt),
        // unlockWhen kept whole (models hypotheses/historyRevealed/examRevealed/
        // afterDecision in the UI, preserves any other keys) — now modeled, so
        // it leaves the passthrough known-list below.
        unlockWhen: (d.unlockWhen && typeof d.unlockWhen === "object" && !Array.isArray(d.unlockWhen))
          ? d.unlockWhen : null,
        options: (d.options || []).map(function (o) {
          return {
            text: asTrio(o.text), correct: !!o.correct, why: asTrio(o.why),
            // branch kept whole (models reveal, preserves other keys) — modeled,
            // so it leaves the option passthrough known-list.
            branch: (o.branch && typeof o.branch === "object" && !Array.isArray(o.branch))
              ? o.branch : null,
            _extra: extraKeys(o, ["text", "correct", "why", "branch"])
          };
        }),
        _extra: extraKeys(d, ["id", "module", "points", "penalty", "prompt", "options", "unlockWhen"])
      };
    });
    if (s.decisions.length === 0) s.decisions = [emptyDecision()];

    s.synthId = obj.synthId || "labs:0";
    s.synthPrereqs = Array.isArray(obj.synthPrereqs)
      ? obj.synthPrereqs.join(", ")
      : (obj.synthPrereqs || "");

    // Top-level fields the standard editor has no UI for yet (persona,
    // preTest, postTest, and anything else) — preserve verbatim on round-trip.
    // pre/post knowledge tests + chat characters (optional) — now modeled, so
    // they leave the top-level passthrough known-list.
    s.preTest = (obj.preTest || []).map(testQuestionToState);
    s.postTest = (obj.postTest || []).map(testQuestionToState);
    s.characters = (obj.characters || []).map(characterToState);
    s.roleplay = roleplayToState(obj.roleplay);
    s._extra = extraKeys(obj, [
      "id", "name", "summary", "moduleAName", "moduleBName",
      "case", "scoring", "penalties", "decisions", "synthId", "synthPrereqs",
      "preTest", "postTest", "characters", "format",
      // M5 — modeled by the module tick boxes + the branched-case picker.
      "modules", "branchedRef",
      // S5 — modeled by the roleplay fieldset (scene, cast, framework,
      // phases, panels). Leaving it here too would resurrect the loaded value
      // the moment the author cleared a field.
      "roleplay"
    ]);

    return s;
  }
  function scoringJsonToState(r) {
    return {
      id: r.id || "", points: r.points || 0,
      label: asTrio(r.label),
      any: Array.isArray(r.any) ? stemsToText(r.any) : "",
      cohorts: !!r.cohorts,
      unlocks: (typeof r.unlocks === "string") ? r.unlocks : "",
      _extra: extraKeys(r, ["id", "points", "label", "any", "cohorts", "unlocks"])
    };
  }
  function testQuestionToState(qq) {
    qq = qq || {};
    return {
      id: qq.id || "",
      q: asTrio(qq.q),
      options: (qq.options || []).map(function (o) {
        return { text: asTrio(o.text), correct: !!o.correct, _extra: extraKeys(o, ["text", "correct"]) };
      }),
      explanation: asTrio(qq.explanation),
      _extra: extraKeys(qq, ["id", "q", "options", "explanation"])
    };
  }
  function characterToState(c) {
    c = c || {};
    var p = readFreeText(c.persona);
    var e = readFreeText(c.example);
    return {
      id: c.id || "",
      role: (typeof c.role === "string") ? c.role : "",
      module: Array.isArray(c.module) ? c.module.join(", ")
        : (typeof c.module === "string" ? c.module : ""),
      present: (typeof c.present === "string") ? c.present : "",
      name: asTrio(c.name),
      blurb: asTrio(c.blurb),
      persona: p.t, personaWasString: p.wasString,
      example: e.t, exampleWasString: e.wasString,
      _extra: extraKeys(c, ["id", "role", "module", "present", "name", "blurb", "persona", "example"])
    };
  }

  /* ------------------------------------------------------------------ */
  /* render orchestration                                               */
  /* ------------------------------------------------------------------ */

  function renderAll() {
    var form = document.getElementById("author-form");
    if (form) form.dataset.format = STATE.format || "pbl";
    bindMeta();
    if (isBranched()) {
      renderBranchedNodes();
    } else {
      renderHistoryLike("list-history", STATE.history, "history");
      renderHistoryLike("list-exam",    STATE.exam,    "exam");
      renderLabs();
      renderPrompts();
      renderScoring("list-scoringA", STATE.scoringA);
      renderScoring("list-scoringB", STATE.scoringB);
      renderScoring("list-scoringAQ", STATE.scoringAQ);
      renderScoring("list-scoringAQP", STATE.scoringAQP);
      renderPenalties();
      renderDecisions();
      renderTests("list-pretest", STATE.preTest);
      renderTests("list-posttest", STATE.postTest);
      renderCharacters("list-characters", STATE.characters);
      renderRoleplay();
    }
    labelFields(document.getElementById("author-form"));
    refreshOutput();
  }

  /* Tie each dynamic row's visible <label class="field-label"> to the control
     beside it. The row builders create the label and the control as siblings
     without for/id, so a screen reader announced every id / points / module
     field unnamed (axe "label" and "select-name", a11y-states.spec.js).
     Idempotent: a control that already has a label or an aria-label is left
     alone, so it is safe after every renderAll(). */
  var _fieldSeq = 0;
  function labelFields(root) {
    if (!root) return;
    root.querySelectorAll(".field-row").forEach(function (row) {
      var lab = null, ctl = null;
      for (var i = 0; i < row.children.length; i++) {
        var c = row.children[i];
        if (!lab && c.tagName === "LABEL" && !c.htmlFor && !c.querySelector("input, select, textarea")) lab = c;
        if (!ctl && /^(INPUT|SELECT|TEXTAREA)$/.test(c.tagName) && c.type !== "checkbox" && c.type !== "radio") ctl = c;
      }
      if (!lab || !ctl) return;
      if ((ctl.labels && ctl.labels.length) || ctl.getAttribute("aria-label")) return;
      if (!ctl.id) ctl.id = "author-f" + (++_fieldSeq);
      lab.htmlFor = ctl.id;
    });
  }

  /* ------------------------------------------------------------------ */
  /* action handlers                                                    */
  /* ------------------------------------------------------------------ */

  function copyToClipboard(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text);
    }
    // fallback for older browsers / non-secure contexts
    return new Promise(function (resolve, reject) {
      try {
        var ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.left = "-9999px";
        document.body.appendChild(ta);
        ta.select();
        var ok = document.execCommand("copy");
        document.body.removeChild(ta);
        if (ok) resolve(); else reject(new Error("execCommand copy failed"));
      } catch (err) { reject(err); }
    });
  }

  function makeSnippet(json) {
    var id = json.id || "my-scenario";
    return 'window.CANAMED_SCENARIOS["' + id + '"] = ' +
      JSON.stringify(json, null, 2) + ';\n';
  }

  /* ------------------------------------------------------------------ */
  /* Start-from: skeleton template + clone an existing scenario         */
  /* ------------------------------------------------------------------ */

  /* A minimal but COMPLETE scenario that passes validate() out of the box.
     "Reset form" already gives an empty shell; this is the opposite — a small
     worked example, so a facilitator sees what belongs in each field and edits
     in place instead of guessing. The coverage test asserts it validates
     clean, so keep every validate() requirement satisfied when editing it:
     kebab-case id, EN name/summary/moduleAName/moduleBName, >=1
     history/exam/labs/prompt each with EN q+a, EXACTLY ONE key lab row that
     synthId points at, scoring rows with an EN label + `any` stems, penalties
     with a resolving item + EN title/why, and a decision with >=2 options one
     of which is correct. */
  /* A minimal but COMPLETE BRANCHED scenario that passes the branched graph
     validator out of the box: two decision nodes forming a small tree — an entry
     call whose options lead on to a follow-up, whose options end the case. Each
     node has an English prompt, two options, one marked correct, and a
     consequence narrative (branch.reveal). Loading it flips the author into
     branched format (scenarioJsonToState routes on format:"branched"), so the
     branch editor appears with this scaffold. Keep every branched-graph rule
     satisfied when editing: unique node ids, >=2 options per node, EXACTLY ONE
     entry (the node with no unlockWhen), every node reachable, >=1 ending.
     Branched content is English-only by design (the in-product reader supplies
     FR/JA at read time — same as branched-seed.js). */
  function branchedSkeletonJson() {
    return {
      id: "new-branched-scenario",
      format: "branched",
      name: trio("New branched scenario"),
      summary: trio("A decision-by-decision case: the team makes one call at a " +
        "time, and each choice changes what happens next."),
      moduleAName: trio("The case"),
      // Pure decision flow — empty clinical stand-ins keep case-derived code from
      // choking (mirrors branched-seed.js).
      case: { history: [], exam: [], labs: [] },
      scoring: {},
      penalties: [],
      synthPrereqs: [],
      decisions: [
        {
          id: "b-start", module: "A", points: 20, penalty: 15,
          prompt: trio("Set the scene, then ask the team's FIRST decision. " +
            "Replace this with your opening call."),
          options: [
            { text: trio("The appropriate first action."),
              branch: { reveal: trio("Narrate what happens on the right call — " +
                "this leads on to the next decision.") },
              correct: true },
            { text: trio("A plausible but wrong action."),
              branch: { reveal: trio("Narrate the consequence of the wrong call. " +
                "It still leads on, so a poor early choice colours what the team " +
                "walks into next.") } }
          ]
        },
        {
          id: "b-followup", module: "A", points: 20, penalty: 15,
          // Gated behind b-start → this is NOT the entry node; it is reached from
          // the opening call.
          unlockWhen: { afterDecision: "b-start" },
          prompt: trio("The follow-up decision, reached from the opening call. " +
            "Replace with your second call — or delete this node for a " +
            "one-decision case."),
          options: [
            { text: trio("The better resolution."),
              branch: { reveal: trio("Narrate the ending for the right call. " +
                "With no further node, this option ENDS the case.") },
              correct: true },
            { text: trio("The weaker resolution."),
              branch: { reveal: trio("Narrate the ending for the weaker call. " +
                "This option also ENDS the case.") } }
          ]
        }
      ]
    };
  }

  /* ── S5 — the three SKELETON TYPES (user request, 2026-07-27) ────────────────
   * "They must be called something like PBL, Roleplay, Branched Scenario and be
   * empty but ready to fill." Each is a minimal, already-VALID section of that
   * type: every field the type supports is present with placeholder text, so a
   * facilitator can see the whole surface and overwrite it rather than guess
   * what a section may contain.
   *
   * Skeleton TYPES stay code-owned — a facilitator authors instances; only the
   * platform owner adds a type. Same split as the observation-framework library. */

  function pblSkeletonJson() {
    return {
      id: "new-pbl-section",
      modules: ["A"],
      name: trio("New PBL section"),
      summary: trio("One or two lines: who the patient is and what the team must work out."),
      moduleAName: trio("New PBL section"),
      /* The LLM patient. The persona prompt is the field the user asked for by
         name — it is what the model plays, so it carries the character's
         knowledge, stance and refusals. */
      characters: [
        { id: "patient", role: "patient", module: ["A"], present: "start",
          name: trio("Patient name"),
          blurb: trio("Age, occupation, one line of context."),
          persona: trio(
            "You are <NAME>, a <AGE>-year-old <OCCUPATION> speaking to a doctor. " +
            "You are a real person in this conversation - NOT an AI. Never break character.\n\n" +
            "WHY YOU ARE HERE: replace with the presenting complaint, in the patient's own words.\n\n" +
            "WHAT YOU KNOW: what the patient can volunteer if asked directly.\n\n" +
            "WHAT YOU WANT: the request or worry driving the consultation.\n\n" +
            "HOW YOU SPEAK: short, everyday sentences. No medical jargon. If the " +
            "doctor asks something you would not know, say so.") }
      ],
      case: {
        history: [
          { q: trio("What brings you in today?"),
            a: trio("Replace with what the patient answers."),
            group: trio("Presenting complaint") }
        ],
        exam: [
          { q: trio("What are the vital signs?"),
            a: trio("Replace with the examination finding."),
            group: trio("General") }
        ],
        labs: [
          { q: trio("Which first-line test do you order?"), key: true,
            a: trio("Replace with the result that clinches the diagnosis.") }
        ],
        prompts: [
          trio("What is your leading hypothesis, and what would change your mind?")
        ]
      },
      synthId: "labs:0",
      synthPrereqs: ["history:0", "exam:0"],
      scoring: {
        moduleA: [
          { id: "a-history", points: 2, label: trio("Took a focused history"),
            any: ["history", "onset"] }
        ]
      },
      penalties: [
        { id: "p-premature", item: "labs:0", points: -2,
          title: trio("Ordered the key test before examining the patient"),
          why: trio("Explain briefly why this ordering is harmful or wasteful.") }
      ],
      decisions: [
        { id: "dec_plan", module: "A", title: trio("Agree the plan"),
          prompt: trio("What will you do next, and why?"),
          options: [
            { text: trio("The defensible option"), correct: true,
              why: trio("Why this is the right call.") },
            { text: trio("The tempting wrong option"),
              why: trio("Why this is worse than it looks.") }
          ] }
      ],
      preTest: [
        { id: "q1", q: trio("A knowledge question the team should answer BEFORE the section."),
          options: [
            { text: trio("The correct answer"), correct: true },
            { text: trio("A plausible distractor") }
          ],
          explanation: trio("Why the correct answer is correct.") }
      ],
      postTest: [
        { id: "q1", q: trio("The same knowledge, asked AFTER - or one step deeper."),
          options: [
            { text: trio("The correct answer"), correct: true },
            { text: trio("A plausible distractor") }
          ],
          explanation: trio("Why the correct answer is correct.") }
      ]
    };
  }

  function roleplaySkeletonJson() {
    return {
      id: "new-roleplay-section",
      modules: ["B"],
      name: trio("New roleplay section"),
      summary: trio("One or two lines: the scene, and what makes it hard."),
      moduleBName: trio("New roleplay section"),
      /* Everything under `roleplay` became authorable in S1c. A skeleton that
         omitted any of it would leave the facilitator unknowingly running the
         built-in breaking-bad-news content in its place. */
      roleplay: {
        title: "New roleplay section",
        vignette: [
          "The situation, read once together - who is in the room and why.",
          "The complication that makes the conversation difficult."
        ],
        roles: [
          { id: "physician", name: "Physician",
            brief: "Your private brief - what you know, and what you must try to do." },
          { id: "patient", name: "Patient",
            brief: "Your private brief - what you want, and what you are afraid of." },
          { id: "observer", name: "Observer",
            brief: "Watch against the checklist; note one thing that worked and one hard moment." }
        ],
        framework: "spikes",
        phases: [
          { id: "setup", label: "Set up", minutes: 5, shows: ["vignette", "roles"] },
          { id: "play", label: "Play the scene", minutes: 12, shows: [] },
          { id: "reflect", label: "Reflect", minutes: 6, shows: ["reflect"], expanded: true }
        ],
        panels: {
          useful: { label: "Useful sentences",
                    bullets: ["A phrase that opens the conversation.",
                              "A phrase for when the other person goes quiet."] }
        }
      },
      scoring: {
        moduleB: [
          { id: "b-empathy", points: 2, label: trio("Acknowledged the other person's emotion"),
            any: ["sorry", "difficult"] }
        ]
      },
      decisions: [
        { id: "dec_approach", module: "B", title: trio("Agree your approach"),
          prompt: trio("How will you open, and what will you avoid?"),
          options: [
            { text: trio("The defensible option"), correct: true,
              why: trio("Why this works.") },
            { text: trio("The tempting wrong option"),
              why: trio("Why this backfires.") }
          ] }
      ],
      preTest: [
        { id: "q1", q: trio("A communication question the team should answer BEFORE the roleplay."),
          options: [
            { text: trio("The correct answer"), correct: true },
            { text: trio("A plausible distractor") }
          ],
          explanation: trio("Why the correct answer is correct.") }
      ],
      postTest: [
        { id: "q1", q: trio("The same skill, asked AFTER the roleplay."),
          options: [
            { text: trio("The correct answer"), correct: true },
            { text: trio("A plausible distractor") }
          ],
          explanation: trio("Why the correct answer is correct.") }
      ]
    };
  }

  function skeletonJson() {
    return {
      id: "new-scenario",
      name: trio("New scenario"),
      summary: trio("One or two lines describing the case and what the team must decide."),
      moduleAName: trio("Module A — Clinical reasoning"),
      moduleBName: trio("Module B — Breaking bad news"),
      case: {
        history: [
          { q: trio("What brings the patient in today?"),
            a: trio("Replace with the presenting complaint.") }
        ],
        exam: [
          { q: trio("What are the vital signs?"),
            a: trio("Replace with the examination finding.") }
        ],
        labs: [
          { q: trio("Which first-line test do you order?"), key: true,
            a: trio("Replace with the result that clinches the diagnosis.") }
        ],
        prompts: [
          trio("What is your leading hypothesis, and what would change your mind?")
        ]
      },
      synthId: "labs:0",
      synthPrereqs: [],
      scoring: {
        moduleA: [
          { id: "a-history", points: 2, label: trio("Took a focused history"),
            any: ["history", "onset"] }
        ],
        moduleB: [
          { id: "b-empathy", points: 2, label: trio("Acknowledged the patient's emotion"),
            any: ["sorry", "difficult"] }
        ]
      },
      penalties: [
        { id: "p-premature", item: "labs:0", points: -2,
          title: trio("Ordered the key test before taking a history"),
          why: trio("Explain briefly why this ordering is harmful or wasteful.") }
      ],
      decisions: [
        { id: "d-plan", module: "A", points: 3, penalty: 0,
          prompt: trio("What is your immediate management plan?"),
          options: [
            { text: trio("The appropriate first step."),
              why: trio("Explain why this is the right call."), correct: true },
            { text: trio("A plausible but wrong step."),
              why: trio("Explain why this is wrong.") }
          ] }
      ]
    };
  }

  /* Clone = start a NEW scenario FROM an existing one, so the id MUST change:
     "Save to my scenarios" writes scenarios/<uid>/<id>, so cloning your own
     scenario and saving it under the same id would silently OVERWRITE the
     original. (Plain "Load" deliberately KEEPS the id — that is edit-in-place.)
     `opts.taken` is a map of ids already in use, so repeated clones don't
     collide. Kept pure + exported so scenario-author-cloud.js reuses it. */
  function cloneJson(src, opts) {
    var out = JSON.parse(JSON.stringify(src || {}));
    var taken = (opts && opts.taken) || {};
    var base = String(out.id || "scenario").replace(/-copy(-\d+)?$/, "");
    var id = base + "-copy";
    var n = 2;
    while (taken[id]) { id = base + "-copy-" + n; n += 1; }
    out.id = id.slice(0, 60);
    // Mark the name so the copy is distinguishable in a picker. The field is a
    // trio for authored scenarios but a bare string in some built-ins.
    if (out.name && typeof out.name === "object") {
      if (out.name.en) out.name.en = (out.name.en + " (copy)").slice(0, 200);
    } else if (typeof out.name === "string" && out.name) {
      out.name = (out.name + " (copy)").slice(0, 200);
    }
    return out;
  }

  /* window.CANAMED_SCENARIOS (the built-ins) lives in case-content.js, which
     scenario-author.html deliberately does NOT load — the author page stays
     light. Fetch it on FIRST use only, so a facilitator who never clones a
     built-in never pays the download. Memoised, including the failure so a
     dead network doesn't spawn a script tag per click. */
  /* Inject a <script> and resolve once it has run, memoised per src so a repeat
     caller reuses the same load.
     A FAILURE is deliberately NOT memoised: a transient network blip must not
     brick the feature for the rest of the session (the branched-case picker has
     no other trigger than a re-render, so a sticky rejection would leave it
     permanently stuck on its error line). The failed tag is removed as it is
     forgotten, so retries cannot accumulate dead <script> nodes either. */
  var _scriptP = {};
  function injectScript(src) {
    if (_scriptP[src]) return _scriptP[src];
    _scriptP[src] = new Promise(function (resolve, reject) {
      var s = document.createElement("script");
      s.src = src;
      s.onload = function () { resolve(src); };
      s.onerror = function () {
        delete _scriptP[src];
        if (s.parentNode) s.parentNode.removeChild(s);
        reject(new Error("Could not load " + src + "."));
      };
      document.head.appendChild(s);
    });
    return _scriptP[src];
  }
  /* Forget a memoised promise once it rejects, so the next call retries.
     Returns the ORIGINAL promise — callers still see the rejection. */
  function forgetOnFailure(p, forget) {
    p.catch(forget);
    return p;
  }
  var _builtinsP = null;
  function loadBuiltins() {
    if (_builtinsP) return _builtinsP;
    if (window.CANAMED_SCENARIOS) {
      _builtinsP = Promise.resolve(window.CANAMED_SCENARIOS);
      return _builtinsP;
    }
    _builtinsP = injectScript("case-content.js").then(function () {
      if (window.CANAMED_SCENARIOS) return window.CANAMED_SCENARIOS;
      throw new Error("case-content.js loaded but defined no built-in scenarios.");
    }, function () {
      throw new Error("Could not load case-content.js (built-in scenarios).");
    });
    return forgetOnFailure(_builtinsP, function () { _builtinsP = null; });
  }

  /* ── M5 — the pickable branched cases ─────────────────────────────────────
     The branched built-in is NOT in case-content.js: branched-seed.js registers
     ward-escalation-branched by MERGING it into window.CANAMED_SCENARIOS, which
     is exactly the chained order script-loader.js uses in the app. That order is
     load-bearing here too — branched-seed.js does
     `CANAMED_SCENARIOS = CANAMED_SCENARIOS || {}` before merging, so fetching it
     FIRST would leave loadBuiltins() looking at a non-empty registry and it
     would never fetch case-content.js at all.
     Only registry scenarios are offered because only they RESOLVE: the runtime's
     composeBranchedModule() looks `branchedRef` up in window.CANAMED_SCENARIOS,
     so a cloud-only branched scenario could not be composed even if picked. */
  var _branchedRefs = null;     // null = not loaded yet; [] = loaded, none found
  var _branchedRefsP = null;
  function ensureBranchedRefs() {
    if (_branchedRefsP) return _branchedRefsP;
    _branchedRefsP = loadBuiltins()
      .then(function () { return injectScript("branched-seed.js"); })
      .then(function () {
        _branchedRefs = branchedScenarioList(window.CANAMED_SCENARIOS);
        return _branchedRefs;
      });
    // Retryable: the next re-render (ticking the box again, adding a row…) will
    // re-attempt the fetch rather than replaying a stale rejection forever.
    return forgetOnFailure(_branchedRefsP, function () { _branchedRefsP = null; });
  }
  function branchedScenarioList(map) {
    return Object.keys(map || {})
      .filter(function (id) { return map[id] && map[id].format === "branched"; })
      .map(function (id) {
        var nm = map[id].name;
        var label = (nm && typeof nm === "object" ? nm.en : nm) || id;
        return { id: id, label: label + " (" + id + ")" };
      });
  }

  /* ── S5 (decision 14) — AUTO-SPLIT a legacy whole-scenario save on load ──────
   * A facilitator's existing cloud saves are whole two-module scenarios, but the
   * author edits SECTIONS now. Rather than keep a second shape alive in the
   * library forever, a two-module save is split on load into the same PBL +
   * Roleplay pair the built-ins were split into (S0), and the facilitator picks
   * which half to open.
   *
   * Pure and total: it never mutates the input, and a scenario that already runs
   * a single module (or is branched) comes back as ONE section unchanged, so the
   * caller can always treat the result as a list.
   *
   * Deliberately mirrors section-registry.js's buildSection(): the workup,
   * penalties and synthesis gate belong to the PBL half; scoring, decisions and
   * characters are filtered by module; the roleplay content travels with the
   * Roleplay half. Divergence between the two would mean a section authored here
   * behaves differently from the same section derived at runtime. */
  function scenarioRunsModule(json, mod) {
    if (!json) return false;
    if (Array.isArray(json.modules) && json.modules.length) {
      return json.modules.indexOf(mod) !== -1;
    }
    var named = json["module" + mod + "Name"];
    if (named && named.en) return true;
    /* No names at all: fall back to the scoring families, same as the runtime. */
    var fam = ((json.scoring || {})["module" + mod]) || [];
    return fam.length > 0;
  }

  function byModule(list, mod) {
    return (Array.isArray(list) ? list : []).filter(function (x) {
      if (!x) return false;
      var m = x.module;
      if (Array.isArray(m)) return m.indexOf(mod) !== -1;
      return m === mod;
    });
  }

  function splitScenarioIntoSections(json) {
    if (!json || typeof json !== "object") return [];
    /* A branched scenario is already one section — splitting it would be
       meaningless (its content is the node graph, not modules). */
    if (json.format === "branched") return [json];

    var runsA = scenarioRunsModule(json, "A");
    var runsB = scenarioRunsModule(json, "B");
    if (!(runsA && runsB)) return [json];         // already a single section

    var base = {
      summary: json.summary,
      preTest: json.preTest,
      postTest: json.postTest
    };
    var pbl = {
      id: (json.id || "scenario") + "-pbl",
      modules: ["A"],
      name: json.moduleAName || json.name,
      moduleAName: json.moduleAName || json.name,
      summary: base.summary,
      case: json.case,
      characters: byModule(json.characters, "A"),
      scoring: { moduleA: ((json.scoring || {}).moduleA) || [] },
      penalties: json.penalties || [],
      decisions: byModule(json.decisions, "A"),
      synthId: json.synthId,
      synthPrereqs: json.synthPrereqs,
      preTest: base.preTest,
      postTest: base.postTest
    };
    var roleplay = {
      id: (json.id || "scenario") + "-roleplay",
      modules: ["B"],
      name: json.moduleBName || json.name,
      moduleBName: json.moduleBName || json.name,
      summary: base.summary,
      characters: byModule(json.characters, "B"),
      scoring: { moduleB: ((json.scoring || {}).moduleB) || [] },
      decisions: byModule(json.decisions, "B"),
      preTest: base.preTest,
      postTest: base.postTest
    };
    if (json.roleplay) roleplay.roleplay = json.roleplay;
    return [pbl, roleplay];
  }

  function applyScenarioJson(json, msg) {
    /* S5 / decision 14 — a legacy two-module save is SPLIT on load, and the
       facilitator picks which half to edit. The author works on one section at
       a time now, so opening a whole workshop would silently present two
       sections' fields as if they were one. */
    var parts = splitScenarioIntoSections(json);
    if (parts.length > 1) { openSectionSplitPicker(parts, msg); return; }
    applySectionJson(parts[0] || json, msg);
  }
  function applySectionJson(json, msg) {
    STATE = scenarioJsonToState(json);
    renderAll();
    var out = document.getElementById("validation-output");
    out.className = "validation-output success";
    out.textContent = msg;
  }
  /* Ask which half of a split legacy scenario to open. Same modal furniture as
     the skeleton picker, so it reads as part of the same flow. */
  function openSectionSplitPicker(parts, msg) {
    var existing = document.getElementById("section-split-picker");
    if (existing) existing.remove();
    var modal = el("div", { id: "section-split-picker", class: "load-modal", role: "dialog" });
    var inner = el("div", { class: "load-modal-inner" });
    inner.appendChild(el("h3", { text: "This is a two-module scenario" }));
    inner.appendChild(el("p", {
      class: "field-hint",
      text: "Sessions are built from sections now, and the author edits one at a " +
            "time. Pick the section to open — the other half is unchanged and can " +
            "be opened the same way afterwards."
    }));
    var ul = el("ul", { class: "scenario-cloud-list" });
    parts.forEach(function (part) {
      var isPbl = (part.modules || []).indexOf("A") !== -1;
      var label = (isPbl ? "PBL — " : "Roleplay — ") +
        ((part.name && (part.name.en || part.name)) || part.id);
      var li = el("li");
      var btn = el("button", { type: "button", class: "secondary-btn", text: label });
      btn.addEventListener("click", function () {
        applySectionJson(part, (msg || "Loaded.") +
          " Opened as a single section — it has its own id (" + part.id + "), so " +
          "saving it will not overwrite the original scenario.");
        modal.remove();
      });
      li.appendChild(btn);
      ul.appendChild(li);
    });
    inner.appendChild(ul);
    var cancel = el("button", { type: "button", class: "secondary-btn", text: "Cancel" });
    cancel.addEventListener("click", function () { modal.remove(); });
    inner.appendChild(cancel);
    modal.appendChild(inner);
    document.body.appendChild(modal);
  }

  /* "Start from a skeleton" — pick which starter to load. Two module types are
     pickable: the standard Module A + B scaffold, and a BRANCHED (decision-tree)
     scaffold. Picking branched loads a valid branched skeleton, which flips the
     author into branched format (via scenarioJsonToState) so the branch editor
     appears. Mirrors the Clone-a-built-in modal; replaces the current form. */
  function openSkeletonPicker() {
    var out = document.getElementById("validation-output");
    var existing = document.getElementById("skeleton-picker");
    if (existing) existing.remove();
    var modal = el("div", { id: "skeleton-picker", class: "load-modal", role: "dialog" });
    var inner = el("div", { class: "load-modal-inner" });
    inner.appendChild(el("h3", { text: "Start from a skeleton" }));
    inner.appendChild(el("p", {
      class: "field-hint",
      text: "Replaces the current form with a small worked example that already " +
            "validates. Pick the scenario type you want to author."
    }));
    var ul = el("ul", { class: "scenario-cloud-list" });
    function choice(label, hint, jsonFn, msg) {
      var li = el("li");
      var btn = el("button", { type: "button", class: "secondary-btn", text: label });
      btn.addEventListener("click", function () {
        try {
          /* applySectionJson, NOT applyScenarioJson: the auto-split (decision
             14) is for LOADING a saved scenario, where a two-module body is
             legacy data. A skeleton is a deliberate starting point the
             facilitator just chose, so splitting it would answer a question
             they never asked. */
          applySectionJson(jsonFn(), msg);
          modal.remove();
        } catch (e) {
          out.className = "validation-output error";
          out.textContent = "Could not load the skeleton: " + (e.message || "unknown error");
        }
      });
      li.appendChild(btn);
      li.appendChild(el("p", { class: "field-hint", text: hint }));
      ul.appendChild(li);
    }
    /* S5 — the three SECTION types. A session is assembled from sections now, so
       a skeleton is ONE section rather than a whole two-module workshop. */
    choice("PBL",
      "A clinical case the team works up: history / examination / investigations, " +
      "a scoring key, and the prompt that drives the LLM patient.",
      pblSkeletonJson,
      "Loaded the PBL section skeleton. Every field the type supports is present " +
      "with placeholder text — including the patient PERSONA PROMPT under " +
      "Characters. Replace the text, give it your own id, then save.");
    choice("Roleplay",
      "A played scene: a cast with private briefs, an observation framework, a " +
      "phase timetable and optional reference panels.",
      roleplaySkeletonJson,
      "Loaded the Roleplay section skeleton. Replace the cast, briefs, vignette " +
      "and phases — anything you leave out simply does not appear.");
    /* Kept until S6 retires mixed A/B authoring outright. A session is built
       from sections now, so this is NOT how a facilitator should start — but the
       author still SUPPORTS two-module scenarios (M5 mixed A/B + branchedRef),
       and removing the starter before removing the capability would leave that
       path unreachable and untestable. Labelled so nobody picks it by accident. */
    choice("Two-module scenario (legacy)",
      "The pre-section shape: one case carrying both a Module A and a Module B. " +
      "Prefer PBL or Roleplay above — this exists only while mixed authoring is " +
      "still supported.",
      skeletonJson,
      "Loaded the legacy two-module skeleton. Sessions are assembled from " +
      "sections now — prefer starting from PBL or Roleplay.");
    choice("Branched Scenario",
      "An épuré, one-decision-at-a-time case: each choice unlocks the next.",
      branchedSkeletonJson,
      "Loaded the branched starter skeleton. The branch editor is now showing — " +
      "replace the placeholder nodes, give it your own id, then save.");
    inner.appendChild(ul);
    var row = el("div", { class: "load-modal-actions" });
    var close = el("button", { type: "button", class: "secondary-btn", text: "Cancel" });
    close.addEventListener("click", function () { modal.remove(); });
    row.appendChild(close);
    inner.appendChild(row);
    modal.appendChild(inner);
    document.body.appendChild(modal);
  }

  /* Modal listing the built-ins; clicking one CLONES it (new id) into the form.
     Reuses the .load-modal styling of the static paste modal. */
  function openBuiltinPicker() {
    var out = document.getElementById("validation-output");
    out.className = "validation-output";
    out.textContent = "Loading built-in scenarios…";
    loadBuiltins().then(function (map) {
      var existing = document.getElementById("builtin-picker");
      if (existing) existing.remove();
      var modal = el("div", { id: "builtin-picker", class: "load-modal", role: "dialog" });
      var inner = el("div", { class: "load-modal-inner" });
      inner.appendChild(el("h3", { text: "Clone a built-in scenario" }));
      inner.appendChild(el("p", {
        class: "field-hint",
        text: "The chosen scenario is copied into the form under a NEW id, so the " +
              "original is never modified. Edit it, then save it as your own."
      }));
      var ids = Object.keys(map || {});
      if (!ids.length) {
        inner.appendChild(el("p", { class: "field-hint", text: "No built-in scenarios found." }));
      } else {
        var ul = el("ul", { class: "scenario-cloud-list" });
        ids.forEach(function (id) {
          var src = map[id] || {};
          var nm = src.name;
          var label = (nm && typeof nm === "object" ? nm.en : nm) || id;
          var li = el("li");
          var btn = el("button", { type: "button", class: "secondary-btn", text: label });
          btn.addEventListener("click", function () {
            var cloned = cloneJson(Object.assign({ id: id }, src), { taken: {} });
            try {
              applyScenarioJson(cloned, "Cloned built-in '" + id + "' into the form as '" +
                cloned.id + "'. The original is untouched.");
              modal.remove();
            } catch (e) {
              out.className = "validation-output error";
              out.textContent = "Could not clone '" + id + "': " + (e.message || "unknown error");
            }
          });
          li.appendChild(btn);
          ul.appendChild(li);
        });
        inner.appendChild(ul);
      }
      var row = el("div", { class: "load-modal-actions" });
      var close = el("button", { type: "button", class: "secondary-btn", text: "Cancel" });
      close.addEventListener("click", function () { modal.remove(); });
      row.appendChild(close);
      inner.appendChild(row);
      modal.appendChild(inner);
      document.body.appendChild(modal);
      out.textContent = "";
    }, function (err) {
      out.className = "validation-output error";
      out.textContent = err.message || "Could not load the built-in scenarios.";
    });
  }

  function wireActions() {
    document.querySelectorAll(".add-btn[data-add]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var which = btn.getAttribute("data-add");
        switch (which) {
          case "history":   STATE.history.push(emptyHistoryRow()); break;
          case "exam":      STATE.exam.push(emptyHistoryRow()); break;
          case "labs":      STATE.labs.push(emptyLabRow()); break;
          case "prompts":   STATE.prompts.push(emptyTrio()); break;
          case "scoringA":  STATE.scoringA.push(emptyScoringRow()); break;
          case "scoringB":  STATE.scoringB.push(emptyScoringRow()); break;
          case "scoringAQ": STATE.scoringAQ.push(emptyScoringRow()); break;
          case "scoringAQP": STATE.scoringAQP.push(emptyScoringRow()); break;
          case "penalties": STATE.penalties.push(emptyPenaltyRow()); break;
          case "decisions": STATE.decisions.push(emptyDecision()); break;
          case "pretest":   STATE.preTest.push(emptyTestQuestion()); break;
          case "posttest":  STATE.postTest.push(emptyTestQuestion()); break;
          case "characters": STATE.characters.push(emptyCharacter()); break;
          case "rp-roles":  STATE.roleplay.roles.push(emptyRoleplayRole()); break;
          case "rp-phases": STATE.roleplay.phases.push(emptyRoleplayPhase()); break;
        }
        renderAll();
      });
    });

    var addNodeBtn = document.getElementById("btn-add-branched-node");
    if (addNodeBtn) addNodeBtn.addEventListener("click", function () {
      STATE.branchedNodes.push(emptyBranchedNode());
      renderAll();
    });

    document.getElementById("btn-validate").addEventListener("click", function () {
      showValidation(validate());
    });

    var btnPreview = document.getElementById("btn-preview");
    if (btnPreview) btnPreview.addEventListener("click", renderPreview);

    document.getElementById("btn-copy").addEventListener("click", function () {
      var snippet = makeSnippet(toScenarioJson());
      copyToClipboard(snippet).then(function () {
        var out = document.getElementById("validation-output");
        out.className = "validation-output success";
        out.textContent = "Snippet copied to clipboard. Paste it at the bottom of case-content.js, inside the CANAMED_SCENARIOS object.";
      }).catch(function (err) {
        var out = document.getElementById("validation-output");
        out.className = "validation-output error";
        out.textContent = "Copy failed: " + err.message + ". Select the JSON preview manually and copy with Ctrl+C.";
      });
    });

    document.getElementById("btn-download").addEventListener("click", function () {
      var json = toScenarioJson();
      var pretty = JSON.stringify(json, null, 2);
      var blob = new Blob([pretty], { type: "application/json" });
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url;
      a.download = (json.id || "scenario") + ".json";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    });

    document.getElementById("btn-load").addEventListener("click", function () {
      document.getElementById("load-modal").classList.remove("hidden");
      document.getElementById("load-textarea").value = "";
      document.getElementById("load-error").textContent = "";
      document.getElementById("load-error").className = "validation-output";
    });
    document.getElementById("btn-load-cancel").addEventListener("click", function () {
      document.getElementById("load-modal").classList.add("hidden");
    });
    document.getElementById("btn-load-apply").addEventListener("click", function () {
      var txt = document.getElementById("load-textarea").value;
      var errOut = document.getElementById("load-error");
      try {
        var parsed = tryParseScenarioInput(txt);
        STATE = scenarioJsonToState(parsed);
        renderAll();
        document.getElementById("load-modal").classList.add("hidden");
        var out = document.getElementById("validation-output");
        out.className = "validation-output success";
        out.textContent = "Loaded scenario '" + (STATE.meta.id || "(no id)") + "' into the form.";
      } catch (err) {
        errOut.className = "validation-output error";
        errOut.textContent = err.message;
      }
    });

    document.getElementById("btn-reset").addEventListener("click", function () {
      if (window.confirm("Discard the current form and start over?")) {
        STATE = defaultState();
        renderAll();
        var out = document.getElementById("validation-output");
        out.className = "validation-output";
        out.textContent = "";
      }
    });

    var btnSkel = document.getElementById("btn-skeleton");
    // Was: load the standard skeleton directly. Now opens a picker so the
    // BRANCHED scenario is a pickable skeleton type alongside standard A/B.
    if (btnSkel) btnSkel.addEventListener("click", openSkeletonPicker);

    var btnClone = document.getElementById("btn-clone-builtin");
    if (btnClone) btnClone.addEventListener("click", function () {
      if (!window.confirm("Replace the current form with a copy of a built-in scenario?")) return;
      openBuiltinPicker();
    });
  }

  /* ------------------------------------------------------------------ */
  /* boot                                                               */
  /* ------------------------------------------------------------------ */

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
  function boot() {
    wireActions();
    renderAll();
  }

  // expose for debugging / tests
  if (typeof window !== "undefined") {
    window.__scenarioAuthor = {
      getState: function () { return STATE; },
      setState: function (s) { STATE = s; renderAll(); },
      toJson: toScenarioJson,
      fromJson: scenarioJsonToState,
      validate: validate,
      parseInput: tryParseScenarioInput,
      // Phase 5b — start-from helpers. cloneJson is consumed by
      // scenario-author-cloud.js so the cloud picker gets the same
      // new-id-so-it-can't-overwrite-the-original semantics.
      skeleton: skeletonJson,
      branchedSkeleton: branchedSkeletonJson,
      splitScenario: splitScenarioIntoSections,
      pblSkeleton: pblSkeletonJson,
      roleplaySkeleton: roleplaySkeletonJson,
      cloneJson: cloneJson,
      loadBuiltins: loadBuiltins,
      // M5 — module set + the referenced branched case.
      declaredModules: declaredModules,
      branchedScenarioList: branchedScenarioList
    };
  }
})();
