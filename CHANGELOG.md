# Changelog

## 1.0.0 — 2026-11-30

First release for delivery.

### Features

- Separate sign-in portals for students, staff and administrators.
- Classes, batches, subjects and chapters. Staff are scoped to their assigned subjects and batches. CSV
  student import.
- Question bank with single and multiple correct answers, difficulty, images, explanations, approval and
  bulk ZIP import.
- Examinations: five exam types, blueprints by subject and chapter, a randomised paper per student,
  negative marking, scheduling windows, result release rules and previews.
- Publication control: staff submit and an administrator publishes the exact submitted version, returns
  it with feedback or rejects it with a reason. Versioned submission history shows what changed between
  versions. The staff dashboard shows returned exams. An optional rule requires a second administrator.
- Exam runner: continuous answer saving, a server-side timer, resume after a crash or network loss, and
  automatic submission.
- Safe Exam Browser enforcement with generated configuration files.
- Live monitoring and security events.
- Results and analytics, with PDF, Excel and CSV exports.
- Backups (manual, nightly and on the first start of each exam), typed-confirmation restore with an
  automatic safety backup, health and network checks, and an append-only audit log.

### Fixed before release

- Docker installs created the first administrator with the example password from `.env.example`,
  because the seed settings were not passed to the API container. They are passed now, and a production
  seed refuses a missing, short or example password.
- Two backups taken within the same second shared a file name, and the second overwrote the first.
  Undoing a restore could therefore put back the wrong state. Backup names now go to the millisecond and
  an existing file is never reused.
- Integration tests ran against the development database, including a restore drill that replaced its
  contents. They now refuse anything but a separate test database.

### Quality

- Continuous integration on every change: formatting, lint, type checks, unit tests, the database
  integration suite on a fresh PostgreSQL, browser smoke tests, and an end-to-end install of the
  production Docker stack.
- Load tested from 100 to 1,200 simultaneous students with zero errors; see
  [docs/06-hardening.md](docs/06-hardening.md).
