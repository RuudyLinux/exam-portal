import { Inject, Injectable } from '@nestjs/common';
import { networkInterfaces } from 'node:os';
import { mkdir, statfs } from 'node:fs/promises';
import { resolve } from 'node:path';

import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { PrismaService } from '../../database/prisma.service';
import { analyseNetwork, usableInterfaces } from './network';

interface Disk {
  path: string;
  freeGb: number;
  totalGb: number;
  usedPct: number;
}

const GB = 1024 ** 3;
const round1 = (n: number) => Math.round(n * 10) / 10;

@Injectable()
export class SystemService {
  private readonly started = Date.now();

  constructor(
    private readonly prisma: PrismaService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  network() {
    return analyseNetwork(
      {
        bindIp: this.env.SERVER_BIND_IP,
        publicHost: this.env.PUBLIC_HOST,
        publicPort: this.env.PUBLIC_PORT,
        secure: this.env.COOKIE_SECURE,
      },
      usableInterfaces(networkInterfaces()),
    );
  }

  private async disk(path: string): Promise<Disk | null> {
    try {
      const abs = resolve(path);
      await mkdir(abs, { recursive: true });
      const s = await statfs(abs);
      const total = s.blocks * s.bsize;
      const free = s.bavail * s.bsize;
      return {
        path: abs,
        freeGb: round1(free / GB),
        totalGb: round1(total / GB),
        usedPct: total > 0 ? Math.round(((total - free) / total) * 100) : 0,
      };
    } catch {
      return null;
    }
  }

  /**
   * What an invigilator wants to know before an exam: is the database up, is there
   * disk left, is anyone sitting, and is there a recent backup. Warnings are
   * stated in plain terms rather than left to be inferred from numbers.
   */
  async health() {
    const t0 = Date.now();
    let dbOk = true;
    try {
      await this.prisma.$queryRaw`SELECT 1`;
    } catch {
      dbOk = false;
    }
    const latencyMs = Date.now() - t0;

    const [sitting, lastBackup, backups, uploads] = await Promise.all([
      dbOk ? this.prisma.examSession.count({ where: { status: 'IN_PROGRESS' } }) : 0,
      dbOk
        ? this.prisma.backup.findFirst({
            where: { sizeBytes: { not: null } },
            orderBy: { createdAt: 'desc' },
            select: { createdAt: true, kind: true },
          })
        : null,
      this.disk(this.env.BACKUP_DIR),
      this.disk(this.env.UPLOAD_DIR),
    ]);

    const warnings: string[] = [];
    if (!dbOk) warnings.push('The database is not responding.');
    for (const [label, d] of [
      ['Backup', backups],
      ['Upload', uploads],
    ] as const) {
      if (d && d.freeGb < 2) warnings.push(`${label} disk has only ${d.freeGb} GB free.`);
      else if (d && d.usedPct >= 90) warnings.push(`${label} disk is ${d.usedPct}% full.`);
    }

    const ageHours = lastBackup ? (Date.now() - lastBackup.createdAt.getTime()) / 3_600_000 : null;
    if (dbOk && ageHours === null) warnings.push('No backup has ever been taken.');
    else if (ageHours !== null && ageHours > 26) {
      warnings.push(`The last backup is ${Math.floor(ageHours)} hours old.`);
    }

    return {
      ok: dbOk && warnings.length === 0,
      uptimeSec: Math.round((Date.now() - this.started) / 1000),
      node: process.version,
      database: { ok: dbOk, latencyMs },
      disks: { backups, uploads },
      sessionsInProgress: sitting,
      lastBackup: lastBackup
        ? { at: lastBackup.createdAt, kind: lastBackup.kind, ageHours: round1(ageHours ?? 0) }
        : null,
      warnings,
    };
  }
}
