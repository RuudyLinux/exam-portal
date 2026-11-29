# User guide

How each role uses Exam Portal day to day. For installation see
[deployment.md](deployment.md); for the full permission matrix see
[03-permissions-and-api.md](03-permissions-and-api.md).

Each role has its own sign-in page, and none of them links to another:

| Role    | Sign-in page     |
| ------- | ---------------- |
| Student | `/student/login` |
| Staff   | `/staff/login`   |
| Admin   | `/admin/login`   |

Opening the server address on its own (`http://<server>:3000`) goes to the student sign-in. Staff and
admins are given their own address by the administrator.

New accounts must change their password at first sign-in.

---

## Administrator

### First steps after installation

1. Sign in at `/admin/login` with the first-admin username and the temporary password set during
   installation, then choose a new password.
2. **Classes & Subjects**: create classes, batches, subjects and chapters.
3. **Staff**: create staff accounts. Assign each one subjects and batches; they can only see and use
   those. Grant extra permissions (for example creating exams) where needed.
4. **Students**: add students one by one or import a CSV file. Each student belongs to a class and
   batch.
5. **System**: check server health and the network address students should use, and take a first
   backup.
6. Create a second administrator account, so the system never depends on one person.

### Question bank

Add questions (single or multiple correct answer, easy, medium or hard, with optional images and an
explanation), or import them in bulk from a ZIP file. Staff questions can require approval before they
can be used in exams.

### Examinations

- **Create** an exam: type (full length, subject wise, chapter wise, practice or mock), duration, the
  window in which students may start, marking and negative marking, randomisation, and when results are
  shown.
- **Blueprint**: how many questions to draw from each subject and chapter. Every student gets their own
  randomised paper from it.
- **Assign** the exam to classes, batches or individual students, then **Preview** a sample paper.
- **Publish** locks the blueprint, marking and the list of eligible students.

### Publication queue

Staff cannot publish. They submit exams, which appear in **Publication queue** (the sidebar shows how
many are waiting). Open an exam and choose:

- **Publish**: publishes exactly the version that was submitted. If anything changed since then (for
  example a student joined an assigned batch), it is not published. It goes back to the author, with a
  note saying what changed.
- **Return for changes**: back to the author with your feedback (required). They can edit and resubmit.
- **Reject**: final, with a reason (required).

Each exam's **Submission history** shows every version, who submitted and decided it, the notes, and
what changed from the previous version.

**Second-administrator rule** (System page, off by default). When on, an exam an administrator created
or submitted must be published by a different administrator. It can only be turned on while at least two
administrators are active.

### During an exam

- **Monitoring**: live view of every student: connected, answering, submitted or disconnected.
- **Security Events**: flagged behaviour such as leaving the exam window or failed Safe Exam Browser
  checks. Mark each one as reviewed.
- An administrator can **Cancel** an exam with a reason.

### Results and analytics

Scores, ranks, per-question statistics and per-student breakdowns. Export results, analytics or
questions as PDF, Excel (XLSX) or CSV.

### Backups

**System → Backups**: take a backup at any time. A nightly backup (02:00) and a backup when the first student
starts each exam are taken automatically. Restoring asks you to type `RESTORE`, first takes a safety backup of the current
state, and that safety backup can itself be restored. See [deployment.md](deployment.md) section 6.

---

## Staff

- **Dashboard**: what needs your attention: drafts opening soon, exams returned to you, and security
  events.
- **My Students**: students in your assigned batches.
- **Question Bank**: questions in your subjects. Add or import questions.
- **Examinations**: create a draft, build the blueprint, set the schedule, assign it to your batches and
  preview it. Then choose **Submit for publication**.
  - While submitted, the exam is locked for everyone.
  - If an administrator returns it, the feedback is shown on the exam and on your dashboard. Make the
    changes and submit again; it becomes a new version.
  - Once an administrator publishes it, the exam runs at its scheduled time.
- **Monitoring**, **Security Events** and **Results & Analytics** for your exams.

---

## Student

1. Sign in at the address your institution gives you, usually `http://<server>:3000`.
2. **Exams** lists the exams assigned to you and when they open. When an exam requires Safe Exam
   Browser, open it from Safe Exam Browser as your institution instructs.
3. During the exam:
   - Answers are saved as you go.
   - The timer keeps running on the server. If your computer or network drops, sign in again: you return
     to the same paper with your answers and the remaining time.
   - Mark questions for review and move between them, unless the exam forbids going back.
   - **Submit** when finished. When time runs out the exam is submitted automatically.
4. **Results** shows your score when the institution releases it, and the correct answers if the exam
   allows that.
