# LTI 1.3 gateway

Lets an LMS (Moodle at Caen, Sakai/TACT at Nagoya) open a CaNaMED session as an
LTI 1.3 "external tool". The platform is a static site and cannot receive the
launch POST, so this small function does, then sends the browser on to the
platform with the session code and a signed ticket.

**Status: deployed 2026-12-03** as the Scaleway function `ltigateway`
(`fr-par`), with a placeholder registration: no LMS can launch through it until
a real one replaces the placeholder in `LTI_REGISTRATIONS`, and it accepts no
completion report. The platform reads the launch ticket as an untrusted hint
(name, role) and keeps the completion grant for the tab; it cannot verify
either, so a hand-made `#ltig=` link does make the browser send a report, which
the gateway refuses (401).

The refusals by `Origin` and `Content-Type` on `/complete`, the explicit
`Access-Control-Allow-Origin` and `LTI_STATE_SECRET_PREVIOUS` were written
after that deployment: they take effect at the next deploy of the function.

For LMS administrators and teachers (what to register, what data moves, what a
student sees): [`docs/LTI_ADMIN_GUIDE.md`](../docs/LTI_ADMIN_GUIDE.md).

## Endpoints

| path | method | purpose |
| --- | --- | --- |
| `/login` | GET, POST | OIDC login initiation; redirects to the LMS |
| `/launch` | POST | verifies the LMS's `id_token`; redirects to the platform |
| `/jwks` | GET | the tool's public keys |
| `/complete` | POST | reports a finished participant to the LMS |

A launch ends at `https://<app>/?s=<code>#lti=<ticket>&ltig=<grant>` (under
`/o/<org>/` when the registration names an org).

- `lti`: valid 5 minutes. Session code, `student` or `facilitator`, and a first
  name only if the registration sets `shareName`.
- `ltig`: valid 12 hours. Issuer, client id, LMS user id and the line item to
  report completion to. Present only when the LMS offered a score service on
  its own host (the issuer's or the token URL's origin).

Whatever reads these must check the type (`typ`: `lti-launch` or `lti-grant`):
the state, the ticket and the grant are signed with the same secret.

Both are in the URL fragment, which browsers do not send to servers.

## Reporting completion

The platform POSTs `{ grant, idToken, cid }` to `/complete` once the
participant's post-test is finished. The gateway:

1. verifies the grant it issued at launch (LMS user, session code, line item);
2. verifies the Firebase sign-in token, which gives the uid;
3. reads, **with the participant's own token**, that `clientMapping/<cid>` is
   that uid, that the facilitator started the session (`started`) and advanced
   the participant's room to stage 2 or later (`rooms/<room>/stage`; a wrap-up
   is never earlier), and that
   `rooms/<room>/tests/<cid>/post` has a `completedAt` (written only when the
   test is finished; a skip writes none);
4. asks the LMS for an access token (client assertion signed with the tool's
   private key) and posts one score: `Completed`, 1 out of 1.

The LMS gets a completion mark, never a test score. Answers are
`{ ok, status }` with `reported`, `not-complete`, `refused`,
`lms-unavailable` or `unavailable`; the reason is logged, not returned.
A sign-in token the gateway could not check for its own reasons (Google's
signing certificates unreachable or unreadable, no project id) is
`unavailable`, which the browser retries; only a token checked and found
invalid is `refused`, which ends the report for that pass.
In the LMS, set the activity to complete **on receiving a grade**.

A finished participant can call it repeatedly; that repeats the same report
(the LMS access token is reused, not requested each time).

### Who may call it

From a browser, only the platform's own pages. The endpoint enforces that
itself; it does not rely on the browser honouring CORS headers, nor on the
host leaving them alone (Scaleway adds `Access-Control-Allow-Origin: *` to an
answer that carries none):

- A request whose `Origin` header is present and is not `LTI_APP_ORIGIN` gets
  403 `{"ok":false,"status":"refused"}` before anything is read: no grant is
  verified, no database read, no call to the LMS. Preflights (`OPTIONS`) from
  another origin get the same 403. `Origin: null` is another origin.
- A POST whose `Content-Type` is not `application/json` (parameters such as
  `; charset=utf-8` are fine) gets 400 `refused`. `text/plain` and the two
  form types are what a browser sends to another site without a preflight.
  The status is 400 and not 415 because the platform's client treats
  400/401/403/413 as final and retries anything else three times.
- Every answer carries `Access-Control-Allow-Origin: <LTI_APP_ORIGIN>`: never
  `*`, never an echo of the caller.

A request with **no** `Origin` header (curl, a server) is not a browser on
another site and is served as before. It still needs a valid grant and a valid
sign-in token of a finished participant.

The gateway's other answers (`/jwks`, `/login`, `/launch`, the error pages)
carry the same `Access-Control-Allow-Origin`, for the same reason. There it
only limits which web page may read the answer from a browser: an LMS server
fetching `/jwks` and the browser navigations to `/login` and `/launch` do not
consult it, and none of them is refused by `Origin`. The one answer without
the header is the 500 of a gateway that could not read its configuration.

**The mark is partly self-attested.** `started` and the room's stage can only
be written by the facilitator, so a completion needs a session the facilitator
really ran. The post-test record itself is written by the participant's own
browser: a student of the course, in such a session, could mark their post-test
finished without answering it. The grant is also a bearer token: a finished
participant of the same session who got hold of a classmate's grant could
report for them. Use the mark as attendance, not as assessment.

## What it does not do

- It holds **no Google credential** and mints no Firebase token. Participants
  stay anonymous Firebase users, as with a typed code. Same reasoning as
  `proxy/`: a service-account key on a third-party host is a full-database
  credential.
- It never reads the LMS user's e-mail address.
- The `facilitator` role in a ticket grants nothing by itself. Session admin
  rights still come from the session password.

## The tool must open in a new window

The OIDC state is bound to the browser by a `SameSite=None` cookie holding a
random value whose hash is inside the signed state (there is no free key/value
store on Scaleway to hold it server-side). Inside an iframe that
is a third-party cookie and browsers drop it, and the platform also refuses to
be framed (`frame-ancestors 'self'`). In Moodle set **Launch container: New
window**; in TACT choose to open the tool in a new window.

Known limit: a state is not single-use. Within its 10 minutes the same browser
can replay its own launch, which only repeats what that browser may already do.

## Configuration

| variable | value |
| --- | --- |
| `LTI_BASE_URL` | the function's public URL, no trailing slash |
| `LTI_APP_ORIGIN` | `https://canamed-69785.web.app` |
| `LTI_STATE_SECRET` | **secret**, 32+ random characters |
| `LTI_STATE_SECRET_PREVIOUS` | **secret**, optional: the secret being retired, during a rotation only (below) |
| `LTI_REGISTRATIONS` | JSON array, one entry per LMS registration (below) |
| `LTI_PUBLIC_JWKS` | JSON `{"keys":[...]}`, the tool's **public** keys only; several during a rotation |
| `LTI_PRIVATE_JWK` | **secret**: the tool's private key as a JWK (completion) |
| `FIREBASE_PROJECT_ID` | `canamed-69785` (completion) |
| `RTDB_URL` | the Realtime Database origin (completion) |

The last three go together: all of them, or none (then launches work and
`/complete` answers 503).

```json
[{
  "issuer": "https://moodle.example.org",
  "clientId": "<client id the LMS shows after registering the tool>",
  "authLoginUrl": "https://moodle.example.org/mod/lti/auth.php",
  "jwksUrl": "https://moodle.example.org/mod/lti/certs.php",
  "tokenUrl": "https://moodle.example.org/mod/lti/token.php",
  "deploymentIds": ["1"],
  "org": "caen-nagoya",
  "shareName": false
}]
```

`org` is optional; leave it out for the default org. The gateway refuses to
start on a short secret (current or previous), a non-https URL, an empty
registration list, a private key in `LTI_PUBLIC_JWKS`, or a private key whose
public half is not in `LTI_PUBLIC_JWKS`.

Generate the key pair once (the private half goes in `LTI_PRIVATE_JWK`; it must
never be committed or placed in `LTI_PUBLIC_JWKS`):

```bash
node -e "crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']).then(async k=>{const pub=await crypto.subtle.exportKey('jwk',k.publicKey);console.log('PUBLIC',JSON.stringify({keys:[{kty:pub.kty,n:pub.n,e:pub.e,alg:'RS256',use:'sig',kid:'tool-1'}]}));console.log('PRIVATE (keep secret)',JSON.stringify(await crypto.subtle.exportKey('jwk',k.privateKey)))})"
```

## Rotating the keys

There are two, and each can be replaced without an outage. Every step is a
change of the function's variables followed by a deploy.

### The state secret (`LTI_STATE_SECRET`)

It signs the OIDC state (lives 10 minutes), the launch ticket (5 minutes) and
the completion grant (12 hours). The gateway verifies the state and the grant;
nothing verifies the ticket, the platform reads it as a hint.

1. Generate the new secret:
   `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`
2. In one deploy, set `LTI_STATE_SECRET_PREVIOUS` to the **current** secret and
   `LTI_STATE_SECRET` to the **new** one. From then on everything is signed
   with the new secret; a state or a grant signed with the previous one is
   still accepted until it expires.
3. Wait 12 hours, the lifetime of the longest-lived token (the grant).
4. Remove `LTI_STATE_SECRET_PREVIOUS` and deploy. The old secret now opens
   nothing.

`LTI_STATE_SECRET_PREVIOUS` is a secret like the other: 32+ characters, set as
a Scaleway secret, never committed.

**If the secret has leaked, skip step 2's `PREVIOUS`**: set only the new
`LTI_STATE_SECRET`. Keeping the leaked secret valid for 12 more hours is the
thing to avoid. The cost: a launch that was between `/login` and `/launch`
fails with "This launch has expired" (the student opens the activity again),
and grants already in students' tabs are refused (401), so a completion not
yet reported from those tabs is lost unless the student opens the activity
again from the course page.

### The tool's key pair (`LTI_PRIVATE_JWK` / `LTI_PUBLIC_JWKS`)

Only completion reporting uses it (the client assertion sent to the LMS token
endpoint). Launches do not sign with it, but the gateway checks at start-up
that the private key has its public half in `LTI_PUBLIC_JWKS`: a private key
with no published match makes **every** path answer 500, launches included.
Follow the order below so the two never disagree.

1. Generate a new pair with the command above, with a **new** `kid` (for
   example `tool-2`).
2. Add the new public key to `LTI_PUBLIC_JWKS` **next to** the old one and
   deploy. `LTI_PRIVATE_JWK` is unchanged; the gateway still signs with the
   old key, under the old `kid`.
3. Wait until the LMS has the new key set. An LMS fetches `/jwks` and may
   cache it; how long is the LMS's business and nothing here can observe it.
   Where the LMS administrator cannot say, a day is a cautious wait.
4. Replace `LTI_PRIVATE_JWK` with the new private key and deploy. The `kid`
   sent to the LMS follows the private key: it is the `kid` of the published
   key with the same modulus.
5. Check that a completion is still reported (a `reported` answer; in the
   function log, no `LMS: token endpoint HTTP 4xx`). If the LMS rejects the
   new key, put the old private key back: its public half is still published.
6. Once reports succeed, remove the old public key from `LTI_PUBLIC_JWKS` and
   deploy.

The gateway refuses to start if the private key's public half is not in
`LTI_PUBLIC_JWKS`, so step 4 before step 2, or step 6 with the wrong key
removed, fails at once (every path answers 500) instead of failing later at
the LMS.

**If the private key has leaked**, do steps 1, 2, 4 and 6 in a single deploy
(only the new public key published). Reports fail (`lms-unavailable`) until
the LMS has fetched the new key set; the platform's client tries again on the
next page load while its grant lasts.

`node --test tests/lti-rotation.test.js` exercises both procedures.

## Deploy (Scaleway `fr-par`)

No build step, but the zip is made from the **repository root**, because the
gateway imports one file from the proxy (the Firebase token verifier, shared so
the two cannot drift):

```bash
zip -r lti-gateway.zip lti/handler.js lti/package.json lti/src proxy/src/firebase-jwt.js proxy/package.json
```

Create a function in the same `fr-par` namespace as the LLM proxy: runtime
`node22`, handler `lti/handler.handle`, the variables above, `LTI_STATE_SECRET`
and `LTI_PRIVATE_JWK` (and `LTI_STATE_SECRET_PREVIOUS` while it exists) as
secrets. Remember Scaleway's settings page has a second confirmation dialog.

`lti/package.json` must be in the zip. Scaleway loads the handler as an ES
module unless the nearest `package.json` says otherwise, and `handler.js` is
CommonJS: without that file the function answers "handler could not be
imported: ReferenceError: module is not defined". In the console, the zip and
the handler are set on the function's **Code** tab after creation; the
creation form deploys its sample code whatever was uploaded there.

## Register the tool in the LMS

Give the LMS administrator:

| field | value |
| --- | --- |
| Tool URL / redirect URI | `<LTI_BASE_URL>/launch` |
| Initiate login URL | `<LTI_BASE_URL>/login` |
| Public keyset URL | `<LTI_BASE_URL>/jwks` |
| LTI version | 1.3 |
| Services | Assignment and Grade Services (to report completion later) |
| Share name / e-mail | name only if wanted; e-mail never |
| Launch container | New window |

Each activity then sets one custom parameter: `session=<session code>`.

## Verify

```bash
curl -s <LTI_BASE_URL>/jwks                       # the public key set
curl -s -o /dev/null -w '%{http_code}\n' "<LTI_BASE_URL>/login?iss=https://nobody.example&login_hint=1"   # 400
# /complete refuses another origin (403) and a non-JSON POST (400):
curl -s -i -X POST "<LTI_BASE_URL>/complete" -H 'Origin: https://example.org' -H 'Content-Type: application/json' -d '{}'
curl -s -o /dev/null -w '%{http_code}\n' -X POST "<LTI_BASE_URL>/complete" -H 'Content-Type: text/plain' -d '{}'
```

In the first `/complete` answer, check the header too:
`Access-Control-Allow-Origin` must be `LTI_APP_ORIGIN`. If it reads `*`, the
host is replacing the function's header; the 403 still holds, and the header
is then to be fixed in the host's settings.

Then launch from a test course and check the browser lands on the platform
with the session code filled in. `node --test tests/lti-gateway.test.js
tests/lti-complete.test.js tests/lti-rotation.test.js` runs the unit suite.

## Before real students use it

The privacy notice describes this flow (section 19 of `privacy.html`, in
English, French and Japanese: the LMS user id, the optional first name, the
12-hour completion pass and the 1/1 completion mark). The DPA and the record
of processing under `docs/Third_session/PBL_platform/legal/` are still drafts:
they need institutional review before real students use the gateway, as they
did for the proxy.
