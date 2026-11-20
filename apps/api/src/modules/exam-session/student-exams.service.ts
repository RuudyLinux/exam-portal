import { HttpStatus, Injectable } from '@nestjs/common';
import { ERROR_CODES, type AuthenticatedUser } from '@exam/shared';

import { PrismaService } from '../../database/prisma.service';
import { AppException } from '../../common/errors/app-exception';
import { ExamSessionService } from './exam-session.service';

export type ExamPhase = 'UPCOMING' | 'AVAILABLE' | 'IN_PROGRESS' | 'COMPLETED' | 'MISSED';

export interface StudentExamRow {
  examId: string;
  name: string;
  type: string;
  durationMinutes: number;
  totalQuestions: number;
  totalMarks: number;
  windowStart: string;
  windowEnd: string;
  maxAttempts: number;
  attemptsUsed: number;
  attemptsLeft: number;
  phase: ExamPhase;
  /** The running session to resume, when there is one. */
  activeSessionId: string | null;
  /** The latest finished session, for the "view submission" link. */
  lastSessionId: string | null;
  resultsReleased: boolean;
}

@Injectable()
export class StudentExamsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: ExamSessionService,
  ) {}

  private async rowsFor(studentId: bigint, onlyExamId?: bigint): Promise<StudentExamRow[]> {
    const eligible = await this.prisma.examEligibleStudent.findMany({
      where: {
        studentId,
        ...(onlyExamId ? { examId: onlyExamId } : {}),
        exam: { status: { in: ['PUBLISHED', 'LIVE', 'CLOSED'] } },
      },
      include: { exam: true },
    });
    if (eligible.length === 0) return [];

    const sessions = await this.prisma.examSession.findMany({
      where: { studentId, examId: { in: eligible.map((e) => e.examId) } },
      orderBy: { attemptNo: 'asc' },
      select: { id: true, examId: true, status: true, endsAt: true, extraTimeMinutes: true },
    });

    const now = new Date();
    return eligible
      .map(({ exam }): StudentExamRow => {
        const mine = sessions.filter((s) => s.examId === exam.id);
        const active = mine.find(
          (s) =>
            s.status === 'IN_PROGRESS' &&
            ExamSessionService.effectiveEnd(s).getTime() > now.getTime(),
        );
        const used = mine.length;
        const left = Math.max(0, exam.maxAttempts - used);
        const open =
          (exam.status === 'PUBLISHED' || exam.status === 'LIVE') && now < exam.windowEnd;

        let phase: ExamPhase;
        if (active) phase = 'IN_PROGRESS';
        else if (open && now < exam.windowStart) phase = 'UPCOMING';
        else if (open && left > 0) phase = 'AVAILABLE';
        else phase = used === 0 ? 'MISSED' : 'COMPLETED';

        const finished = mine.filter((s) => s.status !== 'IN_PROGRESS');
        return {
          examId: exam.id.toString(),
          name: exam.name,
          type: exam.type,
          durationMinutes: exam.durationMinutes,
          totalQuestions: exam.totalQuestions,
          totalMarks: Number(exam.totalMarks),
          windowStart: exam.windowStart.toISOString(),
          windowEnd: exam.windowEnd.toISOString(),
          maxAttempts: exam.maxAttempts,
          attemptsUsed: used,
          attemptsLeft: left,
          phase,
          activeSessionId: active ? active.id.toString() : null,
          lastSessionId: finished.length ? finished[finished.length - 1]!.id.toString() : null,
          resultsReleased: ExamSessionService.resultsReleased(exam, now),
        };
      })
      .sort((a, b) => a.windowStart.localeCompare(b.windowStart));
  }

  async list(user: AuthenticatedUser): Promise<StudentExamRow[]> {
    return this.rowsFor(await this.sessions.studentIdFor(user));
  }

  /** The pre-start screen. Only for an exam the student is eligible for. */
  async instructions(user: AuthenticatedUser, examId: bigint) {
    const studentId = await this.sessions.studentIdFor(user);
    const [row] = await this.rowsFor(studentId, examId);
    if (!row) {
      throw new AppException(
        ERROR_CODES.NOT_ELIGIBLE,
        'You are not eligible for this exam.',
        HttpStatus.FORBIDDEN,
      );
    }

    const exam = await this.prisma.exam.findUniqueOrThrow({
      where: { id: examId },
      select: {
        instructions: true,
        defaultMarks: true,
        defaultNegativeMarks: true,
        multiCorrectPolicy: true,
        allowBackNavigation: true,
        requireSeb: true,
      },
    });

    return {
      ...row,
      instructions: exam.instructions,
      marking: {
        correct: Number(exam.defaultMarks),
        incorrect: Number(exam.defaultNegativeMarks),
        multiCorrectPolicy: exam.multiCorrectPolicy,
      },
      allowBackNavigation: exam.allowBackNavigation,
      requireSeb: exam.requireSeb,
    };
  }
}
