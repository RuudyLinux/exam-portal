import { HttpStatus, Injectable } from '@nestjs/common';
import {
  ERROR_CODES,
  type AdjustScoreInput,
  type AuthenticatedUser,
  type KeyOverrideInput,
  type ReevaluateInput,
} from '@exam/shared';

import { PrismaService } from '../../database/prisma.service';
import { AppException } from '../../common/errors/app-exception';
import { EVALUATOR_VERSION, EvaluationService } from '../exam-session/evaluation.service';
import { RankingService } from '../exam-session/ranking.service';

const round2 = (n: number): number => Math.round(n * 100) / 100;

/** Actions that change stored results or who may see them. Each is recorded with who and why. */
@Injectable()
export class ResultsAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly evaluation: EvaluationService,
    private readonly ranking: RankingService,
  ) {}

  // ── manual adjustment ────────────────────────────────────────────────────

  /**
   * Sets a student's final marks by hand. The reason is mandatory and stored with
   * who made the change and the marks before and after. The adjustment is kept
   * as its own number, so a later re-evaluation recomputes the scored part
   * without erasing the decision.
   */
  async adjust(user: AuthenticatedUser, sessionId: bigint, input: AdjustScoreInput) {
    const result = await this.prisma.examResult.findUnique({ where: { sessionId } });
    if (!result) throw AppException.notFound('No result for that session yet.');

    const max = Number(result.maxMarks);
    if (Math.abs(input.marks) > max) {
      throw AppException.badRequest(
        ERROR_CODES.VALIDATION_FAILED,
        `Marks must be between ${-max} and ${max} for this exam.`,
      );
    }

    const before = Number(result.marksObtained);
    const delta = round2(input.marks - before);
    if (delta === 0) {
      throw AppException.badRequest(ERROR_CODES.VALIDATION_FAILED, 'That is already the score.');
    }

    const exam = await this.prisma.exam.findUniqueOrThrow({ where: { id: result.examId } });

    await this.prisma.$transaction(async (tx) => {
      await tx.examResult.update({
        where: { id: result.id },
        data: {
          marksObtained: input.marks,
          adjustmentMarks: round2(Number(result.adjustmentMarks) + delta),
          percentage: max > 0 ? Math.round((input.marks / max) * 10000) / 100 : 0,
          passed: input.marks >= Number(exam.passMarks),
        },
      });
      await tx.resultHistory.create({
        data: {
          resultId: result.id,
          kind: 'ADJUST',
          reason: input.reason,
          marksBefore: before,
          marksAfter: input.marks,
          evaluatorVersion: result.evaluatorVersion,
          changedById: BigInt(user.id),
        },
      });
      await this.ranking.recompute(result.examId, tx);
    });

    return { sessionId: sessionId.toString(), before, after: input.marks, delta };
  }

  // ── re-evaluation ────────────────────────────────────────────────────────

  /**
   * Re-scores every result of an exam against the current evaluator and any
   * answer-key corrections, in one transaction, then rebuilds the rankings.
   * All or nothing: a half re-evaluated exam would rank students against each
   * other using two different keys.
   */
  async reevaluate(user: AuthenticatedUser, examId: bigint, input: ReevaluateInput) {
    const exam = await this.prisma.exam.findUnique({ where: { id: examId } });
    if (!exam) throw AppException.notFound('Exam not found.');

    const sitting = await this.prisma.examSession.count({
      where: { examId, status: 'IN_PROGRESS' },
    });
    if (sitting > 0) {
      throw new AppException(
        ERROR_CODES.CONFLICT,
        `${sitting} student${sitting === 1 ? ' is' : 's are'} still sitting this exam. Re-evaluate after it ends.`,
        HttpStatus.CONFLICT,
      );
    }

    return this.prisma.$transaction(
      async (tx) => {
        const results = await tx.examResult.findMany({ where: { examId }, select: { id: true } });
        let changed = 0;
        for (const r of results) {
          const { before, after } = await this.evaluation.reevaluate(tx, r.id, {
            userId: BigInt(user.id),
            reason: input.reason,
          });
          if (before !== after) changed++;
        }
        await this.ranking.recompute(examId, tx);
        return { evaluated: results.length, changed, evaluatorVersion: EVALUATOR_VERSION };
      },
      { timeout: 120_000, maxWait: 10_000 },
    );
  }

  // ── answer-key corrections ───────────────────────────────────────────────

  async setKeyOverride(user: AuthenticatedUser, examId: bigint, input: KeyOverrideInput) {
    const questionId = BigInt(input.questionId);
    const exam = await this.prisma.exam.findUnique({ where: { id: examId } });
    if (!exam) throw AppException.notFound('Exam not found.');

    // The question must actually be on a paper of this exam, and every option must
    // be one of that question's own, or the correction would score nothing.
    const onPaper = await this.prisma.examPaperQuestion.findFirst({
      where: { questionId, paper: { examId } },
      select: { id: true },
    });
    if (!onPaper) {
      throw AppException.badRequest(
        ERROR_CODES.VALIDATION_FAILED,
        'That question does not appear on any paper of this exam.',
      );
    }
    const optionIds = [...new Set(input.correctOptionIds)].map((id) => BigInt(id));
    const valid = await this.prisma.questionOption.count({
      where: { questionId, id: { in: optionIds } },
    });
    if (valid !== optionIds.length) {
      throw AppException.badRequest(
        ERROR_CODES.VALIDATION_FAILED,
        'Every correct option must belong to that question.',
      );
    }

    const data = {
      correctOptionIds: optionIds,
      reason: input.reason,
      createdById: BigInt(user.id),
    };
    const row = await this.prisma.examKeyOverride.upsert({
      where: { examId_questionId: { examId, questionId } },
      create: { examId, questionId, ...data },
      update: data,
    });
    return {
      id: row.id.toString(),
      questionId: input.questionId,
      correctOptionIds: row.correctOptionIds.map(String),
      reason: row.reason,
      note: 'Applied the next time this exam is re-evaluated.',
    };
  }

  async listKeyOverrides(examId: bigint) {
    const rows = await this.prisma.examKeyOverride.findMany({
      where: { examId },
      include: { createdBy: { select: { fullName: true } } },
      orderBy: { id: 'asc' },
    });
    return rows.map((r) => ({
      id: r.id.toString(),
      questionId: r.questionId.toString(),
      correctOptionIds: r.correctOptionIds.map(String),
      reason: r.reason,
      createdBy: r.createdBy.fullName,
      createdAt: r.createdAt,
    }));
  }

  async removeKeyOverride(examId: bigint, questionId: bigint): Promise<void> {
    const gone = await this.prisma.examKeyOverride.deleteMany({ where: { examId, questionId } });
    if (gone.count === 0) throw AppException.notFound('No correction for that question.');
  }

  // ── release ──────────────────────────────────────────────────────────────

  /**
   * Makes results visible to students for an exam set to manual release. It is
   * refused while anyone is still sitting, so a score can never be shown before
   * the standings are final, and it rebuilds the rankings first.
   */
  async release(examId: bigint) {
    const exam = await this.requireManual(examId);
    const sitting = await this.prisma.examSession.count({
      where: { examId, status: 'IN_PROGRESS' },
    });
    if (sitting > 0) {
      throw new AppException(
        ERROR_CODES.CONFLICT,
        `${sitting} student${sitting === 1 ? ' is' : 's are'} still sitting this exam.`,
        HttpStatus.CONFLICT,
      );
    }
    if (exam.resultsPublishedAt) return { released: true, at: exam.resultsPublishedAt };

    return this.prisma.$transaction(async (tx) => {
      await this.ranking.recompute(examId, tx);
      const updated = await tx.exam.update({
        where: { id: examId },
        data: { resultsPublishedAt: new Date() },
      });
      return { released: true, at: updated.resultsPublishedAt };
    });
  }

  async unrelease(examId: bigint) {
    await this.requireManual(examId);
    await this.prisma.exam.update({ where: { id: examId }, data: { resultsPublishedAt: null } });
    return { released: false, at: null };
  }

  /** Release is a manual-mode action; the other modes release by rule, and the rule is what to change. */
  private async requireManual(examId: bigint) {
    const exam = await this.prisma.exam.findUnique({ where: { id: examId } });
    if (!exam) throw AppException.notFound('Exam not found.');
    if (exam.resultVisibility !== 'MANUAL') {
      throw new AppException(
        ERROR_CODES.CONFLICT,
        `This exam releases results by rule (${exam.resultVisibility.toLowerCase().replace('_', ' ')}). Change its result visibility to Manual to control release by hand.`,
        HttpStatus.CONFLICT,
      );
    }
    return exam;
  }
}
