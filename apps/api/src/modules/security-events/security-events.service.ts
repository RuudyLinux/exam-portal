import { Injectable, Logger } from '@nestjs/common';
import type { EventSeverity, SecurityEventType } from '@exam/shared';
import { PrismaService } from '../../database/prisma.service';

export interface RecordEventInput {
  type: SecurityEventType;
  severity?: EventSeverity;
  sessionId?: bigint;
  studentId?: bigint;
  examId?: bigint;
  details?: Record<string, unknown>;
  clientTs?: Date;
}

/**
 * Records evidence for human review. It never decides anything: a recorded
 * event is not a verdict, and nothing in this service terminates an exam or
 * flags a student as cheating (docs/04 §1).
 */
@Injectable()
export class SecurityEventsService {
  private readonly logger = new Logger(SecurityEventsService.name);

  constructor(private readonly prisma: PrismaService) {}

  async record(input: RecordEventInput): Promise<void> {
    try {
      await this.prisma.securityEvent.create({
        data: {
          type: input.type,
          severity: input.severity ?? 'INFO',
          sessionId: input.sessionId ?? null,
          studentId: input.studentId ?? null,
          examId: input.examId ?? null,
          details: (input.details ?? {}) as object,
          clientTs: input.clientTs ?? null,
        },
      });
    } catch (err) {
      // Losing an event must never break the request that produced it — a
      // failed login should still return 401, not 500.
      this.logger.error(`Failed to record security event ${input.type}`, err as Error);
    }
  }
}
