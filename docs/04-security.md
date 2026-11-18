# 04 — Security, Anti-Cheating & Safe Exam Browser

---

## 1. The honest framing

Exam security is **layered deterrence plus evidence**, not prevention. Three categories:

| Category                                                                                                                 | What software can do                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| **Software-side cheating** (other tabs, apps, screen share, copy/paste, dev tools, remote desktop)                       | Genuinely preventable with a real kiosk browser + server-side verification.                              |
| **Protocol cheating** (impersonation, answer tampering, replaying someone's paper, timer manipulation, direct API calls) | Fully preventable with correct server-side design. This is where most of the engineering effort belongs. |
| **Physical cheating** (phones, notes, smartwatches, the person next to them, an earpiece)                                | **Not addressable in software.** Mitigated only by invigilation, seating, and device collection.         |

The product must never display "cheating detected" or "exam secured". It displays _recorded events_ for human review. A blur event on a student's window is not proof of anything — Windows can steal focus for an update notification. The system's job is to log it with a timestamp and let an invigilator judge.

---

## 2. Layer 1 — Safe Exam Browser

SEB replaces the OS shell with a locked-down browser: no other apps, no task switching, no URL bar, no right-click, no screenshots, no VM, no second display (configurable).

### Integration — the part that is usually done wrong

Pointing SEB at a URL proves nothing. Chrome can open the same URL. **SEB is only meaningful when the server verifies the cryptographic headers SEB sends.** This is a hard requirement, not a nice-to-have.

SEB sends two headers on every request to a configured exam URL:

- `X-SafeExamBrowser-ConfigKeyHash` = `SHA256(fullRequestURL + ConfigKey)`
- `X-SafeExamBrowser-RequestHash` = `SHA256(fullRequestURL + BrowserExamKey)`

The **Config Key** is derived from the `.seb` settings file itself — it changes if anyone edits the configuration, so a student who tampers with the config to re-enable the taskbar produces a different hash and is refused. The **Browser Exam Key** additionally binds to the SEB binary, so a patched SEB build is refused.

```
SebGuard (runs on every /exam-session/* route when exam.require_seb):
  1. read X-SafeExamBrowser-ConfigKeyHash / RequestHash
  2. absent                              → 403 SEB_REQUIRED       + security_event SEB_MISSING
  3. url = exact absolute request URL as SEB computed it (scheme+host+port+path, no query)
  4. expect = SHA256(url + exam.seb_config_key)
     if not timing_safe_equal(expect, header) and no match in exam.seb_browser_exam_keys
                                           → 403 SEB_KEY_MISMATCH + security_event (CRITICAL)
  5. mark exam_sessions.seb_verified = true
```

Checked on **every** request, not only at login. Verifying once at login and then trusting the cookie would let a student authenticate in SEB and then paste the cookie into Chrome.

### Configuration deliverable (`tools/seb/`)

Admin → Exam → "Download SEB config" produces a `.seb` file containing:

```
startURL                     http://192.168.1.100:3000/exam/launch
quitURL / quit password      invigilator-only
allowQuit                    true, password-protected
browserWindowAllowReload     false       ← refresh is a reconnection path, not a user action
allowSpellCheck / dictionary false
enableRightMouse             false
enablePrintScreen            false
allowVirtualMachine          false
allowScreenSharing           false
allowDisplayMirroring        false
monitorProcesses             kill list: teams, zoom, anydesk, teamviewer, discord, obs
URLFilterEnable              true
  allow   http://192.168.1.100:3000/exam/*  +  /api/v1/exam-session/*  +  /socket.io/*
  deny    everything else — explicitly including /admin/*, /staff/*, /api/v1/exams/*
examSessionClearCookiesOnStart  true
```

The URL filter denying `/admin/*` and `/staff/*` is what satisfies "students cannot reach the Admin or Staff interface from the exam environment" — belt and braces alongside the server-side RBAC, which is the real boundary.

Admin screen shows the generated Config Key and a copy-paste deployment checklist. The `.seb` file is distributed to lab machines by the technician (shared folder or USB) before exam day.

### Platform reality

SEB 3.x ships for **Windows, macOS, iOS only — there is no Linux build.** Confirm the lab OS before Phase 6 is scheduled. If the lab is Linux, the options are: (a) dedicated kiosk-mode Chromium under a locked-down window manager with a restricted user account, (b) a Windows migration for the lab, or (c) accept detection-only. Option (a) is meaningfully weaker than SEB and should be chosen with eyes open.

---

## 3. Layer 2 — Browser-side monitoring (fallback / supplement)

Active when `require_seb = false`, and still useful inside SEB as a second signal. **Detection only — a determined student bypasses all of it.** Every signal is recorded for review; none auto-terminates an exam.

| Signal                           | Mechanism                                             | Severity                                   |
| -------------------------------- | ----------------------------------------------------- | ------------------------------------------ |
| Window/tab lost focus            | `blur` / `visibilitychange`                           | WARNING                                    |
| Fullscreen exited                | `fullscreenchange`                                    | WARNING                                    |
| Page refresh / unload            | `beforeunload` + server-side session-resume detection | INFO                                       |
| Back/forward navigation          | `popstate` trap                                       | WARNING                                    |
| Copy / paste / cut               | event listeners, suppressed in the exam pane          | INFO                                       |
| Right-click / dev-tools shortcut | `contextmenu`, keydown traps                          | INFO                                       |
| Multiple monitors                | `screen.isExtended` where available                   | WARNING                                    |
| Dev tools open                   | window-dimension heuristic                            | INFO — heuristic, high false-positive rate |
| Network disconnect / reconnect   | socket lifecycle                                      | INFO                                       |
| Duplicate login attempt          | server-side, `uq_one_active_session`                  | CRITICAL                                   |
| SEB missing / key mismatch       | `SebGuard`                                            | CRITICAL                                   |

Client events are **advisory**: they are tagged with `client_ts` but stored with an authoritative `server_ts`, and a student can trivially suppress them. Server-detected events (duplicate session, key mismatch, impossible timing) are the trustworthy ones, and the review UI distinguishes the two sources so an invigilator knows which is which.

Deterrence note: the exam header shows a visible "Activity monitored" indicator and a live event count. Students behaving honestly see a zero; students who alt-tab see it tick up. Visible monitoring deters far more effectively than silent monitoring.

---

## 4. Layer 3 — Protocol & session security

This is where correctness actually lives, and it is the layer that is fully achievable.

**Authentication**

- Argon2id hashing, per-user salt.
- Server-side sessions in Postgres; the cookie holds only an opaque sid. `httpOnly`, `SameSite=Strict`, `Secure` under TLS.
- Separate login endpoints per role; a role mismatch is a logged security event, not just a 401.
- 5 failures → 15-minute lock. Generic error text always.
- First-login forced password change for seeded/imported accounts.

**Session integrity**

- `uq_one_active_session` partial unique index: one `IN_PROGRESS` session per student, enforced by the database, not by application logic. Concurrency bugs cannot route around a constraint.
- A second login while a session is live → the old auth session is revoked, the socket is kicked, a `DUPLICATE_LOGIN` CRITICAL event is raised, and the student resumes the _same_ exam session on the new machine. This is the correct behaviour for "the PC died, move them to a spare machine" — which is a real lab event, not necessarily cheating.
- Session is bound to a stored IP/user-agent fingerprint; a change is logged (not blocked — DHCP renewals happen).

**Answer integrity**

- Every write re-checks: session is mine → session is `IN_PROGRESS` → `now < ends_at` → the `paper_question_id` belongs to my paper. All four, every time, server-side.
- `revision` counter rejects stale/replayed writes with 409.
- Submitted sessions are permanently read-only; the submit endpoint is idempotent.
- `response_events` gives an append-only reconstruction of exactly what the student did and when.

**Time integrity**

- The client timer is display only. `ends_at` is set server-side at session start and is the single authority.
- The auto-submit cron sweeps every 15 seconds for `status='IN_PROGRESS' AND ends_at < now()`. A student whose machine is unplugged at the 2-hour mark is still submitted and scored.
- Every submit re-validates the clock. A late POST is rejected and the session auto-submits with whatever was saved.

**Answer-key confidentiality**

- `is_correct` and `explanation` are excluded by a dedicated serializer on all student-facing paths. Enforcement sits in one place with its own test suite, rather than being re-remembered in every query.
- The review endpoint is gated on both `results_published_at` and `show_correct_answers`.
- A CI test asserts that no student-facing response body in the e2e suite ever contains `is_correct`.

**Transport & app hardening**

- Helmet, strict CSP (`default-src 'self'`; no inline scripts; no remote origins — trivially satisfied since everything is vendored).
- CSRF double-submit token on all mutating requests.
- Rate limits: login 5/min/IP, answer writes 30/min/session, exports 5/min/user.
- Uploads: type sniffed (not trusted from the extension), size-capped, image re-encoded to strip EXIF/embedded payloads, stored with random filenames outside the web root, served through the API.
- Prisma parameterizes everything; raw SQL only where unavoidable and always parameterized.
- Every mutation is audited with before/after images; audit tables are append-only at the DB-grant level.

---

## 5. Threat model — specific attacks and their answers

| Attack                                           | Defence                                                                         |
| ------------------------------------------------ | ------------------------------------------------------------------------------- |
| Open the exam in Chrome instead of SEB           | `SebGuard` header verification on every request                                 |
| Edit the `.seb` file to re-enable the taskbar    | Config Key changes → hash mismatch → 403                                        |
| Patched SEB binary                               | Browser Exam Key mismatch → 403                                                 |
| Copy the session cookie from SEB into Chrome     | SEB headers absent on every subsequent request → 403                            |
| Call the API directly with curl                  | Same — plus CSRF token, plus session role check                                 |
| Two students log in as one, one dictates answers | `uq_one_active_session` + `DUPLICATE_LOGIN` CRITICAL event                      |
| Freeze/modify the client clock                   | Server-authoritative `ends_at` + cron auto-submit                               |
| POST a higher score to the results endpoint      | No such endpoint exists for students; scoring is server-side only               |
| Read the answer key from the network tab         | Key never leaves the server before release                                      |
| Guess another student's `session_id`             | `ScopeGuard` ownership check on every session route                             |
| Refresh to reroll an easier paper                | Paper materialized at start; the resume path returns before any generation code |
| Submit after the window closes                   | Clock revalidated at submit → `EXAM_WINDOW_CLOSED`                              |
| Replay an old answer write                       | `revision` monotonic check → 409                                                |
| Tamper with the audit trail via the app          | App DB role has no UPDATE/DELETE on append-only tables                          |
| Enumerate valid usernames at login               | Uniform error message + uniform response timing                                 |
| Pull the server's power mid-exam                 | Answers persisted per save; UPS + pre-exam backup; sessions resume on restart   |
| Phone under the desk                             | **Nothing. Invigilation.** Stated plainly in the documentation.                 |

---

## 6. Pre-exam operational checklist (ships as a printable page in the Admin UI)

1. Server has a static IP; URL verified from a student machine.
2. Pre-exam backup completed (automatic on publish, verified by the admin).
3. UPS connected and tested.
4. `.seb` config deployed to every lab machine; Config Key matches the exam's.
5. Exam published; eligible roster count matches the expected headcount.
6. Blueprint validation green (every rule has enough active questions).
7. Spare machines ready and SEB-configured.
8. Invigilator logged into the monitoring dashboard on a non-student machine.
9. Phones collected; seating plan separates students of the same batch.
10. Printed fallback: student list + the resume procedure for a dead machine.
