# CaNaMED as an LTI 1.3 tool: guide for LMS administrators and teachers

This guide is for the person who registers CaNaMED in a learning management
system (Moodle, Sakai) and for the teachers who add it to a course. It says
what the tool does, what to enter, what data moves, and what is and is not
promised. Everything here is taken from the code in [`lti/`](../lti/) and from
[`lti/README.md`](../lti/README.md), which is the technical reference.

Read the [status](#status-read-this-before-planning-a-course-around-it) section
before planning a course around it.

## What the tool does

CaNaMED is a web platform for small-group clinical-communication workshops: a
facilitator creates a session, students join it with a session code and work
in shared online rooms. It works without any LMS.

The LTI tool adds two things:

1. **A launch link.** A student who opens the activity in the LMS lands on
   CaNaMED with the session code already filled in, instead of typing it.
2. **A completion mark.** When a student finishes the session's post-test,
   the LMS gradebook receives a mark for that student: completed, 1 out of 1.

It does not create accounts, does not synchronise a class list, and does not
send test scores to the LMS.

## What to register (LMS administrator)

The LTI part is a small separate service, the *gateway*. Its address is called
`<gateway>` below. For the reference deployment it is

```
https://canameddmpevud1-ltigateway.functions.fnc.fr-par.scw.cloud
```

Register an **LTI 1.3** external tool with these values:

| field | value |
| --- | --- |
| Tool URL / redirect URI | `<gateway>/launch` |
| Initiate login URL | `<gateway>/login` |
| Public keyset URL | `<gateway>/jwks` |
| LTI version | 1.3 |
| Services | Assignment and Grade Services (needed for the completion mark; without it launches still work and no mark is sent) |
| Share name / e-mail | name only if wanted; e-mail never |
| Launch container | **New window** |

Deep linking, Names and Role Provisioning and LTI 1.1 are not implemented.

Then send the maintainer what the LMS shows for the registered tool. The
gateway only accepts launches from registrations entered in its own
configuration, so nothing works until this is done:

- the platform ID (issuer), an `https` URL;
- the client ID;
- the deployment ID (or IDs);
- the authentication request (login) URL, the public keyset URL and the access
  token URL of the LMS. All three must be `https`.

Two choices are made per registration, on the gateway side. Tell the maintainer
which you want:

- **First name.** Off by default. If it is switched on *and* the LMS is set to
  share the name, the student's first name (at most 40 characters) is used to
  pre-fill the name field on CaNaMED. Otherwise the student types a name.
- **Organisation.** A registration can be tied to one CaNaMED organisation, so
  that launches open that organisation's sessions.

## What to set in each activity (teacher)

1. The facilitator creates the session on CaNaMED as usual and notes its
   **session code**.
2. In the LMS, add the CaNaMED external tool to the course and set one custom
   parameter:

   ```
   session=<session code>
   ```

   A code is letters, digits and dashes, 20 characters at most; upper or lower
   case does not matter. `abcdef` and `abc-def` are the same code.
3. Set the activity to open in a **new window**.
4. If you want the LMS to show the activity as completed, set its completion
   condition to **receiving a grade**.

One activity points at one session. A new session has a new code: change the
custom parameter, or add a new activity. An activity without a valid `session`
parameter shows the student an error page that says so.

## New window and cookies

The tool must open in a new window (or tab), not embedded in the course page.

During the launch the gateway sets one cookie in the student's browser. It
lasts 10 minutes, is not readable by scripts, and only ties the two steps of
the launch to the same browser. Inside an embedded frame that cookie is a
third-party cookie and browsers drop it; CaNaMED also refuses to be displayed
inside another site's frame.

A browser that refuses all cookies cannot launch. The student sees "Your
browser did not keep the launch cookie." They can still join by typing the
session code on the CaNaMED home page; in that case no completion mark is
sent.

## What data moves

### From the LMS to the gateway

At each launch the LMS sends a signed message. The gateway uses from it:

- the **LMS user ID** of the person (the `sub` value);
- their **role in the course**;
- the **session code** from the activity's custom parameter;
- the address of the activity's **grade line item**, if the LMS offers one;
- the **first name**, only where the registration has it switched on.

The gateway **never reads the e-mail address**, whatever the LMS sends, and it
does not use the family name or the full name. It has no database and keeps
nothing from a launch. Its log records why a launch was refused, not who
launched.

### From the gateway to CaNaMED

The student's browser is sent on to CaNaMED carrying:

- the session code;
- a short-lived ticket (5 minutes): the session code, `student` or
  `facilitator`, and the first name if shared. CaNaMED treats it as a hint
  only;
- if the LMS offered a grade line item, a completion pass valid 12 hours. It
  contains the LMS's issuer, the client ID, the LMS user ID, the session code
  and the line item address. It stays in that browser tab and is sent back
  only to the gateway.

In CaNaMED the student is an anonymous participant, exactly as when they type
a session code. The LMS user ID is not their identity on the platform.

### From the gateway back to the LMS

One thing: a score for that student on that activity, saying

```
activityProgress: Completed    gradingProgress: FullyGraded
scoreGiven: 1                  scoreMaximum: 1
```

It is sent when the student's post-test is finished, and only if the
facilitator started the session and moved the student's room on to stage 2 or
later.

**Treat this mark as attendance, not as assessment.** It carries no test
result. It is partly self-attested: the record that the post-test is finished
is written by the student's own browser, so a student of the course, in a
session the facilitator really ran, could mark the post-test finished without
answering it. The completion pass is also not tied to one device: a finished
participant of the same session who obtained a classmate's pass could report
for them.

### Where it runs

The gateway runs on Scaleway Functions in the `fr-par` region (Paris). It
holds no Google credential and cannot read or write the CaNaMED database on
its own; to check that a student has finished it reads the database with that
student's own sign-in token.

## What a student sees

1. They click the activity in the course. A new window opens.
2. After a brief redirect through the LMS and the gateway, the CaNaMED home
   page appears with the session code filled in. If a first name is shared and
   the name field is empty, it is filled in too. One sentence above the form
   says they came from their course's learning platform and whether a
   completion mark will be sent when they finish the quiz after the workshop
   (none is promised when the course offers no grade service). A launch that
   has expired or cannot be read says so instead; the student can still join
   with the session code, but no completion mark is sent from that launch.
3. **They press Join themselves.** A launch that carries a completion pass
   never joins on its own, even on a device where a participant's details are
   saved from an earlier visit.
4. They take part in the workshop as any other participant.
5. When they finish the post-test, the completion is sent to the LMS, and the
   post-test card shows the outcome: "Sending your completion mark to your
   course…", then either "Completion mark sent: your course has received it."
   or "Completion mark not sent", with the reason below and, where trying
   again can help, a **Retry sending** button. The outcome is kept for the
   browser tab, so a reload shows it again without sending twice. "Sent" means
   the LMS accepted the score; whether the activity then shows as complete
   depends on its completion setting (see above). The LMS gradebook remains
   the place to check.

| the student reads "Completion mark not sent…" | gateway answer | what it means | Retry |
| --- | --- | --- | --- |
| "…not sent yet: CaNaMED cannot yet confirm that your group has reached the wrap-up." | `not-complete` | The facilitator has not started the session or moved the group on to the wrap-up yet (or the post-test record is not finished). | yes |
| "…CaNaMED could not confirm your course link, your sign-in or your place in this session." | `refused` | One of: **401** the completion pass expired (12 hours), is not one the gateway issued, names a registration it no longer holds or a line item off the LMS's host; or the Firebase sign-in token was checked and found invalid; **403** the student is not recorded in that session, their participant id is not theirs, or their room record is not a room; **400** a malformed request (not JSON, a field missing or malformed); **413** a body over 16 KB; **403** a request from another web origin. A student can cause the first group by ordinary use (an old tab past 12 hours, a session joined in another browser than the one the course opened); the 400, 413 and other-origin answers do not come from the platform's own page and point to a modified client, another site or a proxy in between. The browser cannot tell these apart; the student opens the activity again from the course page and joins again. | no |
| "…your course's learning platform did not accept it just now." | `lms-unavailable` | The LMS token or score endpoint failed. | yes |
| "…CaNaMED's connection to your course is not working just now." | `unavailable` | The gateway or the database is down; completion reporting is not configured on the gateway; or the gateway could not check the sign-in token for its own reasons (Google's signing certificates unreachable, no project id). Also shown when an answer is not the gateway's JSON, such as a proxy's error page. | yes |
| "…your device could not reach CaNaMED's course connection." | (no answer) | The request did not get through: offline, or blocked by the network. | yes |
| "…CaNaMED could not confirm your sign-in." | (not sent) | The browser had no sign-in token to send. | yes |
| "…this CaNaMED site is not set up to send completion marks." | (not sent) | The platform has no gateway configured. | no |

If the launch fails, the student sees a page titled
"This link could not be opened", one of the reasons below, and this advice:
return to the course page and open the activity again in a new window; if it
keeps failing, ask the facilitator for the session code and enter it on the
CaNaMED home page.

| the page says | what it means |
| --- | --- |
| This course site is not registered with CaNaMED. | The registration has not been entered on the gateway, or its issuer or client ID differ. |
| This course site is no longer registered with CaNaMED. | The registration was removed or edited between the two steps of the launch. For the maintainer. |
| The request was too large. | The LMS posted more than the gateway accepts. For the administrator. |
| There is nothing at this address. | The address is not one of the gateway's (`/login`, `/launch`, `/jwks`, `/complete`). Check the registered URLs. |
| This address does not accept that request. | The address exists but was called with the wrong method, for example `/launch` opened directly in a browser. |
| The launch request was incomplete. | The LMS sent no login hint. |
| This launch has expired. | Usually: more than 10 minutes passed between the two steps of the launch. Open the activity again. |
| Your browser did not keep the launch cookie. | Embedded frame, or cookies refused. Open in a new window. |
| The course site's launch could not be verified. | The LMS's signed message failed a check (signature, audience, deployment ID, age). For the administrator. |
| This activity has no valid CaNaMED session code. | The `session=` custom parameter is missing or malformed. For the teacher. |
| CaNaMED is not available through this link at the moment. | The gateway itself is misconfigured or failed. For the maintainer. |

A teacher who launches the tool (course role Instructor or Administrator)
lands on the same page with the facilitator's password panel already open.
That is a convenience only: running a session still requires the session
password.

## Language

**The workshop interface is in English only.** This is a decision of the
project, not a missing translation. The consent and data-rights screens are
the exception: those follow the participant's language. The gateway's error
pages are in English.

## Browsers

There is no list of supported browsers backed by tests on real devices. What
exists is this:

The automated end-to-end suite ([`playwright.config.js`](../playwright.config.js))
runs the platform, including the arrival from an LMS launch and the completion
report, in three browser **engines** and three **emulated** devices:

| project | what it is |
| --- | --- |
| `chromium` | Playwright's "Desktop Chrome" profile (Chromium engine) |
| `firefox` | "Desktop Firefox" profile (Firefox engine) |
| `webkit` | "Desktop Safari" profile (WebKit engine) |
| `mobile-iphone` | "iPhone 14 Pro" profile: WebKit with that screen size and user agent |
| `mobile-ipad` | "iPad Pro 11" profile: WebKit with that screen size and user agent |
| `mobile-android` | "Pixel 7" profile: Chromium with that screen size and user agent |

These are engine and emulation tests on a build server. They are not runs on a
real iPhone, iPad or Android phone, nor in the Safari, Chrome or Edge
applications as installed on a student's machine.

They also start from the moment the browser arrives on CaNaMED. The launch
itself (LMS, gateway, cookie, redirect) is covered by unit tests of the
gateway against simulated LMS messages, not by a browser driven through a real
Moodle or Sakai. Run a test launch from a test course, with the browsers your
students use, before the first real session.

## Capacity

The reference deployment runs on Firebase's free plan. Its limit that matters
is **100 simultaneous database connections**, for the whole deployment, all
sessions together. One open CaNaMED tab is one connection; a session of 30
students uses about 32
([operator policy, section 2](Third_session/PBL_platform/ARCHITECTURE/OPERATOR_POLICY.md)).
By that arithmetic about three sessions of that size fit at the same time,
across every institution using the deployment. The limit is a hard cap of the
plan.

## Status: read this before planning a course around it

- **The platform is in alpha** ([`README.md`](../README.md)). Interfaces
  change, and there is no stability or support guarantee beyond the MIT
  licence.
- **There is no service-level agreement**: no guaranteed availability, no
  guaranteed response time, no support desk. The only stated response targets
  are those for security reports in [`SECURITY.md`](../SECURITY.md).
- **One person reviews and merges every change**
  ([`.github/CODEOWNERS`](../.github/CODEOWNERS)).
- **The gateway is deployed but not yet connected to any LMS.** As of
  2026-12-03 it holds a placeholder registration: no LMS can launch through it
  until a real registration replaces the placeholder
  ([`lti/README.md`](../lti/README.md)).
- **The privacy paperwork is not finished.** The privacy notice describes
  this flow (section 19 of the platform's privacy notice). The
  data-processing agreement and the record of processing are still drafts
  that need institutional review before real students use it
  ([`lti/README.md`](../lti/README.md), "Before real students use it").

An institution that needs guarantees the reference deployment does not give
can run its own: the code is open source and the root [`README.md`](../README.md)
describes how. It then operates its own gateway, with its own keys and its own
registration values.

## Reporting a problem

- **Something does not work**: open an issue on the project's GitHub
  repository, with the *Bug report* template
  ([`CONTRIBUTING.md`](../CONTRIBUTING.md), "Reporting bugs and asking
  questions"). Say which LMS and version, the browser and operating system,
  the session code if the problem can be reproduced, and the exact sentence on
  the error page.
- **A security problem**: do not open a public issue. Follow
  [`SECURITY.md`](../SECURITY.md).
