import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { RosterQuery, RosterRow, RosterStatus, RosterSummary } from '@exam/shared';

import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { PrismaService } from '../../database/prisma.service';

const FINISHED: RosterStatus[] = ['SUBMITTED', 'AUTO_SUBMITTED', 'TERMINATED', 'ABANDONED'];

export function summarize(rows: readonly RosterRow[]): RosterSummary {
  return {
    total: rows.length,
    notStarted: rows.filter((r) => r.status === 'NOT_STARTED').length,
    connected: rows.filter((r) => r.status === 'CONNECTED').length,
    disconnected: rows.filter((r) => r.status === 'DISCONNECTED').length,
    finished: rows.filter((r) => FINISHED.includes(r.status)).length,
  };
}

/**
 * The live picture of an exam: every student on its roster, with their session,
 * progress and connection.
 *
 * Built from three queries however many students there are (the roster, their
 * latest sessions, and one grouped count of response states), so 300 students
 * cost the same number of round trips as 3.
 *
 * "Connected" is read from the last heartbeat, not from a socket: a heartbeat is
 * an authenticated request that the server records, so it still works through a
 * proxy that drops WebSockets, and a student whose socket flapped is not shown as
 * gone while their answers are still arriving.
 */
@Injectable()
export class RosterService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** CONNECTED or DISCONNECTED for a running session. */
  connection(
    s: { lastHeartbeatAt: Date | null; startedAt: Date },
    now = Date.now(),
  ): 'CONNECTED' | 'DISCONNECTED' {
    const ref = (s.lastHeartbeatAt ?? s.startedAt).getTime();
    return now - ref > this.env.DISCONNECT_GRACE_MS ? 'DISCONNECTED' : 'CONNECTED';
  }

  async roster(
    examId: bigint,
    opts: { restrictBatchIds: number[] | null; query?: RosterQuery } = { restrictBatchIds: null },
  ): Promise<{ rows: RosterRow[]; summary: RosterSummary }> {
    const q = opts.query ?? {};
    const studentWhere: Prisma.StudentWhereInput = {
      AND: [
        opts.restrictBatchIds ? { batchId: { in: opts.restrictBatchIds } } : {},
        q.batchId ? { batchId: q.batchId } : {},
        q.classId ? { classId: q.classId } : {},
        q.q
          ? {
              OR: [
                { studentCode: { contains: q.q, mode: 'insensitive' } },
                { user: { fullName: { contains: q.q, mode: 'insensitive' } } },
              ],
            }
          : {},
      ],
    };

    const eligible = await this.prisma.examEligibleStudent.findMany({
      where: { examId, student: studentWhere },
      select: {
        student: {
          select: {
            id: true,
            studentCode: true,
            batch: { select: { name: true } },
            user: { select: { fullName: true } },
          },
        },
      },
    });
    const students = eligible.map((e) => e.student);
    const studentIds = students.map((s) => s.id);

    const sessionRows = studentIds.length
      ? await this.prisma.examSession.findMany({
          where: { examId, studentId: { in: studentIds } },
          orderBy: { attemptNo: 'desc' },
        })
      : [];
    const latest = new Map<bigint, (typeof sessionRows)[number]>();
    for (const s of sessionRows) if (!latest.has(s.studentId)) latest.set(s.studentId, s);

    const counts = latest.size
      ? await this.prisma.studentResponse.groupBy({
          by: ['sessionId', 'state'],
          where: { sessionId: { in: [...latest.values()].map((s) => s.id) } },
          _count: { _all: true },
        })
      : [];
    const bySession = new Map<bigint, Record<string, number>>();
    for (const c of counts) {
      const m = bySession.get(c.sessionId) ?? {};
      m[c.state] = c._count._all;
      bySession.set(c.sessionId, m);
    }

    const now = Date.now();
    let rows: RosterRow[] = students.map((st) => {
      const s = latest.get(st.id);
      const c = s ? (bySession.get(s.id) ?? {}) : {};
      const total = Object.values(c).reduce((a, b) => a + b, 0);
      const status: RosterStatus = !s
        ? 'NOT_STARTED'
        : s.status === 'IN_PROGRESS'
          ? this.connection(s, now)
          : (s.status as RosterStatus);

      return {
        studentId: st.id.toString(),
        studentCode: st.studentCode,
        name: st.user.fullName,
        batch: st.batch?.name ?? null,
        sessionId: s ? s.id.toString() : null,
        attemptNo: s?.attemptNo ?? null,
        status,
        total,
        answered: (c.ANSWERED ?? 0) + (c.ANSWERED_MARKED ?? 0),
        marked: (c.MARKED ?? 0) + (c.ANSWERED_MARKED ?? 0),
        visited: total - (c.NOT_VISITED ?? 0),
        lastHeartbeatAt: s?.lastHeartbeatAt?.toISOString() ?? null,
        securityEvents: s?.securityEventCount ?? 0,
        ip: s?.ipAddress ?? null,
        startedAt: s?.startedAt.toISOString() ?? null,
        endsAt: s ? new Date(s.endsAt.getTime() + s.extraTimeMinutes * 60_000).toISOString() : null,
        sebVerified: s?.sebVerified ?? false,
      };
    });

    rows.sort((a, b) => a.studentCode.localeCompare(b.studentCode));
    const summary = summarize(rows);

    // The summary describes the whole roster; the filter only narrows the rows.
    if (q.status) {
      const wanted = q.status.toUpperCase();
      rows = rows.filter((r) =>
        wanted === 'ACTIVE'
          ? r.status === 'CONNECTED' || r.status === 'DISCONNECTED'
          : r.status === wanted,
      );
    }
    return { rows, summary };
  }
}
