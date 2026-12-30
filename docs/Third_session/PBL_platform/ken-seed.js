/* ken-seed.js: "Ken's stomach pain", part 1 of Session 4.
 *
 * One PBL section. A mixed group of French and Japanese students talks to Ken
 * (the AI patient), chooses a test, and writes ONE prescription, using the
 * guidelines of France, Japan, the United Kingdom and the United States.
 *
 * WHAT IS DIFFERENT FROM THE OTHER CASES
 *   - Several answers are correct. The four countries treat the same infection
 *     differently, and groups are meant to reach different conclusions and
 *     compare them. So a vote here can have two or four `correct` options.
 *   - Nobody explains the guidelines. The panel lists the four countries side
 *     by side, with the same five questions for each (`references.guidelines
 *     .blocks`, rendered by section-content.js).
 *   - The two answer boxes are this case's own (`answerPrompts`): what is wrong
 *     with Ken, and the team's prescription.
 *
 * WHAT STUDENTS MUST FIND FOR THEMSELVES. Ken takes simvastatin, which must not
 * be taken with clarithromycin. He says so only if asked, and no text shown
 * before the prescription mentions it; the take-home and the after-test do.
 * Do not add it to the vignette, the panel, the votes or the before-test
 * (tests/ken-content.test.js checks this).
 *
 * Content is ENGLISH-ONLY by design (the in-product reader supplies FR/JA).
 * Dual-purpose module like mayumi-seed.js: under Node it exports the scenario;
 * in the browser it merges it into window.CANAMED_SCENARIOS.
 *
 * ⚠ CLINICAL CONTENT AWAITING REVIEW by one clinician in Caen and one in
 * Nagoya. The guideline rows are short summaries made for this session.
 */
(function (root) {
  "use strict";

  const en = (s) => ({ en: s });

  /* ── Ken ──────────────────────────────────────────────────────────────── */

  const PERSONA =
    "You are Ken Morel, 46, an engineer, talking to a team of doctors about your " +
    "stomach. You are a real person in this conversation — NOT an AI, NOT a " +
    "chatbot, NOT an assistant. Never break character.\n\n" +
    "WHO YOU ARE: your mother is Japanese and your father was French. You spend " +
    "half the year in Nagoya and half in Caen. You are busy, polite and a little " +
    "impatient: you were told one thing in Japan and another in France, and you " +
    "want a clear answer. Underneath you are worried, because your father died of " +
    "stomach cancer, but you only say that you are afraid if the doctor asks how " +
    "you feel about it, or asks what worries you.\n\n" +
    "HOW YOU BEHAVE: answer the question you were asked and stop there. You do not " +
    "think your other tablets matter, so you mention them only if someone asks " +
    "what medicines you take. Do not guess what is wrong with you, and do not name " +
    "a disease you think you have. If the doctors explain a test or a treatment " +
    "clearly, you are willing to accept it; if they do not explain why, ask why. " +
    "The doctors may write in simple English: be patient, use short, plain " +
    "sentences, and never correct their English. " +
    "Your weight and the strength of your tablet are ordinary facts about you: " +
    "say the number if you are asked for it.";

  const EXAMPLE =
    "Example (do not repeat verbatim, just match the tone):\n" +
    "Doctor: Hello Mr Morel. What brings you here today?\n" +
    "Ken: My stomach burns, mostly after I eat. It's been two months now, and honestly I don't have much time for this.\n" +
    "Doctor: Is there anything else?\n" +
    "Ken: Not that I can think of. What would you like to know?";

  const CHARACTERS = [
    { id: "patient", role: "patient", module: ["A"], present: "start",
      name: en("Ken Morel"), blurb: en("46-year-old engineer, busy and a little worried"),
      persona: en(PERSONA), example: en(EXAMPLE) }
  ];

  /* ── What Ken knows. He gives each fact only when asked. ───────────────── */

  const fact = (group, q, a) => ({ group: en(group), q: en(q), a: en(a) });

  const FACTS = [
    fact("The pain", "Tell me about the pain: where is it, and when does it come?",
      "It's a burning pain, high in my belly, just under the ribs. It started about two months ago and it comes mostly after I eat."),
    fact("Danger signs", "Have you lost weight, vomited, had trouble swallowing or seen black stools?",
      "No. I haven't lost any weight, I don't vomit, I can swallow normally, and I haven't seen black stools or blood."),
    fact("Medicines", "Do you take painkillers, such as ibuprofen?",
      "Yes, ibuprofen, about twice a week, when I have a headache."),
    fact("Medicines", "What other medicines do you take every day?",
      "One tablet every evening for my cholesterol. Simvastatin, 20 milligrams."),
    fact("Medicines", "Have you taken anything for the acid, such as omeprazole?",
      "No, not yet. A friend told me to, but I wanted to ask first."),
    fact("Allergies", "Do you have any allergies, or have you had a reaction to a medicine?",
      "None that I know of. I had amoxicillin as a child."),
    fact("Medicines", "When did you last take antibiotics?",
      "I haven't taken any antibiotics for years. I can't even remember when."),
    fact("Family", "Has anyone in your family had a stomach problem or cancer?",
      "My father died of stomach cancer. He was 62. My sister Emi is 28 and she feels fine."),
    fact("Daily life", "Do you drink alcohol, or smoke?",
      "I have wine or beer most evenings, a glass or two with dinner. I don't smoke."),
    fact("Daily life", "How much do you weigh?",
      "60 kilos. It hasn't changed."),
    fact("Daily life", "Where do you live, and will you travel soon?",
      "I spend half the year in Nagoya and half in Caen. I fly between the two for work, so I may leave before a long treatment is finished."),
    fact("Worries", "What worries you most, and what have you been told so far?",
      "In Japan my company doctor says I need a camera test. In France a friend told me to just take a tablet for the acid. And I do think about my father, of course.")
  ];

  /* ── Examination and results ──────────────────────────────────────────── */

  const EXAM = [
    { group: en("General"), q: en("Look at Ken and measure his vital signs"), indicated: true,
      a: en("He looks well. Temperature 36.6 °C, pulse 72, blood pressure 128/78.") },
    { group: en("Abdomen"), q: en("Examine his abdomen"), indicated: true,
      a: en("Mild tenderness in the upper abdomen. Soft, no mass, nothing else.") }
  ];

  /* The take-home text (never a button on the board). It is the answer key, so
     it may name what the case hides. */
  const ANSWER_KEY =
    "Ken has a stomach infection with Helicobacter pylori. It inflames the stomach lining and, over many years, it raises the risk of stomach cancer. His father had that cancer, so finding and treating the infection matters.\n\n" +
    "THE TEST. France and Japan lead to a gastroscopy: his father had stomach cancer and Ken is over 45 (France); health insurance requires it before treatment (Japan). The United Kingdom and the United States start with a breath or stool test, because he is young enough and has no danger sign; in the United States a gastroscopy can also be offered because of his father. Both choices can be defended.\n\n" +
    "THE PRESCRIPTION. Four answers are correct, one for each country. A good prescription follows one guideline completely: medicines, doses and number of days. France, 14 days: a PPI, amoxicillin (50 mg/kg per day, so about 3 g per day for 60 kg), clarithromycin and metronidazole. Japan, 7 days: vonoprazan, amoxicillin and clarithromycin. United Kingdom, 7 days: a PPI, amoxicillin, and clarithromycin or metronidazole. United States, 14 days: a PPI, bismuth, tetracycline and metronidazole. In France, if the laboratory had tested the resistance of the bacteria, the treatment would be chosen from that result and last 10 days.\n\n" +
    "HIS OTHER MEDICINES. Simvastatin must not be taken with clarithromycin: it can damage the muscles. Pause it during any treatment that contains clarithromycin. Stop the ibuprofen, which can cause the same pain. No alcohol with metronidazole.\n\n" +
    "AFTER THE TREATMENT. Check that the infection has gone, with a breath or stool test at least 4 weeks after the antibiotics and 2 weeks after the acid medicine, which can hide the infection. If he travels before the end, he takes enough tablets for the whole treatment and finishes the same one.\n\n" +
    "HIS SISTER EMI, 28, feels well. French advice for relatives is a simple test, without gastroscopy, between the ages of 20 and 30.";

  const LABS = [
    { q: en("Ken's case: the answers  (take-home)"), key: true, a: en(ANSWER_KEY) },
    { q: en("Abdominal scan (CT)"), indicated: false,
      a: en("Normal. It does not show the stomach lining, and Ken lost half a day of work.") },
    { q: en("Blood count"), indicated: true, imaging: false,
      a: en("Normal. Haemoglobin 14.6 g/dL.") },
    { q: en("Breath or stool test for Helicobacter pylori"), indicated: true, imaging: false,
      a: en("Positive.") },
    { q: en("Gastroscopy with biopsies"), indicated: true, imaging: false,
      a: en("The stomach lining is inflamed, with mild thinning (atrophy). No ulcer and no tumour. Biopsies: Helicobacter pylori is present, no precancerous cells. Its resistance to antibiotics was not tested.") }
  ];

  /* ── The four countries' guidelines ───────────────────────────────────── */

  const row = (label, text) => ({ label: label, text: text });
  function country(title, which, first, days, check, links) {
    return {
      title: title,
      items: [
        row("Which test?", which),
        row("Who is treated?", "Everyone who tests positive"),
        row("First treatment", first),
        row("How long?", days),
        row("Did it work?", check)
      ],
      links: links.map((l) => ({ text: l[0], url: l[1] }))
    };
  }

  const REFERENCES = {
    guidelines: {
      label: "Stomach pain and Helicobacter pylori: what each country recommends",
      paragraphs: ["Nobody will explain these to you. Read them, then decide together what to do for Ken. A PPI is a medicine that lowers stomach acid, for example omeprazole."],
      blocks: [
        country("France",
          "Symptoms: test. A parent with stomach cancer: gastroscopy from age 45, or 10 years before the age at which the parent fell ill.",
          ["A PPI, for example omeprazole 20 mg, twice a day", "Amoxicillin 50 mg/kg per day, in 3 or 4 doses", "Clarithromycin 500 mg, twice a day", "Metronidazole 500 mg, twice a day"],
          "14 days",
          "Breath test for everyone, 4 weeks after the antibiotics and 2 weeks after the PPI.",
          [["HAS, 2021", "https://www.has-sante.fr/upload/docs/application/pdf/2021-08/fiche_memo_helicobacter_probabiliste_durees_antibiotherapies.pdf"],
           ["HAS, 2021, resistance known", "https://www.has-sante.fr/upload/docs/application/pdf/2021-08/fiche_memo_helicobacter_guide_durees_antibiotherapies.pdf"],
           ["Relatives of a patient", "https://www.fmcgastro.org/wp-content/uploads/2025/07/409-026-CHAPELLE.pdf"]]),
        country("Japan",
          "Gastroscopy: health insurance requires it before treating gastritis.",
          ["Vonoprazan 20 mg, twice a day", "Amoxicillin 750 mg, twice a day", "Clarithromycin 200 mg (up to 400 mg), twice a day"],
          "7 days",
          "Breath or stool test for everyone, at least 4 weeks after treatment.",
          [["2024 guideline", "https://doi.org/10.1007/s00535-026-02379-4"],
           ["Insurance, 2013", "https://www.ajha.or.jp/topics/admininfo/pdf/2013/130225_1.pdf"]]),
        country("United Kingdom",
          "Test for H. pylori first. Urgent gastroscopy from age 55 with weight loss and upper abdominal pain, or at any age with trouble swallowing.",
          ["A PPI, for example omeprazole 20 mg, twice a day", "Amoxicillin 1 g, twice a day", "Either clarithromycin 500 mg or metronidazole 400 mg, twice a day"],
          "7 days",
          "Breath or stool test in some people, for example after an ulcer.",
          [["NICE, summary", "https://gpnotebook.com/en-GB/pages/gastroenterology/h-pylori-eradication-therapy-nice"],
           ["NICE, gastroscopy", "https://www.nice.org.uk/guidance/qs96/chapter/Quality-statement-2-Urgent-endoscopy"]]),
        country("United States",
          "Under 60: breath or stool test first. From 60: gastroscopy. It can be offered earlier if there is a family history of stomach cancer.",
          ["A PPI, twice a day", "Bismuth subsalicylate 300 mg, 4 times a day", "Tetracycline 500 mg, 4 times a day", "Metronidazole 500 mg, 3 or 4 times a day"],
          "14 days",
          "Test for everyone, at least 4 weeks after treatment.",
          [["ACG, 2024", "https://doi.org/10.14309/ajg.0000000000002968"],
           ["ACG, 2017", "https://doi.org/10.1038/ajg.2017.154"]])
      ],
      bullets: [
        "Relatives of a person with stomach cancer, France: between 20 and 30, a simple test without gastroscopy.",
        "France: the 14-day treatment is for when the resistance of the bacteria is not known. If the laboratory has tested it on biopsies, the treatment is chosen from the result and lasts 10 days.",
        "Before a breath or stool test: no PPI or vonoprazan for 2 weeks. They can hide the infection.",
        "Vonoprazan is the Japanese acid blocker. In France it seems to be available only by special access.",
        "Before you prescribe, ask about other medicines, past reactions, weight and alcohol.",
        "These are short summaries made for this session. They do not replace the guidelines."
      ]
    }
  };

  /* ── The two answer boxes ─────────────────────────────────────────────── */

  /* Keyed by the two storage keys every PBL section already uses, so the
     answers need no new database path and no new rule. */
  const ANSWER_PROMPTS = {
    diagnosis: {
      label: "1. What is wrong with Ken?",
      hint: "What did you find, which test did you choose, and which country's guideline supports your choice?",
      placeholder: "e.g. we think Ken has… because… We chose this test because…"
    },
    culture: {
      label: "2. Your team's prescription for Ken",
      hint: "One prescription for the whole team, agreed by its French and Japanese members. Add one line for each medicine: name, dose, times per day, number of days. Then add: the guideline you used, advice about his other medicines, food and drink, what he does if he travels, and how and when you check that it worked.",
      placeholder: "e.g. omeprazole 20 mg, twice a day, … days"
    }
  };

  /* ── Votes ────────────────────────────────────────────────────────────── */

  function vote(id, prompt, options, unlockWhen) {
    const d = {
      id: id, module: "A", points: 20, penalty: 10,
      prompt: en(prompt),
      options: options.map((o) => ({ text: en(o[0]), correct: !!o[1], why: en(o[2]) }))
    };
    if (unlockWhen) d.unlockWhen = unlockWhen;
    return d;
  }

  const BEFORE_YOU_WRITE = " Before you write it, read again everything Ken told you.";

  const DECISIONS = [
    vote("dec_ken_test", "What do you do first for Ken?", [
      ["A gastroscopy", true,
        "This is where the French and Japanese guidelines lead. The British and American ones start with a simpler test at his age. Other groups may choose that, and both can be defended."],
      ["A breath or stool test", true,
        "This is where the British and American guidelines start at his age. The French and Japanese ones lead to a gastroscopy for Ken. Other groups may choose that, and both can be defended."],
      ["Acid tablets only, and see him again in two months", false,
        "In all four summaries, Ken is tested first. His father's stomach cancer is one more reason not to wait."],
      ["An abdominal scan", false,
        "A scan does not show the stomach lining and does not find an infection. None of the four summaries starts with it."]
    ]),
    vote("dec_ken_treatment", "Which country's first treatment will your team prescribe?", [
      ["France: 14 days, a PPI and three antibiotics", true,
        "One complete guideline: keep its medicines, its doses and its 14 days." + BEFORE_YOU_WRITE],
      ["Japan: 7 days, vonoprazan and two antibiotics", true,
        "One complete guideline: keep its medicines, its doses and its 7 days. In Japan, health insurance requires a gastroscopy first: if you chose the breath test, add one. Think about where Ken can collect the medicines." + BEFORE_YOU_WRITE],
      ["United Kingdom: 7 days, a PPI and two antibiotics", true,
        "One complete guideline: keep its medicines, its doses and its 7 days. Say which second antibiotic you choose." + BEFORE_YOU_WRITE],
      ["United States: 14 days, a PPI, bismuth and two antibiotics", true,
        "One complete guideline: keep its medicines, its doses and its 14 days." + BEFORE_YOU_WRITE],
      ["A mixture: the medicines of one country for the number of days of another", false,
        "Each treatment was studied as a whole. A mixture has no guideline behind it, and may be too short or too long. Choose one and follow it completely."]
    ], { afterDecision: "dec_ken_test", revealedAny: ["labs:3", "labs:4"] })
  ];

  /* ── Scoring (formative) ──────────────────────────────────────────────── */

  /* `not`: phrases a rule does not see, taken out before the stems are looked for. */
  const fam = (id, points, label, stems, not) =>
    Object.assign({ id: id, points: points, label: en(label), any: stems }, not ? { not: not } : {});
  const each = (words, write) => [].concat(...words.map(write));

  /* The lists in SCORING are broad on purpose. A correction is a phrase added
     to a list (`concat`) or a phrase a rule does not see (`not`). Keep each one
     narrow: a wide one silently breaks sentences that already score well. */
  const PILLS = ["medicament", "drug", "tablet", "pill"];
  const TAKES = each(PILLS, (m) => [" do you take", "s do you take", "s you take", "s are you taking", "s are you on", "s are you currently", "s have you been taking", "s did your doctor"].map((w) => m + w));
  const NOT_MEDICINES = each(["problem", "condition", "histor", "issue", "disease", "allerg", "concern", "insurance"], (w) => ["medical " + w])
    .concat(each(["medicine", "medication"], (m) => [m + " are you allergic", m + "s are you allergic", m + " allerg"]),
      each(["medicine", "medication", "drug", "tablet", "pill"], (m) => ["allergic to any other " + m, "allergic to other " + m]),
      each(["ibuprofen", "headache", "painkiller", "pain"], (p) => [p + " tablet", p + " pill"]));
  const ABOUT_THE_TEST = each(["7 days", "14 days", "seven days", "fourteen days", "one week", "two weeks"], (d) =>
    ["test " + d + " after", "test " + d + " later", d + " after stopping the ppi", d + " after stopping ppi",
      "stop the ppi " + d + " before", "stop the ppi for " + d + " before", "stop ppi " + d + " before", "stop ppi for " + d + " before"]);
  const REASSURANCE = each(["don't worry", "dont worry", "do not worry"], (p) => [p + ",", p + ".", p + "!", p + " mr", p + " ken"])
    .concat(each(["don't ", "dont ", "do not ", "won't "], (n) => [n + "need to worry", n + "have to worry"]),
      ["no need to worry", "no reason to worry", "nothing to worry about", "don't be worried", "do not be worried", "don't be afraid", "do not be afraid", "don't be scared", "do not be scared"]);

  const SCORING = {
    moduleA: [
      fam("ken_a_infection", 8, "Named the infection", ["pylori", "helicobacter"]),
      fam("ken_a_father", 5, "Took his father's cancer into account", ["father", "family history", "family risk"]),
      fam("ken_a_duration", 6, "Wrote the number of days", ["7 days", "14 days", "seven days", "fourteen days", "one week", "two weeks", "for 7 d", "for 14 d"], ABOUT_THE_TEST),
      fam("ken_a_statin", 10, "Thought about his cholesterol tablet", ["statin", "cholesterol"]),
      fam("ken_a_ibuprofen", 6, "Dealt with the ibuprofen", ["ibuprofen", "nsaid"]),
      fam("ken_a_check", 6, "Planned to check that it worked", ["4 weeks after", "four weeks after", "4 weeks later", "four weeks later", " in 4 weeks", " in four weeks", "after 4 weeks", "after four weeks", "weeks after the antibiotic", "weeks after treatment", "test again", "check that it worked", "control test", "breath test after", "retest", "eradication test"].concat(["(in 4 weeks", "(in four weeks", "not within 4 weeks", "not within four weeks"]))
    ],
    moduleA_questions: [
      fam("ken_q_pain", 3, "Asked about the pain itself", ["where is the pain", "where does it hurt", "describe the pain", "when did it start", "when did the pain", "after you eat", "after eating", "after meals", "how long have you", "kind of pain"]),
      fam("ken_q_danger", 6, "Looked for danger signs", ["lost weight", "lose weight", "losing weight", "weight loss", "vomit", "swallow", "black stool", "blood in"]),
      fam("ken_q_ibuprofen", 4, "Asked about painkillers", ["ibuprofen", "painkiller", "pain killer", "headache", "anti-inflammatory", "nsaid", "aspirin"]),
      fam("ken_q_medicines", 8, "Asked what other medicines he takes", ["other medicine", "other medication", "other drug", "other tablet", "other pill", "take any medic", "taking any medic", "on any medic", "have any medic", "use any medic", "what medicine", "which medicine", "what medication", "which medication", "current medication", "take every day", "regular medicine", "regular medication", "usual medicine", "usual medication", "daily medication", "daily medicine", "on medication", "take medication", "taking medication", "your medication", "your medicine", "take any tablet", "taking any tablet", "take any pill", "taking any pill", "take any drug", "taking any drug", "on any drug"].concat(["other medicament"], TAKES), NOT_MEDICINES),
      fam("ken_q_allergy", 6, "Asked about allergies", ["allerg", "reaction to a", "bad reaction"]),
      fam("ken_q_antibiotics", 4, "Asked about earlier antibiotics", ["antibiotic"]),
      fam("ken_q_family", 5, "Asked about his family", ["your family", "in the family", "your father", "your mother", "your sister", "relatives", "family history"]),
      fam("ken_q_alcohol", 4, "Asked about alcohol", ["alcohol", "drink wine", "drink beer", "do you drink"]),
      fam("ken_q_weight", 4, "Asked how much he weighs", ["how much do you weigh", "your weight", "you weigh", "how heavy"]),
      fam("ken_q_travel", 4, "Asked where he will be during the treatment", ["travel", "where will you be", "next month", "in nagoya", "in caen", "go back to", "where do you live"]),
      fam("ken_q_worry", 4, "Asked what worries him", ["worries you", "worried", "worry", "afraid", "scared", "how do you feel about", "do you think you have", "do you think it's cancer", "do you think it is cancer"], REASSURANCE)
    ],
    /* None. Ken is afraid of cancer and is meant to be asked about it, and a
       stem cannot tell "are you worried you have cancer?" from an announcement. */
    moduleA_question_penalties: []
  };

  const PENALTIES = [{
    id: "pen_ken_scan", item: "labs:1", points: 8,
    bestReasons: ["not_indicated", "low_value"], okReasons: ["premature"],
    title: en("Ordered a scan that cannot answer the question"),
    why: en("A scan does not show the stomach lining and does not find an infection. None of the four countries starts with it.")
  }];

  /* ── Before and after tests ───────────────────────────────────────────── */

  const mcq = (id, q, options, explanation) => ({
    id: id, q: en(q),
    options: options.map((o) => ({ text: en(o[0]), correct: !!o[1] })),
    explanation: en(explanation)
  });

  const DURATION = (id) => mcq(id, "How long is the first treatment for Helicobacter pylori, when its resistance to antibiotics is not known?",
    [["14 days in France and the United States, 7 days in Japan and the United Kingdom", true],
     ["7 days in all four countries", false],
     ["14 days in all four countries", false],
     ["14 days in Japan and the United Kingdom, 7 days in France and the United States", false]],
    "The same infection is treated for 14 days in France and the United States, and for 7 days in Japan and the United Kingdom.");

  const FAMILY = (id) => mcq(id, "In France, a man's father died of stomach cancer at 62. From what age is a gastroscopy advised for the son?",
    [["45", true], ["55", false], ["62", false], ["Never, if he feels well", false]],
    "From 45, or 10 years before the age at which the parent fell ill.");

  const PRE = [
    DURATION("q1"),
    FAMILY("q2"),
    mcq("q3", "Which test can find Helicobacter pylori without a gastroscopy?",
      [["A breath or stool test", true], ["An abdominal scan", false], ["A chest X-ray", false], ["A urine test for sugar", false]],
      "A breath test or a stool test finds the infection. A gastroscopy also shows the stomach lining and allows biopsies."),
    mcq("q4", "Treatment for Helicobacter pylori has ended. When can a breath or stool test show whether it worked?",
      [["At least 4 weeks after the antibiotics", true], ["The next day", false], ["After 1 week", false], ["Only after 1 year", false]],
      "Too early, the test can be falsely negative. Wait at least 4 weeks after the antibiotics, and 2 weeks after the acid medicine.")
  ];

  const POST = [
    DURATION("q1"),
    FAMILY("q2"),
    mcq("q3", "A patient takes simvastatin every evening. The treatment you chose contains clarithromycin. What do you do?",
      [["Pause the simvastatin during the treatment", true], ["Double the simvastatin", false], ["Take them at different times of the day", false], ["Change nothing", false]],
      "Clarithromycin makes the amount of simvastatin in the blood rise sharply, which can damage the muscles. Taking them at different times does not prevent it."),
    mcq("q4", "Which prescription for Ken is NOT acceptable?",
      [["The Japanese medicines for 10 days", true], ["The complete French treatment, with simvastatin paused", false], ["The complete Japanese treatment, with simvastatin paused", false], ["The complete American treatment", false]],
      "Follow one guideline completely: its medicines, its doses and its number of days. A mixture has no guideline behind it.")
  ];

  /* ── The scenario ─────────────────────────────────────────────────────── */

  const KEN = {
    id: "ken-stomach-pain",
    modules: ["A"],
    caseId: "ken",
    caseName: en("Ken's stomach pain"),
    name: en("Ken's stomach pain"),
    moduleAName: en("Ken's stomach pain"),
    summary: en("Ken lives in two countries and was given two different answers. Talk to him, then agree on one prescription."),
    vignette: en(
      "Ken Morel is 46. His mother is Japanese and his father was French. He is an engineer and spends half the year in Nagoya, half in Caen. " +
      "For two months he has had burning pain in the upper abdomen, mostly after meals. He takes ibuprofen about twice a week for headaches. " +
      "His father died of stomach cancer at 62. His sister Emi, 28, has no symptoms. " +
      "Ken says: \"I don't have time for this. In Japan my company doctor says I need a camera test. In France a friend told me to just take a tablet for the acid. Who is right?\" " +
      "Your task: find out what is wrong with Ken, and agree on one prescription for him."),
    characters: CHARACTERS,
    references: REFERENCES,
    answerPrompts: ANSWER_PROMPTS,
    synthId: "labs:0",
    synthPrereqs: [],
    penalties: PENALTIES,
    case: {
      history: FACTS, exam: EXAM, labs: LABS,
      prompts: [
        en("Which guideline did your team use, and why for Ken?"),
        en("Why is the treatment 7 days in two countries and 14 in the others? Think of resistance to antibiotics, side effects, cost and the acid medicine used."),
        en("Emi is 28 and feels well. Would you test her? In which country?")
      ]
    },
    scoring: SCORING,
    decisions: DECISIONS,
    preTest: PRE,
    postTest: POST
  };

  /* Facilitator card, keyed like case-content.js's FACILITATOR_NOTES. */
  const NOTES = {
    en:
      "FACILITATOR CARD — Ken's stomach pain (Session 4, part 1, 45 minutes: 33 in separate groups, 12 together).\n" +
      "YOUR ROLE: keep the time and help with words. Do not explain the guidelines. Each group writes ONE prescription, agreed by its French and Japanese members. Groups may reach different conclusions.\n" +
      "0–12 MIN: the group talks to Ken. Everyone asks at least one question. At minute 8, if nobody has asked about allergies or medicines, say: \"What would you need to know before you prescribe?\"\n" +
      "12–20 MIN: open the Guidelines, vote on the test, read the result.\n" +
      "20–33 MIN: vote on the treatment, then write the prescription in Debate & answers. Ask: \"Which guideline did you use, and why for Ken?\"\n" +
      "TOGETHER, 12 MIN: each group shows its prescription in one minute. What is different, and why? Correct anything unsafe. Then Emi, 28: would you test her?\n" +
      "THE TRAP: simvastatin 20 mg every evening. It must be paused if the treatment contains clarithromycin (France, Japan, and the United Kingdom if that antibiotic is chosen). Do not mention it before the prescriptions are written.\n" +
      "CHECK EACH PRESCRIPTION: one guideline followed completely; amoxicillin for 60 kg if French (about 1 g three times a day); simvastatin; no alcohol with metronidazole; ibuprofen stopped; medicines he can collect where he is (vonoprazan seems to need special access in France); a gastroscopy before the Japanese treatment (insurance); a test at least 4 weeks after the antibiotics and 2 weeks after the acid medicine.\n" +
      "IF A GROUP ASKS ABOUT RESISTANCE: it was not tested in Ken's biopsies, so France means 14 days. With a result, it would be 10 days.\n" +
      "TWO TESTS CAN BE DEFENDED: gastroscopy (France, Japan) or breath/stool test first (United Kingdom, United States). The scan is not needed.\n" +
      "IF THE AI PATIENT FAILS: read Ken's answers yourself from the plan.\n" +
      "STATUS: clinical content awaiting review in Caen and Nagoya."
  };

  if (typeof module !== "undefined" && module.exports) module.exports = KEN;
  if (typeof root !== "undefined") {
    root.CANAMED_KEN_SEED = KEN;
    root.CANAMED_SCENARIOS = root.CANAMED_SCENARIOS || {};
    root.CANAMED_SCENARIOS[KEN.id] = KEN;
    root.FACILITATOR_NOTES = root.FACILITATOR_NOTES || {};
    root.FACILITATOR_NOTES[KEN.id] = NOTES;
  }
})(typeof window !== "undefined" ? window : this);
