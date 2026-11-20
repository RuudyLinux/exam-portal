import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma, type PrismaClient } from '@prisma/client';
import {
  ERROR_CODES,
  POST_PUBLISH_EDITABLE,
  allocate,
  blueprintTotalMarks,
  describeShortfall,
  type AssignmentsInput,
  type AuthenticatedUser,
  type BlueprintCheck,
  type BlueprintRule,
  type BlueprintRuleInput,
  type CancelExamInput,
  type CreateExamInput,
  type ListExamsInput,
  type RuleCheck,
  type UpdateExamInput,
} from '@exam/shared';

import { PrismaService } from '../../database/prisma.service';
import { AppException } from '../../common/errors/app-exception';
import { paginate, skipTake } from '../../common/pagination';
import { ScopeService } from '../rbac/scope.service';
import { PapersService } from './papers.service';

type Db = Prisma.TransactionClient | PrismaClient;

const DETAIL_INCLUDE = {
  blueprintRules: {
    orderBy: { sortOrder: 'asc' },
    include: {
      subject: { select: { id: true, code: true, name: true } },
      chapter: { select: { id: true, name: true } },
    },
  },
  assignments: true,
  _count: { select: { eligibleStudents: true, sessions: true } },
} satisfies Prisma.ExamInclude;

const LIST_SELECT = {
  id: true,
  name: true,
  type: true,
  status: true,
  durationMinutes: true,
  windowStart: true,
  windowEnd: true,
  totalQuestions: true,
  totalMarks: true,
  createdAt: true,
  createdBy: { select: { id: true, fullName: true } },
  _count: { select: { eligibleStudents: true } },
} satisfies Prisma.ExamSelect;

/** The only fields an Admin may still change on a closed exam. */
const RESULT_DISPLAY_FIELDS = [
  'resultVisibility',
  'showCorrectAnswers',
  'showLeaderboard',
] as const;

const DIFFICULTY_LABEL = { EASY: 'Easy', MEDIUM: 'Medium', HARD: 'Hard' } as const;

@Injectable()
export class ExamsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ScopeService,
    private readonly papers: PapersService,
  ) {}

  // ── visibility and scope ─────────────────────────────────────────────────

  /** Staff see exams they created or that target a batch they supervise. */
  private async visibility(user: AuthenticatedUser): Promise<Prisma.ExamWhereInput> {
    if (user.role === 'ADMIN') return {};
    const batchIds = await this.scope.assignedBatchIds(BigInt(user.id));
    return {
      OR: [
        { createdById: BigInt(user.id) },
        { eligibleStudents: { some: { student: { batchId: { in: batchIds } } } } },
      ],
    };
  }

  /** Staff may only build papers from subjects they teach. */
  private async assertSubjectsAllowed(
    user: AuthenticatedUser,
    subjectIds: number[],
  ): Promise<void> {
    if (user.role === 'ADMIN') return;
    const mine = new Set(await this.scope.assignedSubjectIds(BigInt(user.id)));
    if (subjectIds.some((id) => !mine.has(id))) throw AppException.forbidden();
  }

  /** SEB enforcement is Admin territory (exam.seb_config is not grantable to staff). */
  private assertSebAllowed(user: AuthenticatedUser, requireSeb: boolean | undefined): void {
    if (requireSeb !== undefined && !user.permissions.includes('exam.seb_config')) {
      throw AppException.forbidden('Only an administrator can change Safe Exam Browser settings.');
    }
  }

  // ── blueprint ────────────────────────────────────────────────────────────

  private async assertRulesValid(db: Db, rules: BlueprintRuleInput[]): Promise<void> {
    const subjectIds = [...new Set(rules.map((r) => r.subjectId))];
    const subjects = await db.subject.findMany({ where: { id: { in: subjectIds } } });
    if (subjects.length !== subjectIds.length) {
      throw AppException.badRequest(
        ERROR_CODES.VALIDATION_FAILED,
        'A rule names an unknown subject.',
      );
    }
    const chapterIds = [...new Set(rules.map((r) => r.chapterId).filter((c): c is number => !!c))];
    if (chapterIds.length > 0) {
      const chapters = await db.chapter.findMany({ where: { id: { in: chapterIds } } });
      const byId = new Map(chapters.map((c) => [c.id, c]));
      for (const r of rules) {
        if (!r.chapterId) continue;
        if (byId.get(r.chapterId)?.subjectId !== r.subjectId) {
          throw AppException.badRequest(
            ERROR_CODES.VALIDATION_FAILED,
            'A rule names a chapter that does not belong to its subject.',
          );
        }
      }
    }
  }

  private toEngineRules(rules: BlueprintRuleInput[]): BlueprintRule[] {
    return rules.map((r) => ({
      subjectId: r.subjectId,
      chapterId: r.chapterId ?? null,
      difficulty: r.difficulty ?? null,
      questionCount: r.questionCount,
      marksOverride: r.marksOverride ?? null,
      negativeOverride: r.negativeOverride ?? null,
    }));
  }

  /**
   * Checks every rule against the live bank. Used by the builder as the creator
   * types, and again at publish, so an impossible blueprint fails in front of
   * the creator and not in front of a student at 9:00 AM.
   */
  async checkBlueprint(
    db: Db,
    rules: BlueprintRuleInput[],
    defaultMarks: number,
  ): Promise<BlueprintCheck> {
    const engineRules = this.toEngineRules(rules);
    const pool = await this.papers.loadPool(db, [...new Set(rules.map((r) => r.subjectId))]);
    const plan = allocate(engineRules, pool);

    const [subjects, chapters] = await Promise.all([
      db.subject.findMany({ select: { id: true, name: true } }),
      db.chapter.findMany({ select: { id: true, name: true } }),
    ]);
    const subjectName = new Map(subjects.map((s) => [s.id, s.name]));
    const chapterName = new Map(chapters.map((c) => [c.id, c.name]));
    const describeRule = (i: number): string => {
      const r = engineRules[i]!;
      return [
        `Rule ${i + 1}`,
        subjectName.get(r.subjectId) ?? `subject ${r.subjectId}`,
        r.chapterId ? chapterName.get(r.chapterId) : null,
        r.difficulty ? DIFFICULTY_LABEL[r.difficulty] : null,
      ]
        .filter(Boolean)
        .join(' · ');
    };

    const short = new Map(plan.shortfalls.map((s) => [s.ruleIndex, s]));
    const checks: RuleCheck[] = engineRules.map((r, index) => {
      const s = short.get(index);
      const available = plan.cells.reduce(
        (n, cell) =>
          n +
          (cell.subjectId === r.subjectId &&
          (r.chapterId === null || cell.chapterId === r.chapterId) &&
          (r.difficulty === null || cell.difficulty === r.difficulty)
            ? cell.questions.length
            : 0),
        0,
      );
      return {
        index,
        requested: r.questionCount,
        available,
        assigned: s ? s.assigned : r.questionCount,
        ok: !s,
        message: s ? describeShortfall(s, describeRule) : null,
      };
    });

    return {
      feasible: plan.feasible,
      totalQuestions: engineRules.reduce((n, r) => n + r.questionCount, 0),
      totalMarks: blueprintTotalMarks(engineRules, defaultMarks),
      rules: checks,
    };
  }

  async checkRules(user: AuthenticatedUser, rules: BlueprintRuleInput[], defaultMarks = 4) {
    await this.assertSubjectsAllowed(user, [...new Set(rules.map((r) => r.subjectId))]);
    return this.checkBlueprint(this.prisma, rules, defaultMarks);
  }

  /** Re-checks a saved exam's blueprint against the bank as it is right now. */
  async validateStored(id: bigint): Promise<BlueprintCheck> {
    const exam = await this.findOne(id);
    return this.checkBlueprint(
      this.prisma,
      exam.blueprintRules.map((r) => ({
        subjectId: r.subjectId,
        chapterId: r.chapterId,
        difficulty: r.difficulty,
        questionCount: r.questionCount,
        marksOverride: r.marksOverride === null ? null : Number(r.marksOverride),
        negativeOverride: r.negativeOverride === null ? null : Number(r.negativeOverride),
      })),
      Number(exam.defaultMarks),
    );
  }

  private assertPassMarks(passMarks: number, totalMarks: number): void {
    if (passMarks > totalMarks) {
      throw AppException.badRequest(
        ERROR_CODES.VALIDATION_FAILED,
        `Pass marks (${passMarks}) cannot exceed the total marks (${totalMarks}).`,
      );
    }
  }

  // ── CRUD ─────────────────────────────────────────────────────────────────

  async list(user: AuthenticatedUser, query: ListExamsInput) {
    const where: Prisma.ExamWhereInput = {
      AND: [
        await this.visibility(user),
        query.status ? { status: query.status } : {},
        query.q ? { name: { contains: query.q, mode: 'insensitive' } } : {},
      ],
    };
    const [data, total] = await Promise.all([
      this.prisma.exam.findMany({
        where,
        select: LIST_SELECT,
        orderBy: { windowStart: 'desc' },
        ...skipTake(query),
      }),
      this.prisma.exam.count({ where }),
    ]);
    return paginate(data, total, query);
  }

  async findOne(id: bigint) {
    const exam = await this.prisma.exam.findUnique({ where: { id }, include: DETAIL_INCLUDE });
    if (!exam) throw AppException.notFound('Exam not found.');
    return exam;
  }

  async create(user: AuthenticatedUser, input: CreateExamInput) {
    this.assertSebAllowed(user, input.requireSeb);
    await this.assertSubjectsAllowed(user, [...new Set(input.rules.map((r) => r.subjectId))]);
    await this.assertRulesValid(this.prisma, input.rules);

    const engineRules = this.toEngineRules(input.rules);
    const totalMarks = blueprintTotalMarks(engineRules, input.defaultMarks);
    this.assertPassMarks(input.passMarks, totalMarks);

    const { rules, requireSeb, ...fields } = input;
    return this.prisma.exam.create({
      data: {
        ...fields,
        description: fields.description ?? null,
        instructions: fields.instructions ?? null,
        ...(requireSeb === undefined ? {} : { requireSeb }),
        totalQuestions: engineRules.reduce((n, r) => n + r.questionCount, 0),
        totalMarks,
        status: 'DRAFT',
        createdById: BigInt(user.id),
        blueprintRules: { create: this.ruleRows(rules) },
      },
      include: DETAIL_INCLUDE,
    });
  }

  private ruleRows(rules: BlueprintRuleInput[]) {
    return rules.map((r, i) => ({
      subjectId: r.subjectId,
      chapterId: r.chapterId ?? null,
      difficulty: r.difficulty ?? null,
      questionCount: r.questionCount,
      marksOverride: r.marksOverride ?? null,
      negativeOverride: r.negativeOverride ?? null,
      sortOrder: i,
    }));
  }

  async update(user: AuthenticatedUser, id: bigint, input: UpdateExamInput) {
    const exam = await this.findOne(id);
    this.assertSebAllowed(user, input.requireSeb);

    if (exam.status === 'CANCELLED') {
      throw new AppException(
        ERROR_CODES.EXAM_LOCKED,
        'A cancelled exam can no longer be edited.',
        HttpStatus.CONFLICT,
      );
    }

    // Once an exam has closed, how results are shown is the only thing left to
    // decide: whether to hold them back, release by rule, or open answer review.
    // Everything else about a finished exam is history.
    if (exam.status === 'CLOSED') {
      if (user.role !== 'ADMIN') throw AppException.forbidden();
      const allowed = new Set<string>(RESULT_DISPLAY_FIELDS);
      const blocked = Object.keys(input).filter((k) => !allowed.has(k));
      if (blocked.length > 0) {
        throw new AppException(
          ERROR_CODES.EXAM_LOCKED,
          `A closed exam can only change how results are shown (${RESULT_DISPLAY_FIELDS.join(', ')}). Not allowed: ${blocked.join(', ')}.`,
          HttpStatus.CONFLICT,
        );
      }
    }

    if (exam.status !== 'DRAFT') {
      // After publishing, only an Admin may touch a small, audited set of fields.
      // Changing duration, marking or the blueprint would make papers already
      // generated disagree with the exam they belong to.
      if (user.role !== 'ADMIN') throw AppException.forbidden();
      const allowed = new Set<string>(POST_PUBLISH_EDITABLE);
      const blocked = Object.keys(input).filter((k) => !allowed.has(k));
      if (blocked.length > 0) {
        throw new AppException(
          ERROR_CODES.EXAM_LOCKED,
          `After publishing, only these can change: ${POST_PUBLISH_EDITABLE.join(', ')}. Not allowed: ${blocked.join(', ')}.`,
          HttpStatus.CONFLICT,
        );
      }
    }

    const windowStart = input.windowStart ?? exam.windowStart;
    const windowEnd = input.windowEnd ?? exam.windowEnd;
    if (windowEnd <= windowStart) {
      throw AppException.badRequest(
        ERROR_CODES.VALIDATION_FAILED,
        'The window must end after it starts.',
      );
    }
    if (input.passMarks !== undefined)
      this.assertPassMarks(input.passMarks, Number(exam.totalMarks));

    const { requireSeb, ...fields } = input;
    return this.prisma.exam.update({
      where: { id },
      data: { ...fields, ...(requireSeb === undefined ? {} : { requireSeb }) },
      include: DETAIL_INCLUDE,
    });
  }

  async replaceBlueprint(user: AuthenticatedUser, id: bigint, rules: BlueprintRuleInput[]) {
    const exam = await this.findOne(id);
    this.assertDraft(exam.status);
    await this.assertSubjectsAllowed(user, [...new Set(rules.map((r) => r.subjectId))]);
    await this.assertRulesValid(this.prisma, rules);

    const engineRules = this.toEngineRules(rules);
    const totalMarks = blueprintTotalMarks(engineRules, Number(exam.defaultMarks));
    this.assertPassMarks(Number(exam.passMarks), totalMarks);

    return this.prisma.$transaction(async (tx) => {
      await tx.examBlueprintRule.deleteMany({ where: { examId: id } });
      return tx.exam.update({
        where: { id },
        data: {
          totalQuestions: engineRules.reduce((n, r) => n + r.questionCount, 0),
          totalMarks,
          blueprintRules: { create: this.ruleRows(rules) },
        },
        include: DETAIL_INCLUDE,
      });
    });
  }

  async remove(id: bigint): Promise<void> {
    const exam = await this.findOne(id);
    this.assertDraft(
      exam.status,
      'Only a draft exam can be deleted. Cancel a published one instead.',
    );
    await this.prisma.exam.delete({ where: { id } });
  }

  private assertDraft(
    status: string,
    message = 'This exam is no longer a draft and cannot be changed.',
  ): void {
    if (status !== 'DRAFT')
      throw new AppException(ERROR_CODES.EXAM_LOCKED, message, HttpStatus.CONFLICT);
  }

  // ── assignment ───────────────────────────────────────────────────────────

  /** Resolves assignment targets to student ids. Only active, undeleted accounts count. */
  private async resolveEligible(
    db: Db,
    targets: { targetType: 'STUDENT' | 'BATCH' | 'CLASS'; targetId: bigint }[],
    restrictToBatchIds?: number[],
  ): Promise<bigint[]> {
    const ids = (type: string) =>
      targets.filter((t) => t.targetType === type).map((t) => t.targetId);
    const or: Prisma.StudentWhereInput[] = [];
    if (ids('STUDENT').length) or.push({ id: { in: ids('STUDENT') } });
    if (ids('BATCH').length) or.push({ batchId: { in: ids('BATCH').map(Number) } });
    if (ids('CLASS').length) or.push({ classId: { in: ids('CLASS').map(Number) } });
    if (or.length === 0) return [];

    const students = await db.student.findMany({
      where: {
        AND: [
          { OR: or },
          { user: { status: 'ACTIVE', deletedAt: null } },
          restrictToBatchIds ? { batchId: { in: restrictToBatchIds } } : {},
        ],
      },
      select: { id: true },
    });
    return students.map((s) => s.id);
  }

  async replaceAssignments(user: AuthenticatedUser, id: bigint, input: AssignmentsInput) {
    const exam = await this.findOne(id);
    if (exam.status === 'CLOSED' || exam.status === 'CANCELLED' || exam.status === 'LIVE') {
      throw new AppException(
        ERROR_CODES.EXAM_LOCKED,
        'Assignments cannot be changed once an exam is live, closed or cancelled.',
        HttpStatus.CONFLICT,
      );
    }

    const targets = input.targets.map((t) => ({ targetType: t.type, targetId: BigInt(t.id) }));
    const unique = new Map(targets.map((t) => [`${t.targetType}:${t.targetId}`, t]));
    const list = [...unique.values()];

    const myBatches =
      user.role === 'ADMIN' ? undefined : await this.scope.assignedBatchIds(BigInt(user.id));
    await this.assertTargetsExist(list);
    if (myBatches) await this.assertStaffMayAssign(list, myBatches);

    return this.prisma.$transaction(async (tx) => {
      await tx.examAssignment.deleteMany({ where: { examId: id } });
      if (list.length) {
        await tx.examAssignment.createMany({ data: list.map((t) => ({ examId: id, ...t })) });
      }

      // Already published: keep the roster in step with the assignments.
      if (exam.status === 'PUBLISHED') {
        const eligible = await this.resolveEligible(tx, list);
        await tx.examEligibleStudent.deleteMany({ where: { examId: id } });
        if (eligible.length) {
          await tx.examEligibleStudent.createMany({
            data: eligible.map((studentId) => ({ examId: id, studentId })),
          });
        }
      }
      return tx.examAssignment.findMany({ where: { examId: id } });
    });
  }

  private async assertTargetsExist(
    targets: { targetType: 'STUDENT' | 'BATCH' | 'CLASS'; targetId: bigint }[],
  ): Promise<void> {
    const by = (t: string) => targets.filter((x) => x.targetType === t).map((x) => x.targetId);
    const [students, batches, classes] = await Promise.all([
      this.prisma.student.count({ where: { id: { in: by('STUDENT') } } }),
      this.prisma.batch.count({ where: { id: { in: by('BATCH').map(Number) } } }),
      this.prisma.class.count({ where: { id: { in: by('CLASS').map(Number) } } }),
    ]);
    if (
      students !== by('STUDENT').length ||
      batches !== by('BATCH').length ||
      classes !== by('CLASS').length
    ) {
      throw AppException.badRequest(
        ERROR_CODES.VALIDATION_FAILED,
        'An assignment target does not exist.',
      );
    }
  }

  /** Staff assign only to students and batches they supervise, never to whole classes. */
  private async assertStaffMayAssign(
    targets: { targetType: 'STUDENT' | 'BATCH' | 'CLASS'; targetId: bigint }[],
    myBatches: number[],
  ): Promise<void> {
    const mine = new Set(myBatches);
    for (const t of targets) {
      if (t.targetType === 'CLASS') throw AppException.forbidden();
      if (t.targetType === 'BATCH' && !mine.has(Number(t.targetId))) throw AppException.forbidden();
      if (t.targetType === 'STUDENT') {
        const s = await this.prisma.student.findUnique({
          where: { id: t.targetId },
          select: { batchId: true },
        });
        if (!s?.batchId || !mine.has(s.batchId)) throw AppException.forbidden();
      }
    }
  }

  async eligibleStudents(user: AuthenticatedUser, id: bigint, page: number, limit: number) {
    const exam = await this.findOne(id);
    const restrict =
      user.role === 'ADMIN' ? undefined : await this.scope.assignedBatchIds(BigInt(user.id));

    // Published exams read the frozen roster; drafts resolve the assignments live.
    const studentIds =
      exam.status === 'DRAFT'
        ? await this.resolveEligible(this.prisma, exam.assignments, restrict)
        : (
            await this.prisma.examEligibleStudent.findMany({
              where: {
                examId: id,
                ...(restrict ? { student: { batchId: { in: restrict } } } : {}),
              },
              select: { studentId: true },
            })
          ).map((r) => r.studentId);

    const where: Prisma.StudentWhereInput = { id: { in: studentIds } };
    const [data, total] = await Promise.all([
      this.prisma.student.findMany({
        where,
        select: {
          id: true,
          studentCode: true,
          rollNo: true,
          batch: { select: { id: true, name: true } },
          user: { select: { fullName: true } },
        },
        orderBy: { studentCode: 'asc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.student.count({ where }),
    ]);
    return { data, meta: { page, limit, total } };
  }

  // ── preview, publish, cancel ─────────────────────────────────────────────

  /**
   * A throwaway paper so the creator can see what a student would get, answer
   * key included. Nothing is written: it is not a real paper and never enters
   * eligibility, sessions or results.
   */
  async preview(id: bigint) {
    const exam = await this.findOne(id);
    const { items, seed } = await this.papers.build(this.prisma, exam);
    const snaps = await this.papers.snapshots(
      this.prisma,
      items.map((i) => i.questionId),
    );

    return {
      seed: seed.toString(),
      totalMarks: items.reduce((n, i) => n + Math.round(i.marks * 100), 0) / 100,
      questions: items.map((i) => {
        const snap = snaps.get(i.questionId)!;
        const byId = new Map(snap.options.map((o) => [o.id, o]));
        return {
          position: i.position,
          questionId: i.questionId,
          marks: i.marks,
          negativeMarks: i.negativeMarks,
          body: snap.body,
          imagePath: snap.imagePath,
          type: snap.type,
          subject: snap.subject,
          options: i.optionOrder.map((oid) => byId.get(oid)!),
        };
      }),
    };
  }

  async publish(user: AuthenticatedUser, id: bigint) {
    const exam = await this.findOne(id);
    if (exam.status !== 'DRAFT') {
      throw new AppException(
        ERROR_CODES.EXAM_NOT_PUBLISHABLE,
        'Only a draft exam can be published.',
        HttpStatus.CONFLICT,
      );
    }

    const problems: string[] = [];
    if (exam.windowEnd.getTime() <= Date.now()) problems.push('The exam window has already ended.');
    if (Number(exam.passMarks) > Number(exam.totalMarks)) {
      problems.push('Pass marks exceed the total marks.');
    }
    if (exam.blueprintRules.length === 0) problems.push('The exam has no blueprint rules.');

    const check = await this.checkBlueprint(
      this.prisma,
      exam.blueprintRules.map((r) => ({
        subjectId: r.subjectId,
        chapterId: r.chapterId,
        difficulty: r.difficulty,
        questionCount: r.questionCount,
        marksOverride: r.marksOverride === null ? null : Number(r.marksOverride),
        negativeOverride: r.negativeOverride === null ? null : Number(r.negativeOverride),
      })),
      Number(exam.defaultMarks),
    );
    for (const r of check.rules) if (r.message) problems.push(r.message);

    const eligible = await this.resolveEligible(this.prisma, exam.assignments);
    if (eligible.length === 0) {
      problems.push('No eligible students: assign the exam to students or batches first.');
    }

    if (problems.length > 0) {
      throw new AppException(
        ERROR_CODES.EXAM_NOT_PUBLISHABLE,
        problems.length === 1
          ? problems[0]!
          : `This exam cannot be published: ${problems.length} problems.`,
        HttpStatus.BAD_REQUEST,
        { problems, rules: check.rules },
      );
    }

    // Roster and status change together, or not at all.
    return this.prisma.$transaction(async (tx) => {
      await tx.examEligibleStudent.deleteMany({ where: { examId: id } });
      await tx.examEligibleStudent.createMany({
        data: eligible.map((studentId) => ({ examId: id, studentId })),
      });
      return tx.exam.update({
        where: { id },
        data: { status: 'PUBLISHED', publishedById: BigInt(user.id), publishedAt: new Date() },
        include: DETAIL_INCLUDE,
      });
    });
  }

  async cancel(id: bigint, input: CancelExamInput) {
    const exam = await this.findOne(id);
    if (exam.status === 'CLOSED' || exam.status === 'CANCELLED') {
      throw new AppException(
        ERROR_CODES.EXAM_LOCKED,
        `This exam is already ${exam.status.toLowerCase()}.`,
        HttpStatus.CONFLICT,
      );
    }
    return this.prisma.exam.update({
      where: { id },
      data: { status: 'CANCELLED', cancelReason: input.reason, cancelledAt: new Date() },
      include: DETAIL_INCLUDE,
    });
  }
}
