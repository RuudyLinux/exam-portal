import { Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { PrismaService } from '../../database/prisma.service';
import { SecurityEventsService } from '../security-events/security-events.service';
import {
  SEB_CONFIG_KEY_HEADER,
  SEB_REQUEST_HASH_HEADER,
  sebUrlCandidates,
  verifySebRequest,
  type SebVerificationResult,
} from './seb-keys';

interface ExamSebConfig {
  examId: bigint;
  requireSeb: boolean;
  configKey: string | null;
  browserExamKeys: string[];
}

const CONFIG_TTL_MS = 30_000;
const EVENT_THROTTLE_MS = 30_000;

/**
 * Everything the SEB guard needs: which exam a request belongs to, that exam's
 * keys, and the verdict.
 *
 * Exam keys are cached for a few seconds because the guard runs on every exam
 * request, answer saves included, and the keys change only when an Admin edits
 * them. A session never changes exam, so that mapping is cached for good.
 */
@Injectable()
export class SebService {
  private readonly configs = new Map<string, { at: number; value: ExamSebConfig | null }>();
  private readonly sessionExam = new Map<string, bigint>();
  private readonly verifiedSessions = new Set<string>();
  private readonly lastEvent = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: SecurityEventsService,
  ) {}

  /** An Admin just changed an exam's keys: apply them to the next request, not in 30 seconds. */
  invalidate(examId: bigint): void {
    this.configs.delete(examId.toString());
  }

  /** Test hook: forget everything cached. */
  reset(): void {
    this.configs.clear();
    this.sessionExam.clear();
    this.verifiedSessions.clear();
    this.lastEvent.clear();
  }

  private async examConfig(examId: bigint): Promise<ExamSebConfig | null> {
    const key = examId.toString();
    const hit = this.configs.get(key);
    if (hit && Date.now() - hit.at < CONFIG_TTL_MS) return hit.value;

    const exam = await this.prisma.exam.findUnique({
      where: { id: examId },
      select: { id: true, requireSeb: true, sebConfigKey: true, sebBrowserExamKeys: true },
    });
    const value = exam
      ? {
          examId: exam.id,
          requireSeb: exam.requireSeb,
          configKey: exam.sebConfigKey,
          browserExamKeys: exam.sebBrowserExamKeys,
        }
      : null;
    this.configs.set(key, { at: Date.now(), value });
    return value;
  }

  /** Which exam and session a request is about: a session id in the path, or an exam id in the body. */
  async resolve(req: Request): Promise<{ examId: bigint; sessionId: bigint | null } | null> {
    const raw = (req.params as Record<string, string | undefined>).id;
    if (raw && /^\d{1,18}$/.test(raw)) {
      const cached = this.sessionExam.get(raw);
      if (cached !== undefined) return { examId: cached, sessionId: BigInt(raw) };
      const s = await this.prisma.examSession.findUnique({
        where: { id: BigInt(raw) },
        select: { examId: true },
      });
      if (!s) return null;
      this.sessionExam.set(raw, s.examId);
      return { examId: s.examId, sessionId: BigInt(raw) };
    }
    const body = req.body as { examId?: unknown } | undefined;
    if (typeof body?.examId === 'string' && /^\d{1,18}$/.test(body.examId)) {
      return { examId: BigInt(body.examId), sessionId: null };
    }
    return null;
  }

  /** The URL(s) SEB would have hashed, rebuilt from what reached the API behind the proxy. */
  static urlsFor(req: Pick<Request, 'headers' | 'protocol' | 'originalUrl'>): string[] {
    return sebUrlCandidates({
      protocol: ((req.headers['x-forwarded-proto'] as string | undefined) ?? req.protocol)
        .split(',')[0]!
        .trim(),
      host: req.headers.host ?? '',
      path: req.originalUrl,
    });
  }

  verify(config: ExamSebConfig, req: Request): SebVerificationResult {
    return verifySebRequest({
      url: SebService.urlsFor(req),
      configKeyHash: req.headers[SEB_CONFIG_KEY_HEADER] as string | undefined,
      requestHash: req.headers[SEB_REQUEST_HASH_HEADER] as string | undefined,
      configKey: config.configKey,
      browserExamKeys: config.browserExamKeys,
    });
  }

  async configFor(examId: bigint): Promise<ExamSebConfig | null> {
    return this.examConfig(examId);
  }

  /**
   * Records a refusal as evidence. Throttled per student and type, so a client
   * hammering a refused route cannot flood the table.
   */
  async recordRefusal(input: {
    type: 'SEB_MISSING' | 'SEB_KEY_MISMATCH';
    examId: bigint;
    sessionId: bigint | null;
    studentUserId: bigint | null;
    url: string;
  }): Promise<void> {
    const throttleKey = `${input.type}:${input.sessionId ?? input.studentUserId ?? 'anon'}`;
    const last = this.lastEvent.get(throttleKey) ?? 0;
    if (Date.now() - last < EVENT_THROTTLE_MS) return;
    this.lastEvent.set(throttleKey, Date.now());

    const student = input.studentUserId
      ? await this.prisma.student.findUnique({
          where: { userId: input.studentUserId },
          select: { id: true },
        })
      : null;

    await this.events.record({
      type: input.type,
      severity: 'CRITICAL',
      examId: input.examId,
      sessionId: input.sessionId ?? undefined,
      studentId: student?.id,
      details: { url: input.url },
    });
  }

  /** Marks a session as having proven it is inside SEB. Written once per session, not per request. */
  async markVerified(sessionId: bigint): Promise<void> {
    const key = sessionId.toString();
    if (this.verifiedSessions.has(key)) return;
    this.verifiedSessions.add(key);
    await this.prisma.examSession
      .updateMany({ where: { id: sessionId, sebVerified: false }, data: { sebVerified: true } })
      .catch(() => this.verifiedSessions.delete(key));
  }
}
