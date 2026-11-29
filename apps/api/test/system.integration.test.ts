/* eslint-disable @typescript-eslint/no-explicit-any --
 * Response bodies are untyped JSON in these tests. */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * Backups, restore and the system screens (docs/02 §6, docs/05 Phase 6).
 *
 * The restore drill is the point: a backup nobody has restored is not a backup.
 * This takes a real pg_dump of the live test database, changes data, restores it
 * with the real pg_restore, and checks that the earlier state is back and that the
 * append-only protections on the audit tables survived the round trip.
 *
 * Needs pg_dump and pg_restore (found in the PostgreSQL install directory, or on
 * PATH). Opt-in with RUN_DB_TESTS=1.
 */
function findPg(tool: string): string | null {
  const candidates = [tool];
  for (const root of ['C:/Program Files/PostgreSQL', '/usr/lib/postgresql']) {
    if (!existsSync(root)) continue;
    for (const v of readdirSync(root).sort().reverse()) {
      candidates.push(join(root, v, 'bin', process.platform === 'win32' ? `${tool}.exe` : tool));
    }
  }
  for (const c of candidates) {
    try {
      execFileSync(c, ['--version'], { stdio: 'ignore' });
      return c;
    } catch {
      /* try the next */
    }
  }
  return null;
}

const dump = findPg('pg_dump');
const restore = findPg('pg_restore');
const enabled =
  process.env.RUN_DB_TESTS === '1' && !!process.env.DATABASE_URL && !!dump && !!restore;

// Set before the app (and its cached environment) is created.
const backupDir = mkdtempSync(join(tmpdir(), 'exam-backups-'));
if (dump && restore) {
  process.env.BACKUP_DIR = backupDir;
  process.env.PG_DUMP_PATH = dump;
  process.env.PG_RESTORE_PATH = restore;
}

import { startLiveApp, type LiveApp } from './helpers/live-app';
import { BackupService } from '../src/modules/system/backup.service';

describe.skipIf(!enabled)(
  'system: network, health, backups and the restore drill (live API)',
  () => {
    let live: LiveApp;
    let backups: BackupService;
    const codes: string[] = [];

    const subject = (tag: string) => {
      const code = `${live.tag}${tag}`.toUpperCase().slice(0, 16);
      codes.push(code);
      return live.prisma.subject.create({ data: { code, name: `Drill ${tag}` } });
    };

    beforeAll(async () => {
      live = await startLiveApp();
      backups = live.app.get(BackupService);
      await live.makeUser('admin');
      await live.makeUser('staff');
      await live.makeUser('student');
    }, 60_000);

    afterAll(async () => {
      await live.prisma.subject
        .deleteMany({ where: { code: { in: codes } } })
        .catch(() => undefined);
      await live.close();
      rmSync(backupDir, { recursive: true, force: true });
    });

    describe('access', () => {
      it('is admin-only, except health, which staff may view', async () => {
        for (const path of ['/system/network', '/system/backups']) {
          expect((await live.api('admin', 'GET', path)).status, path).toBe(200);
          for (const who of ['staff', 'student']) {
            expect((await live.api(who, 'GET', path)).status, `${who} ${path}`).toBe(403);
          }
          expect((await live.api('anon', 'GET', path)).status).toBe(401);
        }
        expect((await live.api('staff', 'GET', '/system/health')).status).toBe(200);
        expect((await live.api('admin', 'GET', '/system/health')).status).toBe(200);
        expect((await live.api('student', 'GET', '/system/health')).status).toBe(403);
        expect((await live.api('staff', 'POST', '/system/backups')).status).toBe(403);
        expect(
          (await live.api('staff', 'POST', '/system/backups/1/restore', { confirm: 'RESTORE' }))
            .status,
        ).toBe(403);
      });
    });

    describe('network and health', () => {
      it("reports the machine's addresses and a student URL, with plain-language checks", async () => {
        const n = (await live.api('admin', 'GET', '/system/network')).json;
        expect(n.studentUrl).toMatch(/^https?:\/\//);
        expect(Array.isArray(n.interfaces)).toBe(true);
        expect(Array.isArray(n.checks)).toBe(true);
        for (const c of n.checks) expect(['ok', 'info', 'warn', 'error']).toContain(c.level);
      });

      it('reports database, disk, sessions and backup state', async () => {
        const h = (await live.api('admin', 'GET', '/system/health')).json;
        expect(h.database.ok).toBe(true);
        expect(h.uptimeSec).toBeGreaterThanOrEqual(0);
        expect(h.disks.backups.freeGb).toBeGreaterThan(0);
        expect(typeof h.sessionsInProgress).toBe('number');
        expect(Array.isArray(h.warnings)).toBe(true);
      });
    });

    describe('taking backups', () => {
      it('takes a verified backup, lists it, and serves it as a real pg_dump archive', async () => {
        const r = await live.api('admin', 'POST', '/system/backups');
        expect(r.status).toBe(201);
        expect(r.json).toMatchObject({ kind: 'MANUAL', exists: true });
        expect(r.json.sizeBytes).toBeGreaterThan(1000);
        expect(r.json.fileName).toMatch(/^exam_portal_\d{8}T\d{9}Z_MANUAL\.dump$/);

        const list = (await live.api('admin', 'GET', '/system/backups')).json;
        expect(list.some((b: any) => b.id === r.json.id && b.exists)).toBe(true);

        const res = await fetch(`${live.base}/api/v1/system/backups/${r.json.id}/download`, {
          headers: { cookie: live.creds.admin!.cookie },
        });
        expect(res.status).toBe(200);
        expect(res.headers.get('content-disposition')).toContain(r.json.fileName);
        const bytes = Buffer.from(await res.arrayBuffer());
        expect(bytes.subarray(0, 5).toString('ascii')).toBe('PGDMP'); // the custom-format signature
      });

      it('leaves no partial file behind, and records no row, when the dump cannot run', async () => {
        const before = readdirSync(backupDir).length;
        const rowsBefore = await live.prisma.backup.count();
        const svc = backups as unknown as { env: { PG_DUMP_PATH: string } };
        const original = svc.env.PG_DUMP_PATH;
        svc.env.PG_DUMP_PATH = join(backupDir, 'no-such-pg-dump');
        try {
          await expect(backups.create('MANUAL')).rejects.toMatchObject({ code: 'INTERNAL_ERROR' });
        } finally {
          svc.env.PG_DUMP_PATH = original;
        }
        expect(readdirSync(backupDir).length).toBe(before);
        expect(await live.prisma.backup.count()).toBe(rowsBefore);
      });

      it('two backups in quick succession never share a file name or overwrite each other', async () => {
        const a = (await live.api('admin', 'POST', '/system/backups')).json;
        const b = (await live.api('admin', 'POST', '/system/backups')).json;
        expect(a.fileName).not.toBe(b.fileName);
        const list = (await live.api('admin', 'GET', '/system/backups')).json;
        for (const id of [a.id, b.id]) {
          expect(list.find((x: any) => x.id === id)).toMatchObject({ exists: true });
        }
      });

      it('takes a pre-exam backup once per exam, and only the first time', async () => {
        const first = await backups.createPreExam(987654321n);
        expect(first?.kind).toBe('PRE_EXAM');
        expect(first?.fileName).toMatch(/_PRE_EXAM_exam987654321\.dump$/);
        expect(await backups.createPreExam(987654321n)).toBeNull();
      });

      it('prunes only nightly backups past retention', async () => {
        const make = async (kind: string, daysOld: number, stamp: string) => {
          const path = join(backupDir, `exam_portal_${stamp}_${kind}.dump`);
          writeFileSync(path, 'x');
          return live.prisma.backup.create({
            data: { path, kind, createdAt: new Date(Date.now() - daysOld * 86_400_000) },
          });
        };
        const oldNightly = await make('NIGHTLY', 20, '20200101T020000Z');
        const freshNightly = await make('NIGHTLY', 2, '20200102T020000Z');
        const oldManual = await make('MANUAL', 400, '20200103T020000Z');

        const removed = await backups.prune();
        expect(removed).toBeGreaterThanOrEqual(1);
        expect(await live.prisma.backup.findUnique({ where: { id: oldNightly.id } })).toBeNull();
        expect(existsSync(oldNightly.path)).toBe(false);
        expect(
          await live.prisma.backup.findUnique({ where: { id: freshNightly.id } }),
        ).not.toBeNull();
        expect(await live.prisma.backup.findUnique({ where: { id: oldManual.id } })).not.toBeNull();
        expect(existsSync(oldManual.path)).toBe(true);
      });

      it('never follows a database row that points outside the backup directory', async () => {
        const outside = join(tmpdir(), 'exam_portal_20200101T000000Z_MANUAL.dump');
        writeFileSync(outside, 'secret');
        const row = await live.prisma.backup.create({ data: { path: outside, kind: 'MANUAL' } });
        try {
          expect(
            (await live.api('admin', 'GET', `/system/backups/${row.id}/download`)).status,
          ).toBe(404);
          expect(
            (
              await live.api('admin', 'POST', `/system/backups/${row.id}/restore`, {
                confirm: 'RESTORE',
              })
            ).status,
          ).toBe(404);
        } finally {
          rmSync(outside, { force: true });
          await live.prisma.backup.delete({ where: { id: row.id } });
        }
      });

      it('adopts a dump file copied into the directory, as in disaster recovery', async () => {
        const name = 'exam_portal_20190101T000000Z_MANUAL.dump';
        writeFileSync(join(backupDir, name), 'x');
        const list = (await live.api('admin', 'GET', '/system/backups')).json;
        expect(list.some((b: any) => b.fileName === name && b.exists)).toBe(true);
      });

      it('404s for a backup that does not exist and a malformed id', async () => {
        expect((await live.api('admin', 'GET', '/system/backups/999999999/download')).status).toBe(
          404,
        );
        expect((await live.api('admin', 'GET', '/system/backups/abc/download')).status).toBe(404);
      });
    });

    describe('the restore drill', () => {
      it('refuses to restore without the typed confirmation', async () => {
        const b = (await live.api('admin', 'POST', '/system/backups')).json;
        for (const body of [{}, { confirm: 'yes' }, { confirm: 'restore' }, { confirm: '' }]) {
          const r = await live.api('admin', 'POST', `/system/backups/${b.id}/restore`, body);
          expect(r.status, JSON.stringify(body)).toBe(400);
        }
      });

      it('refuses while a student is sitting an exam', async () => {
        const admin = live.creds.admin!.id;
        const user = await live.prisma.user.create({
          data: {
            username: `${live.tag}_sit`,
            fullName: 'Sitting student',
            role: 'STUDENT',
            passwordHash: 'x',
            student: { create: { studentCode: `${live.tag}-SIT` } },
          },
          include: { student: true },
        });
        const exam = await live.prisma.exam.create({
          data: {
            name: `Drill exam ${live.tag}`,
            durationMinutes: 60,
            windowStart: new Date(Date.now() - 60_000),
            windowEnd: new Date(Date.now() + 3_600_000),
            totalQuestions: 1,
            totalMarks: 4,
            createdById: admin,
          },
        });
        const paper = await live.prisma.examPaper.create({
          data: { examId: exam.id, studentId: user.student!.id, seed: 1n, totalMarks: 4 },
        });
        const session = await live.prisma.examSession.create({
          data: {
            examId: exam.id,
            studentId: user.student!.id,
            paperId: paper.id,
            endsAt: new Date(Date.now() + 3_600_000),
          },
        });

        const b = (await live.api('admin', 'POST', '/system/backups')).json;
        try {
          const r = await live.api('admin', 'POST', `/system/backups/${b.id}/restore`, {
            confirm: 'RESTORE',
          });
          expect(r.status).toBe(409);
          expect(r.json.error.message).toMatch(/sitting an exam/);
        } finally {
          // Sessions are append-only referenced, so it is closed rather than deleted.
          await live.prisma.examSession.update({
            where: { id: session.id },
            data: { status: 'ABANDONED' },
          });
          await live.prisma.exam.update({ where: { id: exam.id }, data: { status: 'CANCELLED' } });
          await live.prisma.user.update({
            where: { id: user.id },
            data: { status: 'INACTIVE', deletedAt: new Date() },
          });
        }
      });

      it('restores an earlier state, keeps the audit protections, and takes a safety backup first (drill)', async () => {
        // Earlier suites on this shared database leave students mid-exam. Close them,
        // or the restore would rightly refuse.
        await live.prisma.examSession.updateMany({
          where: { status: 'IN_PROGRESS' },
          data: { status: 'ABANDONED' },
        });

        const keep = await subject('K'); // exists when the backup is taken
        const backup = (await live.api('admin', 'POST', '/system/backups')).json;
        const lost = await subject('L'); // created after: the restore must remove it

        const listBefore = (await live.api('admin', 'GET', '/system/backups')).json.length;
        const r = await live.api('admin', 'POST', `/system/backups/${backup.id}/restore`, {
          confirm: 'RESTORE',
        });
        expect(r.status).toBe(200);
        expect(r.json.restored).toBe(backup.fileName);
        expect(r.json.safetyBackup).toMatch(/_PRE_RESTORE\.dump$/);

        // The state at backup time is back, and later changes are gone.
        expect(await live.prisma.subject.findUnique({ where: { id: keep.id } })).not.toBeNull();
        expect(await live.prisma.subject.findUnique({ where: { id: lost.id } })).toBeNull();

        // The system works after the restore: the admin's session was in the backup.
        expect((await live.api('admin', 'GET', '/system/health')).status).toBe(200);

        // The append-only protections came back with the restore.
        await expect(live.prisma.auditLog.deleteMany({ where: { id: -1n } })).rejects.toThrow(
          /permission denied/i,
        );
        await expect(
          live.prisma.auditLog.updateMany({ where: { id: -1n }, data: { action: 'x' } }),
        ).rejects.toThrow(/permission denied/i);
        await expect(live.prisma.responseEvent.deleteMany({ where: { id: -1n } })).rejects.toThrow(
          /permission denied/i,
        );

        // The safety backup is listed, although the restore wound the table back.
        const after = (await live.api('admin', 'GET', '/system/backups')).json;
        expect(after.some((b: any) => b.fileName === r.json.safetyBackup && b.exists)).toBe(true);
        expect(after.length).toBeGreaterThanOrEqual(1);
        expect(listBefore).toBeGreaterThan(0);

        // And it can itself be restored: the mistake is reversible.
        const safety = after.find((b: any) => b.fileName === r.json.safetyBackup);
        const undo = await live.api('admin', 'POST', `/system/backups/${safety.id}/restore`, {
          confirm: 'RESTORE',
        });
        expect(undo.status).toBe(200);
        expect(await live.prisma.subject.findUnique({ where: { id: lost.id } })).not.toBeNull(); // back again
      }, 180_000);
    });
  },
);
