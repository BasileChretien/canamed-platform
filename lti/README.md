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
In the LMS, set the activity to complete **on receiving a grade**.

Only the platform's origin may call it from a browser. A finished participant
can call it repeatedly; that repeats the same report (the LMS access token is
reused, not requested each time).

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
| `LTI_REGISTRATIONS` | JSON array, one entry per LMS registration (below) |
| `LTI_PUBLIC_JWKS` | JSON `{"keys":[...]}`, the tool's **public** keys only |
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
start on a short secret, a non-https URL, an empty registration list, or a
private key in `LTI_PUBLIC_JWKS`.

Generate the key pair once (the private half goes in `LTI_PRIVATE_JWK`; it must
never be committed or placed in `LTI_PUBLIC_JWKS`):

```bash
node -e "crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']).then(async k=>{const pub=await crypto.subtle.exportKey('jwk',k.publicKey);console.log('PUBLIC',JSON.stringify({keys:[{kty:pub.kty,n:pub.n,e:pub.e,alg:'RS256',use:'sig',kid:'tool-1'}]}));console.log('PRIVATE (keep secret)',JSON.stringify(await crypto.subtle.exportKey('jwk',k.privateKey)))})"
```

## Deploy (Scaleway `fr-par`)

No build step, but the zip is made from the **repository root**, because the
gateway imports one file from the proxy (the Firebase token verifier, shared so
the two cannot drift):

```bash
zip -r lti-gateway.zip lti/handler.js lti/package.json lti/src proxy/src/firebase-jwt.js proxy/package.json
```

Create a function in the same `fr-par` namespace as the LLM proxy: runtime
`node22`, handler `lti/handler.handle`, the variables above, `LTI_STATE_SECRET`
and `LTI_PRIVATE_JWK` as secrets. Remember Scaleway's settings page has a second confirmation dialog.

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
```

Then launch from a test course and check the browser lands on the platform
with the session code filled in. `node --test tests/lti-gateway.test.js` runs
the unit suite.

## Before real students use it

The privacy notice and the DPA do not yet describe this flow (an LMS user id,
and optionally a first name, passing through Scaleway). That paperwork comes
first, as it did for the proxy.
