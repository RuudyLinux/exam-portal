# Deployment, Safe Exam Browser and backups

This is the guide for the technician who installs the system on the examination server and prepares the lab. It assumes the lab machines and the server share one wired network and that nothing here is exposed to the internet.

**Read the last section first** ("What has and has not been verified"). It lists what was proven in development and what only a real lab machine can prove.

---

## 1. What runs where

```
 lab machines ──http──▶ nginx :3000 ──▶ API :4000 (internal) ──▶ PostgreSQL :5432 (internal)
   (Safe Exam Browser)     serves the web app, proxies /api
```

One machine runs all three as Docker containers. Only port **3000** is reachable from the lab. The API and the database have no published ports.

## 2. The server machine

| Requirement             | Why                                                                                                                                                                                          |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A UPS**               | A power cut mid-exam must not corrupt the database. The database runs with `fsync` on, which protects the data but not the exam that was in progress. Treat a UPS as required, not optional. |
| **Wired network**       | Wi-Fi drops are the most common cause of "the exam froze". Students on Wi-Fi are supported (answers are buffered), but the server itself should be wired.                                    |
| **A fixed IP address**  | Every `.seb` file contains the server's address. If DHCP changes it, every lab machine's configuration is wrong. Reserve the address on the router, or set it statically on the server.      |
| **8 GB RAM, SSD**       | Comfortably serves 300+ students. The load is a few small writes per student per minute.                                                                                                     |
| **Docker + Compose v2** | The supported way to run it.                                                                                                                                                                 |

## 3. Install

```sh
git clone <repository> exam-portal && cd exam-portal
cp .env.example .env
```

Edit `.env`:

| Setting                       | Set it to                                                                                         |
| ----------------------------- | ------------------------------------------------------------------------------------------------- |
| `POSTGRES_PASSWORD`           | A long random password for the application's database role.                                       |
| `POSTGRES_SUPERUSER_PASSWORD` | A different long random password. Used once, to create that role.                                 |
| `SESSION_SECRET`              | 64+ random characters: `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"` |
| `PUBLIC_HOST`                 | **The server's LAN IP address**, for example `192.168.1.100`. Not `localhost`. See §4.            |
| `PUBLIC_PORT`                 | `3000` unless that port is taken.                                                                 |
| `CORS_ORIGIN`                 | `http://<PUBLIC_HOST>:<PUBLIC_PORT>`                                                              |
| `SEED_ADMIN_PASSWORD`         | A temporary password for the first administrator. They are forced to change it at first sign-in.  |

Then build and start:

```sh
pnpm install
pnpm --filter @exam/web build                  # produces apps/web/dist, which nginx serves
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build
docker compose exec api npx tsx prisma/seed.ts  # creates roles, permissions and the first admin
```

Open `http://<PUBLIC_HOST>:3000/admin/login` from another machine and sign in as `admin`.

> **Why two database passwords.** The application must connect to PostgreSQL as an ordinary role, not a superuser. The tables that record exam evidence (`audit_logs`, `response_events`, `security_events`) are protected from edits by revoking privileges, and a superuser ignores revoked privileges. `deploy/db-init/01-app-role.sh` creates the ordinary role when the database is first created. If you ever point `DATABASE_URL` at a superuser, those protections silently stop working.

## 4. Network

Open **Admin → System** (once the screen is available) or call `GET /api/v1/system/network`. It lists the machine's addresses and checks them against your settings in plain language: a `PUBLIC_HOST` of `localhost`, an address that does not belong to this machine, a self-assigned `169.254.x.x` address (DHCP failed), several adapters to choose between.

**Firewall.** Allow inbound TCP on `PUBLIC_PORT` from the lab network only.

```powershell
# Windows
New-NetFirewallRule -DisplayName "Exam Portal" -Direction Inbound -Protocol TCP -LocalPort 3000 -RemoteAddress 192.168.1.0/24 -Action Allow
```

```sh
# Linux (ufw)
sudo ufw allow from 192.168.1.0/24 to any port 3000 proto tcp
```

**Check from a lab machine, before anything else:** open `http://<PUBLIC_HOST>:3000/api/v1/health`. It should show `{"status":"ok","database":"up",...}`.

## 5. Safe Exam Browser

### 5.1 Know what you are getting

- Safe Exam Browser (SEB) exists for **Windows, macOS and iOS only. There is no Linux build.** If the lab runs Linux, SEB is not available and the options are a locked-down kiosk browser (meaningfully weaker), a Windows lab, or running with SEB off and relying on monitoring only.
- Pointing SEB at a URL proves nothing; a normal browser can open the same URL. What makes SEB meaningful is that **the server checks the cryptographic headers SEB sends, on every request**. That check is implemented and tested (`SebGuard`).
- Even so, **a determined student can defeat any browser-side control.** SEB raises the cost; it does not remove it. Invigilation remains the real control.

### 5.2 Preparing an exam

Do this per exam, as an administrator, from the exam's page.

1. **Generate the file.** Enter a quit password (the invigilator's, at least 8 characters; only its hash goes in the file) and download the `.seb` file. It points SEB at `http://<PUBLIC_HOST>:<PORT>/student/login`, blocks the admin and staff interfaces and their APIs, disables reload, right-click, printing and screen sharing, and refuses to run beside common remote-access and conferencing tools.
2. **Review it in SEB's own tool.** Open the file in the **SEB Config Tool** (from the SEB download page). This is not optional ceremony: the file was produced without access to a real SEB, and SEB versions differ in key names and defaults. Check the settings read as intended and adjust if your version differs.
3. **Copy the Config Key from SEB.** The Config Tool shows the **Config Key** for the file. Paste it into the exam's SEB panel and save. _The server cannot compute this key itself:_ SEB computes it over the complete settings including every default it fills in, so a key calculated from a partial file would not match, and every student would be locked out.
4. **Optionally add Browser Exam Keys.** A Browser Exam Key additionally binds to the SEB program itself, so a patched build is refused. Add the key(s) shown by SEB for your installation.
5. **Distribute the `.seb` file** to the lab machines (shared folder or USB) before exam day. Students open SEB with it; nothing else is typed.

An exam that requires SEB but has **no key set refuses every student**. This is deliberate: there is nothing to compare against, so it fails closed rather than letting everyone through.

### 5.3 Test it on a real lab machine before exam day (required)

Open this address **inside SEB**, on a real lab machine, using the real `.seb` file:

```
http://<PUBLIC_HOST>:3000/seb-check/<exam id>
```

It reports what the server saw. Expect **"Safe Exam Browser verified"**.

| Result             | Meaning                                                                                                                                                                                                                                 |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Verified           | This machine's SEB satisfies the exam's keys. Done.                                                                                                                                                                                     |
| No SEB headers     | The page was not opened inside SEB, or the file has _"send Browser Exam Key"_ turned off.                                                                                                                                               |
| Key does not match | The Config Key entered for the exam is not the one for this file, or the file was edited. Compare the **URL the server saw** shown on the page with the one in the address bar: a proxy that changes the host or port changes the hash. |
| Not configured     | The exam has no key yet.                                                                                                                                                                                                                |

Then confirm the three things the roadmap requires, on that machine:

1. In a **normal Chrome** on the same machine, sign in and try to start the exam: it is refused (`SEB_REQUIRED`).
2. Open the `.seb` in the Config Tool, change any setting, save a copy, run the exam from the copy: it is refused (`SEB_KEY_MISMATCH`).
3. Start the exam in SEB, copy the session cookie into Chrome, and reload the exam: the next request is refused.

Refusals are recorded as critical events against the student for the invigilator to review.

### 5.4 What was and was not proven in development

Proven by automated tests against the real server and database: the guard refuses a missing header, a wrong key, a hash computed for another URL, and a cookie replayed without headers, on **every** exam request; it accepts correct Config Key and Browser Exam Key hashes; it fails closed when unconfigured; events are throttled; the generated file is well formed, contains the intended settings and never contains the quit password.

**Not proven, because it needs a real SEB:** that SEB sends its hashes in exactly the form the server computes; that the generated file's key names are accepted unchanged by your SEB version. Step 5.3 exists to close that gap.

## 6. Backups

| Kind          | When                                                   | Kept                              |
| ------------- | ------------------------------------------------------ | --------------------------------- |
| `NIGHTLY`     | 02:00 every day                                        | 14 days (`BACKUP_RETENTION_DAYS`) |
| `PRE_EXAM`    | Once, as an exam goes live                             | Until you delete the file         |
| `MANUAL`      | Admin → System → "Back up now", or `scripts/backup.sh` | Until you delete the file         |
| `PRE_RESTORE` | Automatically, just before any restore                 | Until you delete the file         |

Files are in `./backups` on the server. Every dump is read back and verified before it is recorded as good.

**Copy backups off the machine.** A backup on the same disk as the database does not survive that disk. After each exam, copy `./backups` to a USB drive or another machine.

### Restoring

Restoring **replaces every record in the system.** It refuses while any student is sitting an exam, requires typing `RESTORE`, and takes a `PRE_RESTORE` backup of the current state first, so a mistaken restore can itself be undone. It runs as a single transaction: if it fails, nothing changed.

- From the web: **Admin → System → Backups → Restore**.
- From a shell, if the web application is down: `./scripts/restore.sh backups/<file>.dump`.

**Rehearse it once before you need it.** A backup nobody has restored is not a backup. On a test copy of the system: take a backup, change something, restore, and confirm the change is gone. The automated test suite runs exactly this drill against a real database on every full run, including checking that the audit-table protections survive the restore.

A dump copied into `./backups` from another server appears in the list automatically, which is how you recover onto a new machine: install, copy the file in, restore.

## 7. Exam-day checklist

**The day before**

- [ ] Server on its UPS, on the wired network, address reserved/fixed.
- [ ] `GET /api/v1/system/health` shows no warnings (disk free, recent backup, database up).
- [ ] Exam published, roster correct, blueprint re-checked against the question bank.
- [ ] `.seb` generated and Config Key entered; **probe passes on a real lab machine** (§5.3).
- [ ] `.seb` file on every lab machine.
- [ ] Manual backup taken and copied off the machine.

**Morning**

- [ ] Open the probe inside SEB on two or three machines from different parts of the lab.
- [ ] A test student can sign in, start, answer and see "All answers saved".

**During**

- [ ] The server stays powered and on the network. Everything else recovers by itself: a student whose browser dies signs in again and resumes the same paper; answers made offline are sent on reconnect.
- [ ] The clock is the server's. A student who loses connection loses the minutes, exactly as in a paper exam. An administrator can grant extra time.

**After**

- [ ] Wait for the exam to close before releasing results (release is refused while anyone is still sitting).
- [ ] Copy `./backups` off the machine.

## 8. Troubleshooting

| Symptom                                 | Likely cause                                                                                                                                              |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Lab machine cannot open the site        | `PUBLIC_HOST` wrong or `localhost`; firewall; machine on another network. Check **System → Network**.                                                     |
| `SEB_REQUIRED` for a student inside SEB | The `.seb` was not used (SEB opened directly), or "send Browser Exam Key" is off in the file.                                                             |
| `SEB_KEY_MISMATCH` for everyone         | The Config Key entered does not belong to the file in use; or the file was regenerated after the key was copied.                                          |
| `SEB_REQUIRED`, "not configured yet"    | The exam requires SEB but no key has been entered.                                                                                                        |
| Probe fails only through the proxy      | The URL the server saw differs from the address bar. `nginx.conf` must pass `Host $http_host` (it does by default).                                       |
| "Backup failed"                         | `pg_dump` missing or of an older major version than the database; set `PG_DUMP_PATH` / `PG_RESTORE_PATH`. In Docker the image installs a matching client. |
| Restore refused: "sitting an exam"      | A student is mid-exam. Wait for them to finish, or for their time to run out.                                                                             |

## 9. What has and has not been verified

**Verified by automated tests** (against a real PostgreSQL and the real application): SEB enforcement as described in §5.4; the `.seb` generator's output; network analysis; backups, their verification, retention, path safety and adoption; the restore drill, including the audit-table protections surviving a restore; the guard that refuses a restore while a student is sitting; analytics figures against hand arithmetic; a 300-student export to PDF, Excel and CSV while the API keeps answering (see `docs/analytics.md`).

**Verified on every change by continuous integration** (`.github/workflows/ci.yml`, job "Production stack"): the install in §3 exactly as written. It builds the web app and the API image, starts `docker-compose.yml` + `docker-compose.prod.yml` until every health check passes, runs the seed, signs in as the first admin through nginx (password change forced), confirms the seed refuses the example password, and runs the browser smoke tests against the running stack.

**Not verified in development, and needing a first run on real hardware:**

- **A real Safe Exam Browser** accepting the generated file and sending hashes in the computed form (§5.3).
- **Everything on a second physical machine**: the network checks, the firewall rules, and students on real lab computers.
