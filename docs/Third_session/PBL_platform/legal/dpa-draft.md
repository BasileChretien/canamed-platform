# Data Processing Agreement (DPA) — DRAFT

**CaNaMED PBL platform — facilitator (controller) × platform operator (processor)**

---

> # ⚠️ UNREVIEWED DRAFT — DO NOT SIGN, PUBLISH OR RELY ON THIS DOCUMENT
>
> **This document was prepared with AI assistance and has NOT been reviewed by a
> lawyer.** It is a working draft intended to give qualified counsel and the
> institution's Data Protection Officer a factual starting point. It is **not**
> legal advice and it is **not** an executable contract.
>
> **Before this document is used, signed, sent to a counterparty, or relied on in
> any way, it must be reviewed and approved by:**
>
> 1. qualified legal counsel competent in EU/French data protection law (GDPR);
> 2. qualified legal counsel competent in Japanese data protection law (APPI);
> 3. the Data Protection Officer of the controlling institution;
> 4. wherever the processing supports research, the responsible ethics committee.
>
> Every `[BRACKETED SLOT]` is a fact only the institutions can supply. Every
> `[TO VERIFY]` marks something that could **not** be confirmed from the platform
> source code and must be checked against the live system or a vendor contract
> before anyone asserts it. Do not delete these markers by guessing.
>
> **Five internal conflicts were resolved on 2026-09-02 — register at clause
> 2.7.** Resolving them made the draft self-consistent. It did **not** close
> the underlying gaps: four of the five remain BLOCKING under clause 5.4(a),
> and one is an accepted non-compliance (Annex VI R9). A self-consistent
> draft is easier to review, not closer to signature — and one of the five
> (C5) got **bigger** when checked, because the pack had been reading a stale
> comment instead of the workflow it described.
>
> **This draft is not in a signable state.** Annex VI lists **seventeen BLOCKING
> items**, of which **two are now closed** (L3 in 2026-07, G1 in 2026-08) —
> fifteen remain open. G1 previously described processing happening without the
> basis the platform's own notice promised; the export has since been gated on
> research consent, so that is no longer the case. Clause 5.4
> makes every BLOCKING item a condition precedent: signature is legally
> ineffective until they are closed and countersigned.
>
> ## ⚠️ READ FIRST — the US transfer this draft analyses has MOVED (2026-08-19)
>
> ⚠️ **SUPERSEDED IN PART, 2026-09-02 — read this before the paragraphs below.**
> Two of their factual premises have since stopped being true, and because this
> is the banner a reviewer reads first, the corrections belong here rather than
> only in the annexes:
>
> 1. **`hfPatient` does not run in `europe-west1`. It does not run at all.**
>    The project returned to the Spark plan on 2026-08-27 and Cloud Functions
>    v2 require billing, so the function cannot start. The simulated-patient
>    chat now goes through a **self-hosted proxy on Scaleway Serverless
>    Functions in `fr-par` (Paris)** — Annex III row #7. The region-lockstep
>    reasoning below is therefore about a component that no longer exists.
> 2. **The archive bucket is no longer `europe-west1`.** GCS became unwritable
>    with billing closed; the nightly backup and the pseudonymised export now
>    write to **Scaleway Object Storage in `fr-par`** (row #7, purpose 2).
> 3. **The chat no longer reaches Hugging Face or OVHcloud** (2026-12, privacy
>    notice PIS v15). Scaleway, which already ran the relay, now also runs the
>    language model (Generative APIs, Paris): row #7, purpose 3. Rows #3 and #4,
>    clause 6.4, the two Hugging Face rows of Annex IV, L4, C2 and every other
>    mention of either company describe the arrangement up to that change. They
>    are kept as the record and have NOT been rewritten; whether the BLOCKING
>    items built on them close is for the reviewer.
>
> **What survives unchanged, and is the point of the banner:** the scheduled
> jobs still run on **GitHub Actions runners in the United States**, so that
> transfer is real. Its two legs are now separately resolved — the transfer
> rests on **DPF adequacy** (Annex IV), while the **Art. 28 contract is absent
> and has been accepted as a disclosed non-compliance** (Annex VI **R9**, and
> the conflict note at clause 6.3). Keep those two apart.
>
> As with the banner itself, this is a factual correction and not a rewrite of
> the transfer analysis: which mechanism covers which leg remains a legal
> determination for review.
>
> **`hfPatient` no longer runs in `us-central1`. It runs in `europe-west1`**, and
> the client pins the same region (`modA-llm-init.js :: HF_FUNCTIONS_REGION`), with
> `tests/hf-region-lockstep.test.js` holding the pair so they cannot drift apart.
> The `hfPatient` options block in `functions/index.js` declares
> `region: "europe-west1"` (≈288) under the comment "EEA-resident, matching every
> other data path (RTDB, Cloud Storage)", and the same comment refers to routing
> chat "through a US region" as a problem that was fixed. (Earlier revisions of
> this note quoted "co-located with the trigger (EU-resident data)" — that comment
> belonged to the since-removed mail function, not to `hfPatient`.)
>
> **About twenty statements in this draft still describe the Google Cloud Function
> leg as a US transfer.** They were true when written. They are not now, and the
> transfer analysis built on them — Annex IV's EEA→US row, the clause 10 residency
> discussion, the sub-processor table, and blocking precondition B5 — needs
> reworking rather than deleting.
>
> **What has NOT changed:** the chat still leaves our control at the **Hugging
> Face** step, and Hugging Face's own processing location is `[TO VERIFY]`. The
> onward provider IS now identifiable — pinned to **OVHcloud AI Endpoints** (France per the provider's published material, `[TO VERIFY against contract]`) on 2026-08-21 —
> so B5's *naming* half is answered while its *agreement* half is not, which is
> the substance of Annex VI R-items and B5 — and the backup/export jobs still run
> on **GitHub Actions runners in the United States**, so that transfer is real
> even though the archive bucket is `europe-west1`. The US leg is NARROWER than
> this draft says, not absent.
>
> This flag is deliberately not a rewrite: which mechanism now covers which leg is
> a legal determination, and it interacts with the Google Sign-In safeguard
> question. The participant-facing texts (consent Screen A, notice section 5) HAVE
> been corrected, because leaving participants told their chat is processed in the
> US when the function sits in Belgium is a factual misstatement at the point of
> collection.

> **Also note (technical) — ✅ RESOLVED 2026-08-19.** This file lives inside the
> Firebase Hosting public directory (`firebase.json` sets `"public": "."`), and
> its `ignore` list previously excluded only `README.md` — so deploying as-is
> would have served this draft publicly at `/legal/dpa-draft.md`. `legal/**` was
> added to `hosting.ignore`, and `tests/round3-security.test.js` now fails if it
> is removed. Verified against production before the fix: `/RUNBOOK.md` and
> `/ARCHITECTURE/data-model.md` did return 200 `text/markdown`, so the mechanism
> was real, not theoretical.

---

## Document control

| Field | Value |
|---|---|
| Status | **Unreviewed AI-assisted draft — NOT SIGNABLE** |
| Draft date | 2026-07-23 |
| Codebase this draft describes | worktree `canamed-platform-selfserve`, branch `main`, HEAD `4e32585` |
| Version | 0.2-draft |
| Owner | [CONTROLLER DPO NAME AND CONTACT] |
| Next step | Close the BLOCKING items in Annex VI, then legal + DPO review |

---

## Table of contents

| | |
|---|---|
| [Defined terms](#defined-terms) | Plain-language glossary |
| [Reader's summary](#readers-summary-plain-language) | What this document does, and the three things to read first |
| [Before you sign](#before-you-sign--conditions-precedent-at-a-glance) | The BLOCKING items, listed up front |
| [1. Parties](#1-parties) | Who is who |
| [2. Roles of the Parties](#2-roles-of-the-parties) | Controller / processor allocation, and where it breaks |
| [3. The Controller's instructions](#3-the-controllers-instructions) | What the Controller can and cannot instruct |
| [4. Confidentiality](#4-confidentiality) | Who may touch the data |
| [5. Security of processing](#5-security-of-processing-gdpr-art-32) | Art. 32 measures; conditions precedent |
| [6. Sub-processors](#6-sub-processors-gdpr-art-282-and-284) | Google, Hugging Face, GitHub |
| [7. Data subjects' rights](#7-assistance-with-data-subjects-rights-gdpr-art-283e) | What the platform can actually do |
| [8. Other assistance (DPIA)](#8-assistance-with-the-controllers-other-obligations-gdpr-art-283f) | DPIA, prior consultation |
| [9. Personal data breaches](#9-personal-data-breaches-gdpr-art-332-appi-art-26) | Notification, incl. the APPI Art. 26(1) proviso |
| [10. Deletion and retention](#10-deletion-or-return-of-data-at-the-end-of-processing-gdpr-art-283g) | Schedules, and what is never deleted |
| [11. Audit and information](#11-audit-and-information-rights-gdpr-art-283h) | What can be inspected |
| [12. International transfers](#12-international-transfers) | EU ↔ Japan ↔ US |
| [13. Liability, term, general](#13-liability-term-and-general-terms) | Boilerplate |
| [Annex I](#annex-i--description-of-the-processing) | What data, about whom |
| [Annex II](#annex-ii--technical-and-organisational-security-measures-gdpr-art-32) | Security measures as implemented |
| [Annex III](#annex-iii--authorised-sub-processors) | Sub-processor list |
| [Annex IV](#annex-iv--international-transfer-mechanisms) | Transfer routes and mechanisms |
| [Annex V](#annex-v--appi-specific-provisions-japan) | Japan-specific provisions |
| [**Annex VI**](#annex-vi--disclosed-limitations-and-known-gaps) | **Disclosed gaps — read before signing** |
| [Open questions](#open-questions-and-drafting-rationale) | Where reviewers disagreed, and why this text says what it says |

---

## Defined terms

Plain-language explanations of the jargon used below. These are reading aids, not
legal definitions.

| Term | What it means here |
|---|---|
| **Controller** | The organisation that decides *why* and *how* personal data is used. Under this DPA, the facilitator's institution. |
| **Processor** | The organisation that handles the data *for* the controller, following its instructions. Here, the platform operator. |
| **Sub-processor** | A company the processor uses to do part of the job (Google, Hugging Face, GitHub). |
| **Entrustment (委託)** | The Japanese-law equivalent of "processor": handling personal data on someone else's behalf under their supervision. |
| **Joint use (共同利用)** | A different Japanese-law arrangement where two organisations share data as equals. Not what this DPA describes. |
| **Adequacy decision** | An EU decision that another country protects data well enough that no extra paperwork is needed to send data there. Japan has one; the US does not. |
| **SCCs** (Standard Contractual Clauses) | A standard EU contract that legalises sending data to a country without an adequacy decision. Must be signed *before* the first transfer. |
| **DPIA** | Data Protection Impact Assessment — a written risk assessment required for higher-risk processing. |
| **ROPA** | Record of Processing Activities — the register every controller and processor must keep (GDPR Art. 30). |
| **Transfer impact assessment (TIA)** | The extra analysis you must do, on top of SCCs, of whether the destination country's laws (e.g. government access) undermine the protection. |
| **Flow-down** | Passing your own contractual obligations down to your sub-contractors. |
| **Proof-write** | The trick this platform uses to check a facilitator password without ever letting a browser read the stored hash: the browser writes its candidate, and the database rule accepts the write only if it matches. |
| **保有個人データ** | Under APPI, personal data the operator has authority to disclose, correct or stop using — the data individual rights attach to. |
| **仮名加工情報 / 匿名加工情報** | Two distinct APPI categories of processed information (pseudonymously processed / anonymously processed), each with its own rulebook. Neither is the same as GDPR "pseudonymisation". |
| **Condition precedent** | Something that must happen before the contract takes effect at all. |
| **The offer** *(clause 3.3)* | The fixed set of configuration choices the platform actually supports — what the Controller can pick from. |

---

## Reader's summary (plain language)

The CaNaMED platform lets a teacher (a "facilitator") run a problem-based
learning session for medical students. Students type their names, their
university, their clinical reasoning, their votes, their questionnaire answers,
and they hold a free-text conversation with a simulated patient powered by a
language model. All of that is personal data.

This agreement says who is responsible for what:

- The **facilitator and their institution decide** why and how that data is
  collected — they are the **controller**.
- The **platform operator runs the software** on the facilitator's instructions
  — it is the **processor**. It does not use participant data for advertising or
  product analytics. It *does* reserve controller status for a few narrow things
  of its own (security logs, staff/facilitator accounts, the public certificate
  registry, the language-model usage log) — see clause 2.4.
- Some parts of the processing use other companies (Google, Hugging Face,
  and GitHub). They are **sub-processors**, and
  they are listed in Annex III.

> ### ⚠️ Before you sign — three things this summary must not hide
>
> 1. **What a student types to the AI patient leaves the EU — at Hugging Face,
>    not before.** The proxy function now runs in `europe-west1` (Belgium), so
>    the Google leg is EU-internal; from there the text passes to Hugging Face and
>    on to a third-party inference company **that changes from one message to the
>    next**. No transfer contract for that onward leg is evidenced anywhere
>    (Annex IV). The feature is currently **on by default** for every session.
>    *(Corrected 2026-08-19: this said the text was processed in the United States
>    at `us-central1`. That was true; the function was moved. The transfer to an
>    then-unidentifiable provider was unchanged by that move; it was pinned
>    separately on 2026-08-21. B5 remains open for want of an agreement, not for
>    want of a name.)*
> 2. **Several categories of student data are still never deleted. ONE was
>    closed on 2026-08-21; a second has a mechanism that has not been switched
>    on.** Participant email rosters now purge with their session — that one is
>    closed (G5). Certificate records have a deletion job that is built but
>    deliberately still running DRY-RUN, so **nothing has actually been deleted
>    and G6 is not closed** (it closes when the job is armed). The AI usage log, account profiles,
>    authored scenarios and everything under the `orgs/` tree have no automated
>    deletion at all (Annex VI, G7–G9). Deleting a session does not reach those.
> 3. **This platform is not ready to run with real students under this DPA
>    until the BLOCKING items in Annex VI are closed.** One of them (G1) is not
>    a paperwork gap: the nightly research export includes participants who
>    ticked the workshop box but *declined* research, contradicting what the
>    live notice promises them.

Annex VI is the most important part of this document: it lists the places where
the platform **does not yet do what this agreement promises**. Those gaps are
disclosed on purpose. Clause 5.4 turns the BLOCKING ones into conditions
precedent — the agreement does not take effect until they are closed.

---

## Before you sign — conditions precedent at a glance

These are the Annex VI items marked **BLOCKING**. Clause 5.4 makes signature
ineffective until each is closed and countersigned. Full text in Annex VI.

**Things participants are told that are not true (legal text)**

| # | In one line |
|---|---|
| L1 | The live notice names Caen + Nagoya as joint controllers, not the facilitator's institution. |
| L2 | `compliance.html` — the page a reviewing DPO reads first — carries several claims that the code contradicts. |
| L3 | ~~The notice says session data is purged in **7 days**; the job purges at **30/90 days**.~~ **✅ CLOSED 2026-07** — the notice was corrected to 30/90 across all twelve published surfaces, and `tests/retention-notice-consistency.test.js` now derives the figures from the cleanup job and fails on drift. Re-verified 2026-08-19. |
| L4 | The language model, Hugging Face and the US transfer appear **nowhere** in the notice. |
| L5 | The French and Japanese notices state a different legal basis, a different retention period, and a consent checkbox that does not exist. |
| L6 | Hard-coded fallback text in the page calls identified data "pseudonymised" and "anonymous". |
| L7 | The consent and join screens render **in English only**, whatever language the participant picks. |
| L8 | The data-use notice is **collapsed on every viewport**, yet the required checkbox says "I have read the data-use notice above". |
| L9 | The Japanese notice cites APPI articles that do not say what it claims (including one that does not exist). |
| L10 | The notice says "adults 18+" and simultaneously tells under-16s and under-20s to contact the facilitator. There is no age gate. |

**Things the code does or fails to do (functional)**

| # | In one line |
|---|---|
| G1 | The nightly research export ignores the research-consent flag entirely — it exports **every** participant of every closed session, and builds a real-name linkage table for all of them. |
| G2 | Knowledge-test scores and the 2,000-character wrap-up free text are readable by **every other participant** in the session. |
| G3 | Session metadata — including the facilitator's name and the **entire authored scenario** (up to 262,144 characters) — is readable by **any authenticated user of the platform**, not just session members. |
| G4 | For Japan-resident participants, the language-model leg has no identified APPI Art. 28 basis and the consent UI contains no foreign-transfer consent element. |
| G9 | The whole `orgs/` tree is outside retention, backup and pseudonymisation. |

Plus the international-transfer gap in Annex IV (EEA → Hugging Face: **no
mechanism identified**), which clause 12.6 turns into a default-off requirement.

---

## 1. Parties

**The Controller**

| | |
|---|---|
| Legal entity | [CONTROLLER LEGAL ENTITY — full registered name] |
| Registered address | [CONTROLLER REGISTERED ADDRESS] |
| Represented by | [CONTROLLER SIGNATORY NAME AND ROLE] |
| Data Protection Officer | [CONTROLLER DPO NAME, EMAIL, POSTAL ADDRESS] |
| Lead supervisory authority | [CONTROLLER LEAD SUPERVISORY AUTHORITY — e.g. CNIL (France), or the authority of the establishment's Member State] |
| APPI status | [SELECT: 個人情報取扱事業者 (ordinary personal-information handling business operator) / a public body brought under the private-sector chapter of APPI — e.g. a national university corporation — [TO VERIFY the governing article and its current numbering with Japanese counsel] / other: ____ ] |
| 学術研究機関等 status (APPI Art. 16(8)) | [YES / NO. This is an **institutional attribute, not an election** — the APPI research carve-outs in Arts. 18(3), 20(2) and 27(1) are available only to an academic research institution. A hospital, private training body or professional society does **not** qualify.] |
| If NO above | [CONFIRM that no reliance is placed on any APPI academic-research exemption, and state the basis relied on instead.] |

**The Processor**

| | |
|---|---|
| Legal entity | [PROCESSOR LEGAL ENTITY — full registered name of the body operating Firebase project `canamed-69785`] |
| Registered address | [PROCESSOR REGISTERED ADDRESS] |
| Represented by | [PROCESSOR SIGNATORY NAME AND ROLE] |
| Privacy contact | [PROCESSOR PRIVACY CONTACT MAILBOX] |
| Data Protection Officer | [PROCESSOR DPO — IF ONE IS APPOINTED; state "none appointed" if not] |
| Security contact | `canamed-security@unicaen.fr` (as published in the operator policy) — [CONFIRM this mailbox is monitored and correct for a third-party facilitator] |
| APPI status | [SELECT as for the Controller above] |

Together, the "**Parties**".

> **Draft note.** The platform is currently operated inside Firebase project
> `canamed-69785`, whose live public URL is `https://canamed-69785.web.app`
> (verified in `firebase-config.js`). If the intended processor is not the same
> legal entity that owns that Google Cloud project, that has to be resolved
> before signature — the processor must actually control the infrastructure it
> is contracting to secure.

---

## 2. Roles of the Parties

2.1 The Parties agree that, for the processing described in **Annex I**, the
Controller is the **controller** within the meaning of GDPR Art. 4(7), and the
Processor is the **processor** within the meaning of GDPR Art. 4(8).

2.2 The Controller determines the purposes and means of the processing. In
particular the Controller decides: whether to run a session at all; which
scenario is used and therefore what clinical subject matter students discuss;
which participants are invited; what the participants are told; whether a
research purpose is pursued and on what legal basis; and how long data is kept
within the ranges the platform supports.

2.3 **No secondary use — as a covenant, not a warranty of present fact.** The
Processor shall not use participant personal data for its own purposes, for
product analytics, for advertising, or for training or evaluating
machine-learning models, and shall not permit any sub-processor it engages to do
so. **Disclosed limitation:** for the language-model leg the Processor cannot
today *verify* that undertaking downstream. The reason has narrowed: the router
no longer selects the inference company per request — it is pinned (clause 6.4) —
but no agreement with the pinned provider is in force, so nothing binds it. The
no-training commitment binds the Processor and (once contracted) Hugging Face;
the Processor makes **no representation** about the downstream provider until
that provider is under contract.
See Annex VI, item G4 and Annex IV.

2.4 **Where the Processor acts as a controller — expanded.** The following are
**not** processed on the Controller's behalf and are outside this DPA. Each needs
its own legal basis, its own participant-facing information, and its own
retention rule, which the Processor must supply:

| Dataset | Why it is not the Controller's | Status |
|---|---|---|
| Operational security and abuse-prevention logs | Processor's own security interest | Processor as independent controller |
| Facilitator / scenario-author accounts (`users/{uid}/profile`, authored scenarios) | Created by the individual for themselves | Processor as independent controller |
| **Certificate registry (`credentials/<certId>`)** | World-readable **without authentication**, outlives the session, served by the operator's own public verification page. It is not the facilitator's to control or delete. | **[FOR COUNSEL: this may be GDPR Art. 26 joint controllership. If so, an Art. 26 arrangement is needed and its essence must be made available to participants.]** |
| **Language-model usage log (`metrics/hfPatient/*`)** | Records auth UID + session code per turn, on a path with no database rule, for the operator's own cost/abuse monitoring. Not reachable by any in-product access flow. | **[TO CLASSIFY — processor-held or operator-controlled. Whichever is chosen, it must appear in the Art. 15 runbook (clause 7.6) and acquire a retention rule.]** |
| **Visitors to the public certificate-verification page (`verify.html`)** | Certificate verifiers (employers, registrars) are **not** participants and have no relationship with the facilitator. The page loads the Firebase SDK from `www.gstatic.com`, disclosing the visitor's IP address to Google, with no notice. | **[TO ALLOCATE — no role is assigned to this processing today.]** |
| **The pseudonymised research export** | The operator determines its purpose, schedule, population and retention (GDPR Art. 28(10)). | ✅ **RESOLVED 2026-09-02 — operator is an independent controller.** Option 1 elected at clause 2.6. Art. 30(1) record at `record-of-processing.md` §2A. |
| ~~The nightly identified backup~~ | ~~Operational disaster recovery.~~ | ✅ **ALLOCATED 2026-09-02 — and it does NOT belong in this table.** The backup is carried out **on the Controller's behalf**, as an Art. 32(1)(c) availability measure. It is processing under this DPA, not outside it. Reasoning at **clause 2.8**; the row is struck rather than deleted so the decision stays visible. |

2.5 **Conflict with the live privacy notice — must be resolved before
signature.** The privacy notice currently served by the platform
(`privacy.html` §1) states that the platform "is run jointly by" Université de
Caen Normandie and Nagoya University as **joint controllers** under GDPR Art. 26
and 共同利用 under APPI Art. 27(5), with Caen's DPO as the single rights contact.
The same framing appears in the join-screen string `lobby.privacy.p1`
(`i18n.js`). That statement contradicts the controller/processor allocation in
this DPA. Participants must not be shown a notice that names a different
controller from the one that is actually responsible. The notice, the join-screen
strings, and the consent-version string (`PIS v2 · 2026-05`, hard-coded in
`i18n.js` and `index.html`) must be updated to reflect this allocation, and the
Controller must be able to reference **its own** notice and version. See
Annex VI, item L1. (`compliance.html` carries no controller allocation at all,
but has its own defects — see Annex VI, item L2.)

> ✅ **RESOLVED 2026-09-02 — by clause 5.4(a), which was already in this
> document and merely not cross-referenced here.** The conflict cannot bite.
> **L1 is BLOCKING**, and clause 5.4(a) suspends *all* processing under this
> DPA until every BLOCKING row is closed and the closure countersigned. So
> there is no state in which a participant is shown a notice naming one
> controller while a different allocation operates: either L1 closes first —
> the notice, the join-screen strings and the consent-version string are made
> controller-specific — or no session runs under this DPA at all.
>
> ⚠️ **What this does NOT do: decide which document is wrong.** Today the
> platform runs under the **published joint-controller notice** (Caen ×
> Nagoya), which is live, governs real participants, and is untouched by this
> draft — an unsigned draft cannot contradict a live notice, it can only be
> inconsistent with it *as at signature*. The allocation in this DPA is the
> **target** model for facilitator-run sessions; adopting it means changing
> the notice, not the reverse. **L1 stays BLOCKING** and is the precondition
> to signature, not a formality to be closed by editing this clause.

2.6 **Art. 28(10) risk — the operator determines a purpose of its own.** GDPR
Art. 28(10) converts a "processor" that determines the purposes or the essential
means of processing into a **controller by operation of law**, whatever the
contract says. Two features of the platform put this DPA's allocation at risk:

- **(a) The central research export.** `scripts/pseudonymise-export.js` runs on
  the *operator's own* daily schedule (03:47 UTC), over **every closed session**
  of **every facilitator**, and produces both a research dataset and a real-name
  → pseudonym linkage table. That is the operator pursuing a research purpose, not
  executing one controller's instruction.
- **(b) Essential means the Controller cannot set.** Retention periods,
  the sub-processor set, the hosting region and the data model are properties of
  a single shared deployment (clause 3.3). Under EDPB Guidelines 07/2020 these
  are *essential means*, reserved to the controller.

**The Parties had to choose one of three. ✅ ELECTED 2026-09-02: OPTION 1.**

1. ✅ **ELECTED — carve the export out.** The operator is an **independent
   controller** for the central research export, with its own GDPR Art. 6 /
   Art. 9 basis, its own Arts. 13–14 notice, its own retention, and (for Japan)
   its own Art. 27/28 analysis under Annex V.10. **This DPA covers session
   delivery only**, and the export is outside it — see clause 2.4, which now
   carries the export in its list of processing the operator does as a
   controller in its own right.
2. ~~Stop the central export~~ and run exports only on a specific written
   Controller instruction, scoped to that Controller's own sessions. **Not
   elected** — see the reasoning below.
3. ~~[ALTERNATIVE PROPOSED BY COUNSEL]~~ — none proposed.

**Why option 1, in four steps.**

1. **It states what Art. 28(10) has already done; option 2 would change the
   facts.** Art. 28(10) makes a processor that determines the purposes a
   controller **by operation of law**, whatever the contract says. The operator
   determines the purpose (its own study), the schedule, the population (every
   closed consented session of every facilitator), the retention and the
   linkage-table lifetime. It is therefore already a controller for this
   processing. Option 1 records that; option 2 is the only one of the three that
   is a genuine choice about *behaviour*, and it means giving up the operator's
   own research.
2. **It agrees with the live participant-facing notice; option 2 would
   contradict it.** `privacy.html` already tells participants the research is
   carried out by *"the named CaNaMED research team"* on **Art. 6(1)(a)** and
   **Art. 9(2)(a) explicit consent** (Art. 9(2)(j) also cited), retained up to
   five years after publication. Option 2 would tell each facilitator's
   institution that it controls a study it does not run. So option 1 **narrows**
   the divergence recorded at clause 2.5 and Annex VI L1 rather than widening it.
3. **The consent architecture already separates the purpose.** Research consent
   is a distinct box a participant can decline while still taking part, and the
   export is consent-gated in code (Annex VI G1). A separate purpose carrying its
   own separately-refusable consent is the shape of a separate controllership.
4. **It puts responsibility where the decisions are made.** A facilitator cannot
   set this job's schedule, scope, retention or linkage lifetime — that is the
   essential-means problem in (b) below. Naming them its controller would be a
   fiction, and a fiction that would leave the real decision-maker unaccountable.

**What option 1 requires, and where each stands.** Electing it is not free; it
imports a controller's full obligations for this activity:

| Requirement | Status |
| --- | --- |
| Own GDPR Art. 6 / Art. 9 basis | ✅ **Satisfied and published** — Art. 6(1)(a) + Art. 9(2)(a) explicit consent, with Art. 9(2)(j) also cited. |
| Own Arts. 13–14 notice | ⚠️ **Partly.** The *content* is published (purpose, recipients, retention), but the notice does not identify the research controller **distinctly** from the session controller. Folded into **L1**; not a new blocking item. |
| Own retention rule | ✅ **Satisfied and published** — dataset 5 years after publication; linkage table 14 days, enforced by an object-storage lifecycle rule. |
| Own record of processing | ✅ **Created 2026-09-02** — `legal/record-of-processing.md` §2A, an **Art. 30(1)** record. It is a different instrument from the Art. 30(2) record in §2, and the export was moved out of the latter. |
| Own APPI Art. 27/28 analysis | ❌ **Still owed.** Annex V.10 establishes the output is neither 匿名加工情報 nor 仮名加工情報 and **remains 個人データ**; the transfer analysis for Japan-resident participants is not done. |

⚠️ **Three consequences that follow from the election and must not be lost.**

- **The hand-off becomes a disclosure, not a sub-processing.** Once the operator
  is a controller here, session data moving from session-delivery into the
  research export is a **controller-to-controller disclosure**, which needs its
  own basis. That basis is the participant's explicit research consent — which
  is why breaking the consent gate would not merely breach this clause but
  remove the lawfulness of the disclosure itself.
- **Annex VI G12 lands on the operator.** G12 records that **withdrawal does not
  produce erasure**. Where consent is the basis and the operator is the
  controller, that is now the operator's own Art. 7(3) / Art. 17 defect, not an
  inherited one. The election does not create the defect; it names its owner.
- **Nothing here is anonymised.** The dataset stays personal data under the GDPR
  and 個人データ under APPI (Annex V.10). "Pseudonymised export" is the job's
  name, not a legal characterisation, and must not be quoted as one.

⚠️ **What the election does NOT do.** It does not make the export lawful by
itself; it does not close part (b) below (essential means — Annex VI G10); it
does not touch the GitHub or transfer analysis; and it does not relieve the
facilitator of its own Art. 13 duty at the point of collection. It settles
**who is answerable for this activity**, which was the open question, and it
should be countersigned rather than assumed — though a Controller who declines
it is choosing option 2, which stops the job.

**Current state, verified against the workflow on 2026-09-02 — the exposure in
(a) is LIVE.** `.github/workflows/pseudonymise-export.yml` runs on a live
`schedule:` (daily 03:47 UTC). It was schedule-disabled on 2026-08-31, when its
Google Cloud Storage destination became unwritable with billing closed, and
**re-enabled on 2026-09-01** when it was migrated to Scaleway object storage
(#363). The pause lasted two days and is over. So every night the operator's own
schedule produces a research dataset **and a real-name → pseudonym linkage
table** spanning every closed, research-consented session of every facilitator —
precisely the processing (a) describes.

> ⚠️ **This entry replaces a first draft of itself that said the opposite**, and
> the reason is worth keeping. The workflow's header comment still read
> "SCHEDULE DISABLED 2026-08-31" — the `schedule:` block was uncommented in #363
> without the comment above it being updated, so the file asserted its own
> inverse. Reading the comment rather than the YAML produced a clause claiming
> the export had stopped. **Both are corrected here**, and
> `tests/dpa-export-lockstep.test.js` now derives the real state from the `on:`
> block and fails if either this clause or that header disagrees with it.

**So the election is not merely unmade — it is unmade while the processing it
governs runs nightly.** Two things stop that being an emergency, and neither
substitutes for the election: the export is **consent-gated** (only sessions
carrying research consent are exported — Annex VI G1), and this DPA is unsigned,
so nothing runs "under" it (clause 5.4(a)). What follows is narrower and still
true: **the Art. 28(10) question must be answered before signature, not after**,
because signing while (a) runs would place the Parties in a contract whose
allocation the operator's own schedule contradicts on the first night.

**Part (b) — essential means — is untouched by any of this** and remains open
(Annex VI G10). Stopping the export would not give the Controller the power to
set retention, the sub-processor set or the hosting region.

Independently of the choice, the essential-means problem in (b) is addressed by
making retention, language-model enablement and sub-processor scope
**per-session parameters** — see clause 3.3 and Annex VI, item G10.

2.7 **Conflict register (resolved 2026-09-02).** This draft accumulated five
places where it asserted two incompatible things — against itself, or against
the running system. Each is now resolved *as a drafting matter*. **None of
these resolutions closes a compliance gap**, and the register exists partly so
that nobody later reads a self-consistent document as a clean one.

| # | The conflict | How it is resolved | What remains |
| --- | --- | --- | --- |
| C1 | Clause 6.3 covenants that no sub-processor is engaged without an Art. 28(4) contract. **GitHub is engaged and no such contract can be obtained** on this plan. | **Express carve-out — new clause 6.3.1.** The covenant is disapplied for GitHub alone, on the disclosed basis in Annex VI R9, and the Controller's signature is the operative acceptance. | The **gap itself**: an accepted non-compliance (R9), reviewable, and **not the Processor's to accept alone**. |
| C2 | The clause 6.3 note said Annex IV records "None identified" for Hugging Face. **Annex IV has not said that since 2026-08-20.** | **Stale cross-reference corrected** in the 6.3 note. A publicly offered HF DPA exists, incorporated by reference; HF SAS's main establishment is Paris. | **Evidence** — which Agreement/DPA version this account accepted, and when. An owner action, not a negotiation. BLOCKING until produced. |
| C3 | Clause 12.6 says the language model "shall be disabled by default", and it is **live**. | **No conflict once scope is read**: 12.6 binds sessions run *under this DPA*, and 5.4(a) means none is. The clause's **stale facts** (a `us-central1` mitigation, a US chat leg, a function that no longer runs) are corrected. | (i)–(iii) in 12.6 stay open. Enabling the chat *after* signature with them open **would** be a breach. |
| C4 | Clause 2.5 — the **live notice names Caen × Nagoya as joint controllers**; this DPA allocates controller to the facilitator's institution. | **Resolved by clause 5.4(a)**, now cross-referenced: L1 is BLOCKING, so no session can run under this DPA until the notice is aligned. | **L1**, unchanged and BLOCKING. Which document changes is a decision for the institutions, not a drafting choice. |
| C5 | Clause 2.6 — the Art. 28(10) election was never made, while the operator runs a central export over every facilitator's sessions. **And the workflow asserted its own inverse**: a "SCHEDULE DISABLED" header above a live `schedule:` block. | **State verified from the YAML, not the comment**: the export is **running** (re-enabled 2026-09-01), and the **election was then MADE — option 1**, on 2026-09-02. Clause 2.6, clause 2.4 and the Art. 30(1) record now agree; `tests/dpa-export-lockstep.test.js` derives the truth from the `on:` block and holds the register in lockstep. | The **APPI Art. 27/28 analysis** (Annex V.10), the notice's controller identification (**L1**), part (b) **essential means** (**G10**), and the **identified backup**, which shared C5's row without ever being argued. |

2.8 **Allocation of the nightly identified backup — ✅ DECIDED 2026-09-02: the
operator acts as PROCESSOR, on the Controller's behalf.** This is the **opposite**
conclusion from the research export in clause 2.6, reached on the same test one
day apart — which is exactly why the two had to be separated out of the single
clause 2.4 row that had carried them together without argument.

**The difference is purpose, and it is the whole of the reasoning.** Art. 28(10)
turns on who determines the **purposes**. The export pursues a *new* purpose —
the operator's own research — and so makes the operator a controller. The backup
pursues the *same* purpose in recoverable form: the availability of the
Controller's own data. Nothing is analysed, nothing is produced for the operator,
and no participant's data is put to a use it was not already being put to.

Three supports for treating it as processor processing:

1. **Art. 32(1)(c) makes it a duty, not a discretion.** That article names "the
   ability to restore the availability and access to personal data in a timely
   manner in the event of a physical or technical incident", and Art. 28(3)(c)
   binds the Processor to the Art. 32 measures. **A processor does not become a
   controller by discharging an obligation this DPA imposes on it as processor** —
   if it did, the obligation would be self-defeating.
2. **What the operator decides here are non-essential means.** Under EDPB
   Guidelines 07/2020 the frequency, medium and technical retention of a backup
   are the textbook examples of means a processor may determine for itself. The
   essential means — whether the data is collected, for what, and how long the
   **live** data is kept — stay with the Controller.
3. **The counterfactual.** If keeping a restorable copy made the keeper a
   controller, every processor that complies with Art. 32(1)(c) would be one.
   That reading collapses the distinction the GDPR draws.

⚠️ **Three qualifications, and the second is a defect rather than a caveat.**

**(a) An express purpose restriction, without which this allocation would not
hold.** The archive is **not** consent-gated — deliberately, because it is
disaster recovery and not research reuse — so it holds a full identified copy of
**every** session, including participants who declined research and sessions that
have since been purged. The allocation therefore depends on the archive being
used for one thing only. **The Processor shall use the backup archive solely to
restore the live service following an incident, on the Controller's instruction,
and shall not read, mine, export, publish or otherwise use it as a data source —
in particular not as a research source.** If that restriction were breached, the
operator would be determining a new purpose and the Art. 28(10) analysis in 2.6
would apply to the archive as well.

**(b) ⚠️ THE ARCHIVE DEFEATS BOTH ERASURE AND THE RETENTION PURGE, and nothing
in this pack said so before 2026-09-02.** Established from the code, not
inferred: `scripts/ops/pii-bucket-lifecycle.json` deletes `backups/` objects at
**90 days**, each nightly snapshot carries the whole identified `/sessions` tree,
and **no code path erases a participant, or a session, from the archive** —
there is no selective deletion at all. Consequences:

- The published retention promise is **30 days after closure / 90 days after
  creation**. But the last snapshot containing a session is taken the night
  before its purge and then lives a further 90 days. So the last identified copy
  of a closed session disappears at roughly **closure + 120 days**, and of a
  never-closed session at roughly **creation + 180 days** — not at 30 and 90.
- Art. 17 erasure and Art. 7(3) withdrawal are affected the same way: once
  Annex VI **G12** is fixed for the live database, up to 90 nightly copies of the
  withdrawn participant remain.

Deferred erasure from backups **can** be defensible — data put beyond use,
overwritten in the ordinary cycle, never selectively restored — but that position
has to be **stated to the data subject**.
✅ **It is now stated (PIS v10, 2026-09-02).** All twelve published retention
surfaces carry the archive, the 120-day figure and the restriction that backups
are used only to restore the service; `privacy.html` §8 also carries the 180-day
case, and §16 records that **our practice did not change — only the disclosure
did**. `tests/retention-notice-consistency.test.js` derives the horizon from the
lifecycle record and the purge constants and fails if any surface drops it.

⚠️ **Do not restate that as "disclosed in eight languages" — it would overclaim.**
Twelve *files* in eight languages were updated, but since 2026-06-25 `i18n.js`'s
`t()` renders the workshop UI in **English for everyone**; the seven
`locales/*.js` tables are maintained and tested but never displayed. What a
participant actually reads today is **English** in the lobby, and
`privacy.html` in **English, French or Japanese**. That is a pre-existing,
separately recorded defect (**Annex VI L7**), not one this change introduced —
but it bounds what this disclosure achieves for a participant who reads neither
English, French nor Japanese.
⚠️ **The DISCLOSURE half is done; the TECHNICAL half is not.** There is still no
route to remove a withdrawn participant from, or block restoration of, archived
snapshots. See **G12**, which now carries both halves and stays BLOCKING on the
technical one.

**(c) The archive window is an essential-means residue.** The 90-day figure is
set by the operator for every facilitator alike, so a Controller cannot exercise
its own Art. 5(1)(e) judgement over it. That is the same defect as clause 2.6(b)
and belongs to **Annex VI G10**, not to this allocation.

> **Where this is recorded.** The backup already sat in the Art. 30(2) record as
> **P4** (`record-of-processing.md` §2). This decision **confirms** that
> placement rather than moving anything — the entry was correct, and is now
> correct *for a stated reason*. It has been removed from the reserved list in
> §2A, which had listed it among the operator's own controllerships.

---

## 3. The Controller's instructions

3.1 The Processor processes personal data only on the Controller's documented
instructions, including for transfers to a third country, unless required to do
otherwise by EU/Member State or Japanese law — in which case the Processor
informs the Controller of that legal requirement before processing, unless the
law prohibits it on important grounds of public interest (GDPR Art. 28(3)(a)).

3.2 **What counts as the instruction.** The Controller's initial documented
instruction is: *operate the CaNaMED platform in its standard configuration, as
described in Annex I and Annex II, so the Controller can run teaching sessions
and — where the Controller has established a valid basis — the associated
educational research.* Configuration choices the Controller makes in the product
(creating a session, choosing the scenario, opening or closing the session,
enabling or disabling the language-model character, exporting data) are
instructions.

3.3 **What the Controller can actually configure — "the offer".** The following
is the complete set of controller-configurable parameters at the draft date.
Anything not on this list is a property of the shared deployment and cannot be
instructed without a written change to this DPA.

| Parameter | Configurable today? | Where |
|---|---|---|
| Whether to run a session; when to open/close it | **Yes**, per session | Product |
| Which scenario (built-in, authored, or shared) | **Yes**, per session | Product |
| Session label, rooms, roles, observers | **Yes**, per session | Product |
| Whether a knowledge test / questionnaire runs | **Yes**, per session | Product |
| Export of that Controller's own session data | **Yes** | Admin dashboard |
| Whether the language-model character runs | **No — deployment-wide only** (`MODA_LLM_ENABLED`) | Cloud Functions env |
| Retention period for closed / abandoned sessions | **No — deployment-wide only** (`CLEANUP_RETENTION_*_DAYS`) | Workflow env |
| Hosting region, sub-processor set, data model | **No** | Fixed |
| Participant-facing notice text and version string | **No — hard-coded** (`PIS v2 · 2026-05`) | `i18n.js`, `index.html` |

**Stated plainly:** on the three parameters a DPO is most likely to want changed
— the language model, the retention period, and the notice — the Controller's
only real instruction today is **"run" or "stop"**. The Processor cannot honour
one Controller's instruction to disable the language model or shorten retention
without imposing it on **every other facilitator** on the same deployment, and a
processor that cannot execute one controller's documented instruction without
breaching another's is not in a position to give unqualified Art. 28(3)(a)
undertakings. Making these per-session is a condition precedent (Annex VI, G10):
`llmEnabled`, `retentionClosedDays` and `retentionOpenDays` become values in the
session record; `cleanup-stale-sessions.js` reads the per-session value with the
environment variable as a **ceiling**; `hfPatient` checks the session flag before
calling any provider.

3.4 Further instructions must be given in writing to [PROCESSOR PRIVACY CONTACT
MAILBOX]. The Processor may charge reasonable, pre-agreed costs for instructions
that require development work: [FEES — IF ANY; state "no fees" if none].

3.5 The Processor immediately informs the Controller if, in its opinion, an
instruction infringes GDPR, APPI, or other applicable data protection law
(GDPR Art. 28(3), final paragraph). The Processor may suspend the affected
processing until the instruction is withdrawn or amended.

3.6 **Controller warranties — lawful basis, information, age, sensitive data.**

(a) **Lawful basis.** The Controller warrants that it has identified and
documented a valid legal basis for each purpose, and has recorded it here:

| Purpose | GDPR basis | APPI basis |
|---|---|---|
| Teaching delivery | [Art. 6(1)(__) ] | [ ____ ] |
| Research use (if any) | [Art. 6(1)(__) + Art. 9(2)(__) ] | [ ____ ] |
| Certificate issue / verification | [Art. 6(1)(__) ] | [ ____ ] |

> **[FOR COUNSEL — the consent question, flagged not decided.]** The platform
> today obtains **consent** for both workshop and research use, and the live
> notice relies on GDPR Art. 6(1)(a) + Art. 9(2)(a). Verified in the code:
> the workshop checkbox (`consent-workshop`) is a **hard gate on the Join
> button** — `joinParticipant()` in `script.js` returns early and refuses to
> join if it is unticked. A reviewer of this draft argued that consent obtained
> this way, in a teacher-run curricular activity, cannot be "freely given"
> (GDPR Art. 4(11), Art. 7(4), Recital 43; EDPB Guidelines 05/2020 on the
> imbalance of power), and that the processing therefore has no valid basis
> today. **This draft does not assert that conclusion** — it is a legal
> judgement for the Controller's counsel and DPO, not something the source code
> can settle. But the Controller must reach a documented position on it before
> signature, and if consent is retained, must be able to show that refusing is
> genuinely possible and consequence-free. A commonly proposed alternative is:
> teaching delivery by a public university on **Art. 6(1)(e)** (public task);
> research on **Art. 6(1)(e) + Art. 9(2)(j)** with Art. 89 safeguards under the
> applicable national research framework; and the mandatory checkbox relabelled
> to what it actually attests ("I have read the data-use notice"), with genuine,
> refusable opt-in consent reserved for the optional research use.

(b) **Information duties.** The Controller warrants that it has given
participants the information required by GDPR Arts. 13–14 — including
**recipients** (Art. 13(1)(e)), **third-country transfers** (Art. 13(1)(f)) and
**retention** (Art. 13(2)(a)) — in a form intelligible to them (Art. 12(1)), and
the information required by APPI Arts. 21 and 32. **The Controller cannot
discharge this today using the platform's own notice**: see Annex VI, L1–L10.

(c) **APPI Art. 32(1) publication — a Controller duty the platform cannot
discharge.** Each Controller must itself make available its **own** Art. 32(1)
items for its 保有個人データ: entity name, address and representative; the
purposes of use; the procedure for disclosure / correction / cessation requests;
the complaint contact; and the security control measures taken (which PPC
practice treats as including the **foreign countries** where data is handled — see
Annex V.3-bis). A single platform-served `privacy.html` cannot do this for an
arbitrary self-serve facilitator. The Controller shall publish its own Art. 32(1)
statement at [CONTROLLER ART. 32(1) STATEMENT URL] and reference it on the join
screen. (This also supplies the controller-specific text that Annex VI, L1
requires.)

(d) **Sensitive personal information (APPI Art. 20(2)).** The Controller warrants
that, before any free-text field is opened to a Japan-resident participant, it has
either obtained prior consent satisfying Art. 20(2) to the **acquisition** of
要配慮個人情報, or is an 学術研究機関等 (clause 1) and the handling is necessary
for academic research purposes. Art. 20(2) is an **acquisition prohibition**, not
a balancing test — there is no legitimate-interest route. The consent UI provides
no Art. 20(2) element today (Annex VI, item L9 / G4).

(e) **Age.** The Controller warrants that no participant is below the applicable
national age threshold, or that verified parental authorisation has been obtained.
**The platform has no age gate.** The live notice says "adults 18+" and, in the
same section, tells anyone "under 16 (GDPR Art. 8) or under 20 (Japanese
university norms)" to contact their facilitator — the two statements do not sit
together, first-year French medical students are routinely 17, and the "under 20"
threshold predates Japan's 2022 change of the age of majority to 18.
**[TO VERIFY with counsel: the national age of digital consent applicable to the
Controller's cohort — France set the GDPR Art. 8 threshold at 15, not the Art. 8
default of 16, so "under 16" is likely the wrong figure for a French cohort.]**
Controller's confirmed threshold: [AGE THRESHOLD]. See Annex VI, item L10.

(f) **Power imbalance.** The teacher–student relationship is a power imbalance;
the Controller should satisfy itself (with its DPO and, for research, its ethics
committee) that participation and research consent are genuinely optional and
that refusing does not affect assessment.

3.7 **Operative bar — no first session on an unparameterised notice.** The
Processor shall **not provision a new Controller's first session** until (i) the
participant-facing notice and join-screen strings are parameterised per
controller, (ii) the notice-version string is generated rather than hard-coded,
and (iii) the Annex VI items L1–L10 are closed for that Controller. This is an
operative obligation on the Processor, not a recommendation.

3.8 **Operative prohibition — org-scoped sessions.** The Processor shall **not
enable, and the Controller shall not use, organisation-scoped sessions
(`orgs/<slug>/**`)** under this DPA.

> ⚠️ **The two grounds originally given for this clause are now BOTH remedied,
> and one of them was stated as a fact that has since become false.** As drafted
> it read "no retention, backup or pseudonymisation job touches that tree —
> verified: no script under `scripts/` references `orgs` at all". Eight files do:
> `backup-sessions`, `cleanup-stale-sessions`, `pseudonymise-export`,
> `erase-participant`, `restore-sessions`, `serve-platform`, and the shared
> `lib/session-trees` and `lib/suppression`, all walking both trees through
> `readSessionLocations()`. The second ground — rules present under `sessions/`
> and absent under `orgs/` — was closed on 2026-09-04 (G9). **The clause is
> therefore no longer supported by the reasons it gives.**
>
> **It is nevertheless left IN FORCE, on a narrower and still-valid ground**, for
> the Parties to lift rather than the Processor to drop unilaterally: no
> org-scoped session has ever been exercised against the real rules. The
> end-to-end org run of 2026-08-05 was in LOCAL mode, which models no rules at
> all and therefore proves routing only; and `orgs.js` registers exactly one
> organisation, `caen-nagoya`, which IS `CANAMED_DEFAULT_ORG` and so maps back to
> the legacy `sessions/` prefix — meaning **no shipped client can currently emit
> an `orgs/…` path**. Parity of rules is not the same as evidence they behave
> correctly under load, and the second is what this clause should now turn on.
>
> **To lift:** run the emulator suite against a real org-scoped session covering
> the same ground the default tree is covered on, then strike this clause by
> amendment under clause 14. See Annex VI, item G9 (closed).

---

## 4. Confidentiality

4.1 **Covenant.** The Processor shall ensure that every person authorised to
process the personal data — employees, students, contractors, volunteers — has
committed to confidentiality **in writing**, or is under an appropriate statutory
obligation of confidentiality, **before** being granted access
(GDPR Art. 28(3)(b)). **Disclosed:** the Processor cannot warrant this as a
present fact at the draft date, because the list of such persons has not been
compiled (clause 4.3). Compiling the list and obtaining the undertakings is a
condition precedent (Annex VI, item L11).

4.2 **Instruction-bound processing (GDPR Arts. 29 and 32(4)).** The Processor
shall ensure that any natural person acting under its authority who has access to
personal data does **not process it except on instructions from the Controller**,
unless required to do so by EU/Member State or Japanese law. Confidentiality
alone does not discharge this obligation; it is stated separately for that
reason.

4.3 The Processor limits access to production data to the smallest number of
people needed to operate and support the platform, and maintains a list of those
people, available to the Controller on request.

4.4 **Disclosed reality.** Access to production data is currently held by
(i) whoever holds Firebase/Google Cloud console access to project
`canamed-69785`, and (ii) whoever can trigger or modify the GitHub Actions
workflows, because the repository secret `FIREBASE_SERVICE_ACCOUNT_CANAMED_69785`
grants full Realtime Database access. The repository is **public**, so workflow
definitions are visible to anyone, and anyone with write access to the
repository can in principle reach the data. The Processor must maintain and
disclose the current list of console administrators and repository maintainers:
[PROCESSOR TO SUPPLY — list of persons with console access and repository write
access, and the review cadence for that list].

---

## 5. Security of processing (GDPR Art. 32)

5.1 Taking into account the state of the art, costs, and the nature, scope,
context and purposes of processing as well as the risks to individuals, the
Processor implements the technical and organisational measures set out in
**Annex II**. Those measures describe what the code actually does at the draft
date; they are not aspirational.

5.2 **Warranty at the Effective Date.** The Processor warrants that, at the
Effective Date, **no item marked BLOCKING in Annex VI remains open**, and that
the level of security described in Annex II is not materially reduced during the
term. Improvements are permitted and expected.

5.3 **Acknowledgement — residual risks only.** The Controller acknowledges the
**residual** risks disclosed in Annex VI items R1–R8, which the Parties have
each considered and accepted for the operating context in clause 5.4. The
Controller does **not** thereby accept, waive or approve any item marked
BLOCKING, and nothing in this DPA is to be read as the Controller agreeing that
the measures described are appropriate notwithstanding an open BLOCKING item.
GDPR Art. 32(1) binds the Processor **directly**, independently of this contract;
Art. 82(2) makes the Processor liable for its own obligations; and a controller
that engages a processor in the face of known unremediated defects is itself in
breach of Art. 28(1). Acceptance language cannot cure any of that.

5.4 **Conditions precedent and remediation schedule.**

(a) *What is suspended.* **No personal data may be processed and no session may
be run** under this DPA until every row marked BLOCKING in the table below is
closed and the closure countersigned by both Parties. That is **nineteen rows**:
the **seventeen** BLOCKING items in Annex VI, plus the **two** Annex IV
international-transfer rows, which gate processing on the same terms even though
they are not numbered Annex VI findings. *(This clause previously referred only
to "every item marked BLOCKING in Annex VI", which did not match its own table —
the two Annex IV rows were gated in practice but not in the wording.)* Non-blocking
items carry an owner and a target date but do not gate the start of processing.

(b) *What binds immediately on signature.* Clause 5.4(a) suspends the
**processing permission only**. The following bind both Parties from signature,
irrespective of whether any BLOCKING item is closed: this clause 5.4, the
remediation obligations and target dates in the table below and in Annex VI,
clause [CONFIDENTIALITY], clause [SECURITY MEASURES], clause [AUDIT AND
INSPECTION], clause [LIABILITY], clause [TERM AND TERMINATION], and clause
[GOVERNING LAW AND JURISDICTION].

> **Drafting note — do not delete without reading.** An earlier version of this
> clause suspended *the entire agreement* until the BLOCKING items closed. That
> was circular and unenforceable: if the whole DPA is ineffective, so are the
> very obligations requiring the items to be closed, so **no Party was bound to
> close them** and the conditions precedent could never be satisfied. The
> split above (suspend the processing permission; keep the remediation and
> governance clauses alive) is the standard fix, but **counsel must confirm it
> against the final clause numbering** — the bracketed cross-references are
> placeholders and must be replaced with the real clause numbers before signature.

(c) *Failure to remediate.* If any BLOCKING item remains open on [LONGSTOP
DATE], either Party may terminate this DPA on written notice with no liability
arising from the termination itself, without prejudice to accrued rights.

| Annex VI item | Severity | Owner | Target date | Closed (date + initials) |
|---|---|---|---|---|
| L1 notice names wrong controller | BLOCKING | [OWNER] | [DATE] | |
| L2 `compliance.html` misstatements | BLOCKING | [OWNER] | [DATE] | |
| L3 retention period published wrong | BLOCKING | [OWNER] | [DATE] | |
| L4 LLM / Hugging Face / US transfer absent from notice | BLOCKING | [OWNER] | [DATE] | |
| L5 FR/JA notices contradict EN | BLOCKING | [OWNER] | [DATE] | |
| L6 hard-coded fallbacks say "pseudonymised"/"anonymous" | BLOCKING | [OWNER] | [DATE] | |
| L7 consent UI English-only | BLOCKING | [OWNER] | [DATE] | |
| L8 consent architecture (collapsed notice) | BLOCKING | [OWNER] | [DATE] | |
| L9 APPI citations in the notice | BLOCKING | [OWNER] | [DATE] | |
| L10 age threshold contradiction | BLOCKING | [OWNER] | [DATE] | |
| L11 no DPIA / no ROPA / no confidentiality undertakings | HIGH | [OWNER] | [DATE] | |
| L12 "the CaNaMED study" hard-coded in runtime strings | HIGH | [OWNER] | [DATE] | |
| L13 published rights mailbox and SLAs are the Processor's | HIGH | [OWNER] | [DATE] | |
| G1 research export ignores research consent | BLOCKING | [OWNER] | [DATE] | |
| G2 tests + questionnaire readable by peers | BLOCKING | [OWNER] | [DATE] | |
| G3 cross-tenant readable session metadata | BLOCKING | [OWNER] | [DATE] | |
| G4 no APPI Art. 28 basis for the LLM leg | BLOCKING | [OWNER] | [DATE] | |
| G5 roster emails never deleted | ~~HIGH~~ **CLOSED 2026-08-21** | — | 2026-08-21 | The participant roster is now purged with its session by `cleanup-stale-sessions.js` (30/90d). It rides the SESSION clock, not the certificate clock, because verification hashes the name the verifier types and never reads the roster |
| G6 certificate records never deleted | ~~HIGH~~ **MECHANISM BUILT 2026-08-21 — NOT YET ARMED** | [OWNER] | [DATE] | `scripts/cleanup-expired-credentials.js` reads `retentionUntil` (written on every record since launch, read by nothing until now) and deletes expired ones; undated records are never deleted, only reported. **Its scheduled run is DRY-RUN**: the population has never been pruned, so the first live run is the largest deletion this project would have performed. Arm it after reviewing dry-run reports; this item closes then, not now |
| G7 LLM usage log undisclosed / unbounded / unreachable | HIGH — **TTL limb narrowed, see the note at G7** | [OWNER] | [DATE] | The `metrics/hfPatient` log has been pruned at 30 days since 2026-08-12 and its function has not run since 2026-08-27. Its successor, the proxy's `rateLimits` counters, had no TTL at all; they are swept daily since PIS v12 and disclosed in the notice (sections 4 and 8). The Art. 15 route is untouched, and the older usage log is still not in the notice |
| G8 account profiles, scenarios, moderation records | MEDIUM | [OWNER] | [DATE] | **Narrowed three times on 2026-10-07, still open.** (3) Recovery records are now deleted with their session; admin secrets have been since 2026-07-23. The records left behind before that need the one-off sweep, which has only been DRY-RUN (34 records to delete, 2026-10-07) - see the first note at G8. In the rules [OPERATOR - DATE THOSE RULES WERE DEPLOYED: ____ ], the password reset needs a password to reset. By a further change (PR #451) [OPERATOR - DATE ON WHICH BOTH ITS RULES AND ITS CLIENT WERE LIVE: ____ ] it no longer writes the recovery code where the session's participants can read it; until that date this is not in force, and a code exposed before it stays valid while its session is open (Annex II section 3, first limit). (1) The G13 job removes an ANONYMOUS account's `users/` node; on schedule it deliberately leaves scenarios and moderation reports in place (an operator-dispatched orphan sweep can remove `scenarios/<uid>` for a uid that has no account at all). (2) A SIGNED-IN user deleting their own account now also removes `scenarios/<uid>` and their published copies - before that it removed `users/<uid>` only. Moderation reports and every session record are still left, and nothing here is automated |
| G9 `orgs/` tree outside every safeguard | BLOCKING | [OWNER] | [DATE] | |
| G10 no per-session configuration | BLOCKING | [OWNER] | [DATE] | |
| G11 retention jobs unmonitored | HIGH | [OWNER] | [DATE] | |
| G12 withdrawal does not produce erasure | BLOCKING | [OWNER] | [DATE] | |
| G13 anonymous sign-in account: undisclosed, never deleted | **RETENTION + DISCLOSURE: SCHEDULED AND ARMED WITH PIS v12 (2026-10) — close on the first completed live run. LAWFUL BASIS: OPEN** | [OWNER] | [DATE] | `scripts/cleanup-anonymous-accounts.js` removes an anonymous account idle ≥ 90 days that no live session names, with its `users/` node. It runs nightly and deletes on schedule; the notice describes it since PIS v12, and `tests/anonymous-identifier-notice.test.js` fails if the schedule, the armed switch or the wording moves alone. Dry run against production 2026-10-07: 338 accounts, 185 idle past the window, nothing deleted. **The lawful basis for an identifier created before consent is still undecided** — that limb does not close with the others |
| Annex IV — EEA → Hugging Face mechanism | BLOCKING | [OWNER] | [DATE] | |
| Annex IV — Google / GitHub DPA evidence | BLOCKING | [OWNER] | [DATE] | |

5.5 **Standing disclosure.** Annex VI is **not** deleted at signature. It remains
a standing disclosure for the term, updated by the Processor whenever an item is
closed or a new limitation is found, and re-issued to the Controller at least
[ANNEX VI REFRESH CADENCE — suggested every 6 months].

> ✅ **Last verification pass: 2026-09-03.** Every one of the 14 items then
> marked BLOCKING was re-checked **against the code**, not relayed from this
> file. Five labels were contradicted by reality and corrected in the same
> change: **L4** substantially closed (the notice now names Hugging Face,
> Scaleway and OVHcloud; only the usage log survives, tracked at G7), **L5**
> closed outright (all three languages agree on Art. 6(1)(f) and 5 years, and
> the third consent box exists), **L6** narrowed to three of its four rows,
> **G9** halved (eight files walk `orgs` now; the parity gap is three nodes),
> and **G3 WIDENED** — thirteen bare-read children, not nine.
>
> ⚠️ **A label's age is part of its meaning.** Two of these had been wrong for
> weeks, and one had grown worse while nobody re-counted. Record the date of the
> next pass here, whatever it finds — an item list with no audit date invites
> exactly the trust this pack keeps having to withdraw.

5.6 **Assumed operating context.** The security design assumes a **supervised
classroom**: a facilitator is physically or virtually present, participants are
identified students of a known cohort, and the disruption caused by a misbehaving
participant is recoverable. Several accepted risks in Annex VI depend on that
assumption. If the Controller intends unsupervised or self-service use, the
Parties must reassess before proceeding.

---

## 6. Sub-processors (GDPR Art. 28(2) and 28(4))

6.1 **General authorisation.** The Controller gives the Processor general written
authorisation to engage the sub-processors listed in **Annex III**. That list is
the authorised set at the date of signature. Authorisation extends only to
entities **named** in Annex III; a recipient that Annex III cannot name is not
authorised (clause 6.4).

6.2 **Changes.** The Processor informs the Controller in writing at least
[SUB-PROCESSOR CHANGE NOTICE PERIOD — suggested 30 days] before adding or
replacing a sub-processor. The Controller may object on reasonable data
protection grounds within [OBJECTION WINDOW — suggested 15 days]. If the
objection cannot be resolved, the Controller may terminate the affected
processing without penalty.

6.3 **Flow-down — covenant, not present-fact warranty.** The Processor shall
**not engage** a sub-processor until (i) a written contract imposing data
protection obligations in substance the same as those in this DPA is in force
(GDPR Art. 28(4)), **and** (ii) where the recipient is outside the EEA and not
covered by adequacy, a valid Chapter V transfer mechanism is executed. That
contract shall include an **express prohibition on using the data to train,
fine-tune or evaluate any model**, and shall flow that prohibition down to the
sub-processor's own sub-processors. The Processor remains fully liable to the
Controller for each sub-processor's performance.

> **Disclosed — as at the draft date this covenant is not satisfied in two
> places, and they are NOT the same kind of problem.** Conflating them was the
> defect corrected on 2026-09-02; one has a route and one does not.
>
> **(a) Hugging Face — a gap with a route. ⚠️ Stale cross-reference corrected
> 2026-09-02.** This note used to say that Annex IV records the transfer
> mechanism for Hugging Face as **"None identified"**, and concluded that the
> language-model feature "must therefore remain disabled". **Annex IV has not
> said that since 2026-08-20**, and the note was contradicting the annex it
> cited. Annex IV now records a **publicly offered Hugging Face DPA**,
> incorporated by reference into the Hugging Face Agreement and taking effect
> with it — so there is **no separate document to sign** — and that **Hugging
> Face SAS's main establishment is Paris, France** (CNIL as lead supervisory
> authority). What is missing is therefore not a contract but **evidence**:
> which Agreement/DPA version this account accepted, and on what date. That is
> an owner action, not a negotiation. The row stays **BLOCKING** until the
> evidence is produced, and clause 12.6 states what follows meanwhile.
>
> **(b) GitHub (Annex III row #5) — a gap with NO route.** Established
> 2026-09-02 from the primary instruments: GitHub's Data Protection Agreement is
> confined to services provided "under a written and executed agreement" and
> forms part of a Customer Agreement covering "Your legal entity's use"; the
> Terms of Service that actually govern this account contain **no Art. 28
> language whatsoever**; and GitHub's own Privacy Statement casts it as
> **Controller**, not Processor, for direct users. There is no self-serve route
> to a contract. Full reasoning in Annex III row #5; the Processor's acceptance
> and its limits in **Annex VI R9**.
>
> ✅ **The covenant conflict this created is RESOLVED at clause 6.3.1
> (2026-09-02).** It previously stood open on purpose, on the reasoning that an
> accepted risk in an annex must not quietly override an operative covenant —
> which was right. The repair is to stop the covenant saying something the
> Processor is already and permanently breaching, **visibly**, by carving GitHub
> out in the operative text where a signatory cannot miss it. That is one of the
> three routes this note used to list; the other two (move the jobs, decline the
> clause) remain available and are named in R9.
>
> ⚠️ **A carve-out is not a cure.** It makes the contract honest about what the
> Processor does; it does not supply the Art. 28(3) contract, and R9 must not be
> cited as though it did.

6.3.1 **Disclosed exception to clause 6.3 — GitHub, Inc.** By way of express
exception, clause 6.3 does **not** apply to **GitHub, Inc.** in respect of the
scheduled maintenance jobs described in Annex III row #5. The Processor
discloses, and the Controller acknowledges by signing, that:

(a) GitHub, Inc. processes personal data on the Processor's instructions when
those jobs run on GitHub Actions runners, and that **no GDPR Art. 28(3) contract
governs that processing**, none being obtainable on the account plan in use;

(b) this is an **accepted non-compliance**, recorded with its reasoning, its
counterweight and its review triggers at **Annex VI R9** — not a cured item, and
not something the adequacy decision in Annex IV supplies (that decision covers
the *transfer*, which is separately lawful; it does not create a processor
contract);

(c) the Processor remains **fully liable to the Controller** for GitHub's
performance under clause 6.3 and GDPR Art. 28(4), which this exception does not
limit in any way; and

(d) the exception **lapses automatically** on any of the R9 review triggers, and
in particular **before any real-participant cohort** — the acceptance is
calibrated to a pre-pilot platform holding four sessions at the date of this
clause.

⚠️ **If the Controller does not accept (a)–(d), this exception must be struck
before signature**, and the affected jobs moved to an EEA host or a self-hosted
runner (both of which also remove the United States transfer, and the latter of
which additionally keeps the Firebase admin credential off third-party
hardware). Striking the exception without moving the jobs leaves the Processor
in immediate breach of clause 6.3 — so this is a choice to be made, not a clause
to be deleted quietly.

6.4 **Onward sub-processing by Hugging Face — specifically disclosed.** The
Module A language-model character is served through Hugging Face Inference
Providers. Hugging Face's router (`https://router.huggingface.co/v1/chat/
completions`) forwards each request to a **third-party inference provider**.
**Which provider is now fixed** (2026-08-21): the model id carries a
`:ovhcloud` suffix, so the router is directed to the **`ovhcloud`** provider —
**OVHcloud AI Endpoints**, which the provider documents as serving from
Gravelines, **France**.
> ⚠️ **Separate the two claims before signing.** That the request is PINNED is
> verified in code and confirmable at runtime. That the pinned provider is OVH
> SAS serving from Gravelines is taken from the provider’s published material —
> `ovhcloud` is an identifier, not a location. Obtain the legal entity and the
> processing location from the contract or an operator attestation before this
> clause is relied on. `[TO VERIFY]`

*Before 2026-08-21 the handling provider varied per call, and the providers
named in the code were Together, Fireworks and Cerebras. That is history, not
current behaviour.*

The platform still records the provider returned in the `x-inference-provider`
response header — but now as **verification** that the pin took effect, not as
the only way to learn where the text went. **Two recipients remain, not one:**
Hugging Face operates the router and receives the text before passing it on.

**The consequence, stated plainly:** GDPR Art. 28(2) requires the controller to
authorise *identified* sub-processors and to be told of intended changes with a
right to object; Art. 28(4) requires equivalent obligations to be imposed **by
contract** on each. A controller cannot authorise recipients that cannot be
named, and cannot object to a change it is never told of. These are mandatory
contract terms, **not default rules the Controller can waive**. Accordingly:

- **The feature still cannot lawfully run, but for a different reason than when
  this was written.** The unnameable recipient set is gone; what remains is that
  no agreement is in force with the named one. This DPA does not offer the
  Controller the option of accepting either.
- The pin — **done 2026-08-21** — was the tractable first step: the request now
  names a single provider. What is still owed is to name that entity and its
  location in Annex III,
  and obtain a written **zero-retention / no-training** commitment from it.
  **Pinning is a supported feature, not a question for Hugging Face (researched
  2026-08-20).** Inference Providers accepts an explicit `provider`, or a
  `:provider` suffix on the model id; the default `auto` / `:fastest` policy is what
  produces today’s varying recipient. Scaleway and OVHcloud AI Endpoints are
  French; Nebius is Netherlands-established. **Nscale is UK-based and Public AI is
  Swiss — do NOT count either as EEA.** Both jurisdictions benefit from adequacy
  decisions, which is a different Chapter V route: such a transfer must be
  recorded in Annex IV under the applicable **adequacy decision** (Art. 45),
  naming the decision relied on — not omitted on the basis that the recipient is
  “European”. Pinning
  makes the recipient nameable and assessable, which is the defect this item is
  about; whether processing also stays inside the EEA has to be evidenced for the
  specific provider, model and region, not inferred from the provider’s
  nationality.
  Source: huggingface.co/docs/inference-providers
- Until that is done, the language-model character must be disabled by default
  (clause 12.6).

6.5 **Opt-out of the language-model feature — and its current limitation.** The
Controller may instruct the Processor in writing to disable the language-model
character. The server-side switch is `MODA_LLM_ENABLED=false` in the Cloud
Functions environment; the function then returns `{state:"disabled"}` and the
browser falls back to a local scripted patient with no external call and no chat
data leaving the EU database.

**Disclosed limitation, stated without euphemism:** that switch is **global to
the deployment**, not per-controller (verified: `functions/.env`). A Controller
whose DPO concludes there is no valid transfer basis therefore has exactly two
options today — **turn the AI patient off for every other facilitator on the
platform, or not use the platform**. There is no third option. A per-session
switch is a condition precedent (Annex VI, item G10).

*(The client-side `?llm=0` URL parameter, sticky via `localStorage`, exists for
facilitator demo and debugging. It is a per-device browser preference that any
participant can undo. It is **not** a controller control and must not be
presented or relied on as one.)*

---

## 7. Assistance with data subjects' rights (GDPR Art. 28(3)(e))

7.1 Taking into account the nature of the processing, the Processor assists the
Controller by appropriate technical and organisational measures, insofar as
possible, in fulfilling the Controller's obligation to respond to requests to
exercise rights under GDPR Chapter III (access, rectification, erasure,
restriction, portability, objection) and the corresponding APPI rights, namely:

- **disclosure** of 保有個人データ (Art. 33(1));
- **disclosure of third-party provision records** (Art. **33(5)** specifically —
  not Arts. 33–35 generally). Note that the record-keeping duties in Arts. 29–30
  do **not** apply to entrustment (委託) or joint use, so those records may
  legitimately be thin for this processing;
- **correction, addition or deletion** (Art. 34);
- **cessation of use or erasure** (Art. 35), including the 2022-amendment ground
  in **Art. 35(5)** — an individual may demand cessation of use or erasure where
  the operator no longer needs the data, where an Art. 26 leak has occurred, or
  where handling risks harming the individual's rights or legitimate interests.
  Art. 35(5) is the provision most likely to be invoked against the never-deleted
  categories in Annex VI, G5–G8.

7.2 **Where a request must go.** If a participant contacts the Processor
directly, the Processor does not respond substantively; it forwards the request
to the Controller within [FORWARDING WINDOW — suggested 3 working days] and tells
the participant who the controller is. Under APPI this is not merely a
contractual convenience: as an entrustee the Processor holds **no 保有個人データ
of its own** in respect of the entrusted data (Art. 16(4) turns on the authority
to disclose, correct or cease use, which the Processor does not have), so the
Controller is the only party able to answer.

7.3 The Processor responds to a Controller's assistance request within
[DSR ASSISTANCE SLA — suggested: acknowledge in 5 working days, substantive
assistance within 15 working days], which must leave the Controller enough time
to meet its own one-month deadline under GDPR Art. 12(3).

7.4 **What the platform can actually do today.**

| Right | Available mechanism | Limitation |
|---|---|---|
| Access | The facilitator's admin dashboard exports session data; participants can download their own take-home summary | The LLM usage log (`metrics/hfPatient/*`) is **invisible to clients** — it has no database rule — so it is not reachable through any in-product access flow. It must be extracted manually via the Admin SDK, and an access response that omits it is incomplete. The nightly GCS backup and the research export must also be searched (clause 7.6). |
| Rectification | Participants can edit their own free-text answers in-session | No edit path after a session closes; would require manual database intervention |
| Erasure | Deleting a session removes its whole subtree; the automated cleanup job does this on schedule | Does **not** reach roster emails, certificate records, account profiles, LLM usage logs, admin secrets, authored scenarios, or the `orgs/` tree — all manual (Annex VI, G5–G9) |
| Restriction | Closing the session stops further writes | No per-participant restriction flag exists |
| Portability | Research/participant exports produce structured JSON/CSV | — |
| Objection / withdrawal of consent | Consent flags are stored per participant (`pool/$cid/consent`) | **Withdrawal deletes nothing.** Where consent is the asserted basis, GDPR Art. 17(1)(b) makes erasure the automatic consequence of withdrawal and Art. 7(3) requires withdrawal to be as easy as giving it. There is no in-product withdrawal that removes the participant from `pool`, the room subtrees and `rosters`. See Annex VI, item G12 |
| **Cessation of use / erasure (APPI Art. 35(5))** | None automated | The categories most likely to attract an Art. 35(5) demand — roster emails, certificate records, the LLM usage log, account profiles — are exactly those with no deletion path (Annex VI, G5–G8) |

7.5 **Manual deletion SLA.** The Processor performs manual deletions that the
automation cannot reach, on the Controller's written instruction, within
[MANUAL DELETION SLA — suggested 15 days], and confirms completion in writing.
**For certificate-registry removals the SLA is [CERTIFICATE REMOVAL SLA — must be
≤ 5 working days]**, because the live notice already promises participants, in
all three languages, that a registry entry is removed "within 5 working days" —
and the record cannot be deleted by any client (the rule permits writes only when
`!data.exists()`). A longer contractual SLA would lock in a promise the Controller
is already publicly making and cannot keep.

7.6 **Art. 15 / Art. 33 fulfilment runbook.** A complete response must search
**both** the processor-held datasets and the operator-controlled datasets in
clause 2.4. The Processor shall maintain and supply a runbook covering, at
minimum: `sessions/**` (and `orgs/**` if ever enabled), `rosters/**`,
`credentials/**`, `users/**`, `metrics/hfPatient/**`, the private GCS backup
objects, and the pseudonymised export + linkage table.
[PROCESSOR TO SUPPLY — runbook reference.]

7.7 **Published response promises must match this clause.** The live notice
(`privacy.html` §9 and its FR/JA equivalents) directs participants to
`canamed-ethics@unicaen.fr` — the **Processor's** mailbox — and promises
acknowledgement within 5 working days and a response within 30 days. Under this
DPA the Processor does not respond substantively (clause 7.2). The mailbox and
every published response-time promise must be changed to the Controller's before
any session runs. See Annex VI, item L13.

---

## 8. Assistance with the Controller's other obligations (GDPR Art. 28(3)(f))

The Processor assists the Controller, taking into account the nature of
processing and the information available to it, in complying with GDPR
Arts. 32–36 — security, breach notification, data protection impact assessment
(DPIA), and prior consultation.

**The Parties record that no DPIA exists for this processing at the draft date.**
Given free-text processing of student contributions by a third-party language
model, systematic processing in an education context with a power imbalance, and
international transfers, the Controller should assume a DPIA is required and
complete one before go-live. The Processor will supply the technical description
needed for it. The DPIA should specifically address the residual re-identification
risk in Annex VI, item R7 (free-text answers survive pseudonymisation) and the
persistent research identifier in item R8.

---

## 9. Personal data breaches (GDPR Art. 33(2); APPI Art. 26)

9.1 The Processor notifies the Controller **without undue delay** and in any
event within [BREACH NOTIFICATION WINDOW — suggested 24 or 48 hours] of becoming
aware of a personal data breach affecting the Controller's data.

9.2 The notification includes, to the extent known: the nature of the breach,
the categories and approximate number of data subjects and records concerned, the
likely consequences, the measures taken or proposed, and a contact point.
Information the Processor does not yet have is supplied in phases without further
undue delay.

9.3 **GDPR.** The Processor does not notify a supervisory authority or data
subjects on the Controller's behalf unless the Controller instructs it to in
writing. The Controller makes the notification decisions.

9.4 **Japan (APPI Art. 26) — the mechanic, not just silence.** Japanese law
differs from GDPR here and the difference matters. Under APPI a 委託先
(entrustee) that suffers a leak has **its own** duty to report to the Personal
Information Protection Commission (PPC) and **its own** duty to notify affected
individuals. It is relieved of both **only** by invoking the **Art. 26(1)
proviso** — that is, by notifying the 委託元 (the entruster). Silence does not
discharge the Processor; the notification must be given in the form that
transfers the duty. Accordingly:

(a) The Processor's notice under clause 9.1 is given **expressly for the purpose
of the APPI Art. 26(1) proviso**, and states that it is so given.

(b) On receipt, the Controller assumes the PPC report — the **速報**
(preliminary report) and the **確報** (final report) — and the **Art. 26(2)**
notification to affected individuals.

(c) The Processor supplies, without charge and without delay, whatever the
Controller needs for both.

(d) **Deadlines.** The two-stage structure applies: a preliminary report
promptly after becoming aware, and a final report within the period set by the
PPC Enforcement Rules. The platform's own live notice already publishes
"**PPC preliminary 3–5 days, final 30 days**". [TO VERIFY with Japanese counsel:
that those figures are correct for this processing, and the **extended
final-report window** that applies where the leak was caused by an act done for
an improper purpose.] The reporting triggers are, broadly: leakage of 要配慮個人
情報; leakage likely to cause property damage; leakage caused by an improper
purpose or unauthorised access; or a leak affecting more than 1,000 individuals.

(e) [TO VERIFY with Japanese counsel: whether the Controller or a Japanese
partner institution is the reporting entity where both are involved.]

9.5 The Processor maintains an incident runbook; the current version is
`OPERATOR_INCIDENT_RUNBOOK.md` in the repository.

---

## 10. Deletion or return of data at the end of processing (GDPR Art. 28(3)(g))

10.1 On termination of this DPA, or earlier on the Controller's written
instruction, the Processor — at the Controller's choice — deletes or returns all
personal data processed on the Controller's behalf, and deletes existing copies,
unless EU/Member State or Japanese law requires storage. **Disclosed:** the
categories in clause 10.5 cannot be reached by the automation today, so this
obligation is currently performable only in part and only manually. Closing
Annex VI items G5–G9 is what makes clause 10.1 truthful.

10.2 The Controller states its choice here: [DELETE / RETURN THEN DELETE —
Controller to select].

10.3 **Ordinary-course retention.** Absent a specific instruction, the platform's
automated schedule applies. As implemented at the draft date:

| Data | Deleted when | Where implemented |
|---|---|---|
| Session data (`sessions/<code>/**`) | **30 days** after the session is closed | `scripts/cleanup-stale-sessions.js`, default `CLEANUP_RETENTION_CLOSED_DAYS=30` |
| Abandoned sessions (never closed) | **90 days** after creation | same script, `CLEANUP_RETENTION_OPEN_DAYS=90` |
| Sessions with no timestamps at all | immediately on the next run | same script |
| Backups in the private archive bucket | **90 days** (object lifecycle) | `scripts/ops/pii-bucket-lifecycle.json` |
| Pseudonymised research exports | **90 days** (object lifecycle) | same file |
| Re-identification linkage tables | **14 days** (object lifecycle) | same file |

The cleanup job runs daily at 03:17 UTC; the backup at 02:47 UTC; the
pseudonymised export at 03:47 UTC.

> **Deletion is not guaranteed — it is a scheduled job on a public GitHub
> repository.** Nothing deletes anything unless the workflow actually runs.
> There is **no alerting on a skipped or failed run**; a misconfigured run
> (`CLEANUP_CONFIRM=0`, dry-run mode) **exits successfully without deleting**,
> so a broken configuration shows green; and GitHub disables `schedule:`
> triggers on repositories that go inactive for 60 days. This exact failure has
> already occurred once on a related repository, where the jobs stopped for
> roughly eleven days before anyone noticed. Clause 10.3 is the Controller's
> storage-limitation evidence, so this is the single most likely place this DPA
> becomes untrue after signature. **Processor obligation:** the Processor shall
> verify that each scheduled job ran and deleted as expected, and report that
> verification to the Controller [MONTHLY / ON REQUEST — select], and shall
> implement failure alerting (Annex VI, item G11).
>
> **[TO VERIFY — an internal inconsistency to resolve before signature.]** The
> header of `scripts/pseudonymise-export.js` says the linkage table's retention
> matches "the **6-month** linkage-destruction commitment in the privacy
> policy". The implemented lifecycle is **14 days**, and no six-month linkage
> commitment could be found in `privacy.html`. Fourteen days is *stricter* than
> six months, so this is a documentation inconsistency rather than
> over-retention — but a signed document must not carry two different numbers.
> Confirm which commitment was actually published and align the comment, the
> lifecycle rule and this clause.

10.4 **The Controller may choose shorter periods** by written instruction; the
cleanup job accepts `CLEANUP_RETENTION_CLOSED_DAYS` and
`CLEANUP_RETENTION_OPEN_DAYS` as inputs. Controller's chosen values:
[CONTROLLER-CHOSEN RETENTION — CLOSED SESSIONS, days] and
[CONTROLLER-CHOSEN RETENTION — ABANDONED SESSIONS, days]. **Disclosed
limitation:** these are deployment-wide settings today, so honouring one
Controller's choice changes every Controller's. Once Annex VI item G10 is closed,
the per-session value governs and the environment variable acts as a **ceiling**.

10.5 **Data the automation does NOT delete.** The following persist indefinitely
today and require manual deletion: participant email rosters
(`rosters/sessions/<code>/<uid>`), certificate records (`credentials/<certId>`),
account profiles and history (`users/<uid>`), the LLM usage log
(`metrics/hfPatient/*`), admin secrets and recovery records, authored and shared
scenarios, abuse reports and moderation records, and **everything under the
`orgs/` tree**. See Annex VI, items G5–G9. The Controller must not assume
storage limitation is met for these categories without a manual process.

> ⚠️ **This list is older than several fixes — read each category's Annex VI
> item for its current state** (checked against the code 2026-10-07). Two
> entries are corrected here, because this is the change that made the second
> one false: **admin secrets** have been deleted with their session since
> 2026-07-23, and **recovery records** since the purge fix of 2026-10-07
> (Annex VI G8, first note). The recovery records left behind before that fix
> are not covered by the nightly job and need the one-off sweep described
> there. Rosters (G5), the
> LLM usage log (note at G7) and the `orgs/` tree (G9) carry their own
> corrections in Annex VI and are not restated here.

10.6 **Short retention does not reduce rights.** Under APPI, the pre-2020
exemption for data deleted within six months has been repealed: 30-day session
data — and even a 7-day purge — remains 保有個人データ carrying the full
Arts. 33–35 rights. Neither Party may rely on a short retention period to argue
that rights do not attach.

10.7 **The published retention statement — corrected 2026-07; ✅ no longer
blocking.** This clause required resolution of a mismatch: the live notice and
join screen told participants, in all three languages, that "live session data is
purged within 7 days", while the implemented periods were 30 and 90 days. It was
resolved by correcting the TEXT, not the job — 30/90 is proportionate to the
facilitator debrief window, and a 7-day purge would have destroyed sessions still
in use. Twelve published surfaces were updated, and
`tests/retention-notice-consistency.test.js` now derives the enforced figures
from the cleanup job and the workflow, failing if any surface drifts again.
Re-verified 2026-08-19: no "7 days" text remains in `i18n.js`, `privacy.html`
or `locales/*.js`. See Annex VI, item L3.

---

## 11. Audit and information rights (GDPR Art. 28(3)(h))

11.1 The Processor makes available to the Controller all information necessary to
demonstrate compliance with GDPR Art. 28, and allows for and contributes to
audits, including inspections, conducted by the Controller or an auditor it
mandates.

11.2 **What the Processor can provide directly:**

- the database security rules (`database.rules.json`), which define who can read
  and write every path;
- the Cloud Function source (`functions/`), i.e. the LLM proxy (the mail
  function and its queue were removed on 2026-09-24);
- the retention, backup and pseudonymisation scripts and their scheduled workflow
  definitions, **and the run history showing whether they executed**;
- the pseudonymisation logic and its unit tests;
- the current list of persons with production console and repository access;
- the platform source in general — the repository is public.

11.3 **What the Processor cannot provide.** The Processor cannot audit Google's or
Hugging Face's own infrastructure. For those, the Processor relies on the
sub-processors' published certifications and audit reports and will pass through
whatever they make available. [TO VERIFY: which certifications (e.g. ISO/IEC
27001, SOC 2) currently apply to the specific Google Cloud and Hugging Face
services used, and whether Hugging Face publishes an audit report at all.]

11.4 Audits take place on [AUDIT NOTICE PERIOD — suggested 30 days] written
notice, at most [AUDIT FREQUENCY — suggested once per year] except after a
personal data breach, during normal business hours, and without unreasonably
disrupting the Processor's operations. The Controller bears its own audit costs
unless the audit finds material non-compliance.

11.5 **Record of processing — covenant.** The Processor shall create and maintain
a record of processing carried out on the Controller's behalf (GDPR Art. 30(2))
and make it available to the Controller on request. **Disclosed, and updated
2026-09-02:** no such record existed at the draft date. One now does —
`legal/record-of-processing.md` — so this covenant is discharged as to the
register itself. ⚠️ It is a register, not a compliance statement: the **DPIA**
and the **signed processor contract** that L11 also names remain absent, and
creating the register closes neither.

---

## 12. International transfers

### 12.1 Where the data actually is

| Component | Location | Verified in |
|---|---|---|
| Realtime Database (all session data) | **`europe-west1`** (Belgium, EU) | `firebase-config.js` — `canamed-69785-default-rtdb.europe-west1.firebasedatabase.app` |
| **`hfPatient` Cloud Function (the LLM proxy)** | **`europe-west1`** (Belgium, EU) — *moved from `us-central1`; corrected 2026-08-19* | `functions/index.js` — the `hfPatient` options block declares `region: "europe-west1"` (≈288) under the comment "EEA-resident, matching every other data path (RTDB, Cloud Storage)"; client pinned in `modA-llm-init.js`, pair held by `tests/hf-region-lockstep.test.js` |
| Hugging Face router and downstream inference provider | **Router: outside the EU [TO VERIFY]. Downstream provider: OVHcloud AI Endpoints, Gravelines, FRANCE** — pinned 2026-08-21, where it previously varied per request | `functions/index.js`, `functions/lib/hf-helpers.js` |
| Private PII archive bucket (`gs://canamed-pii-archive`) | `europe-west1` (EU), per the provisioning script | `scripts/ops/setup-pii-bucket.sh` — [TO VERIFY the bucket exists with these settings] |
| **GitHub Actions runners (retention, backup and export jobs)** | GitHub-hosted infrastructure, **US** | `.github/workflows/*.yml` |
| reCAPTCHA v3 / App Check — **not loaded since 2026-08-21** | n/a while consent-gated; Google, region not pinned, if re-enabled | `script.js` `initAppCheck()` returns unless consent is recorded, and no UI records it — [TO VERIFY processing location only if re-enabled] |
| Google account avatars (signed-in users) | `lh3.googleusercontent.com` | `firebase.json` CSP |
| Certificate-verification page (`verify.html`) loads the Firebase SDK from `www.gstatic.com` | Google edge; visitor IP disclosed | `verify.html` |

**The GitHub Actions row is bigger than a credential.** It is not merely that a
service account key sits on a US runner. Verified in the code: both
`scripts/backup-sessions.js` and `scripts/pseudonymise-export.js` execute
`db.ref("sessions").once("value")` — pulling the **entire identified `/sessions`
tree, including every free-text chat turn** — onto a US-hosted GitHub runner,
writing it to that runner's local disk (`fs.writeFileSync`), and, in the export
job's case, **constructing the real-name → pseudonym linkage table there** before
uploading to the EU bucket. That is a **nightly bulk export of the whole personal
data set to a US processor**, and it must be assessed as such under GDPR
Chapter V and APPI Art. 28. Mitigation available: move both jobs to Cloud Run or
Cloud Scheduler in `europe-west1` (open item, Annex VI G11).

**Consequence to state plainly to participants — and it has changed twice in
2026.** The free-text conversation with the simulated patient, including whatever
a student types, is processed by Google Cloud in **`europe-west1` (Belgium)**,
then sent to **Hugging Face**, then to **OVHcloud AI Endpoints in Gravelines,
France**.
*Both of the old US legs are gone: `hfPatient` moved from `us-central1` to
`europe-west1` on 2026-07-24, and the onward provider was pinned on 2026-08-21
where it previously changed from request to request.*
**What has NOT changed:** the text still leaves our control and reaches two
separate companies, and the current privacy notice still does not say so. See
Annex VI, item L4.

### 12.2 EU → Japan

Japan benefits from a European Commission **adequacy decision** (adopted
23 January 2019; the mutual arrangement was reviewed and maintained
[TO VERIFY the current status and any scope extension — an earlier draft asserted
a 2023 extension without a source]). Transfers of personal data from the EEA to a
recipient in Japan that is subject to APPI therefore do **not** require standard
contractual clauses or other Art. 46 safeguards.

The adequacy decision is accompanied by the PPC's **Supplementary Rules**, which
impose additional protections on EU-origin data held in Japan. Clause 12.2 does
not merely name them: the Japanese counterparty identified in Annex V.9 shall,
in respect of EU-origin participant data:

(a) treat data on **sex life, sexual orientation and trade-union membership** as
要配慮個人情報, even though APPI's own definition does not include them;

(b) where the data is received by way of entrustment or joint use, **confirm and
record the purpose** for which it was originally obtained, and use it only within
that scope;

(c) keep **third-party provision records** as required by the Rules;

(d) observe the **restricted onward-transfer rule** — which is directly engaged
here, because this platform creates an EU-origin → Japan → **US** path (see
Annex IV);

(e) honour the Rules' provisions on retention and on the treatment of anonymously
processed information.

[TO VERIFY with Japanese counsel that this list is complete and current.]

### 12.3 Japan → EU

Japan's PPC has designated the EEA (and the UK) as jurisdictions with a
protection standard equivalent to Japan's, so a transfer from Japan to the EEA is
not treated as a foreign transfer requiring separate consent under APPI Art. 28.
The EU-hosted database is therefore compatible with the Japanese side. (This PPC
designation is a distinct instrument from the European Commission's adequacy
decision in 12.2; the two are not interchangeable.)

### 12.4 EU/Japan → United States — **this is the gap**

Adequacy does **not** cover the US leg. For every transfer to the US the Parties
must identify, **and execute**, a valid mechanism:

**(a) Google — the global Hosting edge and Firebase Authentication; NOT Cloud Functions or the archive bucket, both of which are `europe-west1`.**

**(a-bis) Google reCAPTCHA v3 / App Check — a SEPARATE contract route, split out 2026-08-20; NOT CURRENTLY LOADED, consent-gated 2026-08-21.** reCAPTCHA Classic v3 is supplied under the Google Cloud Terms of Service with the **Cloud Data Processing Addendum** and the **reCAPTCHA Service Specific Terms**; the Firebase Data Processing and Security Terms that cover the Authentication account record do not govern it. Identify and execute its mechanism independently of (a), and record the contracting entity and its role separately. See the dedicated Annex IV row.

*Two Google relationships must not be conflated, and the notice's transfer table now separates them.* When a participant signs in with Google they authenticate **with Google directly** — the platform sends Google nothing about them to achieve it, and Google acts as controller of that participant's own account. What follows IS ours: Firebase Authentication stores the returned email and account id as **our processor**, under the same Google Cloud DPA as every other Google service here. Consequently there is **one** Google mechanism question, not two — an earlier draft gave the sign-in row its own safeguard ("Google's own terms"), which is not a mechanism and implied a second, separate verification that does not exist. *(The controller/processor characterisation is the stated position and needs legal sign-off; the consolidation of the mechanism question does not.)*
Google's Cloud Data Processing Addendum incorporates the EU Standard Contractual
Clauses and Google entities have historically self-certified under the EU–US Data
Privacy Framework. [TO VERIFY: that the Google Cloud DPA / Data Processing and
Security Terms have actually been accepted for project `canamed-69785`; which
SCC module applies; and the current DPF certification status of the relevant
Google entity. None of this is verifiable from the repository.]

**(b) Hugging Face.** [TO VERIFY: whether any DPA or SCCs have been concluded
with Hugging Face for this use. Nothing in the repository evidences a contract —
only an API token in Secret Manager. If no DPA exists, the chat feature has **no
Art. 28 contract and no Chapter V transfer mechanism** and must be disabled until
one is in place — see clause 12.6.]

**(c) Hugging Face's onward inference provider — the obstacle described here is
REMOVED, the item is not.** A fixed transfer-impact assessment and a fixed
sub-processor list used to be impossible because the handling provider varied per
request. It is pinned to **OVHcloud AI Endpoints, Gravelines, France** as of
2026-08-21, so both are now possible.
*The question this bullet asked — whether pinning was available on the account —
was answered by doing it: it is a request parameter, not an account feature.*
**Still outstanding:** the assessment and the sub-processor entry have to actually
be produced, no contract with OVHcloud is evidenced, and the runtime confirmation
on a live turn has not been done.

**(d) GitHub Actions.** As restated in 12.1, the retention jobs copy the entire
identified database onto US infrastructure nightly and build the linkage table
there. [TO VERIFY: GitHub's DPA/SCC position for this account, and whether the
jobs can be moved to EU-hosted runners or to Cloud Scheduler in `europe-west1`.]

**(e) APPI side.** For any US transfer originating from the Japanese participant
population, APPI Art. 28 requires one of: the individual's **prior consent** to
the foreign transfer, given after being told the **name of the destination
country**, information about **that country's protection regime**, and the
**measures the recipient takes** (Art. 28(2) with the PPC Enforcement Rules); the
recipient being in a designated-equivalent jurisdiction (**the US is not**); or
the recipient having established a system meeting Japanese standards (基準適合
体制), with the transferor taking the required follow-up measures.

> **The blocker has NARROWED, but the leg is still not cleared** (updated
> 2026-08-21). The destination used to be unnameable — the router picked a
> provider per call — which by itself defeated all three routes. It is now pinned
> to **OVHcloud, Gravelines, France**, so the Art. 28(2) prescribed information
> CAN be given and a 基準適合体制 arrangement CAN in principle be concluded with a
> named recipient.
> **What still blocks it:** no such arrangement has been concluded, no contract
> with the provider is evidenced, the runtime confirmation that the pin takes
> effect is outstanding, and the join
> flow has exactly **two** consent checkboxes (`consent-workshop`,
> `consent-research`) — neither is a foreign-transfer consent. Because the chat
> is on by default, this affects **every session with a Japan-resident
> participant**. See Annex VI, item G4.

12.5 **Transfer impact assessment.** The Controller, assisted by the Processor,
shall complete a transfer impact assessment **before the first transfer**, not
"before go-live" — the feature is already running, so the assessment is overdue,
not pending. Scope must include, at minimum:

- US government access risk to **free-text educational writing** by students;
- the fact that content is student-authored free text under an instruction not to
  include personal details (an instruction, not a control);
- the practical inability to enumerate the final recipient (clause 6.4);
- **the nightly bulk export of the entire identified `/sessions` tree, including
  chat, to a US GitHub runner, and the construction of the re-identification
  linkage table on that runner** (clause 12.1);
- the certificate-verification page's disclosure of third-party visitors' IP
  addresses to Google (clause 2.4).

12.6 **Default state, not an option.** Until (i) the Hugging Face Agreement and
the DPA it incorporates are **evidenced for this account** — version and
acceptance date, per the clause 6.3 note (a) — (ii) any Chapter V mechanism that
leg requires is in place, and (iii) the APPI Art. 28 route in 12.4(e) is
documented, the language-model character shall be **disabled by default** —
server flag `MODA_LLM_ENABLED=false` and the client default flipped off — for
all sessions run under this DPA.

> ✅ **This is NOT in conflict with the chat being live today, and the
> distinction is the whole of the resolution (2026-09-02).** The clause binds
> sessions run **under this DPA**. This DPA is unsigned, and clause 5.4(a)
> suspends all processing under it until every BLOCKING row closes — so it
> governs no session at present. The chat that runs today runs under the
> platform's own published notice, not under this instrument. What **would** be a
> breach is signing this DPA and then running sessions with the chat enabled
> while (i)–(iii) are open. Read as a conflict, this clause invites the wrong
> repair — deleting it.
>
> ⚠️ **The mitigation this clause used to recommend no longer exists, and the
> architecture it assumed is gone (corrected 2026-09-02).** The original text
> recommended moving `hfPatient` from `us-central1` to `europe-west1`, then
> recorded that as done and closed. **`hfPatient` does not run at all**: the
> project returned to the Spark plan on 2026-08-27 and Cloud Functions v2
> require billing. The chat path is now browser → **Scaleway Serverless
> Functions, `fr-par` (Paris)** → the **Hugging Face router** → **OVHcloud AI
> Endpoints, Gravelines (France)**. So "disabling it removes the US leg for chat
> content" is obsolete: on the current path **no US leg for chat content is
> identified at all**.
>
> ⚠️ **That is a smaller claim than it sounds, and must not be quoted as the
> larger one.** "No identified US leg" is not "no US leg": Hugging Face's own
> processing location for the router step remains `[TO VERIFY]` (Annex IV), and
> the OVHcloud entity and location are taken from published material rather than
> from a contract (clause 6.4). What closing the Google leg never did, and still
> does not do, is answer the Hugging Face question.

12.7 **No reliance on derogations.** The Parties record that **GDPR Art. 49
derogations are not relied on** for any route in Annex IV. Systematic,
repeated classroom processing is not "occasional" within the meaning of Art. 49,
and Art. 49(1)(a) explicit consent would inherit whatever defects attach to the
consent mechanism (clause 3.6(a)). Transfers must rest on Art. 45 adequacy or an
executed Art. 46 instrument, and **no transfer is to occur before that instrument
is executed**.

---

## 13. Liability, term and general terms

13.1 **Term.** This DPA takes effect on [EFFECTIVE DATE] — subject to the
conditions precedent in clause 5.4 — and lasts as long as the Processor processes
personal data on the Controller's behalf, plus the retention tail in clause 10.3.

13.2 **Termination.** Either Party may terminate on [TERMINATION NOTICE PERIOD]
written notice. Clauses 4, 9, 10, 11 and 12 survive termination to the extent
needed.

13.3 **Liability and indemnities.** [LIABILITY AND INDEMNITY TERMS — to be drafted
by counsel. Consider: GDPR Art. 82 joint and several liability towards data
subjects; whether the Processor carries insurance; and whether any cap is
appropriate given the Processor may be a university department rather than a
commercial vendor.]

13.4 **Governing law.** [GOVERNING LAW].
**Jurisdiction.** [VENUE / COMPETENT COURTS].
The Parties note that the processing spans EU and Japanese law and that a single
choice of law does not displace either regime's mandatory rules. In particular,
a "the English version governs" clause is a contract device between the Parties
and does **not** cure a GDPR Art. 12(1) or APPI Art. 21 defect towards a French-
or Japanese-speaking participant.

13.5 **Order of precedence.** In case of conflict between this DPA and any other
agreement between the Parties, this DPA prevails on data protection matters.

13.6 **Annexes.** Annexes I–VI form an integral part of this DPA.

---

## Signatures

**Draft — not for signature. Signature is ineffective until every BLOCKING item
in Annex VI is closed and countersigned in the clause 5.4 table.**

| Controller | Processor |
|---|---|
| Name: [CONTROLLER SIGNATORY NAME] | Name: [PROCESSOR SIGNATORY NAME] |
| Role: [ROLE] | Role: [ROLE] |
| Date: [DATE] | Date: [DATE] |
| Signature: ______________________ | Signature: ______________________ |

---

# ANNEX I — Description of the processing

## 1. Subject matter

Operation of the CaNaMED problem-based-learning platform: a browser-based
application in which students join a facilitator-run session, work in small
rooms, record clinical reasoning, converse with a simulated patient character
generated by a language model, vote on decisions, complete a knowledge test and a
wrap-up questionnaire, and may receive a completion certificate.

## 2. Duration

For each session: from the moment a participant joins until the retention period
in clause 10.3 expires. Overall: the term of this DPA.

## 3. Nature and purpose

- **Nature:** collection, structured storage, display to other session members,
  transmission to a language-model provider, aggregation, backup, pseudonymisation,
  export and deletion.
- **Purpose (Controller's):** [CONTROLLER TO STATE — e.g. delivery of an
  accredited teaching activity; and, if applicable, educational research under
  ethics approval [ETHICS COMMITTEE APPROVAL REFERENCE]].

## 4. Categories of data subjects

- **Students / participants** — typically medical or health-professions students.
  The live notice states 18+ but simultaneously contemplates under-16 and under-20
  participants, and **the platform has no age gate**. [CONTROLLER TO CONFIRM the
  applicable threshold and that no participant is below it — clause 3.6(e),
  Annex VI L10.]
- **Facilitators / teaching staff** — the session creator and any co-facilitators.
- **Observers**, where the Controller enables observer roles.
- **Scenario authors**, where the Controller's staff author scenarios.
- **Certificate verifiers** — third parties (employers, registrars, or the
  participant themselves) who visit the public `verify.html` page. They are not
  participants, have no relationship with the Controller, receive no notice, and
  their IP address is disclosed to Google when the page loads the Firebase SDK
  from `www.gstatic.com`. Role allocation for this processing is open — see
  clause 2.4.

## 5. Categories of personal data (as implemented)

The **"Who can read it"** column matters: this is a classroom platform and much of
the data is deliberately visible to others. Two rows in bold are visible more
widely than participants are told.

| Category | Where stored | Who can read it | Notes |
|---|---|---|---|
| Display name, university/affiliation, study year, self-rated English | `sessions/<code>/pool/<clientId>` | Every session member | Free-text, each capped at 40 characters |
| Consent record | `.../pool/<clientId>/consent` | Every session member | Booleans for workshop and research consent, plus a notice-version string |
| Identity-to-account bindings | `clientMapping`, `stableIdMapping`, `members`, `rooms/*/uidMembers` | Every session member | Maps a browser identity to a Firebase auth UID. For a participant who never signs in, that UID is the **anonymous sign-in account** in the next row |
| **Anonymous sign-in account** | **Firebase Authentication (Google)** — not the database | No one via the client. The operator, through the Firebase Console and the Identity Toolkit API | `signInAnonymously()` creates one for **every visitor, on page load, before any consent surface is reached**: a UID and three timestamps (created, last sign-in, last token refresh). No name, no e-mail. The credential is persisted in the browser so the UID is stable between visits. Every `auth != null` rule in the database depends on it. In the notice since PIS v12, and deleted after 90 days without use (about 120 at most) by the nightly job. **Neither was true before 2026-10** — see Annex VI, G13 |
| Free-text clinical answers and replies | `rooms/<room>/answers`, `answerReplies` | Every session member (not only the room) | Carries the author's display name and university |
| Diagnostic hypotheses, prompt replies, revealed items, scores | `rooms/<room>/moduleA/*`, `moduleB/*` | Every session member | Free text capped at 200 characters |
| **Free-text conversation with the simulated patient** | `roomChat/<code>/<room>/chat/<turnId>` — org sessions: `roomChat/orgs/<slug>/<code>/<room>/chat/<turnId>`. **Outside the session subtree since 2026-07-24 (PR #235)**; it was `rooms/<room>/moduleA/chat/<turnId>` before that | **Room members only, and genuinely so** — its own `.read`, granted per room plus the facilitator. Before the move the room-scoped rule restricted *writing* only, because `.read` cascades from `sessions/$sessionId` | Up to 600 characters per turn; **the highest-risk field** because it is unconstrained student writing |
| Votes and committed decisions | `rooms/<room>/votes/*` | Every session member | |
| Presence, typing indicators, role choices, observer list | `rooms/<room>/*` | Every session member | |
| **Knowledge-test results** | `rooms/<room>/tests/<clientId>` | **Every session member** — the node has no read rule of its own and inherits the session-wide member grant | Per-item answers, score, timestamps, `stableId`. Participants were told the test was "anonymous within your university" until 2026-09-04; that text is corrected (L6) but the peer-readability it misdescribed is unchanged. See Annex VI, G2 |
| **Wrap-up questionnaire** | `rooms/<room>/survey/<clientId>` | **Every session member** — same inheritance | Demographic items, Likert learning and intercultural items, and **five free-text items allowing up to 2,000 characters each**, which may name and evaluate the facilitator. Participants were told it was "a short, anonymous questionnaire" until 2026-09-04; that text is corrected (L6), the exposure is not. See Annex VI, G2 |
| Qualitative poll | `sessions/<code>/poll/<clientId>` | Every session member | "What was hardest" free text up to 280 characters, plus a feeling rating |
| **Session metadata: creator UID, facilitator display name (`created.by`), workshop label, scenario id, `scenarioCustomJson` (up to 262,144 characters of authored scenario), scenario reference, closed marker, summary, admin-hash marker** | `sessions/<code>/*` | **Any authenticated user of the platform** (`".read": "auth != null"`, with **no membership test**) — including participants of a *different* facilitator's session | Session codes are 6 characters from a 31-character alphabet (~30 bits) and are explicitly not secret ("read aloud to a room"). See Annex VI, G3 |
| **Participant email addresses** | `rosters/sessions/<code>/<uid>` | Session creator only | Email, name, university. Written only for signed-in (non-anonymous) participants who gave research consent. Exportable by the facilitator as CSV |
| **Certificate records** | `credentials/<certId>` | **Anyone, with no authentication**, by exact ID | A SHA-256 **hash of the name** (not the name), the session code, a session label, timestamps, `retentionUntil` |
| Account profile and session history | `users/<uid>/*` | Self only | Intended only for participants who create an optional account. **That was not true until 2026-08-25:** `pushSessionToHistory()` guarded on `!currentUser`, which is truthy for an anonymous user, so **every anonymous joiner** got `users/<anon-uid>/history/<code>` — session code, workshop name, scenario name, join time. Fixed in #348 for new writes; the records already written are removed by the G13 job |
| Authored and shared scenarios | `scenarios/<ownerUid>`, `sharedScenarios/<shareId>` | Owner; shared ones readable by **any signed-in user** | Shared scenarios carry the author's display name (capped 80 chars) — confirm the facilitator consent flow discloses that. The rules also accept an **anonymous** owner (`auth.uid == $ownerUid`); the client does not offer it |
| Abuse reports and moderation records | `reports/*`, `moderation/*` | Admin-gated | Retains the reporting user's UID — which may be an anonymous one (the rule is `$reporterUid == auth.uid`, and the client checks only that someone is signed in) |
| **Chat rate-limit counters** | `rateLimits/uid/<uid>/<bucket>`, `rateLimits/session/<code>/<bucket>` | The UID itself; for the session tree, members holding a room claim | Auth UID or session code, an hour or UTC-day bucket, and a count. Written by the self-hosted proxy with the caller's own token since 2026-08-31. A usage timeline per identifier. Swept daily once past the proxy's TTL, and in the notice since PIS v12. **Never swept before 2026-10**, although the proxy's own source said a job did — see Annex VI, G7 |
| **LLM usage log** | `metrics/hfPatient/*` | **No one via the client** — the path has no rule, so it is unreadable from any browser and reachable only via the Admin SDK | Per turn: auth UID, timestamp, language, message count, reply length, latency, HTTP status, inference provider, token counts, session code. Not in the notice. Pruned at 30 days since 2026-08-12, and not written since 2026-08-27 when the function behind it went offline — see Annex VI, G7 |
| Org-scoped mirror of all of the above | `orgs/<slug>/sessions/<id>/**` | As above within the org | Retention, backup, pseudonymisation and erasure all walk this tree (since Phase-4e gap 2); rule parity closed 2026-09-04. Still prohibited under clause 3.8, now on the narrower ground stated there |

### Data stored in the participant's own browser

`localStorage`: session code, resume token, **display name**, sound preference,
theme, Module B role, programme sessions, LLM opt-out flag, LLM chat
acknowledgement, and — added here because it was missing from the previous draft
— **`canamed_stable_id`**.

**`canamed_stable_id` deserves separate mention — and it is TWO different
identifiers, with different privacy profiles, under one name.**

- **Anonymous participants:** a **64-bit** random value minted by
  `mintStableId()` (`crypto.getRandomValues` over `new Uint8Array(8)`, hex, "s"
  prefix) and kept in `localStorage`. It is **per-device**: the same person on a
  second device is a different subject, and it means nothing outside this
  platform.
- **Signed-in participants:** `handleAuthStateChange()` **overwrites it with the
  Firebase auth UID**. That is not random and not device-scoped — it is the
  person's **account identifier**, the same value used for authentication and in
  `clientMapping` / `roomOf`, so it follows them across devices and browsers and
  is directly joinable to their account record and their email. For this cohort
  "pseudonymous device token" is the wrong description; it is an account key.

*(The draft previously described only one identifier, "an 80-bit random
identifier … for signed-in users it is set to the Firebase auth UID", which
buried the second path in a parenthesis and misstated the entropy: the code
generates **8 bytes = 64 bits**, not 80. Corrected 2026-08-19 against
`script.js :: mintStableId`.)*

It is cleared on sign-out and account deletion (`resetStableId()`), so a shared
lab machine does not carry one account's key into the next person's session. It
is written into `pool`, into `tests/$cid/stableId` and `survey/$cid/stableId`
(rules cap it at 64 characters), and it is the key of each ballot. *(This said
"into answer metadata" until 2026-10-08. An answer carries the per-tab
`clientId`, not a `stableId`, and its schema is sealed; an answer reaches a
`stableId` only through the author's pool row.)* Its stated purpose, in
the code comment, is so that **researchers can deduplicate participants across
sessionStorage resets** — that is, a *research* purpose, not service delivery.
That profile (a persistent, device-stored identifier serving a secondary purpose)
is the kind most likely to attract consent analysis under ePrivacy /
Art. 5(3)-type rules and under APPI. The notice describes it since PIS v17
(section 17). **[CONTROLLER / DPO TO DECIDE: its lawful basis, and whether it must be
gated on the research-consent tick rather than set for everyone.]** See
Annex VI, item R8.

`sessionStorage`: a per-tab random client identifier (`canamed_client`, **64
bits** — `new Uint8Array(8)`, corrected from 80),
a local error-telemetry buffer, transient connection flags, the code of the
tab's last session (`canamed_tab_session`), the time the tab was last used with
the `stableId` and display name (`canamed_tab_seen`, since shell v224), and the
observer's notes (`canamed_obs_spikes`). *(The last three were added on
2026-12-28. The full list is section 17 of the notice, PIS v17, held to the code
by `tests/browser-storage-notice.test.js`.)*

`IndexedDB`: the Firebase Auth SDK's own credential store
(`firebaseLocalStorageDb`), holding the **anonymous sign-in account's** UID and
refresh token. The platform asks the SDK for `Persistence.LOCAL`
(`script.js`, at Firebase initialisation), which the SDK keeps in IndexedDB and,
where that is unavailable, in `localStorage`. It is written on the first page
load, before any consent surface,
and it is what makes that UID the same on the next visit. Missing from every
earlier draft of this inventory, and from the notice. It belongs with
`canamed_stable_id` in the ePrivacy / Art. 5(3) question above: both are
identifiers stored on the device for everyone, and only this one is needed for
the platform to work at all. See Annex VI, G13.

Error telemetry is **local only** — it is buffered in the browser (maximum 50
entries, including user agent, page path without query string, and stack traces)
and there is no remote endpoint. Nothing is transmitted.

## 6. Special categories of data (GDPR Art. 9) / sensitive personal information (APPI)

The platform is **not designed to collect** health data about participants, and
should not be used to do so.

However, the scenarios are clinical and emotionally loaded — historically opioid
prescribing, breaking bad news, end-of-life disclosure, and family-versus-patient
autonomy, and under the self-serve model any subject the Controller's authors
choose. Participants writing free text in the chat, the answers, the poll and the
five open questionnaire items may **volunteer** information about themselves,
including health experiences, beliefs, or details about identifiable third
parties (patients, relatives, colleagues).

**Two different legal problems follow, and they are not the same problem:**

- **GDPR.** The Controller must treat this as a foreseeable risk in its DPIA and
  identify an Art. 9(2) condition.
- **APPI Art. 20(2) is stricter and blunter.** *Acquiring* 要配慮個人情報 without
  the individual's prior consent is **prohibited**. There is no balancing or
  legitimate-interest route, and the research carve-out is **entity-based**:
  available only to an 学術研究機関等 under Art. 16(8). A facilitator at a
  hospital or a private training body has no exemption. See clause 3.6(d).

The in-product instruction "do not type names, contact details, or anything
personal" is a mitigation, not a control: everything typed into the session
record is stored, is visible to other session members, and is included in the
identified nightly backup.
**The AI-patient chat is the exception on all three counts since 2026-07-24.**
It lives outside the session subtree, so it is readable only by the room and the
facilitator; `scripts/backup-sessions.js` walks the session trees and never reads
`roomChatPath`, so it is **not** in the nightly backup; and it never reaches the
pseudonymised export, which reads the same session trees — it is dropped by
absence, not by a scrubbing step. `cleanup-stale-sessions.js` purges it
explicitly (`loc.roomChatPath`) on the session's retention date.
That exception does **not** extend to the rest: the 2,000-character free-text
questionnaire answers, the poll free text, the room answers and the hypotheses
all remain in the session record, in the backup, and in the research export
verbatim (Annex II §1, Annex VI R7).

## 7. Frequency

Continuous during a live session; nightly for the automated backup, cleanup and
export jobs.

---

# ANNEX II — Technical and organisational security measures (GDPR Art. 32)

*The measures below describe the code as it stands at the draft date. Anything
that could not be confirmed from the code is marked.*

## 1. Encryption in transit and pseudonymisation

- All traffic is HTTPS. `Strict-Transport-Security: max-age=31536000;
  includeSubDomains` is set, and the Content-Security-Policy includes
  `upgrade-insecure-requests`.
- Encryption at rest is provided by Google Cloud's default encryption for
  Realtime Database and Cloud Storage. [TO VERIFY: whether customer-managed
  encryption keys are wanted; none are configured.]
- **Pseudonymisation — what the transform actually does.** A tested,
  side-effect-free module (`scripts/lib/pseudonymise.js`):
  - rewrites keys literally named `name` and `by` to `Student-A`, `Student-B`…
    in join order, and redacts names it cannot map (for example facilitators) to
    `REDACTED-NAME`;
  - buckets the `university` field to `Univ-1`, `Univ-2`…;
  - drops the admin hash marker, `_adminPresence`, `_superadminReset`, and the
    **entire `chat` subtree**;
  - as a safety net, replaces any string that **exactly equals** a known
    participant name, including bare strings inside arrays;
  - uses null-prototype maps so a participant named `__proto__` cannot collide
    with a built-in property;
  - removes Firebase account identifiers (auth UIDs). Since 2026-07-23 it drops
    the `clientMapping` and `stableIdMapping` tables and replaces the UID keys
    of `members` with the participant's per-session pseudonym, removing an
    entry whose UID belongs to no consenting participant.
- **Transform version 2 — what version 1 let through.** The list above
  describes what the module was *meant* to do. Run on sessions shaped like real
  ones (2026-10-08), version 1 also exported, as written: **the real display
  name and university of everyone who contributed, and the facilitator's name,
  inside the JSON `payload` of each room event**; the facilitator's account
  UID (`creatorUid`); the scenario author's (`scenarioRef.ownerUid`); a
  participant's, as the key of each `roomOf` entry; and the e-mail addresses in
  a session's mail queue, where one remained. Version 2 opens and scrubs each
  `payload`, and drops the other four. **A file says which version wrote it**
  (`transformVersion`; a file without the field is version 1), because the job
  runs nightly on whatever the main branch holds and no calendar date marks
  the boundary. See Annex VI, R10.
- **What it does NOT do — stated plainly.**
  - **Who is in it — since transform version 3, an inclusion filter.** A
    participant is *included* when their pool row records research consent,
    a `clientMapping` row binds it to an account, and they have not
    withdrawn. A record that names a person is kept only when it can be shown
    to be an included participant's: by the clientId keying it, by its `cid`,
    by the clientId in its `by` (a role assignment), or by a display name that
    an included participant holds and nobody else whose pool row is bound to
    an account holds, nor the facilitator (events, reveals, triage choices, a
    call for help). Everything else attributable to a person is removed and
    counted in the job's log (run). Exception: the name-only records (events,
    reveals, triage choices, calls for help) of a participant who is not
    included and is bound to no account are kept as an included namesake's,
    if one exists — the price of not letting an unbound row, which anyone
    holding the session code can write, remove an included participant's
    records (run; G1 (a)).
    An account UID the `clientMapping` table ties to a row that is not
    included is removed wherever it appears as a key — with one exception,
    the membership list: an account that also stands behind an included row
    (two tabs of one browser) keeps its entry there, under that row's
    pseudonym (run). Ballots are kept only under a key shown to be an
    included participant's, and never under the stableId a non-included row
    records; that has a cost, also run: a declining row that records somebody
    else's stableId removes that person's ballots — every vote, in every room.
    A row is its writer's word, and between keeping ballots a person declined
    to give and losing a consenting participant's, the export loses them. The
    same reasoning, applied to display names, costs an included participant
    her events, reveals and triage choices when a participant who is not
    included, and whose pool row is bound to an account, shares her name
    (run) — which any signed-in visitor holding the session code can bring
    about by binding a row of their own under that name (G1 (a)). A record written under an included
    participant's name or `clientId` by somebody else is not detected: the
    rules bind neither to the writer. **Files written by versions 1 and 2**
    hold what a participant who declined wrote into a room's shared lists —
    answers, edits, replies, hypotheses, deleted answers, events — with the
    name redacted, and the rows and records of identities with no
    participant-list entry. See Annex VI, G1 and R10.
  - **It does not remove `stableId`**, the study's join key. For a signed-in
    participant that *is* their account UID, the same in every session; for an
    anonymous one it is a random value kept in the browser, carried into the
    next session unless they left through "Leave" or changed session, which
    clear it (Annex VI, R8 and R10). The output is therefore **not free of
    cross-session identifiers**, and no description of it should say so.
  - **Everything else passes through verbatim.** That includes the wrap-up
    questionnaire's five free-text items (up to 2,000 characters each), the
    room `answers` and `answerReplies`, the Module A `hypotheses`, and the
    `poll.hardest` field (280 characters). The module's own comment explains
    that chat is dropped because "a name embedded in prose can't be
    exact-matched" — **that reasoning applies identically to the
    2,000-character survey items, which are not dropped**. In a small cohort,
    free-text writing is a re-identification vector on its own. See Annex VI,
    item R7. The output is therefore **de-identified only against exact-name
    matching**; it is not anonymous data, and under APPI it is neither
    仮名加工情報 nor 匿名加工情報 (Annex V.10).
- **Names on certificates** are stored only as a SHA-256 hash. The hash is
  **unsalted by design** and is stored beside the plaintext session code, so it
  is testable offline against a candidate list for a known cohort. See Annex VI,
  item R2.

## 2. Access control

- The database denies everything by default: the root has `.read: false` and
  `.write: false`, and access exists only on paths that explicitly grant it. A
  path with no rule — such as `metrics/hfPatient` — is therefore **already
  unreadable and unwritable from any client**; the absence of a rule is a denial,
  not an omission. (It is still a gap in a different sense: see Annex VI, G7.)
- **Session data: two different read scopes, not one.**
  - Most of a session (`sessions/$sessionId`) requires being an authenticated
    **member**: `auth != null && data.child('members').hasChild(auth.uid)`.
  - **But thirteen child paths override that with a bare `".read": "auth != null"` —
    no membership test at all.** Verified in `database.rules.json`:
    `adminPasswordHash`, `creatorUid`, `created` (whose `by` field is the
    **facilitator's display name**, ≤40 chars), `controller`, `workshopLabel`,
    `scenarioId`, `sections`, `sectionBodies`, `modules`,
    **`scenarioCustomJson` (up to 262,144 characters of authored scenario)**,
    `scenarioRef`, `closed`, and `summary`. (This sentence said nine until
    2026-10-08; G3 had carried the count of thirteen since 2026-09-03.) Any authenticated user of the
    platform — including an anonymous participant in a *different* facilitator's
    session — can read these for any session code they know or guess. Session
    codes are 6 characters over a 31-character alphabet (~30 bits) and are
    explicitly not secret. Under the facilitator-as-controller model this is a
    **cross-tenant** disclosure. See Annex VI, item G3.
- **Within a session, the member grant covers the entire subtree.** Any member
  can read every room's answers, names and universities — deliberate classroom
  visibility. **The one read-gated exception is the language-model chat**, which
  is restricted to the members of its own room. Consequently `tests/$cid` and
  `survey/$cid`, which have no read rule of their own, are readable by **every
  other participant** — including the 2,000-character free-text reflections. See
  Annex VI, item G2.
- Writes are bound to ownership **in part**: a browser identity is bound
  write-once to a Firebase auth UID (`clientMapping`, `stableIdMapping`), and
  each rule tree has 35 write rules inside a room. Counted from the rules on
  2026-10-08:
  - **17 are gated on the writer's room claim** (`roomOf`; the `uidMembers`
    list this paragraph used to name was replaced on 2026-08-03). A member of
    one room cannot tamper with another room's data through *these* — among
    them answers and their deletion log, hypotheses, scoring, the committed
    vote, a section's phase and role assignment.
  - **3 are the facilitator's alone** (the stage, its date, a manual score).
  - **8 are bound to a browser identity and to no room**: presence, the typing
    indicator, a vote's ballots, the observer flag, a role choice, the two
    tests and the survey. While the session is open, a participant can write
    their own entry into **another room** through any of them — the
    application counts every ballot it finds in a room — and under an identity
    nobody has claimed, so can anyone signed in who has the session code. Read
    from the rules and the application; not run. Annex VI, R3 and G14, item 5.
  - **6 are gated on the writer's room claim or on the facilitator's title**
    (the session's creator, or a co-facilitator who has proved its current
    password): a room's team name, its roleplay round, the revealing of a case
    item (two paths), the room's event log, and replies to answers.
  - **1, the call for help, is gated on a room claim anywhere in the session
    or on the facilitator's title.** A participant of one room can therefore
    raise or cancel a call for help in another; a visitor who has not joined
    the session cannot. Decided on 2026-10-14 — Annex VI, G14, item 5 (d).

  These seven are in the rules since 2026-10-14, recounted that day, and in
  force from the date Annex VI, G14, item 5 records for their deployment.
  **Until then all seven carry no gate at all.**

  (Until 2026-10-08 this paragraph said "most per-room writes are gated on the
  writer's room claim". Seventeen of thirty-five are, on that claim alone;
  twenty-three once the six above are deployed.)
- **A session's configuration is written during its creation, by its
  creator** — in the rules since 2026-10-08, and in force from the date they
  are deployed, which Annex VI, G14 records: the controller named on the join
  screen, the facilitator's label, and the six fields that decide what the
  session runs can be written once, only before the session has a password,
  and — once the session has a creator — only by that account. Before, the
  rule was "once, by anyone signed in". What that allowed, and what the change
  does not repair, is Annex VI, item G14.
- Roster emails are readable **only** by the session creator, and writable only
  by the participant themselves or the creator, and only while the session is
  open.
- **Every writable node validates its own fields** — type, length ceilings,
  timestamp windows. This was checked programmatically: no writable node lacks
  validation on itself or its children.
- **Unknown-key sentinels are the exception, not the rule.** Exactly **five**
  nodes carry an `$other: {".validate": false}` sentinel (`rosters` ×2,
  `roleChoices` ×2, `reports/scenarios` ×1). The participant-writable free-text
  nodes — `roomChat/…/chat/$turnId` (still no sentinel after the 2026-07-24
  move), `hypotheses/$entryId`, `promptReplies`,
  `exchangeReplies`, `scoring/awarded`, `score/auto` and `penalties`, `events`,
  `votes/$voteId/committed`, `uidMembers`, `members`, `callForHelp` — do **not**.
  Unknown-key and oversized-field injection there is an open hardening item,
  tracked in the repository's own security notes.

## 3. Administrator authentication

- The facilitator's session password is hashed client-side with **PBKDF2-SHA256,
  100,000 iterations**, salted with the session identifier.
- The real hash is stored in a tree (`adminSecrets/`) with **no read rule at
  all**, so no client can read it — closing an offline hash-cracking oracle.
  Verification works by a **proof-write**: the client writes its candidate hash
  and the database rule accepts the write only if the candidate equals the stored
  value, so the comparison happens server-side and the hash never travels to a
  client.
- The hash can only be overwritten by the user who initiated a recovery reset
  (the reset is recorded under their UID, and the rule looks for the record of
  the user who is writing), and can only be set initially by the session
  creator. This closes a race in which another user could seize an in-creation
  session.

  > ⚠️ **"Can only be set initially by the session creator" was not what the
  > rules enforced before the rule change of 2026-10 (PR #447), and is still
  > not true of every state.** [OPERATOR — DATE THOSE RULES WERE DEPLOYED: ____ ]
  > A reset is opened by presenting the session's recovery code; until that
  > date it could be opened on a session that had no password at all, and the
  > hash it then wrote was the session's FIRST — by whoever held the code, or,
  > where no recovery record existed either, by anyone who wrote one. Measured
  > against the rules on 2026-10-07; closed by two rule changes (Annex VI G8).
  > What the rules enforce now, state by state:
  >
  > | State of the session | Who can set its first password hash | Who can reset it |
  > |---|---|---|
  > | Being created by the client | Its creator | Nobody until it has a password |
  > | Has a password | (already set) | Whoever presents the session's recovery code, unless the session is closed — and see the first limit below for who can come to hold it |
  > | No password, has a creator on record (a session restored from the archive; a creation that stopped half-way) | Its creator only | Nobody until its creator has set a password |
  > | No password, **no creator on record** (written by hand, or older than that field) | **Any signed-in user** (any allowlisted one while the session-creation gate is enforced) — unchanged, and by the hash rule itself | Nobody until it has a password |
  > | Closed, with a creator on record | Its creator, if it has no password | Nobody |
  >
  > Three limits a Controller should know. **The first was a way to take over
  > a session. It is closed in the code by a further change (PR #451), with one
  > residual.** [OPERATOR — DATE ON WHICH BOTH THE RULES AND THE CLIENT OF
  > THAT CHANGE WERE LIVE: ____ ] Until that date, while a facilitator was
  > using the forgotten-password path, the recovery code was written, for the
  > moment the reset takes, to a part of the session that every participant
  > of that session can read — and anyone signed in who knows the session
  > code can make themselves a participant. Someone watching at that moment
  > obtained the code. It cannot be replaced afterwards, and it let them
  > reset the password themselves for as long as the session stayed open.
  > Found by the independent review of PR #447 and then measured against the
  > rules in both session trees
  > (`tests-e2e/emulator/reset-flag-unreadable.spec.js` keeps that run beside
  > the present one).
  > **Now:** for that moment the code is written to the part of the database
  > that holds the password hashes, which has no read rule and which no
  > client can read. It is recorded under the identity of the user making
  > the reset; only that user can write or remove it, and only that user's
  > record opens the hash. The former location accepts a deletion and
  > nothing else, and no rule consults it. With only one of the two halves
  > live, a browser that has that half is refused rather than exposed:
  > under the new rules, a browser still running the earlier client is told
  > the recovery code does not match, and must be reloaded; the new client
  > under the earlier rules is refused as well. **A browser still running
  > the earlier client under the earlier rules is not refused: its reset
  > completes as before and exposes the code as before.** A deployment
  > passes through that state — the client is published first — so it is
  > the release of the rules, not of the client, that ends new exposure.
  > **Residual:** a code obtained before that date stays valid for as long
  > as its session is open — a reset does not issue a new code, and the
  > record still cannot be replaced. A facilitator who used the
  > forgotten-password path before that date, on a session that is still
  > open, should treat that session's recovery code as known to its
  > participants; once the session is closed no further reset can be
  > opened. Where a reset had failed half-way, the code could also be left
  > behind in the session itself, readable there by its participants — and
  > the nightly backup used to copy it, in clear, with the rest of the
  > session, as did the archive a facilitator downloads on closing. Such a
  > leftover is now removed by the nightly purge, left out of the nightly
  > backup and of the facilitator's download, and withheld when a backup is
  > restored — but a backup taken before that date may contain one until it
  > expires (90 days).
  > **Second:** a recovery record that outlived an
  > earlier session at the same session code is still a valid recovery code for
  > whatever session is created there once that session has a password; the
  > rules cannot tell it from a fresh one, and removing such records is the
  > purge's and the sweep's job (G8). **Third:** "its creator" means the same
  > sign-in account — for a facilitator who was not signed in, the same
  > browser.
- Account passwords (Google or email/password sign-in is optional) must be at
  least 8 characters and use at least 3 character classes.

## 4. Application-layer hardening

- Content-Security-Policy: `default-src 'self'`, `style-src 'self'`,
  `object-src 'none'`, `base-uri 'self'`, `form-action 'none'`,
  `frame-ancestors 'self'`, with a narrow allowlist for Google, Firebase and
  reCAPTCHA endpoints.
- `X-Content-Type-Options: nosniff`; `X-Frame-Options: SAMEORIGIN`;
  `Referrer-Policy: strict-origin-when-cross-origin`;
  `Permissions-Policy: camera=(), microphone=(), geolocation=(), interest-cohort=()`;
  `Cross-Origin-Opener-Policy: same-origin-allow-popups`.
- No third-party analytics or advertising origins are permitted by the CSP.
  Fonts are self-hosted; the HTML sanitiser and PDF library are vendored locally.
- **Where Google script actually loads — measured against the live site
  2026-08-22.** The application page (`index.html`) contacts exactly two Google
  origins: `www.gstatic.com` for the Firebase SDKs, and
  `identitytoolkit.googleapis.com` for sign-in. `verify.html` loads the Firebase
  SDK from `www.gstatic.com`. Neither `privacy.html` nor `compliance.html`
  references a Google origin at all.
  **reCAPTCHA is no longer among them** — consent-gated 2026-08-21, and with no
  UI recording consent it never loads; two full page loads produced no request to
  any reCAPTCHA endpoint.
  Consequences for the claims made elsewhere: a blanket "no third-party requests"
  remains **inaccurate** for the application page, and "Google script loads on
  every page" remains inaccurate too. As for cookies: `document.cookie` was **empty** on the live application page, so
  no script-visible first-party cookie exists. That is the whole of what was
  measured — `HttpOnly` cookies and anything set on the two remaining Google
  origins are outside what `document.cookie` can report, and remain unevidenced.
  reCAPTCHA is the one certainty: no request reached it, so it set nothing.
  ⚠️ **`identitytoolkit.googleapis.com` is contacted on EVERY visit**, because the
  platform signs users in anonymously at startup — not only when someone chooses
  Google sign-in. The facilitator notice describes Google's sign-in service as
  contacted "if you sign in with Google", which understates it.
  [TO FIX in the notice.]
- HTML in queued emails is sanitised through a tight allowlist before sending.

## 5. Language-model proxy controls

- The API token for the language-model provider lives in Google Secret Manager
  and **never reaches the browser**.
- Every call is checked server-side for **room membership** before anything is
  sent to the provider.
- The provider URL is **allowlisted to `*.huggingface.co`**, so a misconfiguration
  cannot leak the token to an arbitrary host.
- A **server-authoritative system instruction** is prepended to every request and
  cannot be removed or overridden by the browser, which blocks persona
  replacement and prompt-extraction attempts.
- Request validation: at most 16 messages and 12,000 characters per call; replies
  truncated at 600 characters; the language parameter allowlisted to `en`, `fr`,
  `ja`.
- Rate limits: **40 turns per user per hour**, **200 per user per day**, **250 per
  session per hour**, and a **global cap of 4,000 turns per day**. Over the cap the
  system degrades gracefully to a local scripted patient rather than failing.
- Provider error bodies are **not** forwarded to the browser.
- **These are controls on the call, not on the recipient.** They do not identify
  who receives the content (clause 6.4), do not establish a transfer mechanism
  (Annex IV), and do not create an APPI Art. 28 basis (clause 12.4(e)).

## 6. Bot and abuse resistance

- Firebase App Check with reCAPTCHA v3 is wired client-side and a real site key
  is configured.
- **Disclosed:** enforcement is currently **OFF**. The Cloud Function is set to
  `APP_CHECK_ENFORCE=false` (verified in the environment file), and the database
  was deliberately reverted from *Enforce* to *Monitor* after enforcement caused
  total service outages — when reCAPTCHA intermittently failed to mint a token,
  every client lost all database access. Tokens are still sent and observed; they
  are not required. The database rules, not App Check, are the security boundary.
  [TO VERIFY the current Realtime Database App Check state in the Firebase
  Console — it cannot be checked from the code.]

## 7. Availability and resilience

- Daily automated backup of all session data to a private Cloud Storage bucket
  configured with uniform bucket-level access and public-access prevention, with
  the administrator password hash stripped from every record — and, with it, any
  record a failed password reset left behind in a session (§3, first limit). The
  job fails loudly rather than silently writing PII into world-readable CI logs.
- Object lifecycle rules delete backups and pseudonymised exports after 90 days
  and re-identification linkage tables after 14 days.
- Retention jobs run in "quiet" mode because the repository is public, so session
  codes and error text never appear in world-readable logs.
- **Disclosed:** these jobs run as scheduled GitHub Actions workflows on a public
  repository, with **no alerting on a skipped or failed run**, and a dry-run
  configuration **exits successfully without deleting**. See clause 10.3 and
  Annex VI, item G11.
- [TO VERIFY: that the bucket exists with these settings and that the four
  scheduled workflows are currently running successfully.]

## 8. Testing and governance

- Unit tests cover the pseudonymiser, the language-model helper logic and the
  database rules; an emulator-backed suite functionally tests the rules
  (including cross-room denial and administrator-hash race conditions); a
  Playwright end-to-end suite covers desktop and mobile.
- Multiple documented security review rounds have been carried out, with findings
  and accepted risks recorded in the repository.
- Dependency updates are monitored automatically, including the Cloud Functions
  dependencies.

## 9. Measures the Processor does NOT currently have

Stated plainly so the Controller does not over-rely on this Annex:

- no formal ISO/IEC 27001 or SOC 2 certification of the Processor itself;
- no DPIA, no record of processing activities, and no formal sub-processor
  register other than Annex III;
- **no written confidentiality undertakings on file** for the persons with
  production access (clause 4.1);
- no penetration test by an independent third party [TO VERIFY — none found];
- no automated deletion for several data categories (Annex VI, G7–G9; G5 was
  closed and G6 built-but-unarmed on 2026-08-21);
- **no monitoring or alerting on the retention, backup and export jobs**
  (Annex VI, G11);
- **no per-controller isolation and no per-session configuration**: all
  facilitators share one Firebase project, one deployment-wide language-model
  switch, and one deployment-wide retention setting (Annex VI, G10);
- no Japanese-language security policy (Annex V.3).

---

# ANNEX III — Authorised sub-processors

The **APPI characterisation** column matters because APPI and GDPR classify these
recipients differently. Under PPC guidance a foreign cloud provider that is
contractually barred from handling the personal data, and does not in fact handle
it, is **not a third party at all** — no Art. 28 foreign provision arises, and the
duty that applies instead is 外的環境の把握 (understanding the external
environment) under Art. 23. A provider that actually processes the content to
produce output — as Hugging Face and its downstream providers do — falls
**outside** that exception and needs an Art. 28 basis.

| # | Sub-processor | Service | Personal data it receives | Location | APPI characterisation |
|---|---|---|---|---|---|
| 1 | Google (Firebase / Google Cloud) — [EXACT CONTRACTING ENTITY TO CONFIRM] | Hosting, Realtime Database, Authentication, Cloud Functions, Cloud Storage | All data in Annex I §5 | Database in `europe-west1` (Belgium). ⚠️ **The language-model proxy is no longer a Google Cloud Function at all** — the project's billing trial closed on 2026-08-27 and was not renewed, so Cloud Functions v2 (which require a Blaze plan) cannot run. The language-model proxy moved to Scaleway `fr-par`, row #7. The mail function was removed on 2026-09-24 (see row #6). *The proxy had earlier moved from `us-central1` to `europe-west1`; corrected 2026-08-19, superseded 2026-08-31.*; the private archive bucket also `europe-west1`; Hosting and reCAPTCHA on Google's **global edge**, which remains the residual non-EEA exposure for this sub-processor | **Candidate cloud exception** (no Art. 28 provision; 外的環境の把握 applies) — [TO VERIFY against the actual Google contract terms with Japanese counsel] |
| 2 | Google (reCAPTCHA v3 / App Check) — **INACTIVE since 2026-08-21** | Bot resistance | **Nothing.** Consent-gated and never loaded, so it receives no data. Previously: participant IP address and browser signals, on the application page | n/a while inactive; Google, not region-pinned, if re-enabled [TO VERIFY] | [TO VERIFY] |
| 3 | ⚠️ **NO LONGER A RECIPIENT since PIS v15 (2026-12); row kept as the record.** **Hugging Face** — [EXACT LEGAL ENTITY AND ADDRESS TO CONFIRM] | Inference Providers router for the simulated-patient character | The scenario system prompt plus **participant free-text chat turns** (up to 16 messages / 12,000 characters per call) | Outside the EU [TO VERIFY exact location] | **Art. 28 foreign provision** — it processes the content to generate output, so the cloud exception does not apply |
| 4 | ⚠️ **NO LONGER A RECIPIENT since PIS v15 (2026-12); row kept as the record.** **The inference provider behind Hugging Face** — **OVHcloud AI Endpoints** (OVH SAS) | Actual model execution | Same as #3 | **Pinned to `ovhcloud`, served from Gravelines, FRANCE — DEPLOYED 2026-08-21.** The running function now sends an explicit provider, so the recipient no longer varies per request. Note the deploy also had to correct `functions/.env`, which is git-ignored and was still naming the previous models: `.env` overrides the code defaults, so deploying without that fix would have paired the old models with the new provider, 404ing every call | **Art. 28 foreign provision.** The recipient becomes nameable when the pin is deployed, which is what Art. 28(2) requires and what this row previously could not supply. **Still not authorised under clause 6.1** — and the reason is no longer the deploy, which happened on 2026-08-21. Pinning names the recipient; it does not by itself produce the contract or the transfer record, and those remain outstanding. The runtime evidence is outstanding too: confirm from `metrics/hfPatient/events` (`provider` field, taken from the `x-inference-provider` response header) that a live turn records `ovhcloud` |
| 5 | **GitHub, Inc.** — 88 Colin P. Kelly Jr. Street, San Francisco, California 94107, USA *(entity and address verified 2026-09-01 from GitHub's published Data Protection Agreement)* | Runs the scheduled retention, credential-expiry and cost-monitoring jobs. The backup and pseudonymised-export jobs also run here, on a daily schedule (commented out on 2026-08-31, restored on 2026-09-01 by #363, writing to Scaleway since) | **A DAILY read of the entire identified `/sessions` tree onto the runner, including free-text chat.** ⚠️ **Corrected 2026-09-01 — this row previously attributed that to the nightly BACKUP, which would have implied the transfer stopped when the backup was disabled. It did not.** ~~✅ **NO SCHEDULED JOB READS SESSION BODIES ANY MORE (completed 2026-09-01).**~~ ⚠️ **Struck 2026-10-07. It was true for about two and a half hours on 2026-09-01, on no night, and has been false since, for two separate reasons.** (1) The backup and the research export are NOT dispatch-only: #363 put both back on a daily cron on 2026-09-01, on GitHub-hosted runners, and each reads the whole identified tree ON THE RUNNER before uploading to Scaleway — the export also builds the real-name → pseudonym linkage table there. They did the same before 2026-08-27 when they wrote to Google storage. So session bodies cross every day, by design, and still do. On 2026-08-27 to 08-30 the two jobs still ran on schedule and failed at the upload; the one log read (backup, 2026-08-29) shows the read and the on-runner file happened first. They read `sessions` and `orgs` (and the export, each session's `withdrawals` entry) — not `roomChat`, `users` or the other top-level trees. PIS v12 sections 6 and 7 now say so; until v12 section 7 said session content did not cross. (2) A third job, the data-subject request monitor, ran from 2026-09-04 to 2026-10-07 with the deep reader and copied `sessions` and `orgs` whole to a runner each day (34 runs; corrected in #431 — see R9). It also reads the `withdrawals` and `erasures` ledgers whole, which is not in the list of what crosses below: a session identifier, the person's technical identifiers, a date, what was asked, and on an erasure record the operator's note of the reason. Both offenders of 2026-09-01 were narrowed the same day. `firebase-cost-monitor.js` was the harder case and is worth recording, because its read was not gratuitous: serialised size cannot be obtained without transferring the data — RTDB exposes no size API — so weighing the tree genuinely required reading all of it. What made it unjustifiable was the RATIO. The number produced was 32.3 KB against a 1 GB cap: **0.003%**, four orders of magnitude from the 80% threshold it guarded, on a tree whose growth retention already bounds at 90 days. A daily transfer of every participant name, answer and chat turn to a US runner bought one number that could not plausibly move. The measurement is now opt-in (`COST_MONITOR_MEASURE_SIZE=1`) and a content-free tripwire on session COUNT (`COST_MONITOR_MAX_SESSIONS`, default 5000 ≈ 40 MB at the measured ~8 KB/session) carries the alarm. The same change also fixed a scope bug: the monitor read `sessions` only, so org-scoped sessions were absent from its count and from its open-session alarm; it now uses the shared two-tree enumerator. ⚠️ **What still crosses to the US runner is not nothing**: session identifiers (the join CODE, which this repo treats as semi-sensitive — `CLEANUP_QUIET=1` exists so it never reaches a world-readable log), two lifecycle dates per session, and the `credentials` records. **Widened 2026-10 (Annex VI, G13):** the anonymous-account retention job additionally brings, for EVERY Auth account, its UID, three timestamps and the names of its sign-in providers — no e-mail address and no display name, enforced by a partial-response mask the job verifies — together with the member and creator UIDs of each live session, the UIDs on the two operator allowlists (`facilitatorGate/allow`, `moderators`), the keys of `users/` and `scenarios/` and of each quiet anonymous account's `users/` node (never their contents), and the keys of the rate-limit tree. Row #5 therefore stays a disclosed recipient and a live transfer; only its CONTENT changed. `cleanup-stale-sessions.js` **no longer reads any session body** either: it enumerates via `readSessionLocationsShallow`, which lists keys over the RTDB REST API with `?shallow=true`, and then reads only `created/at` and `closed/at` per session — which is all it ever used. Its own per-session read had carried the comment *"Fetch only the lifecycle markers, not the whole session tree"* the entire time; the enumerator one line above it silently undid that. `CLEANUP_DEEP_ENUM=1` restores the old behaviour for an operator, and nothing selects it automatically. `cleanup-expired-credentials.js` reads `/credentials`. The real-name → pseudonym **linkage table IS generated on the runner each day** by `pseudonymise-export.js`, scheduled again since 2026-09-01 (this row said "no longer generated nightly … now dispatch-only" until 2026-10-07). Job logs are configured to contain no PII | **US.** GitHub, Inc. is US-established; the runners are Azure machines whose region GitHub does not publish and which cannot be selected for standard hosted runners [verified against GitHub's runner documentation 2026-09-01] | **Candidate cloud exception is doubtful** — the runner materially handles the data, not merely stores it [TO VERIFY with Japanese counsel]. ✅ **TRANSFER MECHANISM RESOLVED 2026-09-01 — Art. 45 ADEQUACY, not SCCs.** GitHub, Inc. is an **active participant in the EU–U.S. Data Privacy Framework**, verified in the U.S. Department of Commerce register: EU–U.S. DPF *Active*, UK Extension *Active*, Swiss–U.S. *Active*, all for **Non-HR Data**; original certification 2017-01-26, **next certification due 2027-08-03**. Its published scope names *"GitHub Free and Subscription Users Data"* among the covered categories, which is the point that was in doubt. Transfers to a DPF-certified organisation rest on the Commission's adequacy decision of 10 July 2023, so **no SCCs and no DPA are needed for the transfer leg**. ⚠️ Adequacy is only as durable as the certification: if it lapses or the decision is annulled, this row loses its basis with no code change to signal it — `tests/github-dpf-currency.test.js` fails as the recertification date approaches. ⚠️ **APPI is NOT solved by this.** DPF is an EU instrument; Japan's PPC has not designated the United States, so for Japanese participants this stays an Art. 28 cross-border transfer needing its own basis. ❌ **SEPARATELY, THE ART. 28(3) PROCESSOR CONTRACT IS STILL MISSING, and adequacy does not supply it** — the two obligations are independent and were previously conflated in this row. Established 2026-09-01: GitHub's DPA is scoped to *"Online Services"*, defined as *"any service or software that GitHub provides You **under a written and executed agreement**"*, with *"GitHub Customer Agreement"* meaning *"Your agreement(s) for the Online Services"*. A free personal account is governed by the **GitHub Terms of Service**, which carries no Art. 28 language and defers data-protection terms to a Customer Agreement or Enterprise addendum for those who hold one. GitHub's own General Privacy Statement puts GitHub as **Controller** for users accessing the service directly and as Processor only where *"a school or employer supplies your GitHub account"*, governed by a DPA. And the former **"GitHub Data Protection Agreement for Non-Enterprise Customers" has been RETIRED** — its URL now redirects to the privacy-policies index and the older addendum 404s; the surviving DPA lives under `customer-terms/`, i.e. it is a customer-contract document, not a site policy. ✅ **CONCLUDED 2026-09-02 FROM PRIMARY SOURCES — no enquiry needed, and the answer is NO.** The operator declined to write to GitHub, so this was settled by reading the instruments themselves. The conclusion is that **GitHub's DPA does not apply to a free personal account, and cannot be made to apply by any self-serve purchase.** Four independent supports, each quotable:

1. **The DPA says so structurally.** Its opening line (October 2025 version): *"This GitHub Data Protection Agreement **forms part of the GitHub Customer Agreement** between Customer ("You") and GitHub, Inc. covering **Your legal entity's** use of the Online Services."* A personal account is not a legal entity's use, and no Customer Agreement exists.
2. **Its definitions close the door.** §1.I: *"'Online Services' means any service or software that GitHub provides You **under a written and executed agreement**."* §1.G: *"'GitHub Customer Agreement' or 'Agreement' means Your agreement(s) for the Online Services."* §2.A then applies the DPA to "all Online Services" — a set defined by that agreement, which we do not have.
3. **The Terms of Service, which DO govern us, contain no Art. 28 terms at all.** Verified by full-text search rather than inferred: zero instances of "Data Protection Agreement", "DPA", "processor", "controller", "GDPR" or "data protection". The ToS names other instruments where they displace it — *"If you have signed up for GitHub Enterprise Cloud, the Enterprise Cloud Addendum applies to you"* — and says nothing equivalent for any other plan.
4. **GitHub's own Privacy Statement casts it as CONTROLLER, not processor**, for users accessing the service directly; it becomes a processor only where *"a school or employer supplies your GitHub account"*, governed by a DPA. Our workflows are direct use.

⚠️ **A PAID TEAM PLAN WOULD PROBABLY NOT FIX THIS, and buying one to find out would be a guess.** The Terms of Service govern paid Organizations by their own terms (*"A paid Organization may only provide access to as many Personal Accounts as your subscription allows"*), and the ToS displacement clause names Enterprise Cloud and nothing else. The customer-terms index does say the Customer Agreement covers *"customers who purchase directly from GitHub"*, which pulls the other way — but it is written around corporate purchasing, and the former **"DPA for Non-Enterprise Customers" was RETIRED**, which is hard to reconcile with self-serve tiers being intended to have DPA coverage.

⚠️ **Do not act on the claim that the DPA covers "GitHub Enterprise Cloud, GitHub Enterprise (Unified), GitHub Teams, and GitHub Copilot."** That sentence recurs in web search summaries and was chased to its supposed source, the GitHub Enterprise Cloud Product Specific Terms, which does **not** contain it — that document says only *"The terms of the Data Protection Agreement and the GitHub Privacy Statement apply to the Online Service"*, with "Online Service" defined circularly as what the customer subscribes to under **that** agreement. The product list appears in no GitHub document located. It is unsourced.

**SO THE GAP CANNOT BE CLOSED CONTRACTUALLY ON THIS PLAN.** What remains is architectural or accepted:
- **GitHub Enterprise Cloud** would work — its Product Specific Terms expressly apply the DPA — but it is priced per user per month and is plainly disproportionate for a platform currently holding four sessions.
- **Remove GitHub from the processing**: move the retention jobs to an EEA host (Scaleway is already a papered sub-processor) or a self-hosted runner. Either also removes the US transfer, and a self-hosted runner additionally keeps the admin credential off third-party hardware — which, given the correction above, is the larger exposure.
- **Accept and record**, noting that the TRANSFER is separately lawful under DPF adequacy and that the deficiency is the Art. 28 contract alone.

⚠️ **If accepted, it must be accepted EXPLICITLY and recorded in the CER dossier and the record of processing — not left implicit here.** A known, documented, proportionate gap on a pre-pilot research platform is a defensible position; the same gap undocumented is not. Revisit before any real-participant cohort.

`legal/github-art28-enquiry.md` is kept but is now OPTIONAL — the analysis no longer depends on it. It remains the way to convert "probably not" into "confirmed" for the Team question, if that ever becomes worth the message.

✅ **DECIDED 2026-09-02: ACCEPTED AND RECORDED — see Annex VI R9 and the conflict note at clause 6.3.** The operator elected to accept the gap rather than move the jobs or buy Enterprise. R9 records it as an accepted NON-COMPLIANCE (Art. 28(3) is mandatory; nothing substitutes for it), sets out why acceptance is proportionate at pre-pilot scale, carries the counterweight that the runners hold a full-database credential, and lists four review triggers — the first being any real-participant cohort. ⚠️ It is the PROCESSOR's decision and a DISCLOSURE: clause 6.3 imposes the flow-down on the Processor for the Controller's benefit, so it closes only when the Controller accepts it in signing. **Options that remain available, for the Controller:** (a) take a paid plan carrying a Customer Agreement so the DPA attaches; (b) move these jobs to a self-hosted runner inside the EEA; (c) reduce further so no personal data reaches a runner — not achievable on the current architecture, since the purge must at least name the sessions it deletes; (d) record and accept the gap. ⚠️ **CORRECTION 2026-09-02 — an earlier version of this row said the exposure is "bounded to session identifiers, two dates per session and the credentials records". That is true of the DATA THE JOBS READ, and incomplete about what the runner HOLDS.** Six workflows write the Firebase **admin service-account key** to the runner (`SA_JSON` → `${RUNNER_TEMP}/sa.json`): backup-sessions, pseudonymise-export, cleanup-stale-sessions, cleanup-expired-credentials, cost-monitor and firebase-deploy. That credential is not scoped to a path — the Admin SDK bypasses the database rules entirely — so it can read and write the whole identified tree, free-text chat included, plus Storage. The 2026-09-01/02 data-minimisation work narrowed what the SCRIPTS read; it did not and could not narrow the CREDENTIAL, and a key on the runner is inherently full-power (an override such as `databaseAuthVariableOverride` constrains the connection the code opens, not what the key file could do in other hands). A credential is not itself personal data, but its presence is why Art. 28 and Art. 32 bite here: the processor is technically able to access everything, and there is no contract constraining it. State the exposure that way, not as "identifiers and dates" |
| 6 | *(none — removed 2026-09-24)* | ~~Transactional email~~ — the platform sends no email; the mail function and its queue were removed. Row kept so later rows keep their numbers. | — | — | — |
| 7 | **Scaleway S.A.S.** — 8 rue de la Ville l'Évêque, 75008 Paris, France; share capital EUR 214,410.50; R.C.S. Paris 433 115 904. *Entity, address and registration verified 2026-09-01 from the footer of Scaleway's own* Data Processing Agreement, *version of 1 June 2024 — the instrument that constitutes this row's Art. 28 contract (see the conditions note below). No separate signature exists or is required.* | **Three purposes.** (1) Serverless Functions: hosts the simulated-patient proxy that **replaced** the Google Cloud Function. (2) **Object Storage, added 2026-09-01: holds the nightly `/sessions` backup and the pseudonymised research export, including the real-name to pseudonym linkage table.** Purpose (2) is a NEW processing activity for an EXISTING processor, not a new recipient — chosen precisely because Scaleway's DPA is already in force and its Annex III row already exists, so restoring backups needed no new vendor, no new contract and no new disclosure surface. ⚠️ **DRAFT, added 2026-12, not reviewed:** (3) **Generative APIs: executes the language model (`llama-3.3-70b-instruct`)**, on the scenario prompt and the chat turns alone. Scaleway's Generative APIs privacy page (read 2026-12-23) says prompts and outputs are not stored or used for training, except that a request causing an error or suspected of misuse may be kept up to two weeks; its FAQ says these models are "currently" hosted in Paris and may later be served from other European regions. [TO VERIFY: that the 1 June 2024 DPA and the AI Services Specific Conditions cover this service] | The scenario system prompt plus **participant free-text chat turns** (same payload as row #3), in transit; plus the caller's Firebase ID token and the session code and room name needed to authorise the call. For purpose (2) the artefacts ARE persisted: the identified `/sessions` tree and the linkage table. Bucket `fr-par`, 75 GB free allowance against an artefact of tens of KB. WARNING: the bucket must be PRIVATE with a lifecycle rule matching the retention policy — an object ACL cannot rescue a world-readable bucket. For purpose (1) there is still **no persistent storage** — the function holds nothing after the response. For purpose (3): the scenario system prompt and the chat turns alone, not stored, except a request that causes an error or is suspected of misuse, which Scaleway may keep up to two weeks | **`fr-par` (Paris, FRANCE)** — inside the EEA, for ALL THREE purposes (for purpose (3), "currently" Paris: see that purpose). This is why the backup moved here rather than to any other free provider: the archive is identified participant data and must not leave the EEA | **Candidate cloud exception for purposes (1) and (2) only** — there it relays or stores the content rather than analysing it. **Not for purpose (3)**: running the model processes the content to generate output, the reason row #3 was denied the exception. France is in the EEA, which the PPC has designated under APPI Art. 28(1). ⚠️ DRAFT, 2026-12. [TO VERIFY with Japanese counsel] |
| 7a | **Scaleway S.A.S.** (same entity and Art. 28 contract as row #7). ⚠️ **DRAFT ROW, added 2026-12 with the privacy-notice update; not reviewed by the Controller or a DPO.** | Serverless Functions: hosts the **LTI 1.3 gateway** (`lti/`), which receives LMS launches and reports a completion mark back to the LMS | In transit only: the LMS's signed launch (the gateway uses the opaque LMS user id `sub`, the course role, the session code, the grade line-item URL, and the first name only where the registration enables it; never the e-mail address); at completion, the participant's Firebase ID token, their in-session client id and the 12-hour completion grant, plus the participant's room claim, client mapping, the session's `started` flag, the room's stage and their post-test record, read with the participant's own token. No database; logs record why a request was refused, not who made it | **`fr-par` (Paris, FRANCE)**, inside the EEA | [TO VERIFY with Japanese counsel, as row #7] |

**Notes.**

- Sub-processor #6 no longer exists: the transactional-mail function
  (`sendQueuedMail`) and its `sessions/<code>/mail` queue were removed on
  2026-09-24 — the platform sends no email. The row is kept only so that row #7
  and later keep their numbers.
- ⚠️ *Superseded 2026-12: the same model is now executed by Scaleway (row #7,
  purpose 3), with no router and no provider pin. What follows is the record.*
  The model used for every language is **`meta-llama/Llama-3.3-70B-Instruct`**,
  and the request **pins the inference provider to `ovhcloud`** (OVHcloud AI
  Endpoints, served from Gravelines, France). Until 2026-08-20 the request was
  unpinned, which is why the transfer table could not name a recipient for this
  leg: the router selected a provider per request.

  **Model history, because this row has now changed twice.** The original pair —
  `meta-llama/Llama-3.1-8B-Instruct` (EN/FR) and `Qwen/Qwen2.5-7B-Instruct` (JA)
  — was replaced on 2026-08-20 by `Qwen/Qwen3.5-9B`, on the ground that neither
  original was served by any EEA-pinnable provider. `Qwen/Qwen3.5-9B` was in turn
  replaced on **2026-09-01**: it is a hybrid-reasoning model, OVHcloud rejects the
  only request field that switches reasoning off, and left reasoning it consumed
  its whole token budget without producing a reply — so in practice the chat never
  reached the model at all and every room silently received the local stub
  patient. `meta-llama/Llama-3.3-70B-Instruct` is the only NON-reasoning instruct
  model OVHcloud serves, and is therefore the single option that satisfies both
  working replies and the EEA pin.

  **This change does NOT alter the transfer analysis.** The recipients are
  unchanged — the Hugging Face router (#3) and OVHcloud (#4) — as are their
  locations and contractual status. Only the model executed at #4 differs, which
  is a factual detail this Annex must state accurately rather than a new export.

  ⚠️ **One factual caveat for the notice text.** Meta lists eight supported
  languages for Llama 3.3 and **Japanese is not among them**. Live testing on
  2026-09-01 produced natural, idiomatic Japanese, so this is an absence of a
  vendor guarantee rather than an observed defect — but the Controller should
  not represent Japanese-language quality as vendor-supported.

  **The pin resolves the ONWARD leg only.** The request still passes through the
  Hugging Face router, which remains a separate recipient with its own location
  and transfer basis (see the EEA → Hugging Face row above); pinning the
  inference provider does not close that row, it closes the one below it.
- **Why the BACKUP moved to Scaleway too (2026-09-01).** Not a preference: GCS
  became unwritable when the project returned to the Spark plan, and both halves
  were checked rather than assumed — the existing bucket returns *"The billing
  account for the owning project is disabled in state closed"*, and the Firebase
  default bucket returns *"The specified bucket does not exist"* (it was never
  provisioned, and provisioning one also needs billing). Between 2026-08-27 and
  2026-09-01 **the nightly purge deleted sessions with no archive standing behind
  it.** Deletion is the legal duty and kept running, which was the right call, but
  it left no recovery path. The backup-purge interlock stayed DISARMED throughout
  precisely because arming it would have blocked deletion and turned a
  missing-archive problem into a storage-limitation breach.
  ⚠️ **Arm it (`CLEANUP_REQUIRE_BACKUP=1`) once a backup has actually succeeded —
  not before.** Arming it against a destination that has never worked would stop
  the purge on its first run.
- **Why the proxy left Google (2026-08-31).** Not a data-protection decision in
  origin — the billing trial closed and Cloud Functions stopped working — but it
  has data-protection consequences that must not be glossed:
  - **The EEA leg is preserved, and arguably improved.** `fr-par` is Paris, so
    the relay is now in the same country as the pinned inference provider
    (#4, Gravelines) and under a French controller-side legal regime. Scaleway
    was chosen over the free alternative (Cloudflare Workers) precisely because
    a free Cloudflare Worker executes at whichever edge location is nearest the
    visitor and **cannot** be pinned to the EU — Regional Services / the Data
    Localization Suite is an Enterprise add-on. That would have broken the EEA
    statement this document and the CER dossier both rely on.
  - **Row #7's Art. 28 contract EXISTS, and there is nothing to sign.** Checked
    2026-09-01 against the source document rather than assumed, because this
    document had been carrying "DPA not yet signed" as a publication blocker.
    Scaleway's *Data Processing Agreement*, version of **1 June 2024**, opens:
    "This Data Processing Agreement (hereinafter "DPA") **forms an integral part
    of the contract** relating to the provision of Scaleway Services concluded
    between Scaleway and the Client". It is **incorporated, not separately
    executed**: the document runs to Article 15 (Contact) and ends with **no
    signature block**, and the only signature it requires anywhere is at
    Art. 14.2, for *amendments* — "Any amendment of this DPA shall only be valid
    if it is in writing and signed by authorized representatives of the Client
    and Scaleway." The Art. 28 contract therefore came into force when the
    account was opened and Serverless Functions subscribed (2026-08-31), and
    Art. 3.1 covers this topology in terms: "As a Data Processor **or Data
    Sub-Processor**, Scaleway undertakes to…".
    Terms that bear on this Annex: **Art. 11.1** (Services located in the EU by
    default; the Client selects the region at order — `fr-par` was selected);
    **Art. 11.2.2** (Scaleway will not transmit or store Personal Data outside
    the EU without expressly informing the Client in advance); **Art. 11.3.1**
    (if data does reach a third country and the Client is Controller, the
    Controller-to-Processor SCCs apply); **Art. 7.1/7.3** (general sub-processor
    authorisation; the list is published on Scaleway's website); **Art. 9.1.1**
    (Scaleway informs the Client of a breach, the Client remains the notifying
    party); **Art. 12.2** (audit, once a year, 30 days' notice); **Art. 13.1**
    (deletion at end of contract); **Art. 14.1** (French law, Paris Court of
    Appeal); **Art. 15** (DPO `dpo@iliad.fr`, `privacy@scaleway.com`,
    `security@scaleway.com`). *A reading of a standard-form contract is not
    legal advice — but every proposition above is a direct quotation or a
    clause reference, so counsel can confirm it without re-deriving it.*
  - ⚠️ **Two duties this places on the CLIENT side, and both are still open.**
    They are the real residue of row #7, and they replace the "sign the DPA"
    item that turned out not to exist:
    **(a) Art. 7.4 — the notice is conditional, and ⚠️ THE CONDITION CANNOT BE
    MET.** Scaleway undertakes to give 30 days' notice of a change to its
    sub-processor list *"providing that it has previously subscribed to updates
    notifications using the feature available on the dedicated page"*.
    **Checked 2026-09-02: no such feature could be located.** The dedicated page
    (`scaleway.com/en/subprocessorlist/`) offers a change-history link and no
    subscription; the console's Notification Manager is a history view with no
    categories; and account Personal notifications offers exactly two entries,
    both marketing newsletters. ⚠️ **A marketing newsletter is not a
    sub-processor-change notification and must not be recorded as satisfying
    Art. 7.4** — ticking one would convert an unmet condition into a false
    claim of compliance, which is worse than the gap. **Consequence: do not rely
    on the 30-day advance notice.** Changes are discoverable only by checking
    the history page, so Scaleway's list as at 2026-09-02 is recorded in
    `legal/record-of-processing.md` §3 to make an eye-diff possible. If the
    notice ever matters contractually, ask Scaleway where the feature is — this
    is a defect in their page or in the clause, not in our configuration.
    **(b) Art. 5.3.3 — DONE 2026-09-02.** The register now exists:
    `legal/record-of-processing.md`, an Art. 30(2) record whose §3 carries the
    Scaleway entry this clause requires, naming the entity, both purposes
    (relay and archive), the `fr-par` location and the lifecycle rules. It also
    partly discharges clause 11.5 above.
  - **Disclosure in the participant-facing notice is DONE (2026-09-01).** The
    published Art. 13 notice now names Scaleway, Hugging Face and OVHcloud in
    section 6 and records the non-EEA routing step in section 7, in all three
    published languages, under notice version **PIS v4 · 2026-09**. Before that
    date the notice described the simulated-patient chat **nowhere at all** —
    the gap was wider than the missing Scaleway line, and it existed while the
    chat was live.
  - **App Check no longer applies to this leg.** A browser cannot mint an App
    Check token for a non-Google endpoint and Scaleway could not verify one, so
    that control is absent here. The controls that remain are Firebase
    authentication, a server-side room-membership check, per-participant and
    per-session rate limits, and the model credential never reaching the
    browser. App Check was in *Monitor* (non-enforcing) and reCAPTCHA has been
    consent-gated off since 2026-08-21, so nothing was being enforced in
    practice — but the notice must not claim a control that is now structurally
    unavailable.
  - **The global daily cap on model calls is gone** and has been replaced by a
    spend limit on the Hugging Face account. Relevant here only because it was
    previously described as a technical measure; it is now a commercial one.
- The Firebase Cloud Storage bucket is configured in the client but **no
  client-side use of it was found in the code**; the archive bucket used by the
  retention jobs is a separate private Google Cloud Storage bucket.
- **[TO VERIFY for every row: that a written data processing agreement and, where
  the recipient is outside the EEA and not covered by adequacy, a valid Chapter V
  transfer mechanism, are actually in force. No such contracts are evidenced in
  the repository. Under clause 6.3 the Processor may not engage a sub-processor
  before both are in place.]**

---

# ANNEX IV — International transfer mechanisms

| Route | Mechanism relied on | Status |
|---|---|---|
| EEA → Japan (participants, partner institution) | **European Commission adequacy decision for Japan** (2019, maintained on review), plus the PPC **Supplementary Rules** for EU-origin data | Adequacy is a firm legal fact; **applying the Supplementary Rules on the Japanese side is [TO VERIFY]** — clause 12.2 now sets them out as obligations |
| Japan → EEA (data written into the EU-hosted database) | Japan's PPC has designated the EEA as offering an equivalent standard, so no separate foreign-transfer consent is required under APPI Art. 28 | [CONFIRM with Japanese counsel for this specific processing] |
| EEA → US (Google: the global Hosting edge **and Firebase Authentication**; reCAPTCHA is a SEPARATE row below — different terms). *Firebase Auth holds the signed-in participant's email and account id. Unlike the Realtime Database — pinned to `europe-west1` in `firebase-config.js` — nothing in the configuration pins an Auth location, and Firebase Auth is not regionalised the same way, so this store is presumed outside the EEA. **This was absent from the draft entirely until 2026-08-19**; the pack referenced the auth UID as an identifier five times without ever saying where the account record lives. `[TO VERIFY — the Auth data location for this project.]`* *Cloud Functions and Cloud Storage are **no longer** on this row — the proxy moved to `europe-west1` and the archive bucket is `europe-west1`; corrected 2026-08-19, which NARROWS this transfer rather than removing it* | **Firebase Data Processing and Security Terms**, which incorporate the EU **Standard Contractual Clauses, Module 2 (controller-to-processor)** — you the exporter, **Google LLC** the importer — plus the UK International Data Transfer Addendum for UK-subject transfers. Google LLC is separately **certified under the EU–US Data Privacy Framework** (also covering the UK Extension and the Swiss–US DPF), which Google has adopted as a Data Transfer Solution. **Which of the two carries a given transfer is not a free choice:** the Firebase terms apply the Data Transfer Solution where one is available and fall back to the SCCs otherwise, and the SCC MODULE follows from the parties roles — so the module named here is the expected one, not a verified one for this project. Sources: firebase.google.com/terms/firebase-sccs-eu-c2p, firebase.google.com/terms/firebase-mcc, policies.google.com/privacy/frameworks | **INSTRUMENT IDENTIFIED — acceptance for THIS project still owed (2026-08-20).** What research settled is that the mechanism **exists and is published**, not that it was accepted here: clause 12.4 still carries `[TO VERIFY]` for acceptance by project `canamed-69785`, the contracting Google entity, and the SCC module actually in force. Record those three, with dates, before this row may read as executed. |
| EEA → US (**Google reCAPTCHA v3 / App Check**) — participant IP address and browser/interaction signals, collected on the splash for every visitor | **A DIFFERENT Google contract route from the row above, and it must not be folded into it.** reCAPTCHA Classic v3 is provided under the Google Cloud Terms of Service with the **Cloud Data Processing Addendum** and the **reCAPTCHA Service Specific Terms** — not the Firebase Data Processing and Security Terms that cover the Authentication account record | **NO LONGER AN ACTIVE TRANSFER — reCAPTCHA is consent-gated as of 2026-08-21 (shell v148).** It is no longer loaded on page load: `initAppCheck()` returns unless an affirmative opt-in has been recorded, and no UI records one today, so the script does not run and no visitor data reaches Google by this route. Gating cost nothing, because App Check is in *Monitor* — verified the same day with the documented canary — so the token bought no access control. **The role question this row raised is now ANSWERED, not open:** since 2026-04-02 the site owner is reCAPTCHA sole data CONTROLLER and Google is processor, under the Google Cloud Terms + Cloud Data Processing Addendum + reCAPTCHA Service Specific Terms. **This row becomes live again the moment anything calls `grantAppCheckConsent()`** — at which point it needs a consent affordance, a privacy-notice entry (there is none today), and the entity/terms/mechanism recorded. Prior consent is required either way: ePrivacy Art. 5(3) governs the storage and access, and legitimate interest under Art. 6 does not substitute — CNIL has fined on this point (Cityscoot EUR 125,000; NS Cards France EUR 105,000) |
| EEA → Hugging Face (the router) | **Hugging Face DPA**, publicly offered (cdn-media.huggingface.co/landing/assets/Data+Processing+Agreement.pdf). Note also that **Hugging Face SAS has its main establishment in Paris, France** — an EU establishment with CNIL as lead supervisory authority (huggingface.co/privacy) | **STILL BLOCKING, but no longer UNKNOWN — researched 2026-08-20.** This row read "None identified", which was a statement about the draft's research, not about the world. **Note the mechanics: the DPA is incorporated by reference into the Hugging Face Agreement and takes effect with it — there is no separate document to sign.** So what must be recorded is not an "executed DPA" but: the accepted Agreement/ToS, the DPA version it incorporated, and the acceptance date. The row stays blocking until that acceptance is evidenced for this account |
| EEA → onward inference provider via Hugging Face | **Solvable by configuration — the recipient CAN be pinned.** Hugging Face Inference Providers accepts an explicit `provider` (or a `:provider` suffix on the model id); the default is `auto` / `:fastest`, which is what makes today's recipient vary per request. **Pinned to OVHcloud AI Endpoints (Gravelines, France) and DEPLOYED 2026-08-21 — the running function now names one provider per request.** Providers with an EEA option exist — Scaleway and OVHcloud AI Endpoints are French. **Two entries in an earlier version of this cell were wrong and are corrected here: Nscale is UK-based and Public AI is Swiss — neither is an EU/EEA provider** (both jurisdictions benefit from adequacy decisions, which is a different mechanism and must be recorded as such, not silently counted as EEA). Nebius is Netherlands-established, to be verified per model. Pinning a provider makes the importer **nameable and assessable**, which is what this row lacks today; whether it also keeps processing inside the EEA depends on the provider, the model, and the region actually serving it, and must be evidenced per model rather than assumed from the provider name | **BLOCKING — reframed, not downgraded (2026-08-20).** Previously "impossible until the account can be pinned"; pinning is a supported feature, not a request to Hugging Face, so the obstacle is configuration rather than impossibility. **Done in code and DEPLOYED 2026-08-21**, so the recipient is fixed rather than selected per request; the runtime evidence for it (a live turn recording `provider: ovhcloud` in `metrics/hfPatient/events`, taken from the `x-inference-provider` response header) is still outstanding. To clear this row, record for **each** model actually used: the pinned provider, its legal entity, the processing region, the contract, and the transfer mechanism. Note also that pinning this row does not clear the Hugging Face **router** row above it — that is a separate recipient. Source: huggingface.co/docs/inference-providers |
| EEA → US (**GitHub Actions — nightly full identified `/sessions` dump + linkage-table construction on a US runner**) | GitHub DPA/SCCs | **[TO VERIFY]** — and the scope is far larger than a credential at rest (clause 12.1) |
| Japan → outside Japan, for Japanese participants — **the destinations are no longer all "US"**: Belgium (`europe-west1`, the database and the chat function), Hugging Face (location `[TO VERIFY]`), France (the pinned inference provider, per the provider's material), and the US (GitHub Actions runners only) | APPI Art. 28: prior informed consent with the prescribed information, designated-equivalent country, or 基準適合体制 plus follow-up measures | **BLOCKING, on narrower grounds since 2026-08-21** — the US is not designated-equivalent; the LLM leg's onward destination CAN now be named (pinned; France per the provider's material, `[TO VERIFY against contract]`) but Hugging Face's own location is still `[TO VERIFY]`; and, decisively on its own, the join flow contains no foreign-transfer consent element (Annex VI, G4) |
| **EU-origin data → US, onward via the Japanese side** | Governed by the **restricted onward-transfer rule in the PPC Supplementary Rules**, in addition to GDPR Chapter V | **[TO VERIFY — not previously analysed.]** This route exists whenever EU-origin participant data reaches a Japanese counterparty and is then handled by a US recipient |

**Annex IV-A — evidence of the transfer mechanism, per route.** *[TO BE ANNEXED
BEFORE ANY TRANSFER.]* **What has to be produced depends on which route the row
relies on — they are not interchangeable, and they do not all involve an
instrument to sign:**

- **Art. 46 — Standard Contractual Clauses.** Attach the executed 2021 EU SCCs
  with: the **module** identified [MODULE 2 (controller→processor) / MODULE 3
  (processor→processor) — per route, the module following from the parties'
  roles rather than being chosen freely]; the exporter and importer **named**
  with addresses and signature blocks; the docking clause elected or not; and
  Annexes I–III of the SCCs completed.
- **Art. 45 — adequacy decision** (e.g. the EEA → Japan rows, and any route to a
  UK or Swiss recipient). **There is no instrument to execute.** Identify the
  decision relied on, and record the project-specific evidence that the transfer
  falls within its scope — including any conditions attached to it, such as the
  PPC Supplementary Rules for EU-origin data.
- **UK restricted transfers — a SEPARATE record, not covered by the EU SCCs.**
  Where a route carries UK-subject data out of the UK (the Firebase terms invoke
  this for Google), EU SCC evidence does not complete it. Attach either the
  **UK International Data Transfer Addendum** together with the EU SCCs it
  modifies, or the standalone **UK International Data Transfer Agreement** where
  that is the instrument relied on — and record, for whichever is used, its
  scope, the parties, and its effective date. Note this is a different question
  from the EEA → UK direction, which runs on the EU's adequacy decision for the
  UK and belongs in the Art. 45 bullet above.
- **A certification-based Data Transfer Solution** (e.g. the EU–US Data Privacy
  Framework). Again nothing is executed by us. Record the certified entity, the
  certification's current status, and the fact that it covers this transfer.
  Note that the Firebase terms treat a Data Transfer Solution and the SCCs as
  **alternatives** — the Solution applies where available, with the SCCs as the
  fallback — so a row must say which of the two it is relying on, not cite both.

No route in the table above may operate until the evidence appropriate to ITS
route is on file (clause 12.7). **One record per ROUTE, not per company:** Google
appears on more than one row under different agreements — Firebase Authentication
under the Firebase Data Processing and Security Terms, reCAPTCHA under the Google
Cloud Terms with the Cloud Data Processing Addendum and the reCAPTCHA Service
Specific Terms — and each needs its own entry here. A single "Google" instrument
does not discharge both.

**Transfer impact assessment: [NOT YET PERFORMED — overdue, since transfers are
already occurring. Controller to complete with Processor's technical input; scope
set out in clause 12.5.]**

**Art. 49 derogations: NOT RELIED ON** (clause 12.7).

---

# ANNEX V — APPI-specific provisions (Japan)

*To be reviewed by Japanese counsel. These provisions supplement, and do not
replace, the GDPR provisions above.*

**V.1 Status of the Parties.** APPI does not use the controller/processor
vocabulary. Where the Processor handles personal data solely on the Controller's
behalf and under its instructions, the Parties intend this to be **entrustment
(委託)** under APPI Art. 27(5)(i), so that the entrusted handling is not a
domestic third-party provision requiring the individual's consent.

> **Critical qualification — do not read V.1 as solving the transfer question.**
> The exemptions in **Art. 27(5) apply only to the domestic third-party-provision
> rule in Art. 27(1)**. They do **not** apply to **Art. 28**. Entrustment to a
> recipient **located outside Japan** remains a *foreign provision* and requires
> its own independent Art. 28 basis — consent with the prescribed information, a
> designated-equivalent jurisdiction, or 基準適合体制. Because this DPA's whole
> architecture is "Processor = 委託先" and the Processor's infrastructure sits in
> Belgium and Iowa, this distinction is load-bearing. See **V.4**.

[TO VERIFY with Japanese counsel that entrustment, rather than joint use
(共同利用), is the correct characterisation. The live privacy notice currently
asserts **joint use** between two universities — inconsistent with this DPA. See
Annex VI, item L1. Note also that the notice cites "Art. 27(5)" for joint use
without the item number; joint use is the **third** item, entrustment the
**first** — see Annex VI, item L9.]

**V.2 Supervision of the entrustee (APPI Art. 25).** The Controller must exercise
necessary and appropriate supervision over the Processor. The Processor supports
this by supplying the information in clause 11.2, by notifying sub-processor
changes under clause 6.2, and by supporting the audit rights in clause 11.

**V.3 Security control measures (APPI Art. 23).** The PPC's general guidelines
(通則編) appendix sets out **seven** items, not four:

1. 基本方針の策定 — formulation of a basic policy;
2. 個人データの取扱いに係る規律の整備 — establishment of handling rules;
3. 組織的安全管理措置 — organisational measures;
4. 人的安全管理措置 — human measures (including supervision of employees; see
   clause 4);
5. 物理的安全管理措置 — physical measures;
6. 技術的安全管理措置 — technical measures;
7. **外的環境の把握** — understanding the external environment (V.3-bis).

The measures in Annex II are intended to address items 3–6. **[TO VERIFY that
items 1, 2 and 7 are each evidenced; the Processor has no formal
Japanese-language security policy at the draft date.]**

**V.3-bis 外的環境の把握 (understanding the external environment).** Where
personal data is handled in a foreign country, the operator must understand that
country's personal-information protection regime and implement security measures
in light of it. Separately, **APPI Art. 32(1)** with the Enforcement Rules
requires the operator to **make publicly available** the security control measures
taken, and PPC practice treats that as including **naming the foreign countries**
where the data is handled. The countries engaged here are:

| Country | What is handled there | Basis for knowing |
|---|---|---|
| **Belgium** (`europe-west1`) | The Realtime Database (all session data), the private archive bucket | Verified in config |
| **United States** (GitHub Actions runners) — *the language-model proxy moved to `europe-west1` on the platform side; corrected 2026-08-19* | The nightly full identified `/sessions` dump and the linkage-table construction | Verified in code |
| **France, per the provider's own documentation** `[TO VERIFY against contract]` | Hugging Face's downstream inference provider — the **`ovhcloud`** provider, pinned 2026-08-21 where it previously varied per request and was the entry that made this table say *Unidentifiable* | **Two different strengths of evidence, and they should not be conflated.** The PIN is verified in code (`applyProviderPin` appends `:ovhcloud`) and will be confirmed at runtime from the `x-inference-provider` header. The LOCATION and the LEGAL ENTITY are not: `ovhcloud` is an identifier, and Gravelines/OVH SAS comes from the provider's published material, not from a contract or an operator attestation. Obtain both before relying on France in a signed document |

**That row used to defeat both duties**, because an operator cannot understand
the regime of a country it cannot name, nor publish the list Art. 32(1) requires.
Since the pin (2026-08-21) the country CAN be named, so both duties are now
performable — they have not yet been performed. Recorded in Annex VI, item G4,
which stays open on that basis rather than on impossibility (clause 6.4).

**V.4 Foreign transfer (APPI Art. 28).** Where personal data of individuals in
Japan is transferred outside Japan — which happens for **every** language-model
chat turn, though no longer for the reason this clause used to give. The proxy
function runs in **`europe-west1` (Belgium)**, not the United States, since
2026-07-24. The transfer out of Japan is now the onward route: from Belgium to
**Hugging Face** (whose own processing location is `[TO VERIFY]`), and from
there to the pinned inference provider. These are **two separate legs and two
separate recipients** — the Controller
must have secured one of the permitted routes **before** the transfer, and must
provide individuals, **before consent**, with the Art. 28(2) prescribed
information: the **name of the destination country**, information about **that
country's protection regime**, and the **measures the recipient takes**. The
Processor supplies the destination and safeguard facts in Annex III and Annex IV.
See V.1's qualification: entrustment does not excuse this. As at the draft date
none of the three routes is available for the LLM leg (clause 12.4(e)).

**V.5 Retention of foreign-transfer information (APPI Art. 28(3)).** On request,
the Processor provides the information individuals are entitled to receive about
the recipient's protective measures, to the extent it possesses it.

**V.6 Personal-data breach reporting (APPI Art. 26).** See clause 9.4, including
the **Art. 26(1) proviso** mechanic by which the Processor's duty passes to the
Controller.

**V.7 Individual rights (APPI Arts. 33–35).** The Processor assists the
Controller with disclosure (Art. 33(1)), disclosure of third-party provision
records (Art. **33(5)**), correction/addition/deletion (Art. 34), and cessation of
use, erasure or cessation of third-party provision (Art. 35, **including
Art. 35(5)**), subject to the practical limits in clause 7.4.

Two structural points:

- **The Processor holds no 保有個人データ of its own** in respect of the entrusted
  data: Art. 16(4) turns on the authority to disclose, correct or cease use, which
  an entrustee does not have. Every request therefore routes to the Controller —
  which is the correct answer to clause 7.2 on Japanese grounds as well as GDPR
  grounds.
- **All session data is 保有個人データ regardless of how briefly it is held.** The
  pre-2020 six-month exemption is repealed (clause 10.6).

**V.8 Academic research.** If the Controller relies on an APPI academic-research
provision, it must document that reliance and the corresponding GDPR basis
separately — the two regimes' research carve-outs are not the same, and the APPI
carve-outs are **entity-based** (学術研究機関等 under Art. 16(8); see clause 1).
The current privacy notice cites GDPR Art. 9(2)(j) with Art. 89 and APPI
Art. 20(2) for a *specific* study that a third-party facilitator does not inherit.
[CONTROLLER TO STATE its own legal bases — see the table in clause 3.6(a).]

**V.9 Japanese counterparty.** [JAPANESE COUNTERPARTY ENTITY — if the Japanese
side is a separate institution, name it and state:
(i) **APPI status**: 個人情報取扱事業者 / a public body brought under the
private-sector chapter [TO VERIFY the governing article with Japanese counsel] /
other;
(ii) **学術研究機関等 under Art. 16(8)**: yes / no;
(iii) if no, confirm no reliance on any APPI academic-research exemption;
(iv) **role**: controller, joint controller, or entrustee;
(v) confirmation that it will apply the Supplementary Rules obligations in
clause 12.2 to EU-origin data.]

**V.10 Processed-information categories — 仮名加工情報 / 匿名加工情報.** The
research export produced by `scripts/pseudonymise-export.js` is **neither**:

- It is **not 匿名加工情報** (Art. 43): that category requires the linkage
  information to be **destroyed**, imposes a public-announcement duty about the
  categories of items contained, and bars re-identification attempts. This export
  **retains** a real-name → pseudonym linkage table for 14 days.
- It is **not asserted to meet the 仮名加工情報 standard** (Art. 41), nor the
  Art. 41(2) security duty over the 削除情報等.
- Free-text answers survive the transform verbatim (Annex II §1), so the output
  is not de-identified in substance either.

**It therefore remains 個人データ.** Consequences: (a) any provision of the export
to a research collaborator is an Art. 27 **third-party provision**, and an
Art. 28 **foreign provision** if the collaborator is outside Japan; (b) no such
provision may occur without the Controller's written instruction and its own
basis; (c) if the Parties later want 匿名加工情報 status, the linkage table must be
**destroyed**, not retained for 14 days, and the Art. 43 announcement duty
performed. See Annex VI, item R7.

**V.11 要配慮個人情報 — acquisition.** See clause 3.6(d). The Controller warrants
prior Art. 20(2) consent, or 学術研究機関等 status with academic-research
necessity, before any free-text field is opened to a Japan-resident participant.
The join flow provides **no Art. 20(2) consent element** today (Annex VI, L9/G4).

**V.12 Art. 32(1) public disclosure.** Each Controller publishes its own
Art. 32(1) statement (clause 3.6(c)). The Processor supplies the security-measure
and foreign-country facts needed for it (Annex II, V.3-bis).

---

# ANNEX VI — Disclosed limitations and known gaps

**This Annex exists because GDPR Art. 28(3), final paragraph, obliges the
Processor to tell the Controller when the arrangement does not work. It is
written against the code, not against intentions. It must be read before
signature.** Items marked **BLOCKING** are **conditions precedent** under
clause 5.4: they must be closed, or the corresponding feature disabled, before
the DPA takes effect and before any participant is onboarded. This Annex is a
standing disclosure and is **not** deleted at signature (clause 5.5).

> **Numbering note.** Version 0.1 of this draft used a non-contiguous G-series
> (G2–G5, G8) with no G1, G6 or G7, which reads as though findings were removed.
> The series is renumbered contiguously in this version. Mapping from 0.1:
> old G2 → **G5**; old G3 → **G6**; old G4 → **G7**; old G5 → **G8**;
> old G8 → **G9**. G1–G4 and G10–G12 are new. In the legal series, old L2 → **L3**,
> old L3 → **L4**, old L4 → **L5**, old L5 → **L6**, old L6 → **L11**;
> L2, L7–L10, L12 and L13 are new.

## Legal-text gaps

**L1 — BLOCKING (the naming half was fixed 2026-09-03; the version-string half
was not). The live privacy notice names the wrong controller.**

> ⚠️ **A tenth version surface, found 2026-10-07, and it was the one that
> mattered.** `CONSENT_NOTICE_VERSION` in `script.js` is stored next to every
> consent record, and the resume path compares it to decide whether to ask
> again. It stayed at `PIS-v3-2026-07` while the notice went from v3 to v11.
> Two consequences for the records already collected: **every consent record
> written between July and October 2026 names PIS v3**, whichever version the
> participant was actually shown; and **a participant resuming a session in
> that period was not asked again**, although section 16 of the notice promised
> re-consent after each material change. It is `PIS-v12-2026-10` from PIS v12,
> and `tests/pis-version-lockstep.test.js` now fails if the two drift apart.
> The existing records cannot be corrected; they should be read as "v3 or
> later" when the consent trail is relied on.

> **What changed.** The join screen no longer asserts that Caen and Nagoya are
> the controllers of every session. A facilitator names their own institution
> when they create one (`sessions/<code>/controller`, write-once), and
> `lobby.privacy.p1` quotes it — escaped, because that key reaches the DOM
> through `data-i18n-html`. `privacy.html` §1 says the same in all three
> languages, at **PIS v11**. When the named institution IS the platform's own —
> which the create form prefills — the joint-controller clause with its Art. 26
> and Art. 27(5) citations is kept, so nothing changes for the canonical
> deployment or for sessions predating the field.
>
> ⚠️ **"Write-once" was not "written by the facilitator" — corrected in the
> rules on 2026-10-08, in force from the date G14 records for their
> deployment.**
> The rule on `controller` accepted its first write from anyone signed in. The
> current create form always writes it, so a session created by it was not
> exposed; a session created by the application as it was before 2026-09-03 —
> including one created later from a browser still holding that version — has
> no controller, and on such a session a visitor who knew only the code could
> name one. Measured on the emulator: the join screen then read "*‹their
> string›*, the data controller for this session, collects your first name or
> nickname…", and the session's creator could neither change nor remove it.
> The string was shown as text: markup in it was not interpreted. The
> corrected rule accepts the write from nobody once a session has a password,
> and while it is being created, from its creator — see G14, including the
> deployment date and what the rule cannot tell about sessions already in the
> database.
>
> ⚠️ **The first attempt substituted only the institution NAME** and rendered
> "Universiteit Leiden, joint controllers under GDPR Art. 26" — a single body
> described as joint controllers, still attributed to the CaNaMED research team.
> The replaceable unit is the whole clause. `tests/controller-notice.test.js`
> exists mostly to stop that returning.
>
> ⚠️ **STILL OPEN, and it is why this item is not closed.** Two things remain.
>
> **(a) The consent-version string is still literal, not generated** — a
> hand-maintained value in nine places. **The DRIFT it invites is now guarded**
> (`tests/pis-version-lockstep.test.js`, 2026-09-04): every surface that
> DECLARES a version — `privacy.html`, `index.html`'s fallback, `i18n.js` and
> the seven locale files — must declare the same one, judged against the highest
> version `privacy.html` is issued at. Bare mentions are left alone, because
> §16's changelog has to keep naming older versions to describe what changed.
>
> Why a new test when one already checked the version: the existing guard in
> `llm-recipients-notice.test.js` asserts only `>= 4`, which is blind to a
> PARTIAL bump — and a partial bump is exactly what produced the nine-version
> gap found on 2026-09-02. Measured, not assumed: under a mutation raising
> `privacy.html` to v12 while the locales stay at v11, the existing guard passes
> **6/0** and the new one fails **2 of 3**.
>
> This closes the *recurrence* risk, not the requirement. Generating the string
> from one constant would still be better, and would make the guard redundant
> rather than necessary.
>
> **(b) The rights contact is still Caen's DPO** regardless of who runs the
> session — so a participant in a third institution's session is directed to the
> wrong controller to exercise their rights. Untouched, and on its own enough to
> keep this item BLOCKING.
`privacy.html` §1 declares Caen and Nagoya joint controllers under GDPR Art. 26
and 共同利用 under APPI Art. 27(5), with Caen's DPO as the sole rights contact.
The same framing appears in the join-screen string `lobby.privacy.p1` (`i18n.js`)
and in the hard-coded fallback in `index.html`. Under this DPA the facilitator's
institution is the controller. Participants would be told something false at the
moment of collection. The notice, the join screen, and the hard-coded
consent-version string (`PIS v2 · 2026-05`) must be made controller-specific and
the version string generated rather than literal.
*(Correction to v0.1: `compliance.html` carries **no** controller allocation —
verified, the only match for "controller" on that page is the phrase
"data-protection (DPO) review". The v0.1 citation of it here was wrong. Its
actual defects are L2.)*

**L2 — BLOCKING (new). `compliance.html` makes claims the code contradicts.**
This is the page that advertises itself as supporting "institutional governance,
data-protection (DPO) review and accreditation (HCERES / JACME)" — in practice
the first page a reviewing DPO reads. Verified defects:

| Claim on the page | Reality |
|---|---|
| "No third-party trackers" badge; "no third-party script origins" | Still inaccurate as to script ORIGINS, though narrower since 2026-08-21: reCAPTCHA no longer loads, but the application page still contacts `www.gstatic.com` and `identitytoolkit.googleapis.com`, and `verify.html` loads the Firebase SDK from `www.gstatic.com` |
| "abuse protection via Firebase App Check (reCAPTCHA)" presented as a live control | App Check enforcement is **off** in both places (`APP_CHECK_ENFORCE=false`; RTDB reverted to Monitor) |
| "exports and all reporting are aggregate and pseudonymous by default — no individual is named" | False for the nightly **identified** backup and for the facilitator's identified roster CSV |
| "a fully trilingual interface" | The workshop UI renders **in English only** — see L7 |
| "Residency: data is stored on Google Firebase" | Omits the Hugging Face leg and the US GitHub Actions leg. *(It also omitted `us-central1`; that leg closed when `hfPatient` moved to `europe-west1` — corrected 2026-08-19.)* |

**L3 — ✅ CLOSED 2026-07 (was BLOCKING).** All three language versions of the
notice, and the join screen, said live session data was purged "within 7 days",
while the implemented job purged 30 days after close and 90 days if abandoned.
Resolved by correcting the TEXT: 30/90 matches the debrief window, and tightening
the job to 7 days would have destroyed sessions still in use. Guarded since by
`tests/retention-notice-consistency.test.js`, which parses the enforced days out
of the job and the workflow and fails if any of the twelve published surfaces
drifts. Re-verified 2026-08-19.

**L4 — ✅ SUBSTANTIALLY CLOSED 2026-09-03 (verification pass); one limb moved
to G7. The language model and its providers are not in the notice.**

> **Re-checked against `privacy.html`, not relayed.** The claim below — "a search
> for 'language model', 'LLM', 'chat' or 'sub-processor' returns nothing; the
> recipients section lists only Google" — is **no longer true**. The notice now
> names **Hugging Face** (14 mentions), **Scaleway** (24) and **OVHcloud** (12),
> describes the chat and all three recipients with what each receives, and
> records that the Hugging Face routing step sits outside the EEA. **Roster
> e-mail is disclosed** too ("your name and university, and — if you sign in with
> Google — your email").
>
> ⚠️ **One limb survives and is NOT closed: the LLM usage log**
> (`metrics/hfPatient`) is still absent from the notice — zero mentions. That is
> already the subject of **G7**, which covers it more fully (undisclosed,
> unbounded, unreachable by an access request), so it is tracked there rather
> than duplicated here.
>
> *The original text is kept below as the record of what was wrong.*
A search of `privacy.html` for "language model", "LLM", "chat" or "sub-processor"
returns nothing; the recipients section lists only Google. Hugging Face is
disclosed **only** in an in-product banner. The notice must disclose: that a
language model processes what students type; that Hugging Face and its downstream
providers receive it; and that this leaves the EU for the United States and
onward. Two whole data categories are also absent from the notice: **roster
emails** (`rosters/`) and the **LLM usage log** (`metrics/hfPatient`).
*(A related documentation defect: `CLAUDE.md` claims "privacy notice updated (HF
disclosed as sub-processor)". That claim is true of the banner only, not of the
notice, and should be corrected in the same change.)*

**L5 — ✅ CLOSED 2026-09-03 (verification pass). The French and Japanese notices
state a different legal basis and a different retention period from the English
one.**

> **Re-checked against `privacy.html` in all three languages.** All three now
> state the same basis for the certificate registry — **GDPR Art. 6(1)(f)
> legitimate interests** (`intérêt légitime`, `正当な利益`) — and the same
> retention, **5 years** (`5 ans`, `最長5年`). The phrase "10 years" / "10 ans" /
> "10年" appears **nowhere** in the file. And the third consent control the French
> and Japanese texts described now **exists**: `consent-transcript` shipped with
> PIS v3, so `index.html` carries three checkboxes, not two, and the Japanese
> text refers to it correctly as "ロビーの3つ目の同意欄".
>
> *The original text is kept below as the record of what was wrong.* For the certificate
registry, English states verification is on by default under legitimate
interests with up to 5 years' retention; French and Japanese describe a third
optional consent checkbox, explicit consent, and up to **10 years**. **The user
interface has only two checkboxes** (`consent-workshop`, `consent-research`) —
the control the French and Japanese texts describe does not exist — and the code
writes a retention date just under 5 years, capped by a database rule at about
5 years (`157680000000` ms). French- and Japanese-speaking participants are
therefore reading an inaccurate description of both the basis and the period.
"English governs if there is a conflict" does not cure a GDPR Art. 12(1) or APPI
Art. 21 defect (clause 13.4).

**L6 — ✅ CLOSED 2026-09-04. Hard-coded fallback text in the page contradicts
the runtime strings, on exactly the claims that matter.**

> **All four rows are fixed.** Row 1 (`lobby.privacy.p3`) was corrected during
> the PIS v10 retention work and is held by
> `tests/retention-notice-consistency.test.js`. Rows 2–4 (`test.pre.intro`,
> `test.post.intro`, `survey.intro`) were corrected on 2026-09-04, shell v164:
> each fallback is now **byte-identical to its canonical English string**, copied
> from `i18n._T.en` at fix time rather than retyped, so the two copies cannot
> drift by a stray edit to one of them.
>
> *(The one surviving "pseudonymised" in `index.html` is in `consent-research`,
> where it is accurate: analysis and publication ARE in pseudonymised form. That
> string is deliberately left alone.)*
>
> **Guard: `tests/fallback-contradiction.test.js`**, and it is derived rather
> than hand-listed — it reads the canonical `i18n._T.en` table and fails if ANY
> `data-i18n` fallback claims an anonymity its canonical string does not, or
> drops a "linked to you" disclosure the canonical carries. A list of the three
> known-bad keys would have passed forever once they were fixed and caught
> nothing new. Mutation-verified: restoring the old wording fails 3 of its 4
> tests, and the fourth is an anti-vacuity check that the scan still finds >100
> fallbacks at all.
>
> ⚠️ **This closes the false STATEMENT, not the underlying exposure.** The tests
> and questionnaire remain readable by every session member — that is **G2**,
> which is still BLOCKING and is a different fix (narrowing the read gate).
> Saying nothing false is not the same as saying enough. The runtime
i18n values are correct in every case; the literal HTML that ships in
`index.html` — which is what a participant reads if the i18n layer fails to apply
— is not. Verified:

| Element | Hard-coded fallback says | Runtime string says |
|---|---|---|
| `lobby.privacy.p3` | contributions kept "**pseudonymised** for up to 5 years" | "kept **linked to you (identifiable)** for up to 5 years" |
| `test.pre.intro` | pre-test is "**anonymous within your university**" | "your answers are **linked to you** for the CaNaMED study" |
| `test.post.intro` | post-test is "**anonymous within your university**" | "your answers are **linked to you**…" |
| `survey.intro` | "a short, **anonymous** questionnaire" | "Your answers are **linked to you**…" |

The two test intros are pre-collection statements about a *different* dataset
than the questionnaire, and the tests are stored at `rooms/$roomId/tests/$cid`
keyed to a client id bound to `auth.uid` — not anonymous in any sense (and
peer-readable, G2). **Fix:** make every fallback identical in meaning to the
canonical string, and add a unit test asserting that no fallback makes a
data-protection claim the runtime string contradicts.

**L7 — BLOCKING (new). The consent and join UI renders in English only.**
`i18n.js`'s `t()` function begins `const useLang = "en";` with the comment that
"the ENTIRE workshop UI renders in English for everyone — consent included". The
FR/JA/ES/PT/DE/KO/ZH tables under `locales/` are dead for the application; only
the standalone `privacy.html` keeps reviewed FR/JA bodies, via its own separate
mechanism. So a Japanese student ticks an **English** consent box, then follows a
link to a Japanese notice that (per L5) states a different legal basis and a
different retention period, and describes a checkbox that does not exist. Under
GDPR Art. 12(1) and APPI Art. 21 the information must be intelligible **to the
person giving it**.

**L8 — BLOCKING (new). The consent architecture asks participants to attest to
reading something they were never shown.** Verified: `index.html` renders the
data-use notice as `<details class="privacy-note">` **with no `open`
attribute**, and `script.js` only ever *removes* `open` (on narrow viewports) —
it never adds it. The code comment claiming the notice "is marked `open` by
default" is stale. The notice is therefore **collapsed on every viewport,
desktop included**. The required checkbox reads "**I have read the data-use
notice above** and consent to taking part". **Fix:** either open the `<details>`
by default (solving the mobile scroll problem another way), or move the three
load-bearing sentences — who can read your text, that it goes to an AI provider
abroad, and how long it is kept — inline next to the checkbox, and reword the
label to what it actually attests.

**L9 — BLOCKING (new). APPI citations in the live notice are inaccurate.** The
Controller will be handed this notice, so the errors are listed here. Verified in
`privacy.html`:

1. §12 cites "**APPI 第26条の3**" for automated decision-making. **No such
   provision exists** in the amended Act, and APPI has no automated-decision rule
   at all. (Art. 26 is used correctly two sections later, for breach reporting.)
2. §1/§3 cite "Art. 27(5)" for joint use without the item number. Joint use is the
   **third** item; entrustment is the **first**. This DPA gets it right at V.1, so
   the notice and the DPA currently disagree.
3. §14 tells participants under **20** to contact the facilitator — a threshold
   left over from the pre-2022 age of majority, now **18**. See L10.
4. §9 lists **Art. 38** (which concerns fees for disclosure requests) among the
   *rights themselves*.
5. There is **no Art. 20(2) consent element** anywhere in the join flow, although
   §3 cites Art. 20(2) as a basis (clause 3.6(d), V.11).

Correct these in the same change as L1–L5, so a Japanese participant is not
reading a notice that cites a non-existent article.

**L10 — BLOCKING (new). The age position is self-contradictory and there is no
age gate.** `privacy.html` §14 says the platform is "intended for adult medical
students aged 18+" and, in the next sentence, tells anyone "under 16 (GDPR Art. 8)
or under 20 (Japanese university norms)" to contact their facilitator — i.e. it
actively contemplates minors joining. There is no age attestation in the join
flow. French first-year medical students are routinely 17, and the processing
involves explicit consent for special-category data. **[TO VERIFY with counsel:
France set the GDPR Art. 8 digital-consent age at 15, not the Art. 8 default of
16, so "under 16" is likely the wrong threshold for a French cohort.]** Reconcile
the statements, confirm the correct national threshold, and either add an age
attestation at join or rely on the clause 3.6(e) Controller warranty.

**L11 — HIGH. There is no ~~DPIA~~, no signed processor contract, and no
confidentiality undertakings on file.** ⚠️ *Amended 2026-09-02: this item also
said there was no record of processing activities. There now is —
`legal/record-of-processing.md`, Art. 30(2), which also carries the entry
Scaleway's own DPA Art. 5.3.3 requires.*

⚠️ *Amended again 2026-09-03: **`legal/dpia.md` now exists** — a full Art. 35
assessment, with the systematic description, the necessity and proportionality
analysis, a risk register scored for the DATA SUBJECT, the measures, a residual-
risk section and an Art. 36 determination slot. Every factual claim in it is
drawn from code, rules or workflows in this repository and cross-referenced.*

**THE ITEM STAYS HIGH, and specifically not because the DPIA is thin.** Two of
the four things it names are still missing — a **signed processor contract** and
**confidentiality undertakings** — and the DPIA itself is structurally
incomplete in two ways only the Controller can fix: **Art. 35(2)** requires the
DPO's advice, which has not been sought, and **Art. 35(9)** requires the views of
data subjects, which have not been sought either. §6 of the DPIA lists the four
questions the DPO actually needs to answer.

⚠️ **Read the DPIA before treating this item as nearly done.** It concludes that
**residual risk is not low today**, identifies the room-gate defect (**B1**) as
the largest single unmitigated risk and the one most worth fixing next, and
declines to recommend Art. 36 prior consultation only on the condition that B1
and L1/L2/L7/L10 are closed first. It also records what this pack had not stated
plainly before: that a participant now faces **two controllers** — the
facilitator's institution for teaching and the operator for the research export
(clause 2.6) — and is not told so.

The operator policy still carries `[to be added]` placeholders for the DPO and the responsible
investigators, while the live notice names "the DPO" as the single rights contact. The operator
policy still carries `[to be added]` placeholders for the DPO and the responsible
investigators, while the live notice names "the DPO" as the single rights contact.

**L12 — HIGH (new). Runtime strings hard-code "the CaNaMED study".**
`i18n.js` `test.pre.intro`, `test.post.intro` and `survey.intro` (mirrored in
`locales/fr.js` and `locales/ja.js`, plus the `index.html` fallbacks) tell
students their answers "are linked to you **for the CaNaMED study**". Under this
DPA the controller is the facilitator's institution, which is not party to that
study. A facilitator who worked only through L1 would still ship a product telling
students their data goes to a research project that does not exist for them.
**Fix:** add these strings to the L1 change set and make the study/controller name
a configurable token rather than literal text.

**L13 — HIGH (new). The published rights mailbox and response promises are the
Processor's, not the Controller's — and one of them cannot be met.**
`privacy.html` §9 (and the FR/JA equivalents) direct participants to
`canamed-ethics@unicaen.fr` with "acknowledged within 5 working days; response
within 30 days", while clause 7.2 says the Processor does not respond
substantively. Separately, §18 promises certificate-registry removal "**within 5
working days**" in all three languages, but `credentials/$certId` permits writes
only when `!data.exists()` — **no client can delete it** — so removal is a manual
Admin-SDK operation. Clause 7.5 sets the certificate SLA at ≤ 5 working days for
that reason; the mailbox and every published response time must be changed to the
Controller's before any session runs.

## Functional gaps in deletion and rights

**G1 — ✅ CLOSED 2026-08-19 (was BLOCKING). The research export now honours
research consent.** This item required BOTH artefacts filtered and a test proving
a non-consenting participant appears in neither; both conditions are met.
`scripts/pseudonymise-export.js` filters sessions to `consentedCodes` via
`sessionHasConsent`, and builds the linkage table inside that same loop, so a
decliner is erased from the pseudonymised file AND the linkage table;
`tests/admin-tools-research-consent.test.js` asserts an explicit decline is
absent, and the facilitator CSV is gated by the same helper. One thing this does
NOT cover, stated so it is not read as broader than it is:
`scripts/backup-sessions.js` remains deliberately ungated — disaster recovery on
a different lawful basis. The original finding follows.

> ⚠️ **"Erased from the pseudonymised file" overstates it — found 2026-10-08 by
> running the job, and NOT corrected in code.** What is removed for a
> participant who declined is their pool row, their linkage entry, and the
> nodes *keyed* by an identifier the session records as theirs — their poll
> answer, test and questionnaire records, presence and membership, and their
> ballot (Annex II §1 says exactly which identifiers). What they **wrote into
> a room's shared lists is still exported**: those lists are keyed by a
> generated id, not by the author, so an answer, a reply, a hypothesis or a
> deleted answer written by a decliner comes out with `REDACTED-NAME` in place
> of the name, their bucketed university, their per-tab `clientId`, and the
> text as written. Run on the real job: a decliner's answer was in the file,
> text intact. (Until transform version 2 their **real name** was in the file
> too, inside the event recording that answer — R10.) The transform's own
> comment has always described this design ("redacts it to REDACTED-NAME
> everywhere it appears"); it is this item's sentence above, and the export's
> note ("contains only participants who gave research consent"), that said
> more than the code does. The note is corrected. Each entry carries the
> author's `clientId`, so removing a decliner's entries is a small change —
> but whether a contribution made in a shared room discussion is the
> decliner's to withhold from the research copy, and what an answer that
> *replies* to theirs then means, is a question about the study and not about
> the code. One further gap of the same kind, **closed in transform version
> 2 before it shipped**: a decliner's ballot was removed only through the
> `stableIdMapping` table, which the client writes on a best-effort basis;
> run without that row, the ballot stayed in the file under the decliner's
> `stableId`. It is now removed through the stableId in their own row as
> well (run); what is left is a ballot under a stableId that neither their
> row nor the table records. **[CONTROLLER / DPO TO
> DECIDE: whether "you may decline research use" must mean that nothing the
> participant wrote reaches the research copy. Until decided, this item is
> not closed in the sense its heading gives.]**
>
> **Transform version 3 — corrected in code; NOT yet in any stored file.**
> The export became an *inclusion* filter (`scripts/lib/research-inclusion.js`):
> a record that names a person is kept only when it can be shown to belong to
> an *included* participant — one whose pool row records research consent, is
> bound to an account by a `clientMapping` row, and has not withdrawn. Run on
> a session written the way the application writes it (eight identities, each
> writing an answer, an edit, a deleted answer, two hypotheses, a reply, a poll
> answer, a ballot, a pre- and post-test, a questionnaire, a role choice,
> presence, an event, a reveal and a triage choice): on version 2, everything a
> decliner, a withdrawn participant or a signed-in decliner wrote into the shared
> lists was in the file, under `REDACTED-NAME` with their `clientId`; so was every
> row and record of an identity with **no** participant-list entry (poll, tests,
> questionnaire, presence, ballot, answers, events), and one invented row that
> recorded consent made a session exportable by itself. On version 3 none of
> their text or identifiers is in the file and the consenting participants'
> work is (run, `tests/pseudonymise-consent-scope.test.js`, and the real job,
> `tests/pseudonymise-export-run.test.js`) — also for a multi-section session
> in the shape the job reads it, where the database returns the
> integer-keyed section slots as arrays (run; the first version of this
> correction judged nothing inside an array, and was caught in review before
> it shipped). What version 3 removes, from the
> first file that carries `transformVersion: 3`:
> - for a participant who declined, withdrew, or whose consenting row is bound
>   to no account: every row keyed by their `clientId` (pool, poll, tests,
>   questionnaire, presence, role choice, role assignment); their ballots; every
>   answer, edit, deleted answer, hypothesis and reply whose `cid` is theirs;
>   a role assignment they made; and every event, reveal, triage choice or call
>   for help in their name — except as stated in the exception below;
> - the same for an identity with no pool row at all;
> - an included participant's event, reveal or triage choice when her display
>   name is also held by somebody who is not included and whose pool row is
>   bound to an account (the record names its author by display name only, so
>   it cannot be shown to be hers); a row bound to no account does not count,
>   because anyone holding the session code can write one;
> - a facilitator's event, reveal or reply in a room (it cannot be told from
>   one written in their name by somebody else); the facilitator's own records
>   (`created`, `closed`, `audit`, manual scores, configuration) stay, name
>   redacted;
> - a room's team name (free text, no author recorded).
>
> **Exception:** the name-only records (events, reveals, triage choices, calls
> for help) of a participant who is not included and is bound to no account
> are kept as an included namesake's, if one exists — the price of not letting
> an unbound row, which anyone holding the session code can write, remove an
> included participant's records. Run: a declining row with no `clientMapping`
> row, named like an included participant, wrote an event in that name; the
> event is in the output, under her pseudonym. Whether to pay this price or
> the other one is (a) below.
>
> What it does **not** do: it does not detect a record written under somebody
> else's name or `clientId` (the rules bind neither to the writer); a reply an
> included participant wrote to a removed entry stays; and it changes no file
> already written — every file without `transformVersion: 3` holds what a
> decliner wrote (R10, item 1). The job's log now counts each kind of removal.
> [OPERATOR — DATE OF THE FIRST FILE CARRYING `transformVersion: 3`: ____ ]
>
> **[CONTROLLER TO DECIDE: (a) whether failing closed on a shared display name
> is right — an included participant loses her events, reveals and triage
> choices (and her reveals drop out of the room's revealed set) to a namesake
> who declined and whose row is bound to an account; and it is a lever, not
> only a coincidence: **any signed-in visitor holding the session code who
> binds a pool row of their own under her display name removes her name-only
> records from the export.** Within that rule there are two prices, and which
> to pay is the controller's choice: **counting unbound rows** as namesakes
> lets any visitor holding the session code remove an included participant's
> name-only records for free, by writing one unbound row under her name;
> **not counting them** (version 3 as it stands) keeps an unbound decliner's
> name-only records in the export under an included namesake's pseudonym (the
> exception above). The alternative to the whole rule keeps the record and
> strips the name, which keeps a decliner's action in the file; (b) whether a
> participant whose consenting row is bound to no account (a failed claim) is
> rightly left out; (c) whether an included participant's reply to a removed
> entry stays; (d) whether the facilitator's own records belong in the research
> copy at all — the facilitator ticks no research consent.]** For a file that
> carries `transformVersion: 3`, the "overstates it" correction above no longer
> applies, except as stated in "what it does not do". The item stays open until
> those decisions are taken and R10 item 1 is settled.
**G1 — (historical) The research export ignores research consent entirely.**
Verified: `scripts/pseudonymise-export.js` selects sessions with
`codes.filter(c => sessions[c] && sessions[c].closed)` — **the only filter is
`closed`**. The per-participant research-consent flag (`pool/$cid/consent`) is
never read. Consequently **every participant of every closed session** is written
into the research export, and into the **real-name → pseudonym linkage table**,
including participants who ticked the workshop box and deliberately left the
research box unticked. That directly contradicts what `privacy.html` §2(3) and the
`lobby.consent-research` string promise them.

This is not a paperwork gap. It is live processing on the operator's own daily
schedule (03:47 UTC) without the basis the participant was told applied, and it
should be remediated on its own timetable, ahead of the DPA's.
**Fix:** filter **both** artefacts on the research-consent flag, dropping
non-consenting participants' rows entirely (not merely pseudonymising them); add
a unit test asserting a non-consenting participant appears in neither file; keep
this item open until that test is green.

**G2 — BLOCKING (new). Knowledge-test results and wrap-up questionnaire answers
are readable by every other participant.** Verified: `sessions/$sessionId` grants
`.read` on the **whole subtree** to any member; `rooms/$roomId/tests/$cid` and
`rooms/$roomId/survey/$cid` have **no read rule of their own**, so they inherit
it. **Nothing inside the subtree is narrowed** — the AI chat, once the sole
exception, was MOVED OUT to `roomChat/` on 2026-07-24 precisely because a deeper
rule could not narrow it. A classmate with developer
tools can therefore read another student's pre/post-test score and their
**2,000-character written reflection** on the session and the facilitator.
Until 2026-09-04 the product also *told* them the test was "anonymous within
your university" and the questionnaire "anonymous"; that statement is now
corrected (L6, closed), **which removes the false claim and leaves the exposure
exactly as it was**. Do not read L6's closure as progress on this item.
**Fix:** narrow the read gate on `tests`
and `survey` to the writer plus the facilitator before any session runs under this
DPA. *(This is listed as a functional gap, not a residual risk: whole-session
visibility is a deliberate design choice for collaborative room work — see R1 —
but a false statement made at the moment of collection is not a risk to accept.)*

**G3 — BLOCKING (WIDENED 2026-09-03 by verification pass: THIRTEEN children, not
nine). Session metadata is readable across tenants.**

> ⚠️ **Re-counted from the rules: 13 children of `sessions/$sessionId` now carry
> a bare `".read": "auth != null"`.** The four added since this item was written
> are `sections`, `sectionBodies` and `modules` (the section-model work) and
> `controller` (added 2026-09-03 for L1 — by me, in the change that fixed a
> different transparency defect).
>
> ⚠️ **The prescribed fix does not work, and the sort was done: 2026-09-04.**
> This item asks for the reads to be gated on membership. **They cannot be** —
> ten of the thirteen are read BEFORE the participant is a member, so gating
> them would break entering a session outright. Traced in `script.js`:
>
> | node | read by | when |
> |---|---|---|
> | `created`, `closed`, `controller` | `sessionStatus()` | on code entry — before the lobby renders |
> | `scenarioId`, `scenarioCustomJson`, `scenarioRef`, `modules`, `sections`, `sectionBodies` | `loadSessionScenario()` | in `enterUnlockedSession()`, **before `initLobby()`** |
> | `adminPasswordHash` | `legacyVerify()` | during admin login, also pre-membership |
> | `workshopLabel`, `creatorUid`, `summary` | no direct read site | reached via subtree reads |
>
> At each of those moments the reader has no `clientMapping`, no `roomOf` and no
> `members` entry. So the sort yields **at most three** candidates, none with a
> direct read to verify against — a marginal gain for a real risk of breaking
> every join. **Do not ship a membership gate here.**
>
> **What the item is really about, restated.** The parent
> `sessions/$sessionId` DOES require membership
> (`auth != null && data.child('members').hasChild(auth.uid)`). These thirteen
> children each carry a bare `".read": "auth != null"`, which **widens** that —
> RTDB reads cascade downward, so a deeper rule can only add. The effective
> access control on a session's metadata and its **entire authored scenario** is
> therefore **knowledge of the session code**, not membership.
>
> **That capability is ~29.7 bits.** `generateSessionCode()` (lib.js) draws 6
> characters from a 31-symbol unambiguous alphabet
> (`abcdefghjkmnpqrstuvwxyz23456789`) using `crypto.getRandomValues` with
> rejection sampling — properly uniform, so 31⁶ = **887,503,681** possibilities.
> Sound generation; the question is whether ~2³⁰ is the right strength for a
> value that is read aloud in class, and that alone unlocks a scenario body of up
> to 262,144 characters belonging to another institution.
>
> **This is a design decision, not a rules edit, and it is OPEN.** The two real
> options: **(a)** accept code-as-capability and say so plainly in the notice and
> in this DPA — the honest framing of the status quo; or **(b)** stop exposing
> the scenario pre-join, by deferring `loadSessionScenario()` until after the
> join commits, which is a client change with UX consequences (the lobby
> currently renders scenario-derived content) and would then let six of the
> thirteen be gated properly. Option (b) is the only one that reduces exposure.
>
> ⚠️ One of the four nodes added since this item was written is `controller`,
> added on 2026-09-04 for L1 — and it belongs in the pre-membership set on
> purpose: the join screen must name the controller *before* a participant
> joins, so a membership test there would make the Art. 13(1)(a) disclosure
> unreadable at exactly the moment it is required.

Nine child
paths of `sessions/$sessionId` carry a bare `".read": "auth != null"` with **no
membership test**: `adminPasswordHash`, `creatorUid`, `created` (containing the
facilitator's display name), `workshopLabel`, `scenarioId`, **`scenarioCustomJson`
(up to 262,144 characters of authored scenario)**, `scenarioRef`, `closed`,
`summary`. Session codes are ~30 bits and explicitly not secret. Under the
facilitator-as-controller model, any anonymous participant in Facilitator A's
session can read Facilitator B's name, workshop label and **entire authored
scenario** for any code they know or enumerate. v0.1 disclosed only the
`adminPasswordHash` marker. **Fix:** gate these on
`members.hasChild(auth.uid)`, with whatever narrow pre-join exception the join
chain actually requires (the admin-hash marker is separately justified — see R2
note in v0.1 and the repository's security notes).

**G4 — BLOCKING (new). Japan-resident participants are exposed to the
language-model character with no APPI Art. 28 basis.** Every Module A chat turn
from a Japan-resident participant is a provision of 個人データ to a third party in
a foreign country. **The route is now shorter but not shorter enough:**
`hfPatient` runs in `europe-west1` (corrected 2026-08-19 — it ran in
`us-central1`), so the Google leg is EU-internal and the EU **is** a
PPC-designated equivalent jurisdiction. The Hugging Face router used to forward
to a provider that changed per call; since 2026-08-21 it is pinned.
**What keeps G4 BLOCKING has therefore changed.** The destination country can now
be named, so 基準適合体制 CAN be concluded and the Art. 28(2) prescribed
information CAN be given. Neither has been done: no arrangement exists with the
pinned provider, Hugging Face's own location remains `[TO VERIFY]`, and the join
flow still has **no foreign-transfer consent element** at all — which alone
defeats Art. 28(1) prior consent regardless of naming. The chat is **on by default**,
so this affects every session with a Japan-resident participant. It also defeats
外的環境の把握 and the Art. 32(1) publication duty (Annex V.3-bis).
**Fix — either:** (a) pin the Hugging Face account to a single named provider and
region and document an Art. 28 route; **or** (b) implement a separate,
pre-collection foreign-transfer consent carrying the Art. 28(2) prescribed
information in the join flow. Until one is done, Japan-resident participants must
not be exposed to the language-model character — which, given clause 6.5's
deployment-global switch, means the feature is off for everyone until G10 is also
closed.

**G5 — ~~HIGH~~ CLOSED 2026-08-21. Participant email addresses are now deleted
with their session.** The finding was accurate when written: the roster path sits
outside `sessions/`, so the cleanup job never saw it, the backup never captured
it and the pseudonymiser never touched it — retention was effectively indefinite,
and no script in `scripts/` referenced `rosters` at all. It is now purged
alongside the session at 30/90 days, in the same atomic multi-path delete as the
session subtree, `adminSecrets`, `roomChat` and `certIds`.
It rides the SESSION clock rather than the certificate clock deliberately:
verification hashes the name the VERIFIER types, so nothing in verification
reads the roster, and keeping names for five years would serve no purpose.
**Two residual items, both for the Controller:** the facilitator can still export
the roster as an identifiable CSV, which leaves the platform's control entirely;
and rosters ORPHANED BEFORE 2026-08-21 are unreachable by the job — their
sessions are already gone, so no enumeration can find them, and clearing them is
a one-off operator task. [CONTROLLER — CONFIRM THE BACKFILL WAS RUN: ____ ]

**G6 — ~~HIGH~~ MECHANISM BUILT 2026-08-21, NOT YET ARMED. Certificate records
are now deletable, but nothing has been deleted yet.** The finding was accurate:
each record carried a `retentionUntil` value and the notice promised up to 5
years, but no job read or acted on that field.
`scripts/cleanup-expired-credentials.js` now does, deleting records whose date
has passed and applying a five-year fallback — itself capped, so an operator
cannot widen it past the ceiling the rules and the notice both state.
**Its scheduled run is DRY-RUN.** The population has never been pruned, so the
first live run would be the largest deletion this project has performed, against
records whose purpose is to still be there when someone checks a certificate.
Undated records are never deleted, only reported — the rules do not require
`retentionUntil`, and treating an undated record as infinitely old would destroy
exactly the records least understood.
Unchanged: the records are readable by anyone holding the exact certificate
identifier, with no authentication, and no client can delete one (the rule
permits writes only when `!data.exists()`), so erasure on request is an operator
action. **This item closes when the job is armed, not now.**
[CONTROLLER — DATE THE JOB WAS ARMED: ____ ]

**G7 — HIGH. The language-model usage log is undisclosed, unbounded and
unreachable.** `metrics/hfPatient/events` records the auth UID, timestamp,
language, message and reply sizes, latency, HTTP status, the inference provider
and the **session code** for every turn, plus per-user hourly and daily counters.
The path has **no database rule**, which means (a) it is already unreadable and
unwritable from any client — the absence of a rule is a denial, not a hole — but
also (b) it **cannot be surfaced through any in-product access request**, so an
Art. 15 response that omits it is incomplete. It is not mentioned in the notice
and no job deletes it. **Fix:** add a TTL; add it to the Art. 15 runbook
(clause 7.6); classify it under clause 2.4; and — as documentation, not as a
control change — consider adding an explicit `.read: false` so the invisibility
is deliberate rather than incidental.

> ⚠️ **"No job deletes it" has been stale since 2026-08-12, and the gap it
> describes has since reappeared somewhere else** (checked against the code
> 2026-10-07). `scripts/cleanup-stale-sessions.js` prunes `metrics/hfPatient`
> at 30 days (`scripts/lib/metrics-retention.js`), and the function that wrote
> it has not run since the billing account closed on 2026-08-27 — so this
> particular log is bounded and no longer growing.
> Its successor is not. The self-hosted proxy keeps its counters at
> `rateLimits/uid/<uid>/<bucket>` and `rateLimits/session/<code>/<bucket>`, and
> **nothing swept them**: the store's source said
> `cleanup-stale-sessions.js` did, and no script referenced `rateLimits` at all.
> Each hour and each day in which a participant used the chat stayed on record
> under their UID from 2026-08-31 onward.
> `scripts/lib/rate-limit-retention.js` now sweeps a bucket once it is past the
> TTL the proxy itself asks for (two windows: 2 hours, 2 days). It runs as part
> of the G13 job, nightly since PIS v12.
> The counters are in the notice since PIS v12 (sections 4 and 8). The Art. 15
> limb is untouched — neither tree can be surfaced through an in-product
> request — and the older usage log is still not in the notice.

**G8 — MEDIUM. Account profiles, admin secrets, recovery records, authored
scenarios, abuse reports and moderation records** have no automated deletion.
*(Narrowed 2026-10-07 for anonymous accounts, and only for `users/<uid>`,
which the G13 job removes along with the account. That job deliberately leaves
`scenarios/<uid>` and moderation reports in place — see G13 for why — except that an operator-dispatched orphan sweep removes `scenarios/<uid>` for a uid that has no account at all. This
paragraph went on to say that for a signed-in account nothing had changed, and
that the client's own `accountDelete()` "removes `users/<uid>` but not
`scenarios/<uid>`, which is then unreadable by anyone and kept for ever". That
was true when written and is the defect the note below records as fixed the
same day.)*

> ⚠️ **Narrowed 2026-10-07 for recovery records — and "admin secrets" had been
> wrong here since 2026-07-23** (both checked by running the purge, not by
> reading it). Admin secrets (`adminSecrets/…`: the facilitator's password hash
> and the proof writes — and, since the change described at item (4) below,
> the record that opens a password reset, which holds the recovery code under
> the resetting user's identifier for the moment the reset takes and is then
> removed by the client; one whose removal failed stays there, unreadable by
> any client, until its session is purged) have been deleted with their
> session since the purge first covered both session trees. Recovery records
> had not. Creating a
> session writes one to `recovery/sessions/<code>` — or
> `recovery/orgs/<slug>/sessions/<id>` — holding a random twelve-character
> secret that is shown to the facilitator once and that the rules compare
> against when a forgotten admin password is reset. No script referenced that
> tree, so every record written from 2026-05-25, when the feature shipped,
> outlived its session with no retention period.
>
> The record names no participant. It is still a retained record that a session
> with that code existed, and it was not inert — both effects below were
> measured against the real rules on the emulator before anything was changed
> (`tests-e2e/emulator/recovery-purge.spec.js`):
> - **The session code could not be used again.** The node is write-once, so a
>   later session drawing the same code is refused its own recovery write. The
>   client reports "Could not create the session — check your connection and
>   try again", and leaves a session with a creator and no password behind, to
>   be purged at 90 days. The chance per creation is small — a code is six
>   characters from a 31-letter alphabet, about 887 million — and it grew with
>   every record left.
> - **The old secret still opened the password reset at that code**, for
>   whoever had kept it, on whatever was created there next.
>
> **Now:** the recovery record is deleted in the same atomic update as its
> session, in both session trees. `tests/purge-tree-coverage.test.js` derives
> the list of per-session trees from `database.rules.json`, runs the purge, and
> fails if one is declared there and not deleted — the check whose absence let
> this through, and let `adminSecrets`, the chat, the certificate map, the
> roster and the withdrawal records each through before it. It found no other
> omission. Two session-keyed nodes are deliberately NOT on the session clock
> and are recorded there with the reason: the proxy's per-session counters
> (`rateLimits/session/<code>`, on their own two-hour / two-day clock — see the
> note at G7) and a signed-in participant's own history
> (`users/<uid>/history/<code>`, which follows the account).
>
> **Residual, for the Controller — the records left behind before that fix.**
> The nightly job cannot find them: it walks sessions, and theirs are gone.
> `scripts/sweep-orphaned-recovery.js` removes every recovery record that has
> no session. It runs only when dispatched
> (`.github/workflows/sweep-orphaned-recovery.yml`), is a dry run unless
> `confirm` is ticked, and reads keys only: no recovery code and no session
> content reaches the runner. What does is session codes — the identifier the
> nightly purge already lists, here including the codes of sessions that are
> gone. It prints counts only. **It has been run once, as a dry run**
> (2026-10-07, workflow run 37665330573): 6 sessions, 40 recovery records, 6
> of them belonging to a session and **34 to none**. Nothing was deleted. Until
> the confirmed run, those 34 records remain.
> [CONTROLLER — DATE OF THE LIVE RUN AND THE COUNT IT REPORTED: ____ ]
>
> **Found in the same pass, and closed in the rules by two changes (PR #447)
> [OPERATOR — DATE THOSE RULES WERE DEPLOYED: ____ ]:** the
> reset rule did not require the session to HAVE a password. So a recovery
> code — a stale one, or one written for a session that had no password and no
> code yet, which any signed-in visitor could do while the session-creation
> gate was not enforced — opened the reset on a session that was never
> finished, or on one restored from the nightly archive, which is stored
> without its password and without its recovery code; and the hash written
> through that reset was the session's first. Measured against the rules in
> both session trees before anything was changed
> (`tests-e2e/emulator/reset-needs-a-password.spec.js`).
> **Now:** a reset is refused unless the session has a password, and a
> recovery code can be written only by the session's creator, or where no
> creator is on record yet. The second rule is not a refinement of the first:
> with the first alone, a stranger could still write a code beside a session
> with no password, wait for its creator to set one, and reset it then — also
> measured. Annex II §3 states what is enforced, state by state.
>
> **What this does not change, for the Controller.** (1) A session restored
> from the archive comes back with no password and no recovery record. Only
> its creator — the same sign-in account, or the same browser — can give it a
> password again; a facilitator who is not that account needs the operator.
> (2) The recovery code that facilitator wrote down works after a restore only
> if its record is still in the database. The archive does not contain it, and
> since 2026-10-07 the purge deletes it with the session. (An earlier version
> of this note said it "does not work after a restore in any case"; that is
> true only once the record has been deleted.) (3) A session with no creator
> on record can still be given its first password by any signed-in user.
> (4) **Closed in the code by a further change (PR #451), with a residual**
> [OPERATOR — DATE ON WHICH BOTH ITS RULES AND ITS CLIENT WERE LIVE: ____ ]:
> while a reset was in progress the recovery code could be read by the
> participants of that session, and kept. It predates the two changes above
> and was not closed by them. The code is now written where no client can
> read; a code obtained before that date stays valid while its session is
> open — Annex II §3, first limit, which also says what happens to a code a
> failed reset left behind in a session or in a backup.

> ⚠️ **Narrowed again 2026-10-07, for a SIGNED-IN account that deletes ITSELF —
> the item stays open.** Until then the client's own `accountDelete()` removed
> `users/<uid>` and the sign-in account and nothing else. `scenarios/<uid>` is readable and
> writable by that uid only, so it became unreadable by anyone and was kept for
> ever; every published copy under `sharedScenarios/` stayed on offer under the
> author's display name with no owner left to withdraw it. The confirmation
> promised "permanently removes your profile and history".
>
> **What it removes now** — in one multi-path update, which the rules accept or
> refuse whole, and only then the sign-in account: `users/<uid>`,
> `scenarios/<uid>`, and every `sharedScenarios/` entry under the key prefix
> `<uid>_` whose `ownerUid` is that user. The handler is `deleteMyAccount()` in
> the lazily loaded `data-rights.js`; `accountDelete()` — in `account-ui.js`,
> with the rest of the account dialog — is only the shim that loads it on the
> click.
>
> **Withdrawing the published copies is not a new choice made here.** Both
> existing per-scenario delete paths already remove the shared copy together
> with the private one, and the facilitator notice says scenarios are "kept
> until the author deletes them". The effect on OTHER facilitators is therefore
> the one a single-scenario delete already has, and it is not nil: a session
> normally pins its own copy of the scenario at creation
> (`scenarioCustomJson`) and is untouched — **but** where that snapshot could
> not be taken (the read timed out, or the body exceeded the size limit) the
> session holds a live reference instead, and once the scenario is withdrawn
> its participants are served the default case. That exposure predates this
> change. What is new is that one click now withdraws every scenario the
> author published, rather than one.
>
> **What it CANNOT remove** — the rules forbid it to every client, so each of
> these is out of the user's own reach:
> - **Reports the account filed** — `reports/scenarios/<shareId>/<uid>`: the
>   reporter's uid, a timestamp and up to 500 characters of free text. The node
>   is write-once and unreadable so that a report cannot be retracted by its
>   author, and that same rule means no client can delete one. Nothing else
>   deletes them either: the G13 job leaves them deliberately, and whether a
>   report should outlive its reporter's account is the open
>   **[CONTROLLER TO DECIDE]** recorded there. Until that is answered they are
>   kept indefinitely, and an operator with the Admin SDK removes one on request.
> - **Reports filed AGAINST the account's scenarios, and any takedown
>   tombstone** — `reports/scenarios/<uid>_<scenarioId>/*` and
>   `moderation/removed/<uid>_<scenarioId>`. The deleted account's uid survives
>   in the key. No job.
> - **The per-account rate-limit counters** — `rateLimits/uid/<uid>/<bucket>`,
>   increment-only for a client. These do have a sweep —
>   `scripts/lib/rate-limit-retention.js` drops a bucket once it is past its
>   TTL (2 hours / 2 days) — and it runs as the first phase of the G13 job,
>   which is **scheduled nightly since PIS v12** (see the note at G7). They
>   therefore expire within about three days whatever happens to the account.
>   (Until that job was scheduled this entry read "not scheduled … today they
>   stay", which was true of #426 as merged and stopped being true with v12.)
>
> **What it does NOT remove, by design** — everything inside a session or keyed
> by one: the pool entry (with the name typed at join), answers, votes, chat
> turns, the roster row (name **and email**, written only for signed-in
> participants who consented to research — i.e. for account holders), the
> certificate, the withdrawal record. "By design" and not "cannot", because
> the rules differ per node: while a session is still open its owner could
> delete their own roster row and pool entry, whereas the certificate records,
> the chat author rows and the uid mappings are write-once for everyone. None
> of it is touched: these are the session's records and follow its retention
> and the operator-run erasure path (G12). The withdrawal record in particular
> must never be removed by an account deletion — that would un-withdraw
> consent. The confirmation now lists these, and no longer claims they are "no
> longer linked to your identity", which was never true.
>
> **What it would MISS:**
> - **A shared entry published under a key that is not `<uid>_…`.** The rules do
>   not constrain the key. The shipped client never writes any other form, so
>   this takes a hand-made write — but the deletion selects by key range and
>   would not find it.
> - The key range is also **read whole**, entries a stranger has parked under
>   the prefix included (the rules allow that, and only their owner can delete
>   them). They are filtered out by `ownerUid`, so they cannot block the
>   deletion or be deleted by it, but each can be up to 262,144 characters, so
>   they can make it slow.
>
> **Three limits on the claim.** (1) The data goes first, deliberately, because
> the reverse order is what orphans it. If the sign-in deletion then fails —
> Firebase refuses it without a recent sign-in — the user is told what is
> already gone and has to sign in and repeat it. (2) Nothing here is
> *automated*: an account nobody deletes keeps everything in this item
> indefinitely, which is why the severity is unchanged. (3) **The route needs
> a working sign-in, and — until the deploy carrying the fix below is live —
> a working session code as well.** See the next note for the second half.
>
> ✅ **The account dialog no longer needs a session — fixed 2026-10-07.** This
> item used to say the dialog "can only be opened from inside a session", and
> that was accurate: its one opener was the chip in the page header, which
> the front page hides until a session code has been entered. A signed-in
> user with no working code could not reach "Delete account" at all — nor
> the retry in (1) — and had only the contact in the notice. The front
> page's "Signed in as …" row now carries an **Account** link that opens the
> same dialog, so deletion, the retry and the profile are reachable with no
> code. What still bounds it: the row is shown to a signed-in account only
> (never to an anonymous visitor), so someone who can no longer sign in is
> back to the contact; and the statement is false in production until that
> change is deployed. `Verify:` `tests-e2e/account-dialog.spec.js` ("…opens the
> dialog from the front page, without a session code", on desktop and the
> three mobile viewports — it asserts the page is still locked and the header
> chip is not displayed, so it cannot pass from inside a session) and
> `tests-e2e/emulator/account-delete.spec.js`, which now reaches "Delete
> account" by clicking that link with a real account and no session.
>
> ⚠️ **This route was unreachable from 2026-07-31 until the same change.** The
> account dialog — which hosts "Delete account" and the per-session withdrawal
> button G12 relies on for signed-in participants — threw on opening: a
> variable it reads lost its declaration in #264, and no test executed the
> dialog. Fixed with it. Any statement that a signed-in participant "can delete
> their account" or "can withdraw from their account history" was false in
> production between those dates, and becomes true only once the deploy
> carrying this fix is live.
>
> `Verify:` `node --test tests/account-delete.test.js` (executes the real
> handler: the paths removed, data before account, nothing removed on a
> refusal, the dialog opens) and `tests-e2e/emulator/account-delete.spec.js`
> (the real button against the real rules; it shows the engine refusing a
> mixed update WHOLE, which is what "nothing was removed" depends on — and it
> asserts the reports are still there, so the residue above is a tested fact
> rather than a remark).

**G9 — ✅ CLOSED 2026-09-04. The entire `orgs/` tree is outside every
safeguard.**

> ⚠️ **The headline claim is no longer true.** "No script references `orgs` at
> all" was correct when written; **eight files do now** — `backup-sessions`,
> `cleanup-stale-sessions`, `pseudonymise-export`, `erase-participant`,
> `restore-sessions`, `serve-platform`, and the shared `lib/session-trees` and
> `lib/suppression`. Retention, backup, pseudonymisation, erasure and restore all
> walk both trees through `readSessionLocations()`. That half was closed by the
> Phase-4e gap-2 work and extended since.
>
> ✅ **The rule-parity half is now closed too.** `poll`, `answerReplies` and
> `observers` were mirrored into the org tree on 2026-09-04. They were **cloned,
> not retyped** — each is a pure re-prefix of its session original
> (`root.child('sessions').child($sessionId)` →
> `root.child('orgs').child($orgSlug).child('sessions').child($sessionId)`), and
> a test asserts exactly that, so an edit to one copy alone now fails.
>
> **Proven functionally, not just structurally.** The emulator case
> ("poll, answerReplies and observers work in the org tree (G9 parity)") was run
> against the rules WITHOUT the change and **fails**, and against the rules WITH
> it and passes. That inversion is the evidence — and it is the reason the case
> leads with ALLOW legs rather than denials: the defect was that nothing could be
> written at all, so a denial-only test would have passed equally well before and
> after.
>
> **Guard: `tests/rule-tree-parity.test.js`.** This gap was found by hand three
> times (2026-05-30, 2026-08-05, 2026-09-03) and each pass found a DIFFERENT set
> of nodes, because nothing linked the two trees between audits. The test now
> asserts the key sets are identical at both levels, and that no org rule still
> addresses `root.child('sessions')` — a mis-copied prefix would fail **open**,
> which is worse than the missing rule it replaced. A deliberate asymmetry must
> be declared in its `ASYMMETRIC` map with a reason.
>
> ⚠️ ~~**One thing the mirror faithfully reproduces: `answerReplies` has NO
> ownership gate** in either tree (`auth != null && !closed`). The emulator case
> asserts that a peer CAN write one~~ **Corrected in part on 2026-10-14, in the
> rules; in force from the date they are deployed.** The node had no gate of any
> kind: the "peer" in that test had not joined the session. A reply can now be
> written only by a participant of that room or by the session's facilitator, in
> both trees, and the test asserts that an outsider is refused. **What it still
> lacks is ownership:** once in the room, a participant can rewrite or delete
> another participant's reply; the test now records that. Hardening it belongs
> to the `$other`-sentinel item and must happen in **both** trees at once.

It mirrors
the same participant, answer, chat and questionnaire model. *(Original finding:
no script referenced `orgs` at all — the only database paths any retention
script touched were under `sessions`.)* Both halves are now fixed: retention, backup,
pseudonymisation and erasure walk the org tree, and the three missing rules (the
qualitative poll, answer replies, observers) were mirrored on 2026-09-04.
**Clause 3.8's prohibition nevertheless remains in force**, on the narrower
ground recorded there — no org session has ever been exercised against the real
rules, and no shipped client can currently emit an `orgs/…` path at all — and
should be lifted by amendment rather than by treating this item's closure as
self-executing.

**G10 — BLOCKING (new). There is no per-session configuration, so no Controller's
instruction can be executed in isolation.** `MODA_LLM_ENABLED`,
`CLEANUP_RETENTION_CLOSED_DAYS` and `CLEANUP_RETENTION_OPEN_DAYS` are
deployment-wide environment values. Honouring one Controller's instruction to
disable the language model or shorten retention imposes it on every other
facilitator — which means the Processor cannot give unqualified Art. 28(3)(a)
undertakings (clause 3.3). **Fix:** make `llmEnabled`, `retentionClosedDays` and
`retentionOpenDays` per-session values in the session record; have
`cleanup-stale-sessions.js` read the per-session value with the environment
variable as a **ceiling**; have `hfPatient` check the session flag before calling
any provider.

**G11 — HIGH (new). The retention, backup and export jobs have no monitoring.**
They are scheduled GitHub Actions workflows on a public repository. There is no
alerting on a skipped or failed run; a dry-run configuration (`CLEANUP_CONFIRM=0`)
**exits 0 without deleting**, so a misconfiguration shows green; and GitHub
disables `schedule:` triggers on repositories inactive for 60 days. This failure
has already occurred once on a related repository (~11 days undetected). Since
clause 10.3 is the Controller's storage-limitation evidence, this is where the DPA
is most likely to become untrue after signature. **Fix:** failure alerting plus
the periodic verification report in clause 10.3. Consider moving the jobs to
Cloud Run / Cloud Scheduler in `europe-west1`, which also removes the US GitHub
leg from Annex IV.

**G12 — ✅ REMEDIATION COMPLETE 2026-09-03; STATUS: awaiting countersignature.
Withdrawal does not produce erasure.** Consent flags are
recorded per participant, but withdrawing research consent deletes nothing, there
is no per-participant restriction flag, and there is no post-session
rectification.

> ⚠️ **READ THIS BEFORE RECORDING G12 AS CLOSED.** Every limb the item names has
> been built and exercised against a real database. That is not the same as the
> item being closed: clause **5.4(a)** closes a BLOCKING row only when the
> closure is **countersigned by both Parties**, so this is the Processor
> reporting completion, not the Parties agreeing it. It is deliberately marked
> as awaiting that rather than ticked, because a self-certified BLOCKING item is
> exactly the kind of claim this pack keeps having to un-tick.
>
> **The three limbs, and where each was answered:**
>
> | limb | answered by |
> | --- | --- |
> | withdrawing deletes nothing | the erasure engine (#375), the in-product control (#376), the chat author index (#377) |
> | no per-participant restriction flag | `withdrawals/<code>/<uid>` **is** that flag — the research export folds it into the consent gate before the gate runs, and fails closed if it cannot read it |
> | no post-session rectification | `scripts/rectify-participant.js` (Art. 16), which corrects the pool and the roster together so the two cannot disagree |
>
> **And the piece that was missing between them: nobody was reading the queue.**
> A participant could record an erasure request and an operator could perform
> one, with nothing connecting the two. An unread queue discharges no duty, and
> it fails silently while every other part of the system reports success.
> `scripts/data-rights-monitor.js` runs daily and **fails only when a request
> passes the GDPR Art. 12(3) one-month limit** — quiet by design, because this
> project has twice lost a real failure to alert fatigue. Its logs carry counts
> and ages only, never a uid or a session code, since they are world-readable.
>
> ⚠️ **What remains true and must be said to a requester**, none of it fixable
> by more code:
> - **Rectification does not reach the nightly archive.** Snapshots taken before
>   a correction still hold the old value and expire on their own cycle. They are
>   never used except to restore after an incident.
> - **Chat turns written before 2026-09-03 have no author row** and cannot be
>   erased individually — deleting them would delete other people's messages.
>   They are counted and reported on every erasure run.
> - **Anonymous participants have no route after they leave the session.** They
>   have no account history by design, so the waiting-screen control is their
>   only in-product one. The notice must keep naming a human contact.
> - **Erasure and rectification are performed by an operator**, not by the
>   participant. That is a deliberate design choice — both touch shared room
>   content, the roster and the public certificate registry — and it makes the
>   monitor above load-bearing rather than decorative.
>
> `Verify:` `node --test tests/erasure.test.js tests/data-rights.test.js`;
> `gh workflow list` shows **Data-rights monitor** active; and
> `grep -n "cron" .github/workflows/data-rights-monitor.yml` is uncommented — a
> disabled schedule silently restores the exact defect this item is about. Where consent is the asserted basis (as the live notice asserts),
GDPR **Art. 17(1)(b)** makes erasure the automatic consequence of withdrawal and
**Art. 7(3)** requires withdrawal to be as easy as giving it; APPI **Art. 35(5)**
provides a parallel route. Clause 10.1 promises Art. 28(3)(g) deletion that the
system cannot presently perform in full. **Fix:** an in-product withdrawal that
removes the participant across `pool`, the room subtrees and `rosters`, plus the
sweepers in G6 and G7.
⚠️ **Partly built 2026-09-03 — see the ✅ under the second limb below.** The
*removal* exists as an operator tool; the *in-product* half does not, and
clause 10.1's Art. 28(3)(g) promise is now performable rather than performed.

⚠️ **SECOND LIMB, added 2026-09-02 while allocating the backup (clause 2.8): the
NIGHTLY ARCHIVE, which this item did not mention and the fix above does not
reach.** Each nightly snapshot holds the whole identified `/sessions` tree, the
objects live **90 days** (`scripts/ops/pii-bucket-lifecycle.json`), and **no code
path erases a participant or a session from the archive** — there is no selective
deletion at all. So the in-product withdrawal above, once built, would clear the
live database and leave up to 90 copies standing.

The same arithmetic breaks the **published retention promise**. The notice states
30 days after closure / 90 days after creation. The last snapshot containing a
session is taken the night before its purge and then lives a further 90 days, so
the last identified copy survives to roughly **closure + 120 days**, or
**creation + 180 days** for a session never closed.
`tests/retention-notice-consistency.test.js` cannot see this: it pins the notice
to `cleanup-stale-sessions.js`'s constants, and the archive is not one of them.

**Additional fix, and it is two separate things — do not do only the easy one:**
(i) a technical route that removes a withdrawn participant from, or blocks
restoration of, archived snapshots; **and** (ii) a **participant-facing
correction**, because deferred erasure from backups is defensible only when it is
disclosed — put beyond use, overwritten on the ordinary cycle, never selectively
restored.

✅ **(ii) IS DONE — PIS v10, 2026-09-02.** All twelve published retention
surfaces now state the archive, the 120-day horizon (180 for a session never
closed, in the long-form notice) and the restore-only restriction, and §16
records that the practice did not change, only the disclosure. Pinned by
`tests/retention-notice-consistency.test.js`, which derives the horizon from
`pii-bucket-lifecycle.json` plus the purge constants — so it cannot go stale the
way the 7-day claim did.

⚠️ **Reach, stated precisely.** Twelve files in eight languages were updated, but
`t()` has rendered the UI in **English for everyone** since 2026-06-25, so the
seven `locales/*.js` tables are maintained and tested rather than displayed. A
participant reads **English** in the lobby and `privacy.html` in **EN/FR/JA**.
That limit is **L7**, not a defect of this fix — but it means the disclosure does
not reach a participant who reads none of those three.

✅ **(i) IS NOW BUILT — 2026-09-03.** Erasure exists, in both places, and one
planner drives both so they cannot diverge:

- **Live tree** — `scripts/erase-participant.js` resolves the participant across
  all three identifiers (clientId, uid, stableId — one person may hold several
  clientIds in one session) and deletes them from both session trees, `rosters`,
  `certIds` **and the `credentials/<certId>` records those point at**, and
  `users/<uid>`. **Dry-run by default**; `ERASE_CONFIRM=1` to write.
- **Archive** — `scripts/lib/suppression.js` records identifiers only (never a
  name or content: keeping the erased values in order to know what to suppress
  would defeat the erasure), and `scripts/restore-sessions.js` applies them
  before writing a byte. Snapshots are **not** rewritten — that would create
  fresh copies of everyone else's data as the price of erasing one person's —
  so the "put beyond use" position the notice describes at PIS v10 now has a
  mechanism behind it instead of a promise. **There was no restore path at all
  before this**, which is why the promise had nothing to attach to.
- Guarded by `tests/erasure.test.js` (19) and
  `tests/erasure-node-coverage.test.js` (8), the latter **deriving the
  participant-keyed node list from `database.rules.json`** so a node added to
  the rules and forgotten in the planner fails the suite instead of silently
  surviving every future erasure.

⚠️ **THIRD LIMB, added 2026-10-07: the published limit itself could be set aside
— a session dated in the future was never purged. Corrected in the code the
same day, in the purge and in the rules; neither is in force until it ships
(see "When it takes effect" below).** The nightly job decides from two dates,
`closed/at` (30 days) and `created/at` (90 days). The client writes both, and the
rules required of each only that it be a number. A session created — or closed —
with a date years ahead was therefore "within retention" until that date: run
against an in-memory database, the real job kept a session created ten years
ahead, and kept it again when run five years later; the same for a session 200
days old whose close date was ten years ahead, and for one in the organisation
tree. `created` is written by whoever creates the session (any signed-in visitor
while `facilitatorGate/enforce` is off) and `closed` by its admin, so the 30- and
90-day limits the notice publishes could be set aside for a session by its own
creator, and every participant's data in it kept for as long as the creator
chose. This pack did not record it. The project's own review notes had: they
listed `created.at` as "lack[ing] an upper timestamp bound" and set it aside as
an admin-only write of low value. It is not admin-only, and nobody had asked
what reads the date.

- **Purge — the change that closes it.** `scripts/lib/session-retention.js`
  treats a date more than 24 hours ahead of the run as one no session can have,
  and the session as due. A rule protects sessions created after it ships and
  does nothing for one already in the database; this does. The scheduled job's
  log states how many sessions were purged for this reason and never which.
- **Rules.** Both dates must lie within twelve hours of the server clock, on
  either side, in both trees. Twelve hours rather than seconds, because the
  client sent the device's own clock when the rule was written, and a browser
  running a stored copy of that client still does: a facilitator's laptop set
  to the right wall time in the wrong time zone — seven or eight hours for one carried
  between France and Japan — must still be able to create and close a session.
  A narrower window would gain nothing, since the purge already takes a date
  up to a day ahead at face value; twelve hours behind is enough to stop a
  clock that is days slow from back-dating a close into an early purge. Both
  nodes were already write-once, which is what stops a date being refreshed.
  *(The window first proposed was five seconds ahead and two hours behind. An
  independent review blocked it before merge: it refused, for no retention
  gain, three things a facilitator with a wrong clock can do today — see
  "What a refused date does" below.)*

**When it takes effect.** The purge change, on the first scheduled run after
the change is merged. The rules, only when the database rules are deployed —
and that deploy step is best-effort, so a successful deployment does not show
that it ran; the run's log does.

⚠️ **What remains true, and is not fixed by this:**
- **Up to twelve hours can be gained on a session created once the rules are
  in force, and up to one day on a session written before.** The purge's
  tolerance is a day so that a session created shortly before the nightly run
  by a device whose clock is fast, or set to the wrong time zone, is not
  deleted as "impossible".
- **Sessions already carrying such a date are deleted by the first live run,
  at once, and only partly recoverably.** The live database was not queried
  while this was written. A dry run of the purge on the change's own branch,
  before merge, counts them without deleting anything; that count is recorded
  on the pull request (#438), not here. If any exist: the purge runs only when
  an archive no more than two days old exists, but that archive holds the
  session tree and nothing else — the chat, its author index, the roster, the
  certificate-id map, the withdrawal records and the admin secret are deleted
  by the same purge and are in no archive. And a restore does not hold: a
  restored session keeps its impossible date and is purged again at the next
  run. So a session run properly and closed from a device whose date was days
  ahead would lose its 30 days, and its chat for good.
- **What a refused date does — corrected in the client on 2026-10-08, for a
  browser that has loaded the corrected client; unchanged for one that has
  not.** A facilitator whose device clock is more than twelve hours wrong was
  refused, and the product handled that refusal badly, because the client sent
  its own clock, not the server's. What follows describes that client. It
  still describes any browser running a stored copy of it, which is why it is
  kept and why the twelve-hour window was not narrowed.
  - *Creating.* Only the dated write is refused; the others in the same batch
    land. What is left is a partial session with no date, which the purge
    removes at its next run as a session with no timestamps. Its recovery code
    is removed by nothing — a gap older than this change, raised separately.
  - *Closing.* From "Sessions you created" the page says to check the
    connection. From the dashboard, the archive is downloaded first — again on
    every retry — and the alert then says the database rules need to be
    deployed, which is wrong for this cause and nothing a facilitator can act
    on. Either way the session stays **open**: participants are not shown that
    it ended, it is purged 90 days after creation rather than 30 days after
    the close that was attempted, and it never reaches the research export,
    which takes closed sessions only.
  - *Who can meet it.* Not only a device that could never have entered a
    session. Entering one already requires the device clock to be no more
    than five seconds ahead of the server's and two minutes behind it, but
    membership is recorded per account and persists, and starting and
    advancing a session carry no date. A facilitator
    who is already a member can therefore run a whole session from a device
    with a wrong clock and be refused only at the close; and a device that
    cannot enter a session can still create one for another device to run, or
    close one from its own list. An earlier wording of this paragraph said no
    device that could run a session was newly refused. That was wrong.

  **The remedy, made on 2026-10-08.** The client now takes every date it
  stores from the server's clock: its own clock corrected by the difference
  the database publishes. Not only these two dates. Checking them showed the
  same fault on a much larger scale: the rules compare a client-supplied date
  with the server's clock in 185 places, and 92 of them allow five seconds
  ahead and no more — among them the two writes by which a participant joins,
  which also allow only two minutes behind. A participant whose device was a
  minute fast could therefore not take part at all, and was shown nothing
  that said so; the same held for answers, votes, chat turns and a withdrawal
  of consent. With the corrected client and the device clock set one hour and
  thirteen hours wrong, in each direction, a session is created, joined,
  advanced, written to and closed, and each date read back from the database
  is the server's (`tests-e2e/emulator/device-clock.spec.js`; before the
  correction the same test failed at the first date).

  What this does **not** do:
  - *It does not reach a browser still running a stored copy of the old
    client*, which goes on sending its own clock until it next loads the
    application. The twelve-hour window is what covers that browser, and it
    was deliberately left as it is.
  - *It does not make the dates trustworthy against the person writing them.*
    The date is still supplied by the client; the corrected client supplies
    an honest one. The limits on what a dishonest one can gain are the rule's
    window and the purge's tolerance, unchanged, as set out above.
  - *It does not change what a refused creation leaves behind.* Creation
    still issues its writes together, so a `created` refused for any reason
    still leaves a partial session. Writing `created` first and the rest
    only once it is accepted would stop that; it alters the order every
    session creation follows, and was proposed rather than made.
  - *The corrected client's clock is an estimate*, taken when the connection
    is made and good to the delay of one message. A device whose clock is
    changed during a session keeps the old correction until it reconnects.

  The two messages a facilitator saw when a close was refused were corrected
  with it: neither now blames the connection, or asks for the database rules
  to be deployed, when it was the server that refused.
- **Other client-written dates still have no upper bound** (`summary/at`,
  `pool/…/consent/at`, `users/<uid>/history/…/joinedAt` among them). None of
  them decides a deletion today; a retention job that came to read one would
  repeat this defect. The corrected client takes these from the server's
  clock too, but the rules still accept any number for them, and it is the
  rules such a job would be relying on.

`Verify:` `node --test tests/session-retention.test.js`, which runs the real
purge in a child process against the same database on two dates five years
apart, and holds the purge's tolerance above the rules' allowance and the
rules' window wide enough for a device in the wrong time zone; and
`tests-e2e/emulator/session-date-bounds.spec.js`, where each refused date is
followed by the same write with an honest one, a device eight hours off in
either direction creates and closes a session, and so does the real client.
Both test the repository, not the deployment. For that: the deployment run's
log contains `released successfully` only when the rules were released (the
workflow's own messages appear in every run's log, whatever happened); and
the first scheduled purge run after it prints the count — whose absence means
"none" only if the same log's backup gate line says OK, because a blocked gate
skips the session pass, dry run included.

⚠️ **THIS ITEM STAYS OPEN, on three things the erasure tool cannot do.** The capability
now exists; that is not the same as the duty being discharged.

1. ✅ **`roomChat` IS now erasable per participant — schema fix 2026-09-03.**
   Turns still carry only `role`, `content`, `at`; the author is recorded in a
   **separate `roomChatAuthors` tree with no `.read` rule at all**, so the Admin
   SDK can resolve it and no client can — not even its own writer.
   ⚠️ **The obvious fix was rejected for a privacy reason worth keeping.** Putting
   a `uid` on the turn would have worked and cost something real: `roomChat` is
   readable by the whole room, RTDB `.read` **cascades and cannot be revoked on a
   child**, and any session member can map a uid to a name through
   `clientMapping` and `pool`. So attributing turns in place would have newly
   told every roommate who typed what — the chat UI deliberately shows no author
   — in exchange for erasability. The separate tree buys the erasability without
   the disclosure. Proven against the emulator: the author write is allowed, and
   every read of the index is denied.
   ⚠️ **Turns written before this change have no author row and remain
   unerasable individually.** They cannot be attributed to anyone, so deleting
   them would delete other people's messages. `erase-participant.js` counts and
   reports them on every run, and the operator must tell the requester rather
   than implying the chat is fully gone. They expire with the session.
2. ✅ **In-product withdrawal SHIPPED 2026-09-03 — Art. 7(3) is met for the
   withdrawal itself.** A control sits beside the Art. 15 export on the waiting
   screen (the one screen every participant passes through, including anonymous
   ones) and on each row of the account dialog's session history (for someone
   withdrawing weeks later). It writes `withdrawals/<code>/<uid>`, a node the
   rules keep writable **even on a closed session** — every other
   participant-writable path is `!closed`-guarded, and withdrawal is exercised
   precisely once a session is over. `scripts/pseudonymise-export.js` folds
   those records into the consent flag before its gate runs, and **fails closed**
   if the node cannot be read, so withdrawing has immediate effect on the
   research dataset rather than queuing a request.
   ⚠️ **The second of those two controls did not work when this was written,
   and "SHIPPED" overstated it (found 2026-10-07).** The account dialog could
   not be opened at all from 2026-07-31 — before this control was added to it —
   until the fix recorded under G8, so the session-history route was never
   reachable in production. For that whole period a signed-in participant had
   the same single route as an anonymous one: the waiting screen, during the
   session. The control was covered only by a test that looked for its markup;
   it is now opened in a real browser by
   `tests-e2e/emulator/account-delete.spec.js` and, on every viewport, by
   `tests-e2e/account-dialog.spec.js`. The waiting-screen control was not
   affected.
   ✅ **"Weeks later" had a condition this paragraph never stated — removed
   2026-10-07.** The account dialog opened only from the page header, which
   the front page hides until a session code has been entered. So the history
   route served someone who was in a session at the time — their own, if not
   yet purged, or another one — and nobody else; a participant whose session
   had expired and who had no other code was back to the human contact.
   Sessions are purged 30 days after closing and 90 after creation, so that
   was the ordinary case, not an edge. The front page's "Signed in as …" row
   now carries an **Account** link that opens the same dialog with no session
   code.
   ⚠️ **For a session that has already been purged, the row RECORDS a request
   and a job now WATCHES it. Nothing else happens by itself — do not read this
   as "the withdrawal is carried out".** What is true, and what shows it:
   - *The record is written.* `withdrawals/<code>/<uid>` is writable by its
     owner when `sessions/<code>` no longer exists, and the page then says the
     deletion request is recorded. **For any code**, while the marker
     backfill has not been run — production's state after a merge, in which
     the rule looks at the uid and at nothing about the session, as it always
     did; that is the state the test below runs in, with no marker. **Once
     the backfill has been run**, only where the purge left its marker for
     that session, or the backfill rebuilt one (see "Closed since" below).
   - *The monitor counts it* — since the same change, and only since then.
     `scripts/data-rights-monitor.js` used to read `withdrawals/<code>` only
     for the sessions it found in the database, so this request was never
     open, due or overdue and the daily job stayed green for ever. (Found by
     the independent review of the change that added the link, before it
     merged; the first draft of this paragraph said the row "works" for such a
     session, on the strength of a test that only read the record back.) The
     monitor now reads the whole `withdrawals` tree, flags a request in its log
     at 21 days, fails at 30, and says how many open requests name a session
     that is not in the database — and, of those, how many have no purge
     marker either.
   `Verify:` `node --test tests/data-rights.test.js`, which RUNS the monitor
   against a stand-in database and fails if the per-session read is put back;
   and `tests-e2e/emulator/account-delete.spec.js`, "a withdrawal made from
   the front page for a purged session is recorded, and the erasure monitor's
   queue sees it" — real account, real rules, no session code entered, the
   session absent from the database.
   **What is NOT true, and is open:**
   - **THE SESSION-OR-MARKER RULE IS OFF, and stays off until an operator
     runs the marker backfill. Until then no statement in this item that a
     withdrawal needs a session or a purge marker — that one is refused, or
     "can no longer be made under a code where no session was ever created"
     — is true in production, wherever in the item it stands.** The rule
     that requires a session or a purge marker
     applies only once a switch exists in the database
     (`ops/purgedMarkersBackfilledAt`), and the one thing that writes it is a
     confirmed run of `scripts/backfill-purged-markers.js`, in the same update
     as the markers. With the switch absent a withdrawal is accepted for any
     code, exactly as before this change — so merging and deploying the change
     takes nothing away from any participant, and the spoofable state it was
     written to close is still open. *Why it was built this way:* sessions
     purged before the purge wrote markers have none. Had the rule applied
     from the day it shipped, their participants would have been refused a
     withdrawal that was accepted the day before, until the backfill was run —
     and it can only be run by hand, by someone holding the archive's and the
     database's credentials.
   - **What turning it on costs, which is the operator's decision when they
     confirm the backfill — it is not recorded here as taken.** The backfill
     can only rebuild a marker from a snapshot, and it reaches back only as
     far as the archive holds: 90 days at most (the archive's lifecycle
     rule), and less while the archive is younger than that — it moved to its
     present storage on 2026-09-01 and nothing older can be read, so a run in
     October 2026 reaches about five weeks back, not ninety days. (Not
     verified against the archive itself; the backfill's dry run prints the
     oldest snapshot it was given.) A session purged before the oldest
     snapshot the run is given gets no marker; once the switch is on,
     its participants' "Withdraw" answers "Could not record your withdrawal —
     please try again, or contact the facilitator", every time. "Try again" is
     wrong for them: it cannot succeed. This sits badly beside the five-year
     marker above, which is justified by a withdrawal still having an object
     for five years. The alternatives are a change to the product's wording
     for that case (a client change, and a shell version), or leaving the
     switch off, which leaves the spoofable state open. The backfill's dry run
     prints the oldest snapshot it was given and says this in so many words;
     confirming it is the sign-off. Each day's delay moves one more day of
     long-purged sessions out of reach.
   - **While the switch is off, no request can be dismissed.**
     `erase-participant.js --dismiss` refuses to run until the backfill has:
     before then "no purge marker" is true of a purged session and of a code
     that never was one alike. A request for a session purged before the
     purge wrote markers can therefore be neither answered nor dismissed until
     the backfill has run; the monitor goes on counting it. Sessions purged
     from now on are marked by the purge itself and can be answered at once.
   - **"You are excluded from the research dataset" is made true, for a purged
     session, by a person and by nothing else.** That is what the product says
     when the withdrawal is recorded. The nightly export reads only sessions
     that are in the database, so a withdrawal recorded after the purge changes
     no export, past or future: if the participant had consented, they are in
     every copy made before the purge, and stay there until the operator
     removes them. The erasure tool now refuses to answer such a request
     without `--research-copy-checked` — the operator's statement that they
     have done so, or established the participant was never in it. **The tool
     cannot verify that statement**, and the record it writes shows only that
     it was made. Whether that is an adequate control is the Controller's
     question, not the tool's.
   - **A certificate published for a purged session cannot be found from the
     participant's identifier.** `credentials/<certId>` is public for up to
     five years. The only link from a uid to a certificate id was
     `certIds/<code>` and the session's `clientMapping`, and both go with the
     session. For a session still in the database the tool deletes the
     certificate; for a purged one it cannot, says so, and the record can be
     deleted by hand only if the participant supplies the id.
   - **Answering a request about a session still in the database deletes the
     person's whole account record, even when scoped to that session —
     found 2026-10-07, older than this change, not altered by it.** For a
     session that is in the database, `scripts/erase-participant.js` deletes
     `users/<uid>` — profile and the history of every session — with or without
     `--session`. For a purged session it removes only that session's history
     row, which is what was decided for this change. Whether the live path
     should be as narrow is a decision about an Art. 17 tool that nobody has
     taken; the two now differ, and the tool's plan shows the path it will
     delete.
   - **A session dated in the future was never purged — found 2026-10-07 by
     running the purge while this change was being built; older than this
     change, and not corrected by it.** The purge compared `created/at` and
     `closed/at` with its cutoffs, and the rules required of both only that
     they be numbers, so a session created (or closed) with a date years ahead
     stayed "within retention" until that date: run with such a session, the
     purge kept it, and kept it again five years on. It is corrected by a
     separate change — the purge's verdict in
     `scripts/lib/session-retention.js` and a bound on both dates in the
     rules — which has its own entry in this Annex (the "third limb" of this
     item). **If that entry is not in the copy you are reading, the
     correction has not been merged, and this is open.** Nothing in the
     present change depends on which: where it speaks of a purged code being
     "in use again" through a `created` with another date, that is true
     either way — with the correction, such a node is removed by the next
     purge instead of staying.
   - **The history row does not know which organisation's tree a session was
     in — found 2026-10-07 by reading the client, not reproduced.** A history
     entry is keyed by the bare session code, and the withdrawal is written
     under the tree of whichever address the page was opened at. A participant
     of a session held under an organisation address (`/o/<slug>/`) who opens
     the account dialog from the plain front page writes to the default tree.
     That record is accepted and filed under a key no session has — so it
     keeps them out of no export and matches no erasure. That is still what
     happens after a merge. Once the marker backfill has been run and the
     session-or-marker rule is on, the write is refused instead, which at
     least fails where the participant can see it. No impact today: the one
     organisation registered maps to the
     default tree. It becomes real with a second organisation.
   - **The participant notice lists what the daily jobs read of these records
     since PIS v12 — and is short of this change by two things.** Until PIS
     v12, `privacy.html` section 6 said the daily jobs read "a list of session
     identifiers and, for each session, the two dates that decide when it is
     deleted; one also reads the certificate records", while the data-rights
     monitor had read withdrawal records and the whole `erasures` tree every
     day since it was added (2026-09-03), on a GitHub-hosted runner in the
     United States. PIS v12 says so: the requests "are read too, with the
     record of those already carried out: for each, the session's identifier,
     the person's technical identifiers, a date and what was asked, and for a
     request already carried out the operator's note of the reason". With the
     present change that list is no longer complete: (a) a record of a request
     carried out for a purged session also holds two yes/no facts — that the
     session had already been deleted, and that the operator stated the
     research copy had been checked — and a second date, a copy of the
     request's own; (b) the jobs also read the purge markers, a session code
     and the date of its deletion, kept five years, which section 8 does not
     mention. Neither names a person beyond what the sentence already covers.
     The purge job reads these records too since this change (the withdrawal
     records of each session it purges, every night those of sessions already
     purged, and the erasure ledger whenever one of them holds an erasure
     request); the notice's sentence does not say which jobs, so that is
     covered. Not corrected in this change's own commits: the notice is
     edited once, by whoever holds its version.
   - **Marker lifetime — FIVE YEARS, chosen in code and not yet confirmed by
     the Controller.** The purge marker described below
     (`purgedSessions/<code>`) is deleted once it is older than
     `CLEANUP_RETENTION_PURGED_MARKER_DAYS` (default 1825) **and** no
     withdrawal record is left under it. The reasoning for five years: once
     the marker backfill has been run and the session-or-marker rule is on
     (until then the rules accept a withdrawal for any code, marker or none),
     they accept a withdrawal for a purged session only while its marker
     exists, and such a withdrawal can still have an object for as long as the
     research dataset and the certificate registry may hold the participant —
     both up to five years in the participant notice. A shorter window is
     defensible (the marker matters to the *tooling* only while the nightly
     snapshots hold the session, 90 days) but would turn the history row's
     "Withdraw" on an older session into "Could not record your withdrawal",
     which would need a change to the product's wording first. The marker
     holds a session code and a date and names nobody; it is still a
     retention period, and it is the Controller's to settle.
   - **A device whose clock is more than five seconds fast is still refused
     its withdrawal.** Five seconds is the tolerance every timestamp rule in
     the file has, and better than the none this rule had; it is not a
     measured bound on real devices. The root is that the date on a request is
     the device's and not the server's, which only a client change can alter.
   - **"An unanswered erasure request is never deleted by a job" has a window
     of seconds in which it is not true — found by the review of this change,
     by reading, not reproduced.** The nightly sweep reads the records of every
     purged session, decides, and only then issues its deletions in one update.
     A participant who turns a record the sweep has already read — a bare
     withdrawal, or a request already answered — into a new erasure request
     before that update lands has the new request deleted with the old record,
     having been told it was recorded. The window is the time the sweep takes,
     which grows with the number of markers; it is open once a night, for
     purged sessions only. Closing it means deleting each record on condition
     that it is unchanged, which the sweep does not do.
   - **Markers can be made to accumulate by a visitor — found by the review,
     not fixed.** While session creation is open (the facilitator gate is
     off), a signed-in visitor can create sessions the purge will later
     remove, each leaving a marker for five years, and re-creating a code
     renews its marker. How soon depends on the rules: while they put no
     bound on a session's creation date, one dated far in the past is removed
     the next night; once they bound it, after the ordinary 30 or 90 days. The
     sweep makes one read
     per marker every night, in sequence, inside a ten-minute job, and issues
     its deletions only after the last read: enough markers, and the job is
     stopped before it sweeps anything. Nothing bounds the number today. The
     marker's lifetime (above) and the facilitator gate are the two settings
     that decide how much this matters.
   - **A session coded `__proto__` is invisible to the scheduled jobs — found
     by the review, by reading.** The jobs read these trees through the Admin
     SDK, which builds the value it returns by assignment, so a child with
     that name does not appear among its keys; a direct read of the one path,
     which is what `--dismiss` makes, does see it. The rules put no shape on a
     session code beyond refusing `orgs`. No harm has been shown; it is an
     inconsistency between what two readers see.
   - **A record with neither a session nor a marker is never swept.** The
     sweep below acts only under a marker. A record written before the rule
     required one, for a session purged before the purge wrote markers, stays
     until the markers are backfilled (then it is swept like any other) or an
     operator removes it. The monitor reports how many there are.
   **Closed since, in code — none of it true in production until deployed:**
   - **The erasure tool can carry out, and close, a request for a purged
     session** (2026-10-07). *What was wrong:* `scripts/erase-participant.js`
     walked the sessions in the database. For a purged one it printed "Nothing
     to erase", exited 0 and wrote no suppression record — run against an
     in-memory database, in live mode, that is exactly what it did. So the
     monitor, once red for such a request, could never go green (it closes a
     request only on an erasure record for the same session and uid), and the
     nightly snapshots that still held the session, up to 90, had no record
     telling a restore to leave the participant out — the one thing the
     suppression list exists for.
     *What changed:* for a session the purge left a marker for, the tool
     writes the suppression record — the session and the uid, marked
     `sessionPurged` — and removes that session's row from the participant's
     history (`users/<uid>/history/<code>`). It requires `--uid`, and
     `--research-copy-checked` (see the open points above), and refuses the
     whole run without the second — including any live-session half of it.
     ⚠️ **Scope, which the first draft of this paragraph got wrong.** A request
     is about one session, and is answered with `--uid` **and** `--session`:
     then only that session is touched, and nothing else of the account.
     `--uid` alone has always meant "this person, everywhere": it also erases
     them from every session still in the database and, **when it finds them
     in at least one such session**, deletes their whole account record
     (`users/<uid>`, profile and history), whether or not they asked about
     those. (When every session of theirs has been purged it finds none, and
     the account record stays apart from the history rows of the purged
     sessions it answers — an earlier wording here said "whole account
     record" without that condition.) The tool now says so at the top of its plan, the
     monitor's failure message and the operator procedure name `--session`,
     and an argument the tool does not recognise stops the run — a mistyped
     `--session` used to be ignored, which made it a run on everything.
     ⚠️ **"The uid alone is sufficient" is true of what the session's mapping
     tables join to it, and not of everything.** On restore the record is
     re-resolved against each snapshot through `clientMapping` and
     `stableIdMapping`. A browser that dropped out mid-join left a row with the
     participant's name in it and no mapping row; nothing joins that to the
     uid, and with the session gone the tool cannot find it. If the operator
     has the client id, `--client-id` alongside `--uid` carries it into the
     record and the restore strips that row too.
     *"Answered" means this request, not this person.* The ledger is never
     deleted, so matching on person and session alone meant a second request —
     erased, back in the same session on the same account, new work, asks
     again — was answered before it was made: never shown by the monitor, and
     deleted by the purge. The first fix compared dates: a record answered a
     request dated at or before it. ⚠️ **That compared two clocks, and the
     review of this change showed it failing.** The record's date is the
     operator's machine; the request's is the participant's device, which the
     rule accepts up to a day slow. A second request from a device two hours
     behind, an hour after an erasure, read as already answered — and the next
     purge deleted it. The tool now copies the request's own date into the
     record it writes (`requestAt`), and a request is answered only by a
     record carrying its date. A record with no such stamp — every one written
     before this change — still answers by the old comparison, since nothing
     else is known about it.
     ⚠️ **The stamp then broke the tool, and the second review round caught
     it.** The record's builder accepted only a whole, non-negative number.
     The rule on a request's date asks for a number inside a window, not a
     whole one — and before the window existed, any number up to the present.
     One visitor write dated half a millisecond off produced a request the
     tool died on: nothing written, `--dismiss` refused as well, and a run
     for the person as a whole stopped before erasing their other sessions.
     Before the stamp existed the same runs worked. The builder now takes any
     number the database can hold; the stamp is compared for equality and
     nothing else. Fixed in the tool and not in the rule, because the tool
     must cope with records already written whatever the rule says.
     ⚠️ **What matching by exact date leaves open.** Someone who rewrites their
     own request with the *same* date as one already answered has it read as
     answered, and the sweep deletes it; the rule lets them choose that date
     for 24 hours. Only the requester can do it, and only to their own
     request — the product always writes a new date. And a record written
     with no request in the queue is stamped 0, so it would answer a request
     dated exactly 0, which only a record from before the window could be.
     *What it will not do:* write a record for a session that has **no**
     marker. `erasures/` is never deleted, so it must not fill with records
     for sessions nothing shows ever existed. It reports such a request and
     exits 3; the operator rebuilds the markers from the snapshots, or removes
     the request with `--dismiss`.
     *`--dismiss`* deletes one withdrawal record and the matching history row,
     needs a reason, and writes no suppression record. It refuses to run at
     all until the marker backfill has been run once, and after that is
     allowed in two
     cases only: the session is not in the database and has no marker; or the
     session **is** in the database and the person has nothing in it — no
     entry, no roster row, no chat turn — which is what an erasure followed by
     a second click looks like, and which nothing could close before (the
     erasure path finds nothing to do, and the monitor stayed red until the
     session was purged, up to 60 days on). It is refused under a marker, and
     for anyone with data in a live session. ⚠️ A dismissal leaves **no trace
     in the database**; the reason is printed and the operator's own register
     is the record of it.
     ⚠️ **"Refused under a marker" was false in one state until the review of
     this change found it.** The tool looked for the marker only when the
     session was *not* in the database, and any signed-in visitor can put a
     node back under a purged code (their own membership row is enough). With
     that one write in place the tool could no longer answer the request —
     "Nothing to erase", exit 3 — the monitor's advice was to dismiss it, and
     `--dismiss` then deleted it: a legal request closed unanswered, by an
     operator following the tool's own instructions, with the participant
     still in every snapshot. The marker now decides, whatever is in the
     database: under a marker the request is answered with a suppression
     record and never dismissed, and the tool and the monitor both say when
     the code is in use again. The live session under that code, if it is one,
     is a different session and is handled as any live session is.
     *Found on the way:* the tool never ended after a successful erasure of a
     live session. It set an exit code and returned, and the database
     connection holds the process open; the check meant to catch that reads
     the source and says of itself that it cannot see the final path. The test
     that now runs the tool to completion timed out against the old one.
     *The reason on a record is one of a fixed list* (erasure request; Art. 17
     request; Art. 7(3) withdrawal; APPI Art. 35(5) request; controller
     instruction). The tool used to store whatever the operator typed after
     `--reason`, in a ledger that is never deleted and that two scheduled jobs
     read in full every day — so a note such as a name could have been written
     into the one record the suppression design says holds identifiers only.
     It is now refused before anything is read or written. ⚠️ **Records already
     in the ledger are not rewritten** (nothing ever writes to `erasures/` but
     the tool, appending), **and how many of them carry typed text has not
     been checked**: that needs the production database, which this change did
     not touch. The daily monitor now prints that number — a count, never the
     text — so the answer is in its first run after deployment.
     *Found by running the real restore:* `scripts/restore-sessions.js` rebuilt
     an organisation session's path by splitting its key, took the literal
     `orgs` for the organisation, and restored to `orgs/orgs/sessions/…`, which
     nothing reads. No organisation session had ever been restored. It now
     takes the path from the same builder as everything else.
     `Verify:` `node --test tests/erase-purged-session.test.js` — it runs the
     tool, then the monitor's queue, **the real restore script** on a snapshot
     that still holds the session, in both trees (with the control: with the
     ledger emptied the participant comes back), and the nightly sweep. Eleven
     of the first fourteen cases failed against the tool as it stood, one of
     them by timing out.
   - **A withdrawal record now has an end of life** (2026-10-07). *What was
     wrong:* `withdrawals/<code>` was deleted only in the update that deletes
     its session, so a record written afterwards — which the rules allow, and
     which the account dialog's history row is for — was kept indefinitely: a
     uid, a session code and a date.
     *What changed:* the nightly job sweeps the records of sessions that have
     already been purged, by the rule the purge itself applies: an erasure
     request that has been answered goes, a record that asks for no erasure
     goes (the export reads only sessions that are in the database, so it
     protects nothing), and **an unanswered erasure request is never deleted
     by a job** — it ends when an operator answers it, and the lasting trace
     is then the record under `erasures/`, which is never deleted. (One
     exception, a window of seconds a night: see the open point above that
     quotes this sentence.)
     *Positive evidence only:* the sweep visits a branch only where a purge
     marker shows the session was purged, and skips a session that is in the
     database again. It never acts because a session merely failed to appear
     in a listing — a `research: false` record under a session that is still
     there is what keeps that participant out of the research export.
     *What it reads, every night, dry runs included:* the markers; the
     withdrawal branch of each purged session (account identifiers and dates);
     and the erasure ledger on any night one of those branches holds an
     erasure request — which, for a request that is being kept, is every night
     until it is answered. It never reads the withdrawal records of a session
     that is in the database.
     *It is not governed by the backup gate.* When the backup is stale the job
     refuses to purge sessions and still runs this sweep, as it still prunes
     the usage metrics, and for the same reason: these are records of sessions
     that are already gone, the session backup holds none of them, and a stale
     backup must not pause a second retention duty.
     `Verify:` `node --test tests/withdrawal-retention.test.js` — "the nightly
     sweep ends the life of answered and request-less records of PURGED
     sessions only", "a request has its whole life", and "a blocked backup gate
     stops the session purge and not the sweep".
   - **The purge no longer deletes an erasure request nobody has answered**
     (2026-10-07). *What was wrong, now measured rather than read:* the purge
     removed `withdrawals/<code>` whole, in the update that deletes the
     session. Run on the real schedule — purge at 03:17 UTC, monitor at 04:11 —
     against an in-memory database, that deleted **any** unanswered request,
     whenever it had been made, and the earlier wording here ("a request made
     after a session has closed") understated it:

     | request made | monitor runs that were red | at the purge |
     | --- | --- | --- |
     | 10 minutes after the session closed | 0 | deleted |
     | 20 days after it closed | 0 | deleted |
     | 2 hours **before** it closed | 0 | deleted |
     | 5 days before it closed | 5 | deleted — the job went green by itself |
     | day 70 of a session that was never closed | 0 | deleted |

     No erasure record existed in any of them, so the nightly snapshots had
     nothing telling a restore to leave the participant out. The sentence this
     replaces said such a request "is always younger than the limit when the
     purge deletes it, and never turns the job red". Both halves were wrong.
     The purge is a daily batch with a strict cutoff, so a session goes between
     30 and 31 days after closing: in the first row the request was 29.7 days
     old at the last monitor run that saw it (green) and 30.7 days old when it
     was deleted — it passed the one-month limit while still in the database,
     between two runs, and was never reported. And a session closed, with a
     request made, both in the 54 minutes between the purge (03:17) and the
     monitor (04:11) gave one red run the day before the purge, then vanished.
     *What changed:* when the purge removes a session it keeps a withdrawal
     record that carries `erasure: true` and has no matching record under
     `erasures/`, and deletes the rest as before — a withdrawal with no erasure
     ask, and a request already answered. A kept request has **no time limit**:
     it stays, and stays red in the monitor from its 30th day, until an
     operator acts on it. "Answered" is one function shared by the purge and
     the monitor, so the purge cannot delete something the monitor is counting.
     If the session's withdrawal records cannot be read, that session is not
     purged that night; if the erasure ledger cannot be read, the session is
     purged, every request is kept, and the run fails.
     ⚠️ **What this does NOT do.** It keeps the request; it does not carry it
     out. The participant's work in the live database is deleted by the purge
     like everyone else's, but until an operator acts there is still no
     suppression record for the snapshots. And the purge job now reads
     `withdrawals/<code>` for each session it purges — account identifiers and
     dates, on the same hosted runner the monitor already reads them on — and
     the `erasures` ledger when one of those branches holds an erasure request.
     (A dry run of the purge reads neither. The sweep described above reads
     more, and every night.)
     `Verify:` `node --test tests/withdrawal-retention.test.js`, which runs the
     real purge script night after night and then the monitor on what it
     leaves; it was red against the purge as it stood.
   - **`orgs` can no longer be used as a session code** (2026-10-07; found by
     the independent review of this change, latent, and older than it).
     Outside `sessions/`, every per-session tree keeps organisation sessions
     under a literal `orgs` child — `adminSecrets/orgs/<slug>/<code>`,
     `roomChat/orgs/…`, `certIds/orgs/…`, `withdrawals/orgs/…` — so the paths of
     a default-tree session coded `orgs` are the roots of every organisation's
     data. Nothing reserved the key: the rules put no shape on a session code,
     and `sessions/<any code>/members/<own uid>` is writable by any signed-in
     visitor. One anonymous write under `sessions/orgs/` produced a "session"
     with no timestamps, which the nightly purge removes defensively — together
     with all of those roots. Run against an in-memory database, it did exactly
     that; this change would have added the purge markers and the organisations'
     withdrawal records to what was lost. No organisation session exists in
     production today, so nothing was.
     Closed three ways: the rules refuse the key (a `.validate` on the session
     node, both trees); the enumerators build no location for it; and the path
     builder throws rather than build those paths. If such a node is ever
     found the purge leaves it and everything beside it alone, says so, and
     fails the run — it wants a person.
     `Verify:` `node --test tests/reserved-session-key.test.js`; on the
     emulator, "`orgs` cannot be used as a session code".
   - **A record can no longer be made under a code where no session was ever
     created, or back-dated** (2026-10-07). *What was wrong:* the rule on
     `withdrawals/<code>/<uid>` looked at the uid and nothing else, so any
     signed-in visitor, an anonymous one included, could record an "erasure
     request" under any code, and the monitor — which could not tell a purged
     session from a code that never was — counted it. It was also immediate,
     not a month away: the rule accepted any `at` up to the present, and a
     record written with `at: 1` was overdue on the monitor's next run (the
     monitor half was run; the rule half was read, then shown on the emulator
     by the test below failing against the old rule).
     *What changed:* the nightly purge now writes a **marker**,
     `purgedSessions/<code>` = the time of the purge, in the same update that
     deletes the session — for a session that had a `created` or `closed`
     timestamp, and for nothing else. No client can read or write it. **Once
     the marker backfill has been run** (the switch
     `ops/purgedMarkersBackfilledAt`, which no client can read or write
     either — see the first open point above), the rule
     accepts a withdrawal only if the session's **`created` record** exists
     **or** the code carries a marker, in both rule trees, each addressing its
     own. Whatever the switch says, `at` must be no more than 24 hours behind
     the server's clock and no more than 5 seconds ahead of it.
     ⚠️ **"Cannot be back-dated" was not true of a write to one field, and the
     review of this change found it.** The window sat on the `at` field. A
     rule of that kind is checked for the field being written and for what
     contains it, never for the field beside it — so writing `erasure: true`
     on its own, onto a withdrawal recorded forty days earlier, was judged
     without the date being looked at. A bare withdrawal is invisible to the
     monitor; that one write turned it into an erasure request that was forty
     days old, and overdue, the first time anyone could see it. The window is
     now on the record as a whole, in both trees: any write under it is judged
     against the date the record will then carry. The product writes the whole
     record with the current date, so nothing it does is affected; someone
     adding an erasure request to an old withdrawal gets a request dated the
     day they made it.
     ⚠️ **The first version of this rule did not do what this paragraph said,
     and the independent review caught it before it left the branch.** It
     tested whether *anything* existed under the code. Any signed-in visitor
     can write their own membership row under any code, created or not — one
     extra write, and the code "existed"; the purge then removed that node as
     timestamp-less debris and left a marker for it, so the job itself was
     certifying a made-up code. The rule now looks at `created`, and the purge
     marks only what had a timestamp.
     ⚠️ **What `created` is worth — the limit of this whole fix.** `created` is
     written once, by whoever creates the session, and creating a session is
     open to any signed-in visitor unless the facilitator gate
     (`facilitatorGate/enforce`) is switched on; it is off. So a visitor who
     wants the monitor to count a request can still get there: create a
     session, then record a request in it. What has changed is what that
     costs and what it leaves: it can no longer be done under arbitrary codes
     with nothing behind them, it cannot be back-dated so it takes thirty days
     to turn the job red, the request then sits under a real session where the
     erasure tool can answer or dismiss it, and with the gate enforced only an
     approved facilitator can do it at all. **It is not a boundary against a
     determined visitor while session creation is open**, and the first draft
     of this change described it as one.
     *Found while bounding the date:* the rule allowed **no** lead at all
     (`at <= now`), alone among the timestamp rules in the file, which all
     allow five seconds. The product stamps the record with the device's own
     clock, so a device running ahead by more than the network delay was told
     "Could not record your withdrawal" — on the one write that exercises a
     right, since the control shipped (2026-09-03). How many participants that
     turned away is not known and cannot be recovered: a refused write leaves
     nothing behind. It now has the same tolerance as every other rule.
     *What was considered and rejected:* accepting the record when
     `users/<uid>/history/<code>` exists. That node is writable by its owner,
     so it would cost a spoofer one more write and stop nobody; the emulator
     test writes such a row, and a membership row, and shows the withdrawal
     still refused. The same objection applies to `created` wherever session
     creation is open (above). The differences are that creation is the one
     write the facilitator gate governs, and that the marker — the evidence
     once the session is gone — is not client-writable under any setting.
     *What the marker holds, and for how long:* a session code and a date — no
     participant, no content. See "Marker lifetime" under the open points
     above; it is a retention period nobody but the Controller should settle.
     ⚠️ **What this does NOT close.** (i) Anyone who knows the code of a session
     that was created, live or purged, can still record a request under their
     own uid without having taken part — and anyone can create one (above).
     The code is the capability throughout this platform. Such a request can
     be closed: answered, or — once the marker backfill has been run, never
     before — dismissed where the person has nothing in the session. (ii) **Sessions purged before the purge wrote markers have none.**
     Their markers are rebuilt from the nightly snapshots by
     `scripts/backfill-purged-markers.js`, run by hand, dry-run by default;
     the same confirmed run turns the rule on (first open point above), so a
     participant returning to such a session is refused only if the run could
     not mark it. It reaches back as far as the archive holds (90 days at
     most; the dry run prints the oldest date) and no further — see "What
     turning it on costs" under the open points, which is a decision. It
     marks only what the purge itself would have marked: a node
     that had a `created` or `closed` timestamp in some snapshot. (Until the
     review of this change it marked every key a snapshot held, and a
     visitor's membership row under a made-up code is in the snapshot like
     everything else — so the backfill handed such a code the marker the purge
     had just refused it. The purge and the backfill now share one definition
     of "this was a session".) ⚠️ **And it took "still in the database" from
     the list of keys, which the second review round showed to be the first
     round's defect again for every session purged before the deploy.** A
     visitor's membership row, or a session created under a code that had
     become free, put a key back under a purged session's code; the backfill
     then gave that session no marker, the tool and the monitor treated a
     request about it as one about a live session in which the person had
     nothing, and `--dismiss` deleted it unanswered. The backfill now reads,
     for each code that is both in a snapshot and in the database, what is
     there today — two dates and the creating account, no session content —
     and leaves a session unmarked only if it is the same session: a session
     by the purge's test, with the same `created` date and, where the snapshot
     recorded one, the same creating account, which the rules let nobody set
     to an account other than their own. **The limit:** a snapshot session
     with no creating account recorded is told apart by its date alone, which
     someone who read it while the session existed could copy. And the tool's
     word for a request under a code with no marker is now "no purge marker",
     not "never purged": before the backfill has been run it cannot know
     which, so the tool **refuses `--dismiss` altogether until it has been
     run once** — first a sentence in the operator procedure, now a check on
     the switch. (iii) Records already in the
     database that have neither a session nor a marker are still counted by the
     monitor, which now says how many there are; it cannot say whether one is a
     real request for a session purged long ago or something written for a
     made-up code before the rule.
     `Verify:` `node --test tests/purged-session-marker.test.js
     tests/withdrawal.test.js` (the first RUNS the purge and the backfill
     against an in-memory database); and on the emulator, `npm run
     test:e2e:rules -- -g "can only name a session"` — every denial there is
     paired with an allow of the same payload, in both trees. ⚠️ What was run
     where: the emulator test failed against the original rule and passed
     against the first version of the new one; the `created` check, the
     reserved key and the five-second tolerance were added after that run and
     were first exercised by the pull request's own emulator job, where they
     passed. The one-field case ("an old withdrawal cannot be turned into a
     request that is already overdue") was written after the review and has
     likewise been run only by that job, never locally; it passed there, with
     the rest of the suite (72 of 72).
   ⚠️ **Three conditions on the route itself.** (a) The participant has to be
   signed in to the SAME account: the row is not shown to an anonymous
   visitor, and the history is keyed by the account. (b) Deleting the account
   removes this list — which the deletion dialog says before it proceeds — so
   someone who deletes first has no row left to withdraw from. (c) None of it
   is true in production until that change is deployed.
   ⚠️ **What it does NOT do: delete.** The control records an erasure request;
   the deletion is still `scripts/erase-participant.js`, run by an operator.
   Art. 17 remains satisfiable-by-operator, not self-service — deleting a
   participant touches shared room content and the public certificate registry,
   which no client should be able to do.
   ⚠️ **Anonymous participants have the waiting-screen route only.** They have
   no account history by design (anonymous joiners stopped getting a permanent
   history record on privacy grounds), so once they leave the session they are
   back to contacting the operator. That is a real limit of the design, not an
   oversight, and it is the reason the notice must keep naming a human contact.
3. **Entries attributed by display name alone are never auto-deleted.** Two
   students with the same name in one cohort is ordinary, and deleting a
   namesake's work while honouring someone else's request would be a worse
   defect than the one being fixed. They are reported as AMBIGUOUS for a human.

**G13 — (new, 2026-10-07). RETENTION AND DISCLOSURE: SCHEDULED AND ARMED WITH
PIS v12. LAWFUL BASIS: OPEN. Every visitor is given an account before consenting
to anything, and nothing ever deleted one.** `ensureSignedIn()` calls `signInAnonymously()` on page load, so a
Firebase Auth account — a UID, three timestamps, and a credential persisted in
the browser — exists for every visitor whether or not they go on to enter a
session code. It is the identifier behind every `auth != null` rule, and it is
stable between visits.

Three things were wrong. The first and the third are addressed by PIS v12 and
the scheduled job; the second is not:

1. **It is not in the notice.** Section 4 of `privacy.html` describes what
   Google supplies "if you sign in", which reads as though Google Auth begins
   there. It begins on page load. *Addressed in PIS v12: sections 4, 6–8, 16
   and 17, in all three languages.*
2. **It has no stated lawful basis.** Section 3 rests the whole notice on
   consent, and this identifier is created before any consent is sought.
   **[CONTROLLER / DPO TO DECIDE: the basis for the identifier itself — it is
   what the access rules run on, so it cannot wait for consent — and whether
   storing its credential on the device is "strictly necessary" in the ePrivacy
   sense. The same question is already open for `canamed_stable_id` at R8; the
   two should be answered together.]**
3. **It was kept for ever.** Auto-deletion of anonymous users is an Identity
   Platform feature this project does not have. Checked in the Console on
   2026-08-25: the oldest anonymous accounts were 101 days old, never returned
   to, and still there (issue #347). *Addressed: the mechanism below runs
   nightly since PIS v12.*

*The mechanism.* `scripts/cleanup-anonymous-accounts.js` removes an anonymous
account that has gone 90 days without use, together with its `users/<uid>`
node. Its chat counters need no rule of their own: every one is swept on its own
clock within days (G7). Three properties matter for what may be told to
participants:

- **"90 days" is a floor, and the true bound is about 120.** An account that a
  LIVE session still names — as a member or as its creator — is not removed,
  because a session closed on its 89th day lives another 30 and would otherwise
  point at a UID nobody can sign in as. The notice must state the period with
  that qualification, not as a bare 90.
- **Only accounts POSITIVELY identified as anonymous AND idle are touched, and
  anything that cannot be shown is kept.** An account is deleted because its own
  record shows no sign-in provider and a readable last-refresh date that is old
  — never because a UID is absent from the listing, and never on a date that is
  missing or unreadable. The listing as a whole must contain signed-in accounts,
  or the run is refused. Each candidate is fetched again immediately before
  deletion and dropped if it has signed in or returned. A signed-in account is
  out of scope however long it has been idle; its retention is G8's subject.
- **Two things keyed by the UID are deliberately NOT deleted, and "everything
  recorded against the identifier is removed" must therefore not be said.**
  `scenarios/<uid>`: the client saves a scenario only for a signed-in user, so
  one found under an "anonymous" UID is treated as evidence that the account is
  not anonymous, and spares it. `reports/scenarios/<shareId>/<uid>`: a
  moderation report may concern content still published and not yet reviewed.
  **[CONTROLLER TO DECIDE: how long an unactioned report is kept, and whether a
  report outlives its reporter's account.]** Both remain under G8.

It also removes, for anonymous accounts that still exist, the session history
described in Annex I §5 — written for every anonymous joiner until 2026-08-25.

*What the job sends to the automation runner (Annex III, row 5).* For every
account, signed-in ones included: the UID, the three timestamps, and the **name**
of each sign-in provider. **No e-mail address and no display name** — the
listing asks Google for a partial response and aborts if anything else comes
back (`scripts/lib/auth-accounts.js`). In addition: the member and creator UIDs
of each live session; the keys of `users/` and `scenarios/`, and of each quiet
anonymous account's `users/` node (the words "history" and "profile", never
their contents); and the keys of the rate-limit tree — UID or session code, and
the time buckets. That is a new category crossing to the United States and must be added
to the transfer description in the same change that schedules the job.

*What a dry run against production established (2026-10-07, run 37576812113,
nothing deleted).* 338 accounts were listed — 336 anonymous, 2 signed-in — so
the service account may list accounts. No unrequested field came back on the
canary, on any page or on the re-check, so Google honours the partial-response
mask. Every anonymous account carried a readable last-refresh date. 185 were
idle past the window, and 119 database paths would have gone. **It found no
`users/` node without an account**, so nothing the pre-#348 bug wrote is beyond
the scheduled job's reach today.

*What the published period depends on, stated because none of it is in the
notice.* An independent fact-check of PIS v12 against the code (2026-10-07)
found no false statement about a person's data, and these dependencies:

- **Nothing monitors that the job runs.** This is G11, unchanged, and it now
  carries a published period: a disabled workflow (GitHub disables `schedule:`
  on a repository inactive for 60 days), a revoked secret or a lost permission
  leaves section 8 of the notice false with no signal. A failed run does mail
  the repository owner; a run that never starts does not. A live run prints an
  `Auth:` line; a dry run does not — that is the only check, and it is manual.
- **"About 30 days later at most" inherits the session purge's own
  dependencies.** While the backup interlock blocks session purges, sessions
  stay live and their members stay protected; and `closed/at` is written from
  the facilitator's device clock, which the rules do not bound, so a clock set
  ahead keeps a session — and its members' identifiers — for as long as the
  skew.
- **The account half refuses outright if the listing contains no signed-in
  account** (there are two today). That is deliberate: without one, a response
  that dropped the provider field would be indistinguishable from a project
  with no facilitators. But it means that if both ever go, every nightly run
  exits 3 and no anonymous account is removed until an operator intervenes. The
  counter sweep is a separate phase that runs first and is not affected.
- **The counter sweep has five minutes, for its reads and its writes together**
  (plus the timeout of whatever read or update is under way when they end). Any
  participant can mint counter identifiers, and any number of bucket names
  under their own identifier, so either could otherwise make the job outlast
  its timeout and delete nothing at all. When the time runs out, what was read
  is swept as far as time allows, identifiers with few stale buckets first, the
  rest is counted and the run exits 1; the next night starts at a different
  place in the list. Under such a flood the
  "about three days" in the notice does not hold for the counters not yet
  reached, and the only signal is that failed run (G11).
- **An orphan created LATER is only counted on schedule.** If an account is
  removed some other way (the Console), the `users/` node left behind is
  reported nightly and deleted only by a manual dispatch with `sweep_orphans`.
- **Five kinds of anonymous account are kept past 90 days by design**: one on
  an operator allowlist; one with a `profile` or `scenarios` node (which the
  owner can write, so a participant can exempt their own account); one with no
  readable last-use date; one whose uid is not well-formed; one whose
  `users/<uid>` node cannot be read. The notice
  states the first two by name and the rest as one class ("when it cannot be
  established when it was last used, or what is stored under it: in doubt,
  nothing is deleted"). Its first v12 draft said "kept longer **only** if" the
  first two held, which an independent review found false for the others; a
  test now fails if a new class of kept account appears without the notice
  being read again. The dry run found none of them.

*What is NOT established.* Recovery is
proven for a participant's **next page load** only (the SDK clears a stored
account whose reload fails, and the platform signs in afresh); a browser tab
left open across the deletion cannot be exercised on the emulator, which answers
a deleted account's token refresh differently from Google's documented
behaviour.

**The job was scheduled and armed in the same change that issued PIS v12**,
because a schedule without the notice is an undisclosed nightly transfer, and
the notice without the schedule states a period nothing enforces.
`tests/anonymous-identifier-notice.test.js` now fails if either moves alone.
**The retention and disclosure limbs close on the first completed live run. The
lawful-basis limb stays open until the controller decides it** — publishing the
identifier in the notice made the missing basis more visible, not less.

[CONTROLLER — DATE THE JOB WAS SCHEDULED: ____ ]

**G14 — (new, 2026-10-08). CORRECTED IN THE RULES; DEPLOYMENT TO BE CONFIRMED.
A session's configuration could be written by any signed-in visitor who knew
its code.**

A session carries eight configuration fields, each written once when it is
created: the controller named on the join screen (`controller`), the
facilitator's label (`workshopLabel`), and six that decide what the session
runs (`sections`, `sectionBodies/<slot>`, `modules`, `scenarioId`,
`scenarioCustomJson`, `scenarioRef`). The rule on each was "signed in, and not
yet written". Signing in is automatic and anonymous (G13), so the first writer
could be anyone who knew or guessed a session code — and because each field is
write-once, the session's creator could not then correct it.

The current create form always writes `controller` and `sections`, and writes
`workshopLabel` when one is typed. So on a session it created, four of the
content fields were open, and the label when left blank; on a session created
by the application as it was before 2026-09-03, the controller was open too;
and on one created before the section picker (end of July 2026), so was the
whole choice of content.

**What that allowed was measured**, on the Firebase emulator on 2026-10-08,
with the real create form and a second browser that knew only the code:

- *The controller.* On a session with none, the visitor's string was accepted
  and the join screen then read "*‹string›*, the data controller for this
  session, collects your first name or nickname…". A participant reading that
  screen was told a false controller at the moment of collection (GDPR
  Art. 13(1)(a)). See L1.
- *The content.* A `scenarioCustomJson` declaring another layout hid the case,
  the vignette and the patient chat from every participant who loaded the page
  afterwards; one with a malformed case stopped the page, leaving the
  participant on the welcome screen while the room had moved on. A
  `scenarioRef` did the same through a scenario the visitor had shared, and
  could go on being changed by them. On a session with no choice of content, a
  visitor could write the choice and the section it named, and the join screen
  announced that section as the session's content.
- *What was not affected.* A participant who did not reload saw no change.
  `modules` and `scenarioId` changed nothing a participant could see in a
  session that has a choice of sections. In such a session, and on the case
  screen — the one place it was measured — the simulated patient's
  instructions stayed the section's own: the visitor's text was not in what
  was sent to the language model. It was not measured on the welcome or
  closing screens. No personal data became readable, and nothing a participant
  had written could be altered, through any of these fields.

**What changed.** All eight can be written once, and only before the session
has a password — that is, during creation. Three of them (`controller`,
`workshopLabel`, `sections`) by the session's creator or, while the session has
no creator yet, by whoever is allowed to create one: the same rule the
recovery record has, because the application sends these together with the
creator's claim and the rule must not depend on which arrives first. The other
five by the session's creator and nobody else. In both rule trees. The
application itself was not changed.

**What this does not do.**

1. **It does not repair a session that already carries a visitor's value, and
   nothing in the database tells such a value from the creator's** — these
   fields record no author. The production database was not examined. The
   retention periods bound how long any such value can remain: 30 days after a
   session is closed, 90 days after it is created. **[CONTROLLER TO DECIDE:
   whether sessions created before the deployment date below are reviewed —
   in practice, a `controller` the facilitator does not recognise, or a
   `scenarioCustomJson` / `scenarioRef` the facilitator did not attach.]**
2. **A value written before the correction travels with its session.** The
   nightly backup takes the session whole, and the pseudonymised research
   export passes all eight fields through as written, with one exception:
   from transform version 2 it removes the author's account identifier from
   inside `scenarioRef` (`ownerUid`) and keeps the rest of that field (run on
   the export's transform; the export job itself was not run). Four of them
   are free text:
   `workshopLabel`, `controller`, `scenarioCustomJson` at up to 262,144
   characters, and each `sectionBodies` entry at up to 131,072. See R7.
3. **A code that no session uses yet can still be written to, in three of
   these eight fields** (and through the other open writes item 5 counts,
   which do not ask for a session to exist either). On a code with no creator
   and no password, a visitor can write
   `controller`, `workshopLabel` or `sections`. If a facilitator's creation
   later draws that code, it is refused at its own write of the same field and
   the facilitator sees an error and creates again; a field the facilitator's
   application does not write — a label left blank — would be carried into the
   session. The chance is the number of codes so prepared over 887,503,681,
   and the nightly deletion removes an undated session. The five content
   fields cannot be prepared this way.
4. **The binding is to the account that created the session, not to a
   person.** While the creation gate is off (its default), any visitor may
   create a session of their own and configure it; what they can no longer do
   is configure somebody else's. An ordinary password reset reopens nothing:
   it replaces the password, and the session still has one. The rules do
   leave one way back in, which the application never takes: whoever holds the
   session's recovery code can, during a reset, remove the password marker
   instead of replacing it, and the configuration is then open again — on a
   session that has a creator, to that creator alone; on one that has none
   (created before 2026-05-27), to whoever then claims it (read from the
   rules; not run).
5. **Seven other writes inside a session's rooms named no identity at all —
   CORRECTED IN THE RULES on 2026-10-14 by a separate change; DEPLOYMENT TO BE
   CONFIRMED.** A room's team name, its roleplay round, a call for help, the
   revealing of a case item (two paths), the room's event log, and replies to
   answers could be written by anyone signed in who knew the session code,
   joined or not.

   **What that allowed was measured**, on the Firebase emulator on 2026-10-08,
   with the application in every seat and a further browser that had never
   entered the code:

   - *A call for help.* The visitor's call appeared on the facilitator's
     dashboard with up to 200 characters of the visitor's text. The
     thirty-second limit between calls did not hold (cancel, then call
     again). **A real call raised by a room was cancelled by the visitor**,
     and disappeared from the dashboard.
   - *A revealed case item.* An investigation the case does not call for,
     revealed by the visitor, was answered at once by a participant's own
     application recording the score penalty for it. The visitor then removed
     the reveal; the penalty remained, and nobody in the room can remove one.
   - *The roleplay round.* Each participant's application changed that
     participant's own role and told them they had swapped seats — repeatably.
   - *Replies to answers.* A reply was written under a participant's name; a
     participant's real reply was rewritten; another was deleted.
   - *The team name* appeared on the room's score display and on the
     dashboard. *The event log*, which nothing displays, accepted an entry
     signed with the facilitator's name. *The older reveal path* changed the
     dashboard's count of findings for a room that had found none.

   No personal data became readable through any of the seven. What a visitor
   wrote under a participant's name is another matter: these nodes go to the
   nightly backup with the session, and the pseudonymised research export, as
   it stood on 2026-10-14, keeps them and replaces an author field by the
   pseudonym of whichever participant the text names (read from
   `scripts/lib/pseudonymise.js`; not run). An entry forged under a
   participant's name is therefore attributed to that participant in the
   research copy. See R7.

   **What changed.** Six of the seven can now be written only by a
   participant whose room claim names that room, or by the session's
   facilitator — its creator, or a co-facilitator who has proved its current
   password. The seventh, the call for help, can be written by a participant
   who holds a room claim anywhere in the session, or by the facilitator: see
   (d). In both rule trees. The application itself was not changed. The
   facilitator is included because the application has the facilitator write
   six of these without belonging to the room: a stage change is logged in the
   room's event log from the dashboard, a call for help is cleared from inside
   the room, and a facilitator who opens a room is given the room's own
   controls. Each was run before the rule was written.

   **What this does not do.**

   a. **It does not keep out a person who has the session code.** Joining a
      session asks for the code and nothing else. Such a person can join and
      then do everything listed above — in the one room they joined (and, for
      the call for help, in any room: see d), and as an entry in the
      facilitator's list of participants at the time they join (measured).
      That entry does not have to stay: its owner may delete it afterwards
      and keep the room claim, which is written once, so an account that is no
      longer on the facilitator's list can go on doing all of this (read from
      the rules; not run). The claim itself still records the account. The
      change
      binds a writer to a room; it is not a control on who may be in the
      session. That control is the session code, which is not secret (G3).
   b. **Inside a room, nothing belongs to its author.** A participant can
      still rewrite or delete another participant's reply, take back a
      revealed item, cancel the room's call for help, and rename the team.
      Nor are the contents of five of them sealed (the team name must be a
      text and the roleplay round a number; the other five accept fields
      beyond the expected ones), and one expected field of a reply has no
      length limit (measured: 200,000 characters accepted). Both are tracked,
      for both rule trees at once.
   c. **It does not repair a session that already carries a visitor's entry,
      and nothing in the database tells one from a participant's** — the
      author field is free text. The production database was not examined.
      The retention periods bound how long such an entry remains: 30 days
      after a session is closed, 90 days after it is created; longer in the
      backup and the research copy (R7). **[CONTROLLER TO DECIDE: whether
      research data from sessions held before the deployment date below needs
      a caveat on authorship.]**
   d. **The call for help is not bound to one room — DECIDED on 2026-10-14.**
      The application can show a participant a room their claim does not
      name: one who presses Leave and joins again in the same browser keeps
      their account and its room claim, but is placed afresh, and may be
      placed in another room (measured on 2026-10-08: twice out of two, with
      two rooms). Such a participant was already unable to save an answer
      there, and is not told — the application reports the answer as written.
      The call-for-help button was the one control that still worked for
      them, and the first version of this correction, which required a claim
      on the room itself, took it away; the independent review of that
      version held it to be a regression. **The decision: the call for help
      asks for a room claim anywhere in the session.** No participant who
      holds a room claim loses the button, and a visitor who has not joined
      is refused. Two limits. A participant with no room claim at all — the
      confirmation of their place itself failed — is still refused the call,
      where before this change it was recorded; no route through the
      application into that state has been shown, and the application tells
      such a participant that their place could not be confirmed. And for the
      participant placed in another room, the call is recorded but the entry
      the application makes for it in that room's event log is refused (read
      from the application and the rule; not run).
      **What is accepted in exchange: a person who has joined the session can
      raise or cancel a call for help in a room other than their own** — run
      on the emulator, and held by a test. [CONTROLLER — the decision was
      relayed to the author of this change by the session coordinating the
      repository's work, as the operator's; confirm it here: ____ ] The
      placement was corrected in the application afterwards: a participant
      who joins again is placed in the room their claim names, and a second
      tab of the same browser — one account, so one claim — is taken to that
      room. A browser still running an earlier version of the application
      keeps the old placement until it updates, so the decision above still
      has work to do. [CONTROLLER — DATE THE PLACEMENT CORRECTION WAS
      DEPLOYED: ____ ]

   [CONTROLLER — DATE THE SEVEN ROOM RULES WERE DEPLOYED: ____ ]

   The repository's tests list every write in a session that some way
   through its rule leaves open, so that the list cannot grow unnoticed. There
   are 16 in each rule tree (23 before the seven were corrected): the five
   creation writes; the deletion of the former password-reset node, which any
   signed-in visitor may do — and which, once the rules that moved the reset
   record are released (Annex II §3), removes at most a leftover, since no rule
   reads that node and no client writes it; until then it cancels a reset in
   progress; and ten
   that are open for a browser identity nobody has claimed yet — the
   participant list and the poll, and the eight room writes Annex II §2 names.
   **What is on record for the ten is less than the rules allow, and no
   decision has been recorded on the difference.** R3 accepts "a narrow window
   before identity bindings commit", and names one of the ten — the poll; the
   repository's notes extend that by analogy to the participant list, presence
   and the typing indicator. The ballots, the observer flag, the role choice,
   the two tests and the survey are in neither record. And it is not a window:
   an identity the writer invents is never claimed by anyone, so the write
   stays open for as long as the session does, to anyone signed in who has the
   code, in any room — an entry in the participant list (with a consent record
   of its own making), a ballot that is counted, and a test or a survey row.
   Read from the rules.
   **The research export does not filter these out** (run on 2026-10-08 on the
   export's own transform, with a made-up session; the export job itself was
   not run). It removes only what is keyed by a participant-list entry that
   does *not* record consent. A poll answer, a ballot, a test row and a survey
   row under an identity with no entry at all were all kept; and one forged
   entry recording consent was enough for a session in which no real
   participant had consented to pass the export's consent gate. Two limits:
   only closed sessions are exported, and all ten writes are refused once a
   session is closed, so such a row has to be written while the session is
   open.
   Correcting the seven changed none of this. Until the ten are settled, R3's
   "a participant with developer tools" understates who can do this: it is
   anyone with the code, in the session or not. **[CONTROLLER TO DECIDE: accept the
   ten as they are, with R3 reworded to say what they allow, or have them
   bound to a claimed identity; and whether the export should keep a row that
   belongs to no consenting entry.]**

[CONTROLLER — DATE THE RULES WERE DEPLOYED: ____ ]

## Residual risks accepted by design

*These are the items the Parties have considered and accepted for the supervised-
classroom context in clause 5.6. Clause 5.3's acknowledgement extends to these
only.*

**R1 — Whole-session visibility (within a session).** Any authenticated session
member can read the entire session subtree, including other rooms' structured
work and the full participant list. This is deliberate classroom transparency and
it is what makes cross-room observation and facilitator oversight work; it is
retained as designed. **But three consequences are not accepted:** the notice
currently suggests contributions are shown only "to others in that room"
(`privacy.html` §2) and must be corrected to say what actually happens; the test
and questionnaire nodes must be narrowed out of this grant (G2); and the
**free-text AI-patient chat has been removed from this grant entirely** —
✅ done 2026-07-24, PR #235, deployed.

> *Updated 2026-07-24.* The chat now lives in a top-level `roomChat/` tree with
> its own per-room read gate (room members + the facilitator). Note for anyone
> reasoning about the remaining nodes: the chat was **already** subject to a
> room-scoped `.read` rule before this change, and that rule restricted
> **nothing** — RTDB `.read` cascades from `sessions/$sessionId` and cannot be
> revoked at a deeper path. Narrowing G2's test/questionnaire nodes therefore
> **cannot** be done by adding a deeper rule either; those nodes must be moved
> out of the session subtree the same way, or the residual risk accepted and
> disclosed.

**R2 — Certificate identifiers and the name hash — corrected.** v0.1 stated that
"enumeration is impractical only because the client identifier carries about 80
bits of entropy". **That was wrong and is corrected here** — twice over. The
`clientId` input is **64** bits, not 80 (`new Uint8Array(8)`); and the input
entropy was never the binding constraint anyway, because `canamedCertId()` feeds the seed through `hashStr` — a
cyrb53-style **non-cryptographic** hash yielding roughly 53 bits — and then emits
**10 Crockford base-32 characters, so the identifier keyspace is at most 2⁵⁰**,
enforced by the rule regex. The record is `".read": true` with **no
authentication**. So: certificate IDs are ≤50 bits, produced by a **public,
deterministic, non-cryptographic** function of the (non-secret) session code and
the participant's client id, and are world-readable by exact ID.
**Recommended fix:** adopt the cryptographically-random `randomCredentialId()`
that already exists in `pure-utils.js` and is never called. Separately, the stored
name hash is **unsalted by design** and sits beside the plaintext session code, so
it can be tested offline against a small candidate list for a known cohort. The
notice's statement that "only a one-way hash of your name is ever stored" is
literally true but incomplete.
*(Related documentation defect: `CLAUDE.md` described certificate IDs as
"crypto-random high-entropy" in two places — once as an accepted residual risk.
✅ **Corrected 2026-07-24**: both claims are now marked false, the acceptance is
**withdrawn** pending a decision, and the finding is recorded as the fifth
Phase-4e gap. This R2 analysis was independently re-verified against the code on
the same date and is accurate: `randomCredentialId()` is defined **and
unit-tested** in `pure-utils.js` but has no production caller; `resolveCertId()`
([script.js](../script.js) ≈7331) uses the deterministic `canamedCertId()`.)*

> **Why the recommended fix is not a one-liner.** The determinism is load-bearing:
> re-downloading a certificate must yield the **same** ID, or the write-once
> `credentials/` entry stops matching and each download mints a second credential.
> Adopting `randomCredentialId()` therefore requires persisting the minted ID per
> participant so a re-download reuses it. That is a small data-model change, not a
> swap of one function for another.

**R3 — Room assignment and first-write races.** A participant with developer
tools can reassign rooms, and there is a narrow window before identity bindings
commit in which a peer could write another participant's qualitative poll answer.
Both are accepted on the supervised-classroom assumption. **If poll data feeds
research analysis, poll integrity should be bound to identity ownership first.**

**R4 — Module A scoring is client-writable** within bounded limits and room
membership. Accepted because the activity is formative, not assessed. **If it
ever becomes graded, scoring must move server-side.**

**R5 — App Check is not enforced.** See Annex II §6. The database rules are the
real boundary.

**R6 — Third-party script claims — scope corrected, and the COOKIE half is now
resolved.** The notice's "no third-party cookies, no tracking pixels" claim used
to sit alongside a live reCAPTCHA integration that set persistent cookies. Since
2026-08-21 reCAPTCHA is consent-gated and not loaded, and the claim was measured
against the live site on 2026-08-22: `document.cookie` was **empty** on the
application page.
**Do not mark this resolved.** What that shows is narrower than the sentence
claims: no *script-visible* cookie on *our own origin* during *the loads tested*.
The sentence asserts no third-party cookies at all, and `document.cookie` cannot
see `HttpOnly` cookies or anything set on another origin — so the claim is
**unrefuted, not verified**. Verifying it needs `Set-Cookie` inspection across
`gstatic.com` and `identitytoolkit.googleapis.com`.
**The reCAPTCHA half is separate and IS settled:** no request reached any
reCAPTCHA endpoint, so it set nothing. That conclusion rests on the absent
request, not on the cookie check, and should not be bundled with it.
**The evidence has a known limit.** `document.cookie` sees script-visible cookies
on our own origin only: not `HttpOnly` cookies, and not anything set on
`gstatic.com` or `identitytoolkit.googleapis.com`. Confirming the claim to a
standard that would survive challenge needs `Set-Cookie` inspection across those
origins. The reCAPTCHA half needs no such work — no request reached it, so it
set nothing.
The SCRIPT-ORIGIN half stands: Google script still loads on the **application
page** (`www.gstatic.com`, plus `identitytoolkit.googleapis.com` for anonymous
sign-in on every visit) and, via the Firebase SDK, on the
**certificate-verification page**; `privacy.html` and `compliance.html` load no
Google origin at all.
The `verify.html` leg additionally discloses a **non-participant's** IP address to
Google with no notice — see clause 2.4.

**R7 — Free text survives pseudonymisation (re-identification vector).** The
research export drops chat but exports **verbatim** the five 2,000-character
questionnaire items, the room answers and replies, the Module A hypotheses and the
280-character poll free text. In a small cohort, a student's own writing can
identify them, and the questionnaire items may also identify the facilitator. The
Controller must weigh this in its DPIA. Under APPI the export is neither
仮名加工情報 nor 匿名加工情報 and remains 個人データ (Annex V.10).
**Recommended fix (not accepted as permanent):** apply the same drop-or-review
treatment to the long free-text items as to chat, or hold the export to a
reviewed-release process.

> **The list above is shorter than what passes — measured 2026-10-08, and
> still not complete.** Every field `database.rules.json` declares in a
> session was run through the transform with a marker in it. Besides the items
> named above, these reach the export as written: the facilitator's
> `controller` and `workshopLabel`; the authored scenario
> (`scenarioCustomJson`, up to 262,144 characters, and each `sectionBodies`
> entry, up to 131,072); a room's `teamName` and its call-for-help message
> (200); the tag on a manual score (60); the text of a *deleted* answer
> (1,000) and the superseded wording kept with every *edited* answer or
> hypothesis (`edits/<id>/text`, 1,000); and the three links (`teamsLink`,
> `questionnaireLink`, `preQuestionnaireLink`). None of that was changed on
> that date. The links deserve a separate look by whoever reviews this item: a
> meeting or form link can carry identifiers of the organiser's account inside
> the address, which was not examined here.
>
> **One field on the first version of this list did not belong on it, and the
> mistake is the lesson.** "The payload of a room event" was filed here as free
> text. It is not: the client writes a JSON object into it, with the author's
> display name and university, and the facilitator's name on a manual score.
> The marker test could not see that — it filled the field with a marker
> instead of with what the application writes. An independent reviewer reading
> the client found it. Those names are now scrubbed (R10); what remains free
> text inside a payload is the call-for-help reason and the score tag, and an
> admin audit payload holds a room name and two stage numbers.
>
> **And a rules-derived list cannot see a node the rules no longer declare.**
> A session created before a rule was removed keeps the data that rule
> guarded. Read from the rules' history: the per-prompt reply lists
> (`promptReplies`, `exchangeReplies`, 600 characters each) still pass as
> written where an older session holds them. The session mail queue, which
> held e-mail addresses, is the one such node that was an identifier; it is
> dropped since transform version 2 (R10).
>
> **Transform version 3 narrows WHOSE free text passes, not how.** From the
> first file carrying `transformVersion: 3`, the free text above is exported
> only where the record can be shown to be an included participant's (G1): an
> answer, edit, deleted answer, hypothesis, reply, poll answer or
> questionnaire answer of a participant who declined, withdrew, or has no
> account-bound participant-list entry is removed, and so is a call for help
> in such a person's name — with the exception stated in G1: the name-only
> records (events, reveals, triage choices, calls for help) of a participant
> who is not included and is bound to no account are kept as an included
> namesake's, if one exists — the price of not letting an unbound row, which
> anyone holding the session code can write, remove an included participant's
> records. A room's `teamName` is removed outright — free text
> with no author recorded. What an included participant wrote still passes
> as written, and so does the facilitator's text (scenario, labels, score
> tags, links). The legacy per-prompt reply lists are now filtered the same
> way, by the `clientId` that keys each reply (run). This item is otherwise
> unchanged.

**R9 — No Art. 28 contract with GitHub, accepted by the Processor and put to
the Controller (2026-09-02).** GitHub, Inc. processes personal data on the
Processor's instructions — the scheduled retention, credential-expiry and
cost-monitoring jobs run on GitHub Actions runners in the United States — and
**no Art. 28(3) contract governs it**. See Annex III row #5 for the four
primary-source supports; in short, GitHub's DPA is confined to services under a
"written and executed agreement" forming part of a Customer Agreement covering
a "legal entity's use", the Terms of Service that govern this account contain no
Art. 28 language at all, and GitHub's Privacy Statement casts it as **Controller**
for direct users. A paid self-serve plan probably does not change this and must
not be bought on the assumption that it does.

⚠️ **THIS IS AN ACCEPTED NON-COMPLIANCE, NOT A RESOLVED ITEM.** Art. 28(3) is
mandatory and nothing substitutes for it — not the adequacy decision, not
minimisation, not the absence of harm to date. Recording it here makes the
position documented, reasoned and reviewable; it does not make it compliant, and
this entry must not be cited as though it did.

⚠️ **THE PROCESSOR CANNOT ACCEPT THIS ALONE.** Clause 6.3 imposes the
sub-processor flow-down on the **Processor for the Controller's benefit**, and
Art. 28(4) leaves the Processor fully liable for its sub-processors. So what is
recorded here is the Processor's operational decision **and a disclosure**: the
item is closed only if the **Controller** accepts it in signing, having seen the
conflict flagged at clause 6.3. Until then it is disclosed, not settled. It must
also appear in the CER Unicaen dossier and in the Controller's record of
processing, not solely in this annex.

**What is NOT at issue.** The international transfer is separately lawful:
GitHub, Inc. is an active EU–U.S. Data Privacy Framework participant whose
certification expressly covers "GitHub Free and Subscription Users Data", so the
transfer rests on the Commission's adequacy decision of 10 July 2023 (Annex IV).
Adequacy answers *where* data may go; it supplies no Art. 28 contract. Keep the
two apart — conflating them is the error this analysis began with.

**Why acceptance is nevertheless proportionate today**, and each limb is a fact
that can be checked rather than an assurance:
- The platform is **pre-pilot**: four sessions existed on the date of this entry.
- What the jobs read has been minimised to **session identifiers and two
  lifecycle dates per session**, plus the `credentials` records. ~~No session
  bodies have reached a runner since PIS v7 (2026-09-01/02)~~ — before that, two
  jobs copied the whole identified tree daily.
- ⚠️ **The struck sentence was never true, and this acceptance was given on
  it.** First, by design: the backup and the research export went back on a
  nightly cron on 2026-09-01 (#363), on GitHub-hosted runners, and each reads
  the whole identified tree on the runner before it uploads to Scaleway (the
  export builds the name → pseudonym linkage table there too). Bodies have
  therefore crossed every night since, and still do. The notice disclosed where
  the copies are KEPT and, in section 7, denied that content crossed; PIS v12
  corrects that. Second, by mistake: the data-rights monitor was merged with a
  daily cron on 2026-09-03, first ran on 2026-09-04, and enumerated sessions
  with the deep reader, so it copied `sessions` and `orgs` whole — names,
  answers, votes and everything else kept inside a session; not the free-text
  chat of any session created since 2026-07-23, which lives in the top-level
  `roomChat/` tree and was not read (a session created before that date kept
  its chat inside `sessions/` until it was purged; whether one still existed
  in September was not checked) — to a
  runner on each of its 34 runs, the last on 2026-10-07 (#431 then replaced the
  read with a keys-only listing). It used only the withdrawal paths. Nobody saw it because the "daily jobs" the notice
  test checked were a hand-written list the monitor was never added to; the
  rule is now derived (`tests/ops-transfer-notice.test.js`: any scheduled job
  that reads session bodies must be one of the two disclosed full copies). PIS
  v12 section 6 admits the month, and lists what was missing besides: the
  monitor reads the withdrawal and erasure ledgers (a session identifier, the
  person's technical identifiers, a date, what was asked, and on an erasure
  record the operator's note of the reason — free text on `main` today, so an
  operator could put a name there; #437 restricts it to five fixed strings). **[OPERATOR: the
  acceptance below was given on "no session bodies since 2026-09-01". Re-read
  it against the facts: bodies cross every night for the two full-copy jobs,
  and crossed daily for a month for a third job that did not need them. Say
  whether it stands.]**
- ⚠️ **That limb WIDENED in 2026-10, and this acceptance has not been given
  again on the wider facts.** The anonymous-account retention job (G13) adds,
  nightly: every Auth account's UID with three timestamps and the names of its
  sign-in providers, the member and creator UIDs of each live session, the UIDs
  on the two operator allowlists, which UIDs have a `users/` or `scenarios/`
  record, and the keys of the rate-limit tree. Still no session body, no name and no e-mail
  address — but identifiers of every account holder now cross, not only session
  codes. **[OPERATOR TO RE-AFFIRM OR WITHDRAW THE ACCEPTANCE ON THE WIDER
  CONTENT.]**
- Job logs carry no PII by configuration (`CLEANUP_QUIET=1`), so the world-
  readable Actions logs of a public repository do not expose session codes.
- The processing is ordinary infrastructure execution, not analysis: GitHub is
  running our code, not deriving anything from the data.

⚠️ **The honest counterweight, which the Controller must see.** Six workflows
write the **Firebase admin service-account key** to the runner. The Admin SDK
bypasses the database rules, so that credential can read and write the entire
identified tree — free-text chat included — and Storage. The minimisation above
narrowed what the code reads; it did not and could not narrow the credential. So
the *actual* data handled is small, while the *potential* access is total, and it
is exactly that combination — total technical access, no contractual constraint —
that Art. 28 and Art. 32 exist to address. Do not present the minimisation
without this.

**Exit routes remain open and are cheaper than they look.** Moving the four
scheduled jobs to an EEA host (Scaleway is already an authorised sub-processor
with a DPA in force) or to a self-hosted runner would remove this gap *and* the
US transfer; a self-hosted runner would additionally keep the admin credential
off third-party hardware. GitHub Enterprise Cloud would also cure it and is
plainly disproportionate at this scale.

**Review triggers — any one of these reopens this item:**
1. **Before any real-participant cohort.** This acceptance is calibrated to a
   pre-pilot platform and does not carry over to live research use.
2. Any expansion of what the jobs process — in particular, restoring a job that
   reads session bodies, which `tests/ops-transfer-notice.test.js` would surface.
3. Any change in GitHub's terms, or evidence that the DPA does reach this
   account after all.
4. Loss of the DPF adequacy basis, which `tests/github-dpf-currency.test.js`
   flags 90 days ahead — that would leave the transfer *and* the contract
   unsupported at once, which is a materially different position.

✅ **The clause 6.3 covenant conflict this item created is RESOLVED as of
2026-09-02 — see the new clause 6.3.1**, an express carve-out in the
operative text. That repair is a drafting one and changes nothing here: the
acceptance still requires the **Controller's** signature to close, the four
review triggers below still apply, and the item is still an accepted
**non-compliance**. If the Controller declines the carve-out, 6.3.1 is struck
and the jobs must move — the routes are named in this item and in 6.3.1.

**R8 — Persistent research identifier in the browser (new).**
`canamed_stable_id` is **two identifiers under one name**: for anonymous
participants a **64-bit** random value in `localStorage` (per-device); for
signed-in participants the **Firebase auth UID**, which is not random, follows
the person across devices, and is directly joinable to their account and email
(see clause 4 for the full split). Either way it persists across
tabs and refreshes, is cleared on sign-out and account deletion
(`resetStableId()`), and is written into `pool` and the test/questionnaire
records and used as the key of each ballot (not into answers — corrected
2026-10-08, see Annex I §5). It exists — in the words of its own code comment —
so researchers can **"deduplicate participants across sessionStorage resets"**:
one person's rows across the tabs and reloads they went through. *(This item
said "across sessions" until 2026-10-08. The comment does not say that, and
the study protocol joins nothing across sessions — the difference matters for
item 3 of R10.)* Across sessions it persists
unconditionally for a signed-in participant; for an anonymous one only until
they leave through "Leave", "use a different session" or "forget this session",
or (since shell v226) until somebody else joins in that browser, each of which
clears it. Somebody else: under another name than the last one, or, in the same
session, on answering "No" to "Is this you?". The same question is asked when an
account is signed in under another name; "No" offers to sign it out, and nobody
joins while it stays signed in.
It serves a research purpose, and it keys each ballot so that a person has one
vote. The notice describes it since PIS v17 (section 17). **[CONTROLLER / DPO TO DECIDE its lawful basis, and whether it should
be set only for participants who ticked the research box.]**
**It is also in the pseudonymised research export, as written** — the one
identifier that export still keeps. Where, why it need not be, and what that
means for a signed-in participant, is R10 item 3.

**R10 — (new, 2026-10-08). CORRECTED IN THE TRANSFORM (version 2); THE FILES
ALREADY WRITTEN ARE NOT. The "pseudonymised" research export carried real
names, account identifiers and, where a session held any, e-mail addresses.**

*How this was found.* On 2026-10-08 the transform
(`scripts/lib/pseudonymise.js`) was run on sessions built from every field
`database.rules.json` declares, which found the account identifiers in (b). An
independent review of that work, reading what the application actually writes,
then found (a) — the larger defect, which the first pass had filed under "free
text" — and pointed to (c). Everything below marked "run" was run against the
transform or the real export job; nothing in the archive was opened and the
production database was not read.

**(a) Real names, inside a string.** The application records each room event
as an envelope `{ kind, by, at, payload }`, and `payload` is a JSON object
*serialised into a string*. For every answer, edit, deletion and hypothesis it
holds the author's **display name and university**; for a manual score, the
**facilitator's name**. The transform rewrote the `by` beside the payload and
never opened the string. Run: the same event came out as `"by": "Student-A"`
next to `"payload": "{\"by\":\"Ann Dupont\",\"university\":\"Caen\", …}"`. That
holds for **every participant who contributed, including those who had declined
research use**, and it has been so since the first export — the code that
writes the name is in the repository's first commit. The 2026-05-30 review that
"closed" the name leaks did not see it, and neither did any test: every test
checked fields, and this is a field inside a field.

**(b) Account identifiers (Firebase auth UIDs).** Since 2026-07-23 the
transform has dropped the two tables that bind a browser identity to an account
and rekeyed `members`, on the stated ground that an account UID is the same in
every session and is the key of the account record. Three other places hold
one, and each reached the export as written:

| Field | Whose account | In the rules since | In which files |
|---|---|---|---|
| `creatorUid` | The facilitator who created the session — not a research participant | 2026-05-27 | Every session the application created |
| `scenarioRef.ownerUid` | Whoever authored the scenario; for a *shared* scenario, a person who was not in the session | 2026-05-29 | **Few.** The application stopped writing `scenarioRef` on 2026-07-31, when sessions moved to picked sections. It is in a file only for a session created before that (or from a browser still holding the older application), or where a visitor wrote one — the rule is "signed in, and not yet written" |
| the key of each `roomOf` entry | A participant, with their `clientId` inside the entry — the join the dropped `clientMapping` table held, the other way round | 2026-08-03 | Sessions created from that date |

For `roomOf`, run on the earlier transform: the entry of a participant who had
declined was removed **where `clientMapping` bound their browser to their
account**, and kept otherwise; a consenting participant's was always kept, and
so was that of an account with a room claim and no pool row.

**(c) E-mail addresses, in a node the rules no longer declare.**
`sessions/<code>/mail/<id>` held `{ to, subject, text }` for the transactional
mail function. The function, its rule and its client code were removed on
2026-09-24; a session created before that keeps whatever queue it had for as
long as the session lives, and the transform passed it through. Whether any
session in production ever held one was **not** established — the feature
existed from May to September 2026.

**What that means for a reader of a file.** For (a), nothing more is needed:
the name is in the file. For (b), an account UID is not a name, but there are
several short ways from one to a person, and this list is what an assessment
should start from:

- it is identical in every session, so a participant's "Student-A" in one
  exported session and "Student-C" in another could be matched — which the
  export's own note said could not be done;
- whoever can read the project's account list goes from a UID to the account
  and, for a signed-in account, its e-mail address — today, the operator;
- **every member of a session can read that session's `pool` (display names)
  and `clientMapping` (browser identity → UID)** while the session is in the
  database (Annex I §5), and membership is self-claimed while it is open;
- **the session's creator can download a roster** whose columns are
  `uid, email, name, university, recorded_at`, written for signed-in
  participants who consented to research — the same population as the export;
- for the facilitator, `creatorUid` and `created/by` (their display name) are
  both readable by any signed-in visitor who knows the session's code (read
  from the rules — Annex II §2);
- for the author of a *shared* scenario, the shared library holds their UID
  beside their display name — or, where they have none, their **e-mail
  address** — readable by any signed-in user.

And the facilitator, the scenario author and participants who declined are
data subjects of this export whom its Art. 30(1) record did not list
(`record-of-processing.md`, §2A).

**What changed — transform version 2.**

- A `payload` is parsed, scrubbed by the same rules as the rest of the tree,
  and written back. One that is not what the application writes is
  **removed**: longer than the 500 characters the application cuts a payload
  at, not readable as JSON, or JSON that is not an object (a list is not
  one). What cannot be opened cannot be scrubbed — and a payload nested
  thousands of levels deep, which a visitor holding the session code could
  write under a key the rules do not check, stopped the first version of this
  correction, and with it the whole export (found in review, run, corrected
  before it shipped). Only `payload` is opened —
  an authored scenario is JSON in a string too, and its `name` keys are the
  case's characters.
- `creatorUid`, `ownerUid`, `roomOf` and the session's `mail` are **dropped**.
  `creatorUid` is dropped rather than replaced by a pseudonym: a session has
  one creator, so a stand-in would be the same constant in every session, and
  the one thing it could convey — which participant, if any, the creator also
  was — singles the facilitator out. `scenarioRef` keeps `scenarioId` and
  `source`. `roomOf` is dropped rather than rekeyed like `members`: one account
  can stand behind two pool rows (two students sharing a browser), the entry is
  written once per account, and rekeying then put one student's pseudonym on
  the other's row (run). Nothing is lost — each pool row carries its room.
- The walk now continues beneath a rekeyed `members` map, where it used to
  stop.
- **A file states which transform wrote it** (`transformVersion: 2`), and its
  note says what a file without that field also carries.
- Nothing downstream read a dropped field: the scripts that use `creatorUid`
  read the database or the identified backup, never this export.
- The repository's tests now (i) **run the real export job** against an
  in-memory database and read the file it writes, and (ii) derive from the
  rules the positions that hold an account UID and run the transform on each.
  (ii) **narrows the gap and does not close it**: it cannot see a field the
  application writes that no rule names, a node the rules no longer declare, a
  UID under a name that says nothing, or a name inside a string. Two of the
  three defects above are of exactly those kinds.

**What this does not do.**

1. **It does not change a file that was already written, and those files hold
   names.** Every file without a `transformVersion` field is affected; the
   first unaffected file is the first one that carries it, which is *not*
   fixed by this document's date — the job runs nightly on whatever the main
   branch holds. The job's run list shows 37 runs, all successful, from
   2026-09-02 to 2026-10-07 (the newest wrote a file of 4 sessions and 5
   participants), and 85 successful runs to the earlier Google bucket from
   2026-05-30 to 2026-08-26. Each night's file holds every closed,
   research-consented session then in the database, so one session appears in
   many files. **[TO VERIFY: that the Scaleway bucket carries the 90-day
   lifecycle rule — the repository holds the rule file written for the Google
   bucket and no record of it being applied to this one; and whether the
   Google bucket and its contents still exist now that billing is closed.]**
   Files written up to and including 2026-07-23 also carry both mapping tables
   whole, and participants regardless of research consent (G1). A copy taken
   out of the archive for analysis is outside every lifecycle rule — the
   research dataset's stated retention is five years after publication.
   **[CONTROLLER OF THE EXPORT (the operator — clause 2.6) TO DECIDE: whether
   the stored files are deleted now, rewritten, or left to expire; whether any
   copy was taken, and by whom; and whether this must be recorded or assessed
   as a personal data breach (clause 9) — real names of participants,
   including participants who had refused research use, were written nightly
   into a file described as pseudonymised.]** No tool that rewrites a stored
   export exists; none was written. One practical consequence for whoever
   rewrites or searches them: an erasure request arrives by account UID, and
   in a version-2 file nothing links an anonymous participant's rows to a UID
   — only the identified backup's `clientMapping` does, for as long as that
   backup is kept.
2. **A participant who declined research use was not erased from the file —
   corrected in transform version 3, not in the files version 2 wrote.** What
   they wrote into a room's shared lists was exported, with the name redacted
   and their `clientId` beside it, and so was everything written under an
   identity with no participant-list entry. Version 3 keeps only what can be
   shown to be an included participant's (G1, with what was run and what it
   still does not do). A version-2 file holds what version 2 let through; R10
   item 1's question covers those files too.
3. **`stableId` is still exported, as written — and that is a choice still to
   be made, not a constraint.** It came through (run) in
   `pool/<clientId>/stableId`, in each test and questionnaire record, and as
   the key of each ballot; the application has not written it into `poll`
   since 2026-06-16, and never into answers. For a signed-in participant it is
   their account UID — so for that participant the export still carries
   exactly the identifier this item removes elsewhere. An earlier version of
   this item said that replacing it "would break the join the protocol depends
   on". **That was wrong.** The pre-test, the post-test and the wrap-up
   questionnaire all sit inside one session, so a stand-in assigned per
   distinct `stableId` per session keeps every one of those joins, and removes
   both the cross-session link and the raw UID (run, as a prototype applied to
   the transform's output and not part of the repository: one signed-in
   participant across two tabs came out with one stand-in on both pool rows,
   the pre-test, the post-test, the questionnaire and the ballot, and no UID
   left in the file). The only join it would break is the one the
   protocol *plans* to a questionnaire held outside the platform, through a
   printed code derived from the `stableId` — an unticked item in the
   protocol's own checklist, and a code the application does not show. So the
   real question is whether that planned join is still wanted, and if so
   whether the export should carry the derived code rather than the raw value.
   **[CONTROLLER / DPO TO DECIDE, with R8. Not changed here: it alters the
   study's join key.]**
4. **The facilitator's own "pseudonymised" archive is a different transform:
   it removes no account identifier at all, and it has the same name leak.**
   The dashboard's "Pseudonymise names in export" tick-box calls
   `pseudonymiseTree()` in `lib.js`, which replaces names where a whole value
   equals one. Run on sample sessions: `creatorUid`, `scenarioRef.ownerUid`,
   the keys of `members` and `roomOf`, and both mapping tables all came
   through; a participant who declined keeps their row; and **an event's
   payload came out with the author's real name inside it**, exactly as in (a).
   Its code comment says it matches the nightly export's strategy; it stopped
   matching on 2026-05-30, and has removed no UID since the nightly one began
   to on 2026-07-23. It produces the Controller's own copy of its own session,
   in the Controller's browser — but the code describes the file as "meant to
   be shareable", and a facilitator who ticks the box has every reason to
   believe it. Not changed here: it is part of the application the browser
   caches, and needs its own release.
   **Corrected in the application (2026-10-15), for names and account
   identifiers only; it reaches a facilitator's browser with the release
   that carries it.** The archive now opens an event's payload and replaces
   the names in it, writes `REDACTED-NAME` for a `by` or `name` that is no
   participant's (the facilitator's own, or a participant whose row is gone),
   drops `creatorUid`, `scenarioRef.ownerUid`, `roomOf`, both mapping tables
   and the old mail queue, and keys `members` by pseudonym. **Still as it
   was:** a participant who declined keeps their row (the archive applies no
   consent filter: it is the Controller's own copy), `university` is not
   bucketed, the session's `controller` and `workshopLabel` (free text,
   often the facilitator's name and institution) and every other free-text
   field are carried as written, and `stableId` is carried as written — for a
   signed-in participant, their account UID — as in the nightly export
   (item 3). "Names" above means the `by` and `name` fields and the names
   inside a payload, nothing wider.
5. **`scenarioId` still says which scenario ran.** For a *shared* scenario the
   library lists it with its author's UID and display name or e-mail address —
   by the author's own choice to share it (read; not run).
6. **The per-tab `clientId` still keys the pool**, and marks each contribution
   as `cid`. It is random per browser tab, but it lives in `sessionStorage`
   and is not cleared on leaving a session, so a tab that joins a second
   session without being closed carries the same value into both (read from
   the client; not run).
7. **`members` is still keyed by one pseudonym per account**, the last pool
   row's. Where one account stands behind two pool rows, that key is one of
   the two — and where both rows share a display name, it is a pseudonym no
   pool row carries (run). Not an identifier; a data-quality defect for
   whoever counts members.
8. **Free text and links pass as written.** R7, whose list was extended the
   same day.

[OPERATOR — DATE OF THE FIRST FILE CARRYING `transformVersion: 2`: ____ ]
[OPERATOR — DATE OF THE FIRST FILE CARRYING `transformVersion: 3`: ____ ]

---

## Open questions and drafting rationale

*This section records points where reviewers of the draft disagreed with the
text, or where the text deliberately stops short of a conclusion. It exists so
that a later reader does not "re-fix" something that was considered, and so that
no factual gap gets closed by guesswork.*

**Q1 — Is an explicit `.read: false` needed on `metrics/`?** A reviewer proposed
adding one "so the invisibility is deliberate, not accidental". The text keeps its
position that the path is **already unreadable**: Firebase Realtime Database rules
do not cascade permission downward from a denial, and the root is `.read: false`,
so a path with no rule grants nothing. Adding the explicit rule is **documentation
value, not a control change** — it is recorded that way in G7. The real defects at
that path are its invisibility to Art. 15 flows, its absence from the notice, and
the lack of a TTL.

**Q2 — The linkage-table retention inconsistency.** A reviewer read the script
header's reference to a "6-month linkage-destruction commitment" as contradicting
the 14-day lifecycle and asked which is "wrong in a signed document". Fourteen
days is **stricter** than six months, so the operational exposure is *lower*, not
higher; the defect is a documentation inconsistency. Additionally, **no six-month
linkage commitment could be found in `privacy.html`**, so what was published is
itself unverified. Clause 10.3 carries this as a `[TO VERIFY]` rather than
asserting either figure.

**Q3 — Whether the consent mechanism is legally invalid.** A reviewer concluded
that the mandatory workshop checkbox means "the workshop processing currently has
no lawful basis at all". The factual premise is verified and stated in
clause 3.6(a) (the checkbox is a hard gate on Join). The **legal conclusion is
not asserted** — it depends on facts outside the code (whether attendance is
curricular or elective, what alternatives exist, national implementations of
Art. 6(1)(e) for public universities) and is a judgement for the Controller's
counsel and DPO. The draft flags it, sets out the commonly proposed alternative
basis structure, and requires a documented position before signature. Asserting
unlawfulness in a draft neither Party's counsel has reviewed would be the same
error in the opposite direction.

**Q4 — Whole-session visibility: risk or defect?** A reviewer asked to reclassify
R1 wholesale from "accepted by design" to a blocking fix. The text **splits** it:
cross-room visibility of collaborative work is a genuine pedagogical design
choice and stays in R1; but the **test and questionnaire** nodes — which
participants are told are anonymous, and which contain 2,000-character personal
reflections including evaluations of the facilitator — are moved out into
**G2 (BLOCKING)**. The distinguishing principle: transparency about shared
classroom work is defensible; a false statement made at the moment of collection
is not.

**Q5 — APPI cloud exception for Google and GitHub.** A reviewer proposed
classifying Google's RTDB/Hosting/Storage as falling within the PPC "cloud
exception" (no Art. 28 provision; 外的環境の把握 instead). Annex III records this
as a **candidate** classification marked `[TO VERIFY]`, not as a conclusion,
because the exception turns on the **actual contract terms** (whether the provider
is contractually barred from handling the data) — which cannot be read out of this
repository. For GitHub the draft goes further and records that the exception is
**doubtful**, because the runner materially handles the data (clause 12.1).

**Q6 — "Google scripts load on every page".** v0.1's Annex II §4 and R6 said this.
Verified and **corrected**: `privacy.html` and `compliance.html` reference no
Google origin; the application page and `verify.html` do. Recorded here so the
broader claim is not reinstated.

**Q7 — The client-side `?llm=0` opt-out.** It exists and is sticky per browser,
but it is deliberately **not** presented anywhere in this DPA as a controller
control, because any participant can undo it and it does not bind the deployment.
Clause 6.5 says so explicitly.

**Q8 — Certificate registry: Art. 26 joint controllership?** Clause 2.4 raises
this as a question for counsel rather than deciding it. The registry is
operator-run, world-readable, outlives the session and is not the facilitator's to
delete — which points away from processor status — but whether the facilitator
co-determines the purpose (issuing verifiable attendance certificates for its own
students) is a legal judgement.

**Q9 — Executed SCCs.** A reviewer correctly noted that Chapter V is "drafted by
cross-reference, not by instrument". A draft cannot annex an executed instrument.
Annex IV-A is therefore a named, empty slot to be completed. **It was
restructured on 2026-08-20 to stop assuming every route is an SCC route:** the
table also carries Art. 45 adequacy rows and a certification-based Data Transfer
Solution, neither of which has anything to sign, so demanding “executed SCCs
before any transfer” would have made adequacy routes unsatisfiable on paper.
Annex IV-A now sets out what evidence each route type requires — Art. 46 SCCs,
Art. 45 adequacy, a certification-based Data Transfer Solution, and the separate
UK Addendum/Agreement record for UK restricted transfers — and
clause 12.7 conditions each route on the evidence appropriate to it.

**Q10 — Items deliberately left as `[TO VERIFY]` rather than resolved.** The
current PPC report deadlines and the extended final-report window (clause 9.4);
the article numbering governing national university corporations under APPI
(clause 1); the 2023 scope claim about the EU–Japan arrangement (clause 12.2); the
French age of digital consent (clause 3.6(e)); the exact Hugging Face legal entity
and location (Annex III); whether the Hugging Face account can be pinned
(clause 6.4); and every sub-processor DPA/SCC status (Annex III note). None of
these can be settled from the source code, and none has been guessed.

---

## Change log

| Version | Date | Change |
|---|---|---|
| 0.1-draft | 2026-07-23 | Initial AI-assisted draft against codebase HEAD `4e32585`. Unreviewed. |
| 0.2-draft | 2026-07-23 | Revision after four independent critique passes (GDPR, APPI, technical, plain-language), each re-verified against the code. Added: table of contents, defined-terms box, "before you sign" summary, conditions-precedent + remediation schedule (5.4), Open-questions section. Rewrote present-tense warranties (2.3, 4.1, 6.3, 11.5) as covenants where the fact was not true. Replaced clause 5.3's deemed acceptance with residual-risk-only acknowledgement. Added Art. 28(10) analysis (2.6), the expanded controller carve-out (2.4), the configurable-parameter table (3.3), Controller warranties on APPI Art. 32(1)/Art. 20(2)/age (3.6), operative bars (3.7, 3.8), Art. 29/32(4) undertaking (4.2), the APPI Art. 26(1) proviso mechanic (9.4), retention-job execution disclosure (10.3), the corrected GitHub Actions transfer scope (12.1), Art. 49 non-reliance and Annex IV-A (12.7). Corrected Annex II §1 (pseudonymisation is exact-match only), §2 (nine `auth != null` paths; five `$other` sentinels; tests/survey peer-readable), §4 (which pages load Google script). Added APPI characterisation column (Annex III), Supplementary-Rules obligations and the EU→JP→US onward row (Annex IV), Annex V.3-bis (外的環境の把握), V.10 (仮名/匿名加工情報), V.11–V.12. Annex VI renumbered contiguously with the v0.1 mapping preserved; nine new items added (L2, L7–L10, L12, L13, G1–G4, G10–G12, R7, R8); R2's entropy claim corrected from ~80 to ≤50 bits. Still unreviewed. |

---

> **Reminder: this is an unreviewed AI-assisted draft. Do not sign it, send it to
> a counterparty, or publish it, until qualified counsel and the institution's
> DPO have reviewed it. Signature is in any case ineffective while any BLOCKING
> item in Annex VI remains open (clause 5.4).**
