import { Inject, Logger } from '@nestjs/common';
import { OnGatewayConnection, OnGatewayInit, WebSocketGateway } from '@nestjs/websockets';
import type { Namespace, Socket } from 'socket.io';

import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { PrismaService } from '../../database/prisma.service';
import { SessionService } from '../auth/session.service';
import { ExamSessionService } from '../exam-session/exam-session.service';
import { authenticateHandshake } from './socket-auth';
import { StudentPushService } from './student-push.service';

/**
 * `/exam`: a student's open exam screen listens here for things the server needs
 * to tell it at once (force-submit, termination, extra time, a message from the
 * invigilator). Nothing a student sends here changes anything: answers, heartbeats
 * and evidence all go over authenticated HTTP, which is also what the
 * Safe Exam Browser check covers. So a student who loses the socket loses
 * nothing but speed, and the heartbeat reply carries the same status as a fallback.
 */
@WebSocketGateway({ namespace: 'exam' })
export class ExamGateway implements OnGatewayInit, OnGatewayConnection {
  private readonly logger = new Logger(ExamGateway.name);

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly sessions: SessionService,
    private readonly prisma: PrismaService,
    private readonly push: StudentPushService,
    private readonly examSessions: ExamSessionService,
  ) {}

  afterInit(ns: Namespace): void {
    this.push.attach(ns);

    // Refused before the connection is established, not accepted and then dropped:
    // an unauthenticated client never gets a socket at all.
    ns.use(async (socket, next) => {
      try {
        const identity = await authenticateHandshake(
          socket.handshake.headers.cookie,
          this.env.SESSION_SECRET,
          this.sessions,
        );
        if (!identity || identity.user.role !== 'STUDENT') return next(new Error('unauthorized'));

        const raw = (socket.handshake.auth as { sessionId?: unknown })?.sessionId;
        if (typeof raw !== 'string' || !/^\d{1,18}$/.test(raw))
          return next(new Error('bad session'));

        // Ownership is checked here against the database, not taken from the client:
        // a student can only ever listen to their own session.
        const session = await this.prisma.examSession.findFirst({
          where: { id: BigInt(raw), student: { userId: BigInt(identity.user.id) } },
          select: { id: true, examId: true, status: true },
        });
        if (!session) return next(new Error('unauthorized'));

        socket.data.session = session;
        next();
      } catch (err) {
        this.logger.warn(`Exam socket refused: ${(err as Error).message}`);
        next(new Error('unauthorized'));
      }
    });
  }

  async handleConnection(client: Socket): Promise<void> {
    const session = client.data.session as { id: bigint; examId: bigint; status: string };

    if (session.status !== 'IN_PROGRESS') {
      // Reconnecting after the exam was ended: say so, so the screen stops waiting.
      client.emit('exam:ended', { status: session.status });
      return void client.disconnect(true);
    }

    await client.join([`session:${session.id}`, `examstudents:${session.examId}`]);
    client.emit('clock:sync', await this.examSessions.clockFor(session.id));
  }
}
