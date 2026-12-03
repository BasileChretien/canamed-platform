/* CaNaMED platform - configuration.
 *
 * LOCAL TEST mode (default): leave CANAMED_FIREBASE as null. The platform runs on a
 * built-in backend that persists to localStorage and syncs across tabs of the same
 * browser - so you can fully test the session (rooms, presence, admin dashboard,
 * collaborative answers) by opening several tabs, with no account. In this mode the
 * super-admin key is "test".
 *
 * SHARED mode: paste your free Firebase project's web config into CANAMED_FIREBASE
 * (see README.md for the 5-minute, no-credit-card setup). Different groups then
 * join the same URL from any device, each picks a room, and a session admin runs it.
 *
 * Example:
 * window.CANAMED_FIREBASE = {
 *   apiKey: "AIza...",
 *   authDomain: "your-project.firebaseapp.com",
 *   databaseURL: "https://your-project-default-rtdb.firebaseio.com",
 *   projectId: "your-project",
 *   appId: "1:...:web:..."
 * };
 */
// NB: these values are inherently PUBLIC (they ship in the served HTML) — they
// are identifiers, not secrets. The apiKey is locked down by HTTP-referrer + API
// restrictions in the GCP Console (done 2026-05-23; see CLAUDE.md). KEY ROTATION:
// if the browser key is ever rotated, update `apiKey` here AND redeploy hosting,
// otherwise the app silently fails to initialise Firebase for all users.
window.CANAMED_FIREBASE = {
  apiKey: "AIzaSyB_7d4rCWsVSUAaL17Jcjy3v2s_n5uJVUg",
  authDomain: "canamed-69785.web.app",
  databaseURL: "https://canamed-69785-default-rtdb.europe-west1.firebasedatabase.app",
  projectId: "canamed-69785",
  storageBucket: "canamed-69785.firebasestorage.app",
  messagingSenderId: "293347663114",
  appId: "1:293347663114:web:091c5ba1b9add59f85eef3"
};

/* SUPER-ADMIN KEY.
 * Whoever holds this key can set / change the session admin password from the
 * lobby. Choose a long random string. Regular admins do NOT need this - they only
 * need the session password the super admin sets.
 *
 * Note: if you publish the platform with GitHub Pages, this file is readable in
 * page source. For a classroom tool that is usually acceptable; if you need it
 * private, set the password once via the Firebase console instead, or run
 * super-admin actions from a local (unpublished) copy of this file.
 */
window.CANAMED_SUPERADMIN_KEY = null;

/* APP CHECK with reCAPTCHA v3 (free; no Cloud billing required).
 *
 * Firebase App Check verifies every request to the Realtime Database comes
 * from a real browser load of THIS exact site — defeats automated abuse
 * even when the attacker has acquired an anonymous-auth token. Without it,
 * the database is protected by rules only; with it, the database also
 * refuses requests that aren't accompanied by a fresh reCAPTCHA attestation.
 *
 * We use the FREE reCAPTCHA Classic v3 (10k assessments/month at no cost,
 * no credit card required) rather than reCAPTCHA Enterprise, which would
 * need the project upgraded to the Blaze plan with a billing account.
 *
 * The value below is the SITE KEY (public — appears in served HTML for
 * every visitor anyway). The SECRET KEY is pasted directly into Firebase
 * Console → App Check → CANAMED APP → reCAPTCHA → "reCAPTCHA secret key"
 * and never committed to source.
 *
 * To re-key:
 *   1. https://www.google.com/recaptcha/admin → register or pick a site
 *   2. Paste the new SITE key below
 *   3. Paste the new SECRET key in Firebase Console → App Check
 *
 * Set to null to disable — the platform still works, just without this
 * layer. See README.md → "Enabling App Check" for the full step-by-step.
 */
window.CANAMED_RECAPTCHA_SITE_KEY = "6Lemg-wsAAAAAKIkv6KorbZu0iUz_q3e36wrlFiQ";

/* ── SELF-HOSTED LLM PROXY (Module A's simulated patient) ────────────────
 *
 * NULL by default, which keeps the Firebase callable path. Set this ONLY
 * when you are running the proxy in proxy/ instead of the `hfPatient` Cloud
 * Function — which is what a project on the free Spark plan has to do, since
 * Cloud Functions v2 run on Cloud Run and need a Blaze (billing) plan.
 *
 *   window.CANAMED_LLM_PROXY = {
 *     url: "https://<function>.functions.fnc.fr-par.scw.cloud",
 *     acknowledgeUnsafe: true
 *   };
 *
 * `acknowledgeUnsafe` is REQUIRED and is not a formality: a raw fetch cannot
 * mint a Firebase App Check token, and a proxy off Google's platform could
 * not verify one anyway. Everything else still applies server-side —
 * Firebase Auth, the roomOf room-membership check, and the per-uid and
 * per-session rate limits, with the HF token never reaching the browser — but
 * the App Check layer is genuinely absent, so it has to be opted into rather
 * than acquired silently. (There is no GLOBAL cap in the proxy: a cross-user
 * counter written with the caller's own token is forgeable upward, so one
 * participant could have disabled the chat for everyone. That cap lives on
 * the Hugging Face account's spend limit instead.)
 *
 * ⚠ THE HOST IS A DISCLOSED RECIPIENT, not just an endpoint. Whoever operates
 * it receives participants' free-text chat turns, so changing it changes the
 * Art. 13 notice: privacy.html sections 6 and 7 in ALL THREE languages, and
 * the in-product modA.chat.disclosure banner. tests/llm-recipients-notice.js
 * derives the host from this very assignment and fails until the notice names
 * its operator. Pick the region deliberately too — the EEA commitment in the
 * privacy notice and the CER dossier depends on it (this is why a free
 * Cloudflare Worker was rejected: it cannot be pinned to the EU).
 *
 * ⚠ THREE PLACES, ONE ORIGIN. The URL's origin must ALSO be added to the
 * `connect-src` directive of the Content-Security-Policy in BOTH
 * index.html (the <meta> fallback) AND firebase.json (the response header,
 * which is the one browsers actually enforce — a header overrides the meta
 * tag, so editing only index.html works locally and is silently blocked in
 * production). Miss either and the browser blocks every request and the chat
 * falls back to the stub patient with nothing in the UI to say why.
 * tests/llm-proxy-config.test.js fails the build when they disagree, because
 * that failure is otherwise invisible.
 */
window.CANAMED_LLM_PROXY = {
  // Scaleway Serverless Functions, fr-par (Paris) — deployed 2026-08-31.
  // EEA-resident, in the same country as the pinned OVHcloud inference
  // provider. See proxy/README.md for why this host and not Cloudflare.
  url: "https://canameddmpevud1-hfpatient.functions.fnc.fr-par.scw.cloud",
  // REQUIRED, and not a formality: this path has no App Check (a raw fetch
  // cannot mint the token and a non-Google host could not verify one). The
  // real defences are unchanged and all still enforced server-side — Firebase
  // auth, the roomOf membership check, the per-uid/per-session rate limits,
  // and the HF token never reaching the browser.
  acknowledgeUnsafe: true
};

/* LTI gateway (Scaleway fr-par, deployed 2026-12-03); null = off. Its origin
 * is in both CSPs; see lti-complete.js. */
window.CANAMED_LTI_GATEWAY = {
  url: "https://canameddmpevud1-ltigateway.functions.fnc.fr-par.scw.cloud"
};
