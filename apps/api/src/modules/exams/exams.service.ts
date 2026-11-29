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
  type RejectExamInput,
  type ReturnExamInput,
  type RuleCheck,
  type UpdateExamInput,
} from '@exam/shared';

import { PrismaService } from '../../database/prisma.service';
import { AppException } from '../../common/errors/app-exception';
import { paginate, skipTake } from '../../common/pagination';
import { ScopeService } from '../rbac/scope.service';
import { PapersService } from './papers.service';
import { PublicationSettingsService } from './publication-settings.service';
import { buildSnapshot, diffSnapshot, type ExamSnapshot } from './exam-snapshot';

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
  // The latest version only: at most one is pending, and it is always the latest.
  submissions: {
    orderBy: { version: 'desc' },
    take: 1,
    select: {
      version: true,
      submittedAt: true,
      submittedBy: { select: { id: true, fullName: true } },
      outcome: true,
      decidedAt: true,
      decidedBy: { select: { id: true, fullName: true } },
    },
  },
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
    private readonly settings: PublicationSettingsService,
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
    return paginate(
      data.map(({ submissions, ...row }) => {
        const last = submissions[0];
        return {
          ...row,
          pendingSubmission:
            last?.outcome === 'PENDING'
              ? {
                  version: last.version,
                  submittedAt: last.submittedAt,
                  submittedBy: last.submittedBy,
                }
              : null,
          // What the author needs to act on: returned, invalidated or rejected.
          latestDecision:
            last && last.outcome !== 'PENDING' && last.outcome !== 'PUBLISHED'
              ? {
                  version: last.version,
                  outcome: last.outcome,
                  decidedAt: last.decidedAt,
                  decidedBy: last.decidedBy,
                }
              : null,
        };
      }),
      total,
      query,
    );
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
    this.assertNotSubmitted(exam.status);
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
    this.assertNotSubmitted(exam.status);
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
    this.assertNotSubmitted(exam.status);
    this.assertDraft(
      exam.status,
      'Only a draft exam can be deleted. Cancel a published one instead.',
    );
    // Submission history is kept for good, so an exam that was ever submitted
    // stays too; cancel it instead.
    if ((await this.prisma.examSubmission.count({ where: { examId: id } })) > 0) {
      throw new AppException(
        ERROR_CODES.EXAM_LOCKED,
        'This draft has submission history and cannot be deleted. Cancel it instead.',
        HttpStatus.CONFLICT,
      );
    }
    await this.prisma.exam.delete({ where: { id } });
  }

  /** A submitted (or rejected) exam changes only by being returned first. */
  private assertNotSubmitted(status: string): void {
    if (status === 'READY_FOR_PUBLICATION') {
      throw new AppException(
        ERROR_CODES.EXAM_LOCKED,
        'This exam is awaiting publication review and is locked. An Admin must return it before it can change.',
        HttpStatus.CONFLICT,
      );
    }
    if (status === 'REJECTED') {
      throw new AppException(
        ERROR_CODES.EXAM_LOCKED,
        'This exam was rejected and can no longer be changed.',
        HttpStatus.CONFLICT,
      );
    }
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
    this.assertNotSubmitted(exam.status);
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

  // ── publication handoff ──────────────────────────────────────────────────
  //
  // DRAFT → (submit) → READY_FOR_PUBLICATION → (Admin) PUBLISHED | DRAFT | REJECTED.
  // Every submitted version is kept in exam_submissions with a canonical snapshot
  // and fingerprint; Admin publishes only while the exam still matches it.

  /** Why this exam cannot be published right now (empty = publishable). */
  private async publishProblems(
    db: Db,
    exam: Awaited<ReturnType<ExamsService['findOne']>>,
  ): Promise<{ problems: string[]; rules: RuleCheck[]; eligible: bigint[] }> {
    const problems: string[] = [];
    if (exam.windowEnd.getTime() <= Date.now()) problems.push('The exam window has already ended.');
    if (Number(exam.passMarks) > Number(exam.totalMarks)) {
      problems.push('Pass marks exceed the total marks.');
    }
    if (exam.blueprintRules.length === 0) problems.push('The exam has no blueprint rules.');

    const check = await this.checkBlueprint(
      db,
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

    const eligible = await this.resolveEligible(db, exam.assignments);
    if (eligible.length === 0) {
      problems.push('No eligible students: assign the exam to students or batches first.');
    }
    return { problems, rules: check.rules, eligible };
  }

  private notPublishable(problems: string[], rules: RuleCheck[], verb: string): AppException {
    return new AppException(
      ERROR_CODES.EXAM_NOT_PUBLISHABLE,
      problems.length === 1
        ? problems[0]!
        : `This exam cannot be ${verb}: ${problems.length} problems.`,
      HttpStatus.BAD_REQUEST,
      { problems, rules },
    );
  }

  private snapshotOf(exam: Awaited<ReturnType<ExamsService['findOne']>>, eligible: bigint[]) {
    return buildSnapshot({
      exam,
      rules: exam.blueprintRules,
      targets: exam.assignments,
      eligible,
    });
  }

  /** Moves the exam from `from` to `to` only if nobody else got there first. */
  private async flip(
    tx: Prisma.TransactionClient,
    id: bigint,
    from: 'DRAFT' | 'READY_FOR_PUBLICATION',
    data: Prisma.ExamUncheckedUpdateManyInput,
  ): Promise<void> {
    const { count } = await tx.exam.updateMany({ where: { id, status: from }, data });
    if (count !== 1) {
      throw new AppException(
        ERROR_CODES.CONFLICT,
        'This exam changed while you were acting on it. Reload and try again.',
        HttpStatus.CONFLICT,
      );
    }
  }

  private async nextVersion(tx: Prisma.TransactionClient, examId: bigint): Promise<number> {
    const last = await tx.examSubmission.aggregate({ where: { examId }, _max: { version: true } });
    return (last._max.version ?? 0) + 1;
  }

  private assertStatus(status: string, wanted: string, message: string): void {
    if (status !== wanted) {
      throw new AppException(ERROR_CODES.EXAM_LOCKED, message, HttpStatus.CONFLICT);
    }
  }

  /**
   * With the second-admin setting on, an Admin cannot publish an exam they
   * prepared or submitted: a different Admin must. Checked before anything
   * changes, so a refused attempt leaves no trace but the audit log.
   */
  private async assertSecondApprover(
    adminId: bigint,
    exam: { createdById: bigint | null },
    submittedById: bigint | null,
  ): Promise<void> {
    const mine = exam.createdById === adminId || submittedById === adminId;
    if (!mine || !(await this.settings.get()).requireSecondAdmin) return;
    throw new AppException(
      ERROR_CODES.SECOND_APPROVER_REQUIRED,
      exam.createdById === adminId && submittedById === null
        ? 'A second administrator must publish exams you prepared. Submit it for publication instead.'
        : 'A second administrator must publish this exam, because you prepared or submitted it.',
      HttpStatus.FORBIDDEN,
    );
  }

  /** Staff (or Admin) hand a finished, scheduled draft to Admin for publication. */
  async submit(user: AuthenticatedUser, id: bigint) {
    const exam = await this.findOne(id);
    this.assertStatus(exam.status, 'DRAFT', 'Only a draft exam can be submitted for publication.');

    const { problems, rules, eligible } = await this.publishProblems(this.prisma, exam);
    if (problems.length > 0) throw this.notPublishable(problems, rules, 'submitted');

    const { snapshot, fingerprint } = this.snapshotOf(exam, eligible);
    await this.prisma.$transaction(async (tx) => {
      await this.flip(tx, id, 'DRAFT', { status: 'READY_FOR_PUBLICATION' });
      await tx.examSubmission.create({
        data: {
          examId: id,
          version: await this.nextVersion(tx, id),
          submittedById: BigInt(user.id),
          snapshot: snapshot as unknown as Prisma.InputJsonValue,
          fingerprint,
        },
      });
    });
    return this.findOne(id);
  }

  /**
   * Admin publishes. From READY_FOR_PUBLICATION, only the exact submitted version:
   * if anything (content, marking, schedule, blueprint, assignments or the
   * resolved roster) differs, the submission is invalidated and the exam goes back
   * to DRAFT for resubmission. From DRAFT, the Admin's own one-step publish is
   * recorded as a submission too, so history is complete.
   */
  async publish(user: AuthenticatedUser, id: bigint) {
    const exam = await this.findOne(id);
    if (exam.status !== 'DRAFT' && exam.status !== 'READY_FOR_PUBLICATION') {
      throw new AppException(
        ERROR_CODES.EXAM_NOT_PUBLISHABLE,
        'Only a draft or a submitted exam can be published.',
        HttpStatus.CONFLICT,
      );
    }

    const { problems, rules, eligible } = await this.publishProblems(this.prisma, exam);
    const current = this.snapshotOf(exam, eligible);
    const adminId = BigInt(user.id);

    if (exam.status === 'READY_FOR_PUBLICATION') {
      const pending = await this.prisma.examSubmission.findFirst({
        where: { examId: id, outcome: 'PENDING' },
      });
      if (!pending) {
        throw new AppException(
          ERROR_CODES.CONFLICT,
          'This exam has no pending submission. Reload and try again.',
          HttpStatus.CONFLICT,
        );
      }
      await this.assertSecondApprover(adminId, exam, pending.submittedById);
      if (pending.fingerprint !== current.fingerprint) {
        const changed = diffSnapshot(pending.snapshot as unknown as ExamSnapshot, current.snapshot);
        // Recorded before refusing, so the invalidation survives the error.
        await this.prisma.$transaction(async (tx) => {
          await this.flip(tx, id, 'READY_FOR_PUBLICATION', { status: 'DRAFT' });
          await tx.examSubmission.update({
            where: { id: pending.id },
            data: {
              outcome: 'INVALIDATED',
              decidedById: adminId,
              decidedAt: new Date(),
              decisionNote: `Changed after submission: ${changed.join(', ')}. Resubmit to publish.`,
            },
          });
        });
        throw new AppException(
          ERROR_CODES.SUBMISSION_STALE,
          `This exam changed after it was submitted (${changed.join(', ')}). It has gone back to draft and must be resubmitted.`,
          HttpStatus.CONFLICT,
          { changed },
        );
      }
    }

    if (exam.status === 'DRAFT') await this.assertSecondApprover(adminId, exam, null);
    if (problems.length > 0) throw this.notPublishable(problems, rules, 'published');

    // Roster, status and the submission's decision change together, or not at all.
    // The status flip is conditional, so a second concurrent publish fails here
    // instead of writing a second roster.
    return this.prisma.$transaction(async (tx) => {
      await this.flip(tx, id, exam.status as 'DRAFT' | 'READY_FOR_PUBLICATION', {
        status: 'PUBLISHED',
        publishedById: adminId,
        publishedAt: new Date(),
      });
      const decided = {
        outcome: 'PUBLISHED' as const,
        decidedById: adminId,
        decidedAt: new Date(),
      };
      if (exam.status === 'READY_FOR_PUBLICATION') {
        await tx.examSubmission.updateMany({
          where: { examId: id, outcome: 'PENDING' },
          data: decided,
        });
      } else {
        await tx.examSubmission.create({
          data: {
            examId: id,
            version: await this.nextVersion(tx, id),
            submittedById: adminId,
            snapshot: current.snapshot as unknown as Prisma.InputJsonValue,
            fingerprint: current.fingerprint,
            ...decided,
          },
        });
      }
      // The submitted roster: identical to `eligible`, proven by the fingerprint.
      const roster = current.snapshot.roster.map((s) => BigInt(s));
      await tx.examEligibleStudent.deleteMany({ where: { examId: id } });
      await tx.examEligibleStudent.createMany({
        data: roster.map((studentId) => ({ examId: id, studentId })),
      });
      return tx.exam.findUniqueOrThrow({ where: { id }, include: DETAIL_INCLUDE });
    });
  }

  private async decide(
    user: AuthenticatedUser,
    id: bigint,
    outcome: 'RETURNED' | 'REJECTED',
    note: string,
  ) {
    const exam = await this.findOne(id);
    this.assertStatus(
      exam.status,
      'READY_FOR_PUBLICATION',
      'Only an exam awaiting publication review can be returned or rejected.',
    );
    await this.prisma.$transaction(async (tx) => {
      await this.flip(tx, id, 'READY_FOR_PUBLICATION', {
        status: outcome === 'RETURNED' ? 'DRAFT' : 'REJECTED',
      });
      const { count } = await tx.examSubmission.updateMany({
        where: { examId: id, outcome: 'PENDING' },
        data: { outcome, decidedById: BigInt(user.id), decidedAt: new Date(), decisionNote: note },
      });
      if (count !== 1) {
        throw new AppException(
          ERROR_CODES.CONFLICT,
          'This exam has no pending submission. Reload and try again.',
          HttpStatus.CONFLICT,
        );
      }
    });
    return this.findOne(id);
  }

  /** Back to the author as an editable draft, with what to change. */
  returnForChanges(user: AuthenticatedUser, id: bigint, input: ReturnExamInput) {
    return this.decide(user, id, 'RETURNED', input.feedback);
  }

  /** Final: the exam will not be published. */
  reject(user: AuthenticatedUser, id: bigint, input: RejectExamInput) {
    return this.decide(user, id, 'REJECTED', input.reason);
  }

  /** Every submitted version of an exam, newest first. */
  /** Newest first; each version says which groups changed since the one before. */
  async submissions(id: bigint) {
    await this.findOne(id);
    const rows = await this.prisma.examSubmission.findMany({
      where: { examId: id },
      orderBy: { version: 'desc' },
      select: {
        id: true,
        version: true,
        submittedAt: true,
        outcome: true,
        decidedAt: true,
        decisionNote: true,
        fingerprint: true,
        submittedBy: { select: { id: true, fullName: true, role: true } },
        decidedBy: { select: { id: true, fullName: true } },
        snapshot: true,
      },
    });
    return rows.map(({ snapshot, ...row }, i) => {
      const previous = rows[i + 1];
      return {
        ...row,
        changedFromPrevious: previous
          ? diffSnapshot(
              previous.snapshot as unknown as ExamSnapshot,
              snapshot as unknown as ExamSnapshot,
            )
          : null,
      };
    });
  }

  async cancel(user: AuthenticatedUser, id: bigint, input: CancelExamInput) {
    const exam = await this.findOne(id);
    if (exam.status === 'CLOSED' || exam.status === 'CANCELLED' || exam.status === 'REJECTED') {
      throw new AppException(
        ERROR_CODES.EXAM_LOCKED,
        `This exam is already ${exam.status.toLowerCase()}.`,
        HttpStatus.CONFLICT,
      );
    }
    return this.prisma.$transaction(async (tx) => {
      // A version awaiting review can never be published now.
      await tx.examSubmission.updateMany({
        where: { examId: id, outcome: 'PENDING' },
        data: {
          outcome: 'INVALIDATED',
          decidedById: BigInt(user.id),
          decidedAt: new Date(),
          decisionNote: `Exam cancelled: ${input.reason}`,
        },
      });
      return tx.exam.update({
        where: { id },
        data: { status: 'CANCELLED', cancelReason: input.reason, cancelledAt: new Date() },
        include: DETAIL_INCLUDE,
      });
    });
  }
}
