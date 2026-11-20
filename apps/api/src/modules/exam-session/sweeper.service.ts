import { Inject, Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { AUTO_SUBMIT_SWEEP_MS } from '@exam/shared';

import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { ExamSessionService } from './exam-session.service';

/**
 * Closes sessions whose time is up, and moves exams through PUBLISHED, LIVE and
 * CLOSED.
 *
 * This is the safety net, not the mechanism: any request touching an expired
 * session finishes it on the spot, so a student is never kept waiting on the
 * sweep. The sweep exists for the student who closed the tab and never came
 * back. It is idempotent and safe to run concurrently or twice.
 *
 * Not scheduled under test, where tests call the methods directly.
 */
@Injectable()
export class SweeperService {
  private readonly logger = new Logger(SweeperService.name);
  private running = false;

  constructor(
    private readonly sessions: ExamSessionService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Interval(AUTO_SUBMIT_SWEEP_MS)
  async tick(): Promise<void> {
    if (this.env.NODE_ENV === 'test' || this.running) return;
    this.running = true;
    try {
      const closed = await this.sessions.autoSubmitExpired();
      if (closed > 0) this.logger.log(`Auto-submitted ${closed} expired session(s)`);
      await this.sessions.advanceExamLifecycle();
    } catch (err) {
      this.logger.error('Sweep failed', err as Error);
    } finally {
      this.running = false;
    }
  }
}
