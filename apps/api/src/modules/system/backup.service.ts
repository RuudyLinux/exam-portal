import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { spawn } from 'node:child_process';
import { access, mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { basename, join, resolve, sep } from 'node:path';
import { ERROR_CODES, type AuthenticatedUser } from '@exam/shared';

import { AppException } from '../../common/errors/app-exception';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { PrismaService } from '../../database/prisma.service';

export type BackupKind = 'MANUAL' | 'NIGHTLY' | 'PRE_EXAM' | 'PRE_RESTORE';

export interface BackupView {
  id: string;
  kind: BackupKind;
  fileName: string;
  sizeBytes: number | null;
  createdAt: Date;
  exists: boolean;
}

// Millisecond stamps since 2026-11-30; second-precision names from older
// installs and scripts/backup.sh stay valid.
const FILE_PATTERN =
  /^exam_portal_(\d{8}T\d{6}(?:\d{3})?Z)_(MANUAL|NIGHTLY|PRE_EXAM|PRE_RESTORE)(?:_exam(\d+))?\.dump$/;

const RUN_TIMEOUT_MS = 15 * 60_000;

const exists = (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false,
  );

interface Conn {
  host: string;
  port: string;
  user: string;
  password: string;
  database: string;
}

/**
 * Database backups and restore (docs/02 §6).
 *
 * A backup nobody has checked is not a backup, so every dump is read back with
 * `pg_restore --list` before it is recorded as good. A restore is the most
 * destructive thing the system can do, so it needs a typed confirmation, refuses
 * while anyone is sitting an exam, and takes its own safety backup first.
 *
 * pg_dump and pg_restore are run with an argument array, never through a shell,
 * so nothing in a file name or setting can be interpreted as a command.
 */
@Injectable()
export class BackupService {
  private readonly logger = new Logger(BackupService.name);
  private busy = false;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  // ── plumbing ─────────────────────────────────────────────────────────────

  private get dir(): string {
    return resolve(this.env.BACKUP_DIR);
  }

  private conn(): Conn {
    const url = new URL(process.env.DATABASE_URL ?? '');
    return {
      host: url.hostname,
      port: url.port || '5432',
      user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
      database: url.pathname.replace(/^\//, ''),
    };
  }

  private run(
    bin: string,
    args: string[],
    password: string,
  ): Promise<{ stdout: string; stderr: string }> {
    return new Promise((res, rej) => {
      // The password goes in the environment, where `ps` cannot show it.
      const child = spawn(bin, args, {
        env: { ...process.env, PGPASSWORD: password },
        windowsHide: true,
      });
      let stdout = '';
      let stderr = '';
      const timer = setTimeout(() => child.kill(), RUN_TIMEOUT_MS);
      child.stdout.on('data', (d: Buffer) => (stdout += d.toString()));
      child.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
      child.on('error', (e) => {
        clearTimeout(timer);
        rej(new Error(`Could not run ${basename(bin)}: ${e.message}`));
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (code === 0) res({ stdout, stderr });
        else rej(new Error(`${basename(bin)} exited with ${code}: ${stderr.trim().slice(-800)}`));
      });
    });
  }

  /** Never act on a path unless it is inside the backup directory. */
  private inside(path: string): boolean {
    const p = resolve(path);
    return p.startsWith(this.dir + sep) && FILE_PATTERN.test(basename(p));
  }

  /** 20261130T091502123Z: to the millisecond, so quick successive backups differ. */
  private stamp(): string {
    return new Date().toISOString().replace(/[-:.]/g, '');
  }

  private view(
    r: {
      id: bigint;
      path: string;
      kind: string;
      sizeBytes: bigint | null;
      createdAt: Date;
    },
    exists: boolean,
  ): BackupView {
    return {
      id: r.id.toString(),
      kind: r.kind as BackupKind,
      fileName: basename(r.path),
      sizeBytes: r.sizeBytes === null ? null : Number(r.sizeBytes),
      createdAt: r.createdAt,
      exists,
    };
  }

  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    if (this.busy) {
      throw new AppException(
        ERROR_CODES.CONFLICT,
        'A backup or restore is already running. Try again in a moment.',
        HttpStatus.CONFLICT,
      );
    }
    this.busy = true;
    return fn().finally(() => {
      this.busy = false;
    });
  }

  // ── create ───────────────────────────────────────────────────────────────

  async create(
    kind: BackupKind,
    opts: { userId?: bigint; examId?: bigint } = {},
  ): Promise<BackupView> {
    return this.exclusive(() => this.createUnlocked(kind, opts));
  }

  private async createUnlocked(
    kind: BackupKind,
    opts: { userId?: bigint; examId?: bigint },
  ): Promise<BackupView> {
    await mkdir(this.dir, { recursive: true });
    // Never reuse a name: an overwritten backup is a silently lost one. Backups run
    // one at a time, so waiting out the millisecond is enough.
    const suffix = `${kind}${opts.examId ? `_exam${opts.examId}` : ''}.dump`;
    let finalPath = join(this.dir, `exam_portal_${this.stamp()}_${suffix}`);
    while (await exists(finalPath)) {
      await new Promise((r) => setTimeout(r, 2));
      finalPath = join(this.dir, `exam_portal_${this.stamp()}_${suffix}`);
    }
    const partPath = `${finalPath}.part`;
    const c = this.conn();

    // Recorded before the dump, so the dump itself contains its own row and a
    // restore from it still shows the backup that was used.
    const row = await this.prisma.backup.create({
      data: { path: finalPath, kind, createdById: opts.userId ?? null },
    });

    try {
      await this.run(
        this.env.PG_DUMP_PATH,
        [
          '--format=custom',
          '--no-owner',
          '-h',
          c.host,
          '-p',
          c.port,
          '-U',
          c.user,
          '-d',
          c.database,
          '-f',
          partPath,
        ],
        c.password,
      );
      // Read it back: a file that cannot be listed cannot be restored.
      const listing = await this.run(this.env.PG_RESTORE_PATH, ['--list', partPath], c.password);
      if (!/TABLE DATA/.test(listing.stdout)) throw new Error('The backup contains no table data.');

      await rename(partPath, finalPath);
      const size = (await stat(finalPath)).size;
      const done = await this.prisma.backup.update({
        where: { id: row.id },
        data: { sizeBytes: BigInt(size) },
      });
      return this.view(done, true);
    } catch (err) {
      await rm(partPath, { force: true });
      await this.prisma.backup.delete({ where: { id: row.id } }).catch(() => undefined);
      this.logger.error(`Backup failed: ${(err as Error).message}`);
      throw new AppException(
        ERROR_CODES.INTERNAL_ERROR,
        `The backup failed: ${(err as Error).message}`,
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  /**
   * One backup per exam, taken as it goes live, so a bad exam day can be rolled
   * back to the moment before it. Idempotent: the sweep and the first student's
   * start can both ask.
   */
  async createPreExam(examId: bigint): Promise<BackupView | null> {
    await mkdir(this.dir, { recursive: true });
    const existing = (await readdir(this.dir)).some((f) =>
      f.endsWith(`_PRE_EXAM_exam${examId}.dump`),
    );
    if (existing) return null;
    return this.create('PRE_EXAM', { examId });
  }

  // ── list, adopt, locate ──────────────────────────────────────────────────

  /**
   * Lists backups, first adopting any dump file in the directory that the
   * database does not know about. That covers files copied in from another
   * server for disaster recovery, and backups taken before a restore, whose
   * rows the restore itself wound back.
   */
  async list(): Promise<BackupView[]> {
    await mkdir(this.dir, { recursive: true });
    const files = (await readdir(this.dir)).filter((f) => FILE_PATTERN.test(f));
    const known = new Set(
      (await this.prisma.backup.findMany({ select: { path: true } })).map((r) => basename(r.path)),
    );

    for (const f of files) {
      if (known.has(f)) continue;
      const m = FILE_PATTERN.exec(f)!;
      const s = await stat(join(this.dir, f));
      await this.prisma.backup.create({
        data: {
          path: join(this.dir, f),
          kind: m[2]!,
          sizeBytes: BigInt(s.size),
          createdAt: s.mtime,
        },
      });
    }

    const present = new Set(files);
    const rows = await this.prisma.backup.findMany({ orderBy: { createdAt: 'desc' }, take: 200 });
    return rows.map((r) => this.view(r, present.has(basename(r.path))));
  }

  async locate(id: bigint): Promise<{ row: BackupView; path: string }> {
    const r = await this.prisma.backup.findUnique({ where: { id } });
    if (!r) throw AppException.notFound('Backup not found.');
    // A row pointing outside the backup directory is never followed.
    if (!this.inside(r.path)) throw AppException.notFound('Backup not found.');
    try {
      await stat(r.path);
    } catch {
      throw new AppException(
        ERROR_CODES.NOT_FOUND,
        'The backup file is missing from the server.',
        HttpStatus.GONE,
      );
    }
    return { row: this.view(r, true), path: r.path };
  }

  // ── restore ──────────────────────────────────────────────────────────────

  /**
   * Replaces the whole database with a backup. Refused while anyone is sitting an
   * exam, and after a safety backup of the current state, so a mistaken restore
   * is itself reversible.
   */
  async restore(user: AuthenticatedUser, id: bigint, confirm: string) {
    if (confirm !== 'RESTORE') {
      throw AppException.badRequest(
        ERROR_CODES.VALIDATION_FAILED,
        'Type RESTORE to confirm. This replaces every record in the system.',
      );
    }
    const { row, path } = await this.locate(id);

    // Only sessions whose time has not run out count as someone sitting. One past
    // its deadline is already finished as far as the student is concerned and is
    // waiting for the sweep to close it.
    const running = await this.prisma.examSession.findMany({
      where: { status: 'IN_PROGRESS' },
      select: { endsAt: true, extraTimeMinutes: true },
    });
    const sitting = running.filter(
      (r) => r.endsAt.getTime() + r.extraTimeMinutes * 60_000 > Date.now(),
    ).length;
    if (sitting > 0) {
      throw new AppException(
        ERROR_CODES.CONFLICT,
        `${sitting} student${sitting === 1 ? ' is' : 's are'} sitting an exam right now. Restore after they finish.`,
        HttpStatus.CONFLICT,
      );
    }

    return this.exclusive(async () => {
      const safety = await this.createUnlocked('PRE_RESTORE', { userId: BigInt(user.id) });
      const c = this.conn();
      try {
        await this.run(
          this.env.PG_RESTORE_PATH,
          [
            '--clean',
            '--if-exists',
            '--no-owner',
            '--single-transaction',
            '--exit-on-error',
            '-h',
            c.host,
            '-p',
            c.port,
            '-U',
            c.user,
            '-d',
            c.database,
            path,
          ],
          c.password,
        );
      } catch (err) {
        // --single-transaction: a failed restore changed nothing.
        throw new AppException(
          ERROR_CODES.INTERNAL_ERROR,
          `The restore failed and nothing was changed: ${(err as Error).message}`,
          HttpStatus.INTERNAL_SERVER_ERROR,
        );
      }

      // Connections opened before the restore may hold plans for the old tables.
      await this.prisma.$disconnect();
      await this.prisma.$connect();

      return { restored: row.fileName, safetyBackup: safety.fileName };
    });
  }

  // ── retention and schedule ───────────────────────────────────────────────

  /** Removes nightly backups past retention. Manual, pre-exam and pre-restore ones are kept. */
  async prune(now = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - this.env.BACKUP_RETENTION_DAYS * 86_400_000);
    const old = await this.prisma.backup.findMany({
      where: { kind: 'NIGHTLY', createdAt: { lt: cutoff } },
    });
    let removed = 0;
    for (const r of old) {
      if (this.inside(r.path)) await rm(r.path, { force: true });
      await this.prisma.backup.delete({ where: { id: r.id } });
      removed++;
    }
    return removed;
  }

  @Cron('0 2 * * *')
  async nightly(): Promise<void> {
    if (this.env.NODE_ENV === 'test') return;
    try {
      await this.create('NIGHTLY');
      const pruned = await this.prune();
      if (pruned > 0) this.logger.log(`Pruned ${pruned} old nightly backup(s)`);
    } catch (err) {
      this.logger.error('Nightly backup failed', err as Error);
    }
  }
}
