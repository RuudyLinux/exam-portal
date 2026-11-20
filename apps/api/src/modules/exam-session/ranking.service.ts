import { Injectable } from '@nestjs/common';
import { Prisma, type PrismaClient } from '@prisma/client';
import { rankResults } from '@exam/shared';

import { PrismaService } from '../../database/prisma.service';

type Db = Prisma.TransactionClient | PrismaClient;

@Injectable()
export class RankingService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Recomputes rank and percentile for every result of an exam from the stored
   * marks, using the shared ranking rules. Run whenever marks can have changed
   * (re-evaluation, adjustment) and when an exam closes or is released, so the
   * numbers a student sees always describe the final standings.
   */
  async recompute(examId: bigint, db: Db = this.prisma): Promise<number> {
    const rows = await db.examResult.findMany({
      where: { examId },
      select: {
        id: true,
        studentId: true,
        marksObtained: true,
        rank: true,
        percentile: true,
        session: { select: { attemptNo: true, status: true } },
      },
    });

    // A terminated attempt is scored but does not take a place: an exam ended for
    // misconduct must not push honest students down, or sit among them.
    const counted = rows.filter((r) => r.session.status !== 'TERMINATED');
    const ranked = rankResults(
      counted.map((r) => ({
        id: r.id.toString(),
        studentId: r.studentId.toString(),
        marks: Number(r.marksObtained),
        attemptNo: r.session.attemptNo,
      })),
    );
    const byId = new Map(ranked.map((r) => [r.id, r]));
    const unranked = { id: '', rank: null, percentile: null };

    let changed = 0;
    for (const row of rows) {
      const next = byId.get(row.id.toString()) ?? unranked;
      const same =
        row.rank === next.rank &&
        (row.percentile === null ? null : Number(row.percentile)) === next.percentile;
      if (same) continue;
      await db.examResult.update({
        where: { id: row.id },
        data: { rank: next.rank, percentile: next.percentile },
      });
      changed++;
    }
    return changed;
  }
}
