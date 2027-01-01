/* ===================================================================
 * section-content.js — a Roleplay section's authorable CONTENT
 *
 * Extracted from script.js in S3a: every renderer here is ROOM-ONLY (a
 * roleplay's cast, reference panels, observation framework, title and
 * vignette), so carrying it in the shell spent ~6 KB gzipped of the splash
 * budget on code the splash never runs. The section work had pushed
 * first-party JS+CSS to 342.5 KB against a 337 KB cap; this is the reclaim.
 *
 * Loaded as a HARD ROOM DEPENDENCY, chained into ensureRoomStyles() — which
 * room entry already awaits before revealing the app — so in-room every one of
 * these is present under its bare name. The applyScenario() call sites stay
 * `typeof`-guarded for the splash, where none of it is used.
 *
 * Functions are published on `window` so script.js keeps calling them by bare
 * name (roleplayRoles(), renderObserverChecklist(), …), exactly like
 * pure-utils.js.
 * ================================================================ */

(function (root) {
  "use strict";
  const el = function (id) { return document.getElementById(id); };
  const _curLang = function () {
    return (typeof root._curLang === "function") ? root._curLang() : "en";
  };
  const tc = function (v, lang) {
    return (typeof root.tc === "function") ? root.tc(v, lang) : v;
  };

  /* ── S1c-1 — the roleplay's ROLE SET becomes section data ─────────────────────
   * A Roleplay section's cast used to be hardcoded in three places at once: the
   * four `.role-chip` buttons in index.html, ASSIGN_ROLE_DECK and
   * REPLAY_ROLE_ORDER — so every roleplay in the platform was necessarily
   * physician / patient / family / observer, with Mrs Tanaka's briefs. A
   * facilitator authoring their own roleplay (a pharmacist and a prescriber; a
   * nurse, a relative and two clinicians) had nothing to change.
   *
   * The cast is now ONE list, read from the active section. Defaults reproduce
   * today's four roles exactly — including their i18n keys — so the built-in
   * roleplays are unchanged until a section declares its own.
   *
   * Names and briefs may be given inline by an authored section; the built-ins
   * keep resolving through i18n (`modB.role.<id>.name` / `.brief`), which is
   * where their translations already live. */
  const ROLEPLAY_DEFAULT_ROLES = [
    { id: "physician", nameKey: "modB.role.physician.name", briefKey: "modB.role.physician.brief" },
    { id: "patient",   nameKey: "modB.role.patient.name",   briefKey: "modB.role.patient.brief" },
    { id: "family",    nameKey: "modB.role.family.name",    briefKey: "modB.role.family.brief" },
    { id: "observer",  nameKey: "modB.role.observer.name",  briefKey: "modB.role.observer.brief" }
  ];
  /* The cast of the roleplay section this session runs. An authored section
     supplies `roleplay.roles`; anything it omits falls back to the default entry
     with the same id, so a section may rename one role without restating all of
     them. Ids are validated (they become DOM data-role values and RTDB keys). */
  function roleplayRoles() {
    const declared = (typeof window !== "undefined") && window.CURRENT_SECTION_ROLEPLAY;
    const list = declared && Array.isArray(declared.roles) ? declared.roles : null;
    if (!list || !list.length) return ROLEPLAY_DEFAULT_ROLES.slice();
    const out = [];
    list.forEach(r => {
      const id = r && typeof r.id === "string" ? r.id.trim() : "";
      if (!/^[a-z][a-z0-9_-]{0,23}$/.test(id)) return;   // DOM + RTDB safe
      if (out.some(o => o.id === id)) return;            // a duplicate would break the deck
      const base = ROLEPLAY_DEFAULT_ROLES.find(d => d.id === id) || {};
      out.push({ id: id,
                 name: r.name || null, nameKey: base.nameKey || null,
                 brief: r.brief || null, briefKey: base.briefKey || null });
    });
    /* A declaration that resolves to NOTHING usable (all ids malformed) falls
       back rather than leaving a roleplay with no cast at all. */
    return out.length ? out : ROLEPLAY_DEFAULT_ROLES.slice();
  }
  function roleplayRoleIds() { return roleplayRoles().map(r => r.id); }
  function roleplayRole(id) { return roleplayRoles().find(r => r.id === id) || null; }

  /* Rebuild the chip row from the section's cast. A no-op when the row already
     shows it, so the built-in roleplays keep their hand-authored chips and i18n
     attributes; the names count as well as the ids, or an own case that renames
     the shipped roles would keep the names of the case before. Built with
     createElement + textContent, never innerHTML — a role name is
     facilitator-authored text. */
  function renderRoleChips() {
    const row = document.querySelector("#modB-role-picker .role-chip-row");
    if (!row) return;
    const nameOf = r => r.name ? String(tc(r.name, _curLang())) : "";
    const keyOf = cast => cast.map(r => r.id + "=" + (nameOf(r) || r.nameKey || r.id)).join("\n");
    const cast = roleplayRoles();
    if (keyOf(cast) === (row._cast || keyOf(ROLEPLAY_DEFAULT_ROLES))) return;
    row._cast = keyOf(cast);

    row.textContent = "";
    cast.forEach(r => {
      const b = document.createElement("button");
      b.className = "role-chip";
      b.type = "button";
      b.setAttribute("data-role", r.id);
      b.setAttribute("role", "radio");
      b.setAttribute("aria-checked", "false");
      const span = document.createElement("span");
      span.className = "role-chip-name";
      if (!r.name && r.nameKey) span.setAttribute("data-i18n", r.nameKey);
      span.textContent = nameOf(r) || r.id;
      b.appendChild(span);
      row.appendChild(b);
    });
    _translate(row);
    /* The picker wires its listeners once, over the chips that existed then —
       re-arm it against the new ones. */
    const picker = el("modB-role-picker");
    if (picker) picker._wired = false;
    if (typeof root.initRolePicker === "function") root.initRolePicker();
  }

  /* ── S1c-2 — the roleplay's REFERENCE PANELS become optional section data ─────
   * The four panels behind the roleplay toolbar (historical context, guidelines,
   * recap, useful sentences) are static case-specific prose in index.html, shown
   * to every roleplay regardless of the case — so a facilitator's own roleplay
   * still displayed France/Japan disclosure history.
   *
   * Decision 11: every panel is OPTIONAL. A section fills what it wants; an
   * unfilled panel DISAPPEARS (button and all) rather than rendering blank.
   *
   * Built-ins are untouched by construction: a section that declares no `panels`
   * key at all leaves the shipped markup exactly as authored — same no-op
   * discipline as renderRoleChips(). Declaring `panels` opts INTO full control,
   * so an authored section shows only its own panels.
   *
   * Panel content shape (all fields optional):
   *   { label: "…", paragraphs: ["…"], bullets: ["…"] }                        */
  const ROLEPLAY_PANEL_IDS = ["history", "guidelines", "recap", "useful"];

  function roleplayPanels() {
    const rp = (typeof window !== "undefined") && window.CURRENT_SECTION_ROLEPLAY;
    return (rp && typeof rp.panels === "object" && rp.panels) ? rp.panels : null;
  }
  /* Fill one panel from data. Text only — createElement + textContent, never
     innerHTML: every string here is facilitator-authored. */
  function _fillRoleplayPanel(node, spec) {
    node.textContent = "";
    const lang = (typeof _curLang === "function") ? _curLang() : "en";
    const str = v => (typeof v === "object" && typeof tc === "function")
      ? tc(v, lang) : String(v == null ? "" : v);
    if (spec.label) {
      const p = document.createElement("p");
      const strong = document.createElement("strong");
      strong.textContent = str(spec.label);
      p.appendChild(strong);
      node.appendChild(p);
    }
    (Array.isArray(spec.paragraphs) ? spec.paragraphs : []).forEach(t => {
      const p = document.createElement("p");
      p.textContent = str(t);
      node.appendChild(p);
    });
    if (Array.isArray(spec.blocks) && spec.blocks.length) {
      const grid = document.createElement("div");
      grid.className = "ref-blocks";
      spec.blocks.forEach(b => { if (b) grid.appendChild(_refBlock(b, str)); });
      node.appendChild(grid);
    }
    if (Array.isArray(spec.bullets) && spec.bullets.length) {
      const ul = document.createElement("ul");
      ul.className = "info-list";
      spec.bullets.forEach(t => {
        const li = document.createElement("li");
        li.textContent = str(t);
        ul.appendChild(li);
      });
      node.appendChild(ul);
    }
  }
  /* A panel's `blocks`: one per country (or option), each answering the same
     questions, laid side by side where there is room and stacked on a phone.
       { title, items: [{ label, text: "…" | ["…"] }], links: [{ text, url }] }
     Text only, like the rest; a link is kept only if it is https. */
  function _refBlock(spec, str) {
    const box = document.createElement("section");
    box.className = "ref-block";
    const h = document.createElement("h4");
    h.textContent = str(spec.title);
    box.appendChild(h);
    const dl = document.createElement("dl");
    const items = Array.isArray(spec.items) ? spec.items : [];
    items.forEach(it => {
      const row = document.createElement("div");
      const dt = document.createElement("dt");
      dt.textContent = str(it.label);
      row.appendChild(dt);
      [].concat(it.text).forEach(line => {
        const dd = document.createElement("dd");
        dd.textContent = str(line);
        row.appendChild(dd);
      });
      dl.appendChild(row);
    });
    /* Title + one row per question + sources: room.css lines the same question
       up across the blocks with this. */
    box.style.setProperty("--ref-rows", String(items.length + 2));
    box.appendChild(dl);
    const links = (Array.isArray(spec.links) ? spec.links : [])
      .filter(l => l && /^https:\/\//i.test(String(l.url)));
    if (links.length) {
      const p = document.createElement("p");
      p.className = "ref-block-links";
      p.appendChild(document.createTextNode("Sources: "));
      links.forEach((l, i) => {
        if (i) p.appendChild(document.createTextNode(" · "));
        const a = document.createElement("a");
        a.href = l.url;
        a.target = "_blank";
        a.rel = "noopener";
        a.textContent = str(l.text);
        p.appendChild(a);
      });
      box.appendChild(p);
    }
    return box;
  }
  /* ── The PBL toolbar's panels become optional section data too ────────────
   * Same contract as the roleplay's above: `references` absent = the shipped
   * chronic-pain prose stays (built-ins); declared = only the declared panels
   * show, each { label, paragraphs, bullets }. Found live on the Mayumi steps,
   * which showed opioid history and low-back-pain guidelines. */
  const PBL_PANEL_IDS = ["history", "guidelines", "recap"];
  function pblPanels() {
    const refs = (typeof window !== "undefined") && window.CURRENT_SECTION_REFERENCES;
    return (refs && typeof refs === "object") ? refs : null;
  }
  /* The shipped panels, kept from the first time a section replaces them, so a
     session that moves on to a case with none of its own gets them back. Before
     this, the earlier case's panels stayed on screen. */
  const _shippedPanels = {};
  function _keepShippedPanel(node) {
    if (node && !_shippedPanels[node.id]) _shippedPanels[node.id] = Array.from(node.childNodes);
  }
  function _restoreShippedPanels(prefix, ids) {
    ids.forEach(id => {
      const node = el(prefix + "-panel-" + id);
      const btn = el(prefix + "-btn-" + id);
      if (!node || !_shippedPanels[node.id]) return;
      node.replaceChildren.apply(node, _shippedPanels[node.id]);
      if (btn) btn.classList.remove("hidden");
      delete _shippedPanels[node.id];
      _translate(node);               // the language may have changed since
    });
  }
  function renderPblPanels() {
    const panels = pblPanels();
    if (!panels) _restoreShippedPanels("refA", PBL_PANEL_IDS);
    if (!panels) return;              // built-in: leave the shipped markup alone
    PBL_PANEL_IDS.forEach(id => {
      const node = el("refA-panel-" + id);
      _keepShippedPanel(node);
      const btn = el("refA-btn-" + id);
      const spec = panels[id];
      const on = !!(spec && typeof spec === "object");
      if (btn) btn.classList.toggle("hidden", !on);
      if (!node) return;
      if (!on) {
        node.hidden = true;
        node.textContent = "";
        // Closed for its button too, which comes back with the next case.
        if (btn) btn.setAttribute("aria-expanded", "false");
        return;
      }
      _fillRoleplayPanel(node, spec);
    });
  }

  function renderRoleplayPanels() {
    const panels = roleplayPanels();
    if (!panels) _restoreShippedPanels("refB", ROLEPLAY_PANEL_IDS);
    if (!panels) return;              // built-in: leave the shipped markup alone
    ROLEPLAY_PANEL_IDS.forEach(id => {
      const node = el("refB-panel-" + id);
      _keepShippedPanel(node);
      const btn = el("refB-btn-" + id);
      const spec = panels[id];
      const on = !!(spec && typeof spec === "object");
      /* Hide the BUTTON as well as the panel: a toolbar button that opens an
         empty region is worse than an absent one, and the toolbar is a row of
         buttons the accordion wiring walks. */
      if (btn) btn.classList.toggle("hidden", !on);
      if (!node) return;
      if (!on) {
        node.textContent = "";
        node.hidden = true;
        // Closed for its button too, which comes back with the next case.
        if (btn) btn.setAttribute("aria-expanded", "false");
        return;
      }
      _fillRoleplayPanel(node, spec);
    });
  }

  /* ── S1c-3a — the OBSERVATION FRAMEWORK becomes a shipped library ─────────────
   * The observer's tick-list was SPIKES, hardcoded as six <li> in index.html — so
   * an antibiotic-negotiation roleplay handed its observer a breaking-bad-news
   * checklist. Decision 11: the checklist comes from a small library I own (the
   * same rule as the skeleton types — code-owned frameworks, facilitator-owned
   * instances), with a custom escape hatch.
   *
   * A section picks one by id (`roleplay.framework: "calgary-cambridge"`) or
   * supplies its own (`{ label, steps: [{ id, label }] }`). Declaring nothing
   * leaves the shipped SPIKES markup untouched — the same no-op discipline as the
   * chips and panels, so the built-in roleplays cannot regress.
   *
   * SPIKES keeps its i18n keys (its translations already exist). The frameworks
   * added here ship English-only, per the English-canonical policy. */
  const OBSERVATION_FRAMEWORKS = {
    spikes: {
      label: "SPIKES",
      steps: [
        { id: "s",  labelKey: "modB.obs.s" },
        { id: "p",  labelKey: "modB.obs.p" },
        { id: "i",  labelKey: "modB.obs.i" },
        { id: "k",  labelKey: "modB.obs.k" },
        { id: "e",  labelKey: "modB.obs.e" },
        { id: "s2", labelKey: "modB.obs.s2" }
      ]
    },
    "calgary-cambridge": {
      label: "Calgary–Cambridge",
      steps: [
        { id: "cc1", label: "Initiating the session — greeting, agenda, the patient's opening concern" },
        { id: "cc2", label: "Gathering information — open questions first, then focused ones" },
        { id: "cc3", label: "Providing structure — signposting and summarising along the way" },
        { id: "cc4", label: "Building the relationship — acknowledging feelings, involving the patient" },
        { id: "cc5", label: "Explanation and planning — chunked information, checked understanding" },
        { id: "cc6", label: "Closing the session — agreed next step, safety-netting" }
      ]
    },
    "pause-explore-explain-realign": {
      label: "Pause / Explore / Explain / Realign",
      steps: [
        { id: "pe1", label: "Pause — stopped rather than answering the demand straight away" },
        { id: "pe2", label: "Explore — asked what is behind the request" },
        { id: "pe3", label: "Explain — gave the reasoning in plain language, no jargon wall" },
        { id: "pe4", label: "Realign — offered a plan that meets the underlying need" }
      ]
    }
  };
  /* The framework this roleplay observes with, or null to keep the shipped one. */
  function observationFramework() {
    const rp = (typeof window !== "undefined") && window.CURRENT_SECTION_ROLEPLAY;
    const f = rp && rp.framework;
    if (!f) return null;
    if (typeof f === "string") return OBSERVATION_FRAMEWORKS[f] || null;
    if (typeof f === "object" && Array.isArray(f.steps)) {
      const steps = f.steps
        .filter(s => s && typeof s.id === "string" && /^[a-z0-9_-]{1,16}$/i.test(s.id))
        .map(s => ({ id: s.id, label: s.label || s.id }));
      /* Step ids are sessionStorage keys for the observer's private scratchpad;
         a malformed one would silently fail to persist. A custom framework with
         no usable step is ignored rather than emptying the checklist. */
      return steps.length ? { label: f.label || "Observation", steps: steps } : null;
    }
    return null;
  }
  /* A list a section replaces: the shipped lines are set aside, and put back
     for a built-in roleplay later in the same session. True = put back. */
  function _swapList(list, own) {
    if (own) {
      if (!list._shipped) list._shipped = Array.from(list.children);
    } else if (list._shipped) {
      list.replaceChildren(...list._shipped);
      list._shipped = null;
      return true;
    }
    return false;
  }
  function _translate(node) {
    const I = (typeof window !== "undefined") && window.CanamedI18n;
    if (I && typeof I.applyI18n === "function") I.applyI18n(node);
  }
  function renderObserverChecklist() {
    const fw = observationFramework();
    const root = document.getElementById("observer-checklist");
    if (!root) return;
    const ul = root.querySelector("ul");
    if (!ul) return;
    const lang = (typeof _curLang === "function") ? _curLang() : "en";
    /* The shipped title names SPIKES and the two note boxes give examples from
       a bad-news talk: another framework has its own name, and no example. */
    const own = !!fw && fw !== OBSERVATION_FRAMEWORKS.spikes;
    _answerText(root.querySelector("summary [data-i18n], summary [data-shipped-i18n]"),
      own ? ((typeof tc === "function") ? tc(fw.label, lang) : String(fw.label)) : null);
    root.querySelectorAll("textarea").forEach(box => _answerText(box, own ? "" : null));
    const back = _swapList(ul, !!fw);
    if (!own) _translate(root);
    if (!fw) {                       // built-in: the shipped SPIKES list
      if (back) {
        root.dataset.wired = "";
        if (typeof initObserverChecklist === "function") initObserverChecklist();
      }
      return;
    }
    ul.textContent = "";
    fw.steps.forEach(step => {
      const li = document.createElement("li");
      const label = document.createElement("label");
      const box = document.createElement("input");
      box.type = "checkbox";
      box.setAttribute("data-obs", step.id);
      const span = document.createElement("span");
      if (step.labelKey) {
        span.setAttribute("data-i18n", step.labelKey);
        span.textContent = step.labelKey;
      } else {
        span.textContent = (typeof tc === "function") ? tc(step.label, lang) : String(step.label);
      }
      label.appendChild(box);
      label.appendChild(document.createTextNode(" "));
      label.appendChild(span);
      li.appendChild(label);
      ul.appendChild(li);
    });
    if (typeof window !== "undefined" && typeof window.applyI18n === "function") {
      window.applyI18n(ul);
    }
    /* initObserverChecklist() binds its change listeners once, over the boxes
       that existed then — re-arm it against the new ones, or an authored
       framework ticks but never persists. */
    root.dataset.wired = "";
    if (typeof initObserverChecklist === "function") initObserverChecklist();
  }

  /* ── S1c-3b — an authored roleplay declares its own PHASES ────────────────────
   * `MODB_PHASES` is a six-entry literal, its minute budgets live in the markup,
   * and the stepper is six hand-authored <li>. So every roleplay ran the same
   * setup → play → exchange → swap → replay → reflect timetable, which is right
   * for breaking bad news and wrong for, say, a three-beat pharmacy negotiation.
   * Decision 12: the phase list is section data, and WHICH CARDS a phase shows is
   * part of the declaration — the consumer M3b's phase-visibility seam was built
   * for and never had.
   *
   * A phase names the cards it shows by KEY, not by CSS selector:
   *
   *   phases: [ { id: "brief", label: "Brief the room", minutes: 5,
   *               shows: ["vignette", "roles"] },
   *             { id: "play",  label: "Play it",  minutes: 12, shows: ["roles"] },
   *             { id: "debrief", label: "Debrief", minutes: 8,
   *               shows: ["reflect"], expanded: true } ]
   *
   * Keys rather than selectors on purpose: a raw selector from a facilitator can
   * be malformed (querySelectorAll throws) or reach chrome it has no business
   * touching, and a key is something the S5 author UI can offer as a tick box. */
  const ROLEPLAY_CARDS = {
    vignette:  ".vignette",
    roles:     "#modB-role-picker",
    exchange:  ".answers-card-modB-exchange",
    decisions: "#decisions-B",
    swap:      "#modB-swap-card",
    replay:    "#modB-replay-card",
    reflect:   ".answers-card-modB-reflect"
  };
  /* The authored phase list, or null to keep the shipped six. */
  function roleplayPhases() {
    const rp = (typeof window !== "undefined") && window.CURRENT_SECTION_ROLEPLAY;
    const list = rp && Array.isArray(rp.phases) ? rp.phases : null;
    if (!list || !list.length) return null;
    const out = [];
    list.forEach(p => {
      const id = p && typeof p.id === "string" ? p.id.trim() : "";
      /* Phase ids are written to RTDB (rooms/$room/sections/$slot/phase) and read back
         as DOM data-phase values, so they are validated like role ids. */
      if (!/^[a-z][a-z0-9_-]{0,23}$/.test(id)) return;
      if (out.some(o => o.id === id)) return;
      const shows = (Array.isArray(p.shows) ? p.shows : [])
        .filter(k => Object.prototype.hasOwnProperty.call(ROLEPLAY_CARDS, k));
      out.push({ id: id, label: p.label || id,
                 minutes: (typeof p.minutes === "number" && p.minutes > 0) ? p.minutes : null,
                 shows: shows, expanded: !!p.expanded });
    });
    return out.length ? out : null;
  }
  /* The phase config the roleplay actually runs on. Falls back to the shipped
     MODULE_PROGRESS.B untouched, so the built-ins are byte-identical. */
  function modBProgressCfg() {
    const authored = roleplayPhases();
    if (!authored) return MODULE_PROGRESS.B;
    /* EVERY known card gets an entry, including ones no phase shows — an omitted
       card is absent from `sections`, so applyPhaseVisibility never touches it
       and it would stay permanently visible. An empty `phases` array hides it in
       every phase, which is what "the author did not include this" means. */
    const sections = Object.keys(ROLEPLAY_CARDS).map(key => ({
      sel: ROLEPLAY_CARDS[key],
      phases: authored.filter(p => p.shows.indexOf(key) !== -1).map(p => p.id)
    }));
    return {
      stageId: MODULE_PROGRESS.B.stageId,
      phases: authored.map(p => p.id),
      sections: sections,
      columnsSel: MODULE_PROGRESS.B.columnsSel,
      expandedIn: authored.filter(p => p.expanded).map(p => p.id),
      nav: {
        prevId: MODULE_PROGRESS.B.nav.prevId,
        nextId: MODULE_PROGRESS.B.nav.nextId,
        indicatorId: MODULE_PROGRESS.B.nav.indicatorId,
        /* Deliberately no i18n key here — the shipped one reads "Phase {n} / 6"
           and an authored roleplay rarely has six. Count-aware literal instead. */
        indicatorFallback: "Phase {n} / " + authored.length
      }
    };
  }
  /* Rebuild the phase stepper for an authored phase list. No-ops for the
     built-ins, so their hand-authored chips and i18n attributes survive. */
  function renderPhaseStepper() {
    const authored = roleplayPhases();
    const stage = document.getElementById(MODULE_PROGRESS.B.stageId);
    const nav = stage && stage.querySelector(".phase-stepper");
    const list = nav && nav.querySelector(".phase-stepper-list");
    if (!list) return;
    /* The shipped sentence gives the observer a task in "Phase 3". */
    const ask = stage.querySelector(".role-picker-prompt");
    _answerText(ask, authored ? "Pick your role for this roleplay." : null);
    const back = _swapList(list, !!authored);
    if (!authored) {
      if (!back) return;
      nav.setAttribute("data-steps", String(list.children.length));
      if (ask) _translate(ask.parentNode);
      _translate(list);
      nav._wired = false;
      if (typeof initModBPhaseNav === "function") initModBPhaseNav();
      return;
    }
    const lang = (typeof _curLang === "function") ? _curLang() : "en";
    nav.setAttribute("data-steps", String(authored.length));
    list.textContent = "";
    authored.forEach((p, i) => {
      const li = document.createElement("li");
      li.className = "phase-step" + (i === 0 ? " is-current" : "");
      li.setAttribute("data-phase", p.id);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "phase-step-btn";
      const num = document.createElement("span");
      num.className = "phase-step-num";
      num.textContent = String(i + 1);
      const label = document.createElement("span");
      label.className = "phase-step-label";
      label.textContent = (typeof tc === "function") ? tc(p.label, lang) : String(p.label);
      btn.appendChild(num);
      btn.appendChild(label);
      if (p.minutes) {
        const time = document.createElement("span");
        time.className = "phase-step-time";
        time.textContent = p.minutes + " min";
        btn.appendChild(time);
      }
      li.appendChild(btn);
      list.appendChild(li);
    });
    /* initModBPhaseNav() binds one listener PER CHIP, by index, and guards on a
       `_wired` PROPERTY of the stepper node — not a dataset flag. Clearing the
       right one matters: a rebuilt stepper otherwise renders perfectly and is
       completely untappable. Third instance of this class of bug in S1c (role
       picker, observer checklist, now the stepper). */
    nav._wired = false;
    if (typeof initModBPhaseNav === "function") initModBPhaseNav();
  }

  /* ── S1c-3c — the roleplay's TITLE and VIGNETTE become section data ───────────
   * The last hardcoded case-specific block on the roleplay stage: an <h2> reading
   * "Module B — Breaking Bad News: A Cross-Cultural Roleplay" and the situation
   * paragraph naming Mr/Mrs Tanaka-Martin. Both were shown to every roleplay.
   *
   * The heading also carried the "Module B" wording decision 8 retired — a
   * section is "Section k — <title>" now, and its own stage heading should be its
   * own title, not a module label.
   *
   * `vignette` accepts a string or an array of paragraphs, so the situation can
   * be read out in beats. What a section does not declare is the shipped text:
   * left alone, or put back after an own case. */
  function renderRoleplayVignette() {
    const rp = (typeof window !== "undefined") && window.CURRENT_SECTION_ROLEPLAY || {};
    const stage = document.getElementById("stage-2");
    const card = stage && stage.querySelector(".vignette");
    if (!card) return;
    const lang = (typeof _curLang === "function") ? _curLang() : "en";
    const str = v => (v && typeof v === "object" && typeof tc === "function")
      ? tc(v, lang) : String(v == null ? "" : v);

    /* The i18n binding is set aside as well as the text: applyI18n() runs on
       every language switch and would otherwise put the shipped heading
       straight back over the authored one. */
    const h = card.querySelector("h2");
    let back = !rp.title && !!h && !!h.dataset.shippedI18n;
    _answerText(h, rp.title ? str(rp.title) : null);
    if (rp.vignette || card._shipped) {
      const shipped = card._shipped || Array.from(card.querySelectorAll("p"));
      const paras = Array.isArray(rp.vignette) ? rp.vignette : [rp.vignette];
      card._shipped = rp.vignette ? shipped : null;
      /* Replace only the prose, never the whole card — the editorial SVG spot is
         shell decoration and belongs to the layout, not to the section. */
      Array.prototype.slice.call(card.querySelectorAll("p")).forEach(p => p.remove());
      if (rp.vignette) {
        paras.forEach(t => {
          const p = document.createElement("p");
          p.textContent = str(t);
          card.appendChild(p);
        });
      } else {
        shipped.forEach(p => card.appendChild(p));
        back = true;
      }
    }
    if (back) _translate(card);
  }

  /* ── The PBL view follows the section ───────────────────────────────────────
     Found live on the first six-section session (Mayumi, 2026-09-07): a picked
     section re-pointed CASE / SCORING / the cast but the ROOM kept the first
     section's DOM. buildButtons() ran only from wireRoomUI() (room entry) and on
     a language change; the "patient in front of you" card is static markup for
     the default case; the {patientName} strings were interpolated once at load
     — so section 3 greeted Mayumi's team with Mr Lefebvre's workup, vignette and
     chart title. The globals were right, the DOM was stale. Lives here, not in
     script.js, because it is room-only work (the eager bundle is under a byte
     budget) and because the roleplay's twin, renderRoleplayVignette, is here. */
  function renderPblBoard() {
    /* No board on the splash before wireRoomUI(), none in Node. Rebuild from
       the (already rebuilt) CASE, then re-apply this slot's revealed state. */
    if (!document.getElementById("group-history")) return;
    try { if (typeof buildButtons === "function") buildButtons(); } catch (e) {}
    try { if (typeof renderButtons === "function") renderButtons(); } catch (e) {}
    try { if (typeof renderFindings === "function") renderFindings(); } catch (e) {}
  }
  function renderPblVignette() {
    /* A section supplies its own text (its `vignette`, else its blurb); one
       with neither leaves the card alone. textContent — it can be authored. */
    const raw = (typeof window !== "undefined") && window.CURRENT_SECTION_VIGNETTE;
    const p = document.getElementById("modA-vignette-text");
    if (!raw || !p) return;
    const lang = (typeof _curLang === "function") ? _curLang() : "en";
    const text = (typeof raw === "object" && typeof tc === "function") ? tc(raw, lang)
      : (typeof raw === "object" ? raw.en : raw);
    if (!text) return;
    p.textContent = String(text);
  }
  /* The two answer boxes ask what the section's `answerPrompts` say:
       { diagnosis: { label, hint, placeholder }, culture: { … } }
     The keys are the storage keys every PBL section shares, so the answers need
     no path of their own. The shipped texts are the back-pain case's and come
     from i18n; their keys are set aside while a section has its own questions
     (a language change would put them back over ours) and restored after, when
     reapplyPblStrings() fills them in again. */
  function _answerText(node, text) {
    if (!node) return;
    const key = node.getAttribute("data-i18n") || node.dataset.shippedI18n;
    if (text == null) {
      if (node.dataset.shippedI18n) {
        node.setAttribute("data-i18n", node.dataset.shippedI18n);
        delete node.dataset.shippedI18n;
      }
      return;
    }
    if (key) node.dataset.shippedI18n = key;
    node.removeAttribute("data-i18n");
    const attr = node.getAttribute("data-i18n-attr");
    if (attr) node.setAttribute(attr, text); else node.textContent = text;
  }
  function renderPblAnswerPrompts() {
    const own = (typeof window !== "undefined") && window.CURRENT_SECTION_ANSWER_PROMPTS;
    const lang = (typeof _curLang === "function") ? _curLang() : "en";
    ["diagnosis", "culture"].forEach(key => {
      const box = document.querySelector('#stage-1 .answer-bullet[data-bullet-key="' + key + '"]');
      if (!box) return;
      const spec = (own && own[key]) || {};
      const str = v => v == null ? null : (typeof v === "object" ? tc(v, lang) : String(v));
      _answerText(box.querySelector(".answer-bullet-label"), str(spec.label));
      _answerText(box.querySelector(".hint[data-i18n], .hint[data-shipped-i18n]"), str(spec.hint));
      _answerText(box.querySelector(".answer-add input"), str(spec.placeholder));
      /* The reference link under a shipped question belongs to that question. */
      const link = box.querySelector(".hint > a[data-i18n]");
      if (link) link.parentNode.hidden = !!own;
    });
  }
  function reapplyPblStrings() {
    /* The strings that address the patient by name ({patientName}: the chart
       title, the shared-chart note, the coach line) follow the cast. */
    const I = (typeof window !== "undefined") && window.CanamedI18n;
    const view = document.getElementById("stage-1");
    if (!I || typeof I.applyI18n !== "function" || !view) return;
    try { I.applyI18n(view); } catch (e) {}
  }
  function renderPblView() {
    /* A roleplay or branched slot leaves the (hidden) PBL view alone: its
       board would otherwise be rebuilt off whatever CASE the last PBL slot
       left, and the next PBL slot re-renders anyway. */
    const type = (typeof window !== "undefined") && window.CURRENT_SECTION_TYPE;
    if (type && type !== "pbl") return;
    renderPblBoard();
    renderPblVignette();
    renderPblAnswerPrompts();
    reapplyPblStrings();
  }

  /* ── The room's celebrations (moved from script.js, shell v232) ───────────────
   * Confetti and the toasts for points, penalties and locked-in votes. Only a
   * room shows them, and it works without them: the callers check they exist. */
  /* a CSS-only confetti burst - brand-coloured pieces in three shapes, varied
     size and arc. `big` = a fuller burst for the rare shared-goal moment. */
  function burst(big) {
    if (reducedMotion()) return;
    const c = document.createElement("div");
    c.className = "burst";
    c.setAttribute("aria-hidden", "true");
    const palette = ["#2e9fdf", "#e08a1e", "#1763a6", "#4f7d8c", "#1e8449", "#ffffff"];
    const shapes = ["", "c-circle", "c-tri"];
    const n = big ? 30 : 18;
    for (let i = 0; i < n; i++) {
      const p = document.createElement("i");
      const shape = shapes[i % shapes.length];
      p.className = "confetti" + (shape ? " " + shape : "");
      const colour = palette[i % palette.length];
      const size = (7 + Math.random() * 6).toFixed(0);
      p.style.setProperty("--x", (Math.random() * 280 - 140).toFixed(0) + "px");
      p.style.setProperty("--y", (90 + Math.random() * 110).toFixed(0) + "px");
      p.style.setProperty("--r", (Math.random() * 760 - 380).toFixed(0) + "deg");
      p.style.setProperty("--d", (Math.random() * 160).toFixed(0) + "ms");
      p.style.setProperty("--cf", colour);
      if (shape === "c-tri") p.style.borderBottomColor = colour;
      else { p.style.background = colour; p.style.width = size + "px"; p.style.height = size + "px"; }
      c.appendChild(p);
    }
    document.body.appendChild(c);
    setTimeout(() => c.remove(), 1600);
  }
  /* one tiered celebration per score tick - proportional to what was earned, and
     QUIET during Module B (a breaking-bad-news roleplay throws no confetti).
     micro -> chip pop only; milestone -> confetti + chime; shared goal -> the
     full burst. The score chip itself pops via renderScore(). */
  function celebrateEvents(evs) {
    const metas = evs.map(scoreEventMeta).filter(Boolean);
    if (!metas.length) return;
    const pts = metas.reduce((s, m) => s + m.points, 0);
    const quiet = (moduleAtStage(roomStage) === "B") || metas.every(m => m.module === "B");
    const hasMilestone = metas.some(m => m.tier === "milestone");
    // has the cohort just crossed the shared goal? (rare, the biggest moment)
    let sharedGoalHit = false;
    try {
      const goal = Math.max(1, roomCount) * 220;
      const totalNow = roomNames(roomCount)
        .reduce((s, r) => s + scoreTotal(allRooms[r] || {}), 0);
      sharedGoalHit = (totalNow >= goal) && ((totalNow - pts) < goal);
    } catch (e) { /* allRooms not ready - skip */ }

    if (!quiet) {
      if (sharedGoalHit) { burst(true); playCue("goal"); }
      else if (hasMilestone) { burst(); playCue("milestone"); }
      else { playCue("micro"); }
    }
    if (metas.length === 1) {
      const m = metas[0];
      toastInTurn(() => toast("+" + m.points + " — " + m.title, m.why || m.did || ""));
    } else {
      toastInTurn(() => toast("+" + pts + " — " + metas.length + " goals reached!",
        metas.map(m => m.title).join("  ·  ")));
    }
  }

  /* the mirror of celebrateEvents for a WRONG choice - no confetti, no sound,
     just a calm "loss"-styled toast that always says WHY the points were lost,
     so a mistake stays a teaching moment. */
  function penaltyToast(evs) {
    const metas = evs.map(penaltyMeta).filter(Boolean);
    if (!metas.length) return;
    const pts = metas.reduce((s, m) => s + m.points, 0);
    if (metas.length === 1) {
      const m = metas[0];
      toast("−" + m.points + " — " + m.title, m.why || "", "loss");
    } else {
      toast("−" + pts + " — " + metas.length + " choices cost points",
        metas.map(m => m.title).join("  ·  "), "loss");
    }
  }

  /* announce a freshly locked-in decision: a normal toast + small celebration if
     the team got it right, a calm "loss" toast (with the reason) if they did not.
     The reason keeps the toast for its 8 seconds: points and news come after it.
     Module B stays quiet by design - no burst, no sound. */
  function announceDecision(id) {
    const d = decisionMeta(id);
    if (!d || !d.decision || !d.option) return;
    const why = tc(d.option.why, _curLang());
    if (d.correct) {
      toastInTurn(() => toast("+" + d.decision.points + " — Team decision locked in", why), 8000);
      if (d.decision.module !== "B" && roomStage !== 2) { burst(); playCue("milestone"); }
    } else {
      const pen = d.decision.penalty || 0;
      toastInTurn(() => toast((pen ? "−" + pen + " — " : "") + "Not the safest answer — locked in",
        why, "loss"), 8000);
    }
  }

  /* Publish under bare names, and re-run the renderers once — applyScenario()
     may have run before this chunk landed, in which case its guarded calls
     were no-ops and an authored section would have rendered nothing. */
  /* Publish EVERY declaration under its bare name — script.js calls into
     this chunk by bare name (roleplayRoles(), modBProgressCfg(), …), so a
     missing entry is a ReferenceError in the room.

     Assigned EXPLICITLY, never via eval(): the page ships a strict CSP, so
     an eval-based publish throws EvalError and — swallowed per name —
     leaves the chunk loaded but silently exporting NOTHING. That is
     exactly what the first cut of this extraction did, and it presents as
     "is not defined" for every name at once. */
  root.ROLEPLAY_DEFAULT_ROLES = ROLEPLAY_DEFAULT_ROLES;
  root.roleplayRoles = roleplayRoles;
  root.roleplayRoleIds = roleplayRoleIds;
  root.roleplayRole = roleplayRole;
  root.renderRoleChips = renderRoleChips;
  root.ROLEPLAY_PANEL_IDS = ROLEPLAY_PANEL_IDS;
  root.roleplayPanels = roleplayPanels;
  root._fillRoleplayPanel = _fillRoleplayPanel;
  root.renderRoleplayPanels = renderRoleplayPanels;
  root.OBSERVATION_FRAMEWORKS = OBSERVATION_FRAMEWORKS;
  root.observationFramework = observationFramework;
  root._swapList = _swapList;
  root._translate = _translate;
  root.renderObserverChecklist = renderObserverChecklist;
  root.ROLEPLAY_CARDS = ROLEPLAY_CARDS;
  root.roleplayPhases = roleplayPhases;
  root.modBProgressCfg = modBProgressCfg;
  root.renderPhaseStepper = renderPhaseStepper;
  root.renderRoleplayVignette = renderRoleplayVignette;
  root.PBL_PANEL_IDS = PBL_PANEL_IDS;
  root.pblPanels = pblPanels;
  root.renderPblPanels = renderPblPanels;
  root.renderPblBoard = renderPblBoard;
  root.renderPblVignette = renderPblVignette;
  root.renderPblAnswerPrompts = renderPblAnswerPrompts;
  root._answerText = _answerText;
  root._refBlock = _refBlock;
  root._shippedPanels = _shippedPanels;
  root._keepShippedPanel = _keepShippedPanel;
  root._restoreShippedPanels = _restoreShippedPanels;
  root.reapplyPblStrings = reapplyPblStrings;
  root.renderPblView = renderPblView;
  root.burst = burst;
  root.celebrateEvents = celebrateEvents;
  root.penaltyToast = penaltyToast;
  root.announceDecision = announceDecision;
  root.CanamedSectionContent = { refresh: function () {
    try { renderRoleChips(); } catch (e) {}
    try { renderRoleplayPanels(); } catch (e) {}
    try { renderPblPanels(); } catch (e) {}
    try { renderPblView(); } catch (e) {}
    try { renderObserverChecklist(); } catch (e) {}
    try { renderPhaseStepper(); } catch (e) {}
    try { renderRoleplayVignette(); } catch (e) {}
  } };
})(typeof window !== "undefined" ? window : this);
