import { Inject, Logger, OnModuleDestroy } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
} from '@nestjs/websockets';
import type { Namespace, Socket } from 'socket.io';
import type { AuthenticatedUser, RosterRow } from '@exam/shared';

import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { PrismaService } from '../../database/prisma.service';
import { SessionService } from '../auth/session.service';
import { ScopeService } from '../rbac/scope.service';
import { SecurityEventsService } from '../security-events/security-events.service';
import { MonitoringService } from './monitoring.service';
import { RosterService, summarize } from './roster.service';
import { authenticateHandshake } from './socket-auth';

interface Group {
  key: string;
  examId: bigint;
  /** null = the whole roster; otherwise only these batches. */
  restrict: number[] | null;
  room: string;
  /** What each student's row looked like when last sent, to send only what changed. */
  last: Map<string, string>;
  sockets: number;
}

/**
 * The fields that decide whether a row needs sending again. The last-heartbeat
 * time is left out on purpose: it moves for every connected student every ten
 * seconds, and sending the whole roster on that account would be most of the
 * traffic for no change anyone can see.
 */
const fingerprint = (r: RosterRow): string =>
  [
    r.sessionId,
    r.attemptNo,
    r.status,
    r.total,
    r.answered,
    r.marked,
    r.visited,
    r.securityEvents,
    r.endsAt,
    r.sebVerified,
  ].join('|');

/**
 * `/monitor`: the invigilator's live dashboard.
 *
 * A client joins an exam and receives a snapshot, then a batched `roster:delta`
 * every few seconds carrying only the rows that changed. It is never one message
 * per student action: 300 students answering would otherwise bury the dashboard
 * and the network for no benefit a person could perceive.
 *
 * Each connection is checked against the user's role, permission and scope. A
 * supervisor restricted to some batches is placed in a group that receives only
 * those batches' rows and alerts, so another batch's students are never sent to
 * them even by accident.
 *
 * The same loop watches connections whether or not anyone is looking, because
 * the evidence of a disconnect belongs in the record regardless.
 */
@WebSocketGateway({ namespace: 'monitor' })
export class MonitorGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect, OnModuleDestroy
{
  private readonly logger = new Logger(MonitorGateway.name);
  private ns: Namespace | null = null;
  private timers: ReturnType<typeof setInterval>[] = [];
  private watching = false;
  private sending = false;
  private readonly groups = new Map<string, Group>();
  private readonly disconnected = new Set<string>();
  private lastEventId = 0n;

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly sessions: SessionService,
    private readonly prisma: PrismaService,
    private readonly scope: ScopeService,
    private readonly monitoring: MonitoringService,
    private readonly rosters: RosterService,
    private readonly events: SecurityEventsService,
  ) {}

  async afterInit(ns: Namespace): Promise<void> {
    this.ns = ns;

    // Refused before the connection is established. Only an Admin, or staff who
    // hold exam.monitor, ever get a socket; what they may see within an exam is
    // decided again on every join.
    ns.use(async (socket, next) => {
      try {
        const identity = await authenticateHandshake(
          socket.handshake.headers.cookie,
          this.env.SESSION_SECRET,
          this.sessions,
        );
        const user = identity?.user;
        const allowed =
          user &&
          (user.role === 'ADMIN' ||
            (user.role === 'STAFF' && user.permissions.includes('exam.monitor')));
        if (!user || !allowed) return next(new Error('unauthorized'));
        socket.data.user = user;
        next();
      } catch (err) {
        this.logger.warn(`Monitor socket refused: ${(err as Error).message}`);
        next(new Error('unauthorized'));
      }
    });

    try {
      const newest = await this.prisma.securityEvent.findFirst({
        orderBy: { id: 'desc' },
        select: { id: true },
      });
      // Alerts are for what happens from now on, not a replay of history.
      this.lastEventId = newest?.id ?? 0n;
    } catch (err) {
      // A database that is not up yet must not stop the server starting; the watch
      // loop reports its own failures and recovers when the database does.
      this.logger.warn(`Could not read the newest security event: ${(err as Error).message}`);
    }
    // Two loops on purpose. Noticing a dropped connection or a warning should take
    // about a second after it is knowable; the row updates are batched every few
    // seconds so a full lab does not flood the dashboard.
    const watchEvery = Math.min(1000, this.env.MONITOR_DELTA_INTERVAL_MS);
    this.timers = [
      setInterval(() => void this.watch(), watchEvery),
      setInterval(() => void this.deltas(), this.env.MONITOR_DELTA_INTERVAL_MS),
    ];
  }

  onModuleDestroy(): void {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
  }

  // ── connections ──────────────────────────────────────────────────────────

  handleConnection(client: Socket): void {
    // Authentication happened in middleware before this connection existed.
    client.data.groups = new Set<string>();
  }

  handleDisconnect(client: Socket): void {
    for (const key of (client.data.groups as Set<string> | undefined) ?? []) this.release(key);
  }

  private release(key: string): void {
    const g = this.groups.get(key);
    if (!g) return;
    g.sockets--;
    if (g.sockets <= 0) this.groups.delete(key);
  }

  @SubscribeMessage('join')
  async join(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { examId?: unknown },
  ): Promise<{ ok: boolean; error?: string }> {
    const user = client.data.user as AuthenticatedUser | undefined;
    if (!user) return { ok: false, error: 'Not signed in.' };
    if (typeof body?.examId !== 'string' || !/^\d{1,18}$/.test(body.examId)) {
      return { ok: false, error: 'Invalid exam.' };
    }
    const examId = BigInt(body.examId);

    // The same scope rule as every HTTP route.
    if (user.role !== 'ADMIN' && !(await this.scope.staffCanAccessExam(BigInt(user.id), examId))) {
      return { ok: false, error: 'You do not have access to this exam.' };
    }

    const restrict = await this.monitoring.restrictFor(user, examId);
    const key = `${examId}:${restrict ? [...restrict].sort((a, b) => a - b).join(',') : '*'}`;
    let group = this.groups.get(key);
    if (!group) {
      group = { key, examId, restrict, room: `m:${key}`, last: new Map(), sockets: 0 };
      this.groups.set(key, group);
    }

    const groups = client.data.groups as Set<string>;
    if (!groups.has(key)) {
      groups.add(key);
      group.sockets++;
      await client.join(group.room);
    }

    const { rows, summary } = await this.rosters.roster(examId, { restrictBatchIds: restrict });
    for (const r of rows) group.last.set(r.studentId, fingerprint(r));
    client.emit('roster:snapshot', {
      examId: body.examId,
      rows,
      summary,
      at: new Date().toISOString(),
    });
    return { ok: true };
  }

  @SubscribeMessage('leave')
  leave(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { examId?: unknown },
  ): { ok: boolean } {
    const groups = client.data.groups as Set<string> | undefined;
    if (!groups || typeof body?.examId !== 'string') return { ok: false };
    for (const key of [...groups]) {
      if (key.startsWith(`${body.examId}:`)) {
        groups.delete(key);
        void client.leave(`m:${key}`);
        this.release(key);
      }
    }
    return { ok: true };
  }

  // ── the loop ─────────────────────────────────────────────────────────────

  private groupsFor(examId: bigint, batchId: number | null): Group[] {
    return [...this.groups.values()].filter(
      (g) =>
        g.examId === examId &&
        (g.restrict === null || (batchId !== null && g.restrict.includes(batchId))),
    );
  }

  /** Connection and alert watching. Never overlaps itself, and one failing step does not stop the other. */
  async watch(): Promise<void> {
    if (this.watching) return;
    this.watching = true;
    try {
      await this.watchConnections().catch((e) =>
        this.logger.error('watchConnections failed', e as Error),
      );
      await this.watchAlerts().catch((e) => this.logger.error('watchAlerts failed', e as Error));
    } finally {
      this.watching = false;
    }
  }

  /** The batched row update. */
  async deltas(): Promise<void> {
    if (this.sending) return;
    this.sending = true;
    try {
      await this.sendDeltas().catch((e) => this.logger.error('sendDeltas failed', e as Error));
    } finally {
      this.sending = false;
    }
  }

  /**
   * Notices students whose heartbeat has stopped, and ones that came back.
   * Both are written to the evidence record by the server itself: it is
   * trustworthy in a way a browser's own report of its disconnection is not.
   * Neither ends or penalizes the exam; the student's clock and answers carry on.
   */
  private async watchConnections(): Promise<void> {
    const running = await this.prisma.examSession.findMany({
      where: { status: 'IN_PROGRESS' },
      select: {
        id: true,
        examId: true,
        studentId: true,
        lastHeartbeatAt: true,
        startedAt: true,
        student: {
          select: { batchId: true, studentCode: true, user: { select: { fullName: true } } },
        },
      },
    });

    const live = new Set<string>();
    for (const s of running) {
      const id = s.id.toString();
      live.add(id);
      const gone = this.rosters.connection(s) === 'DISCONNECTED';
      const was = this.disconnected.has(id);

      if (gone && !was) {
        this.disconnected.add(id);
        await this.events.record({
          type: 'NETWORK_DISCONNECT',
          severity: 'INFO',
          sessionId: s.id,
          studentId: s.studentId,
          examId: s.examId,
          details: { detectedBy: 'server', lastHeartbeatAt: s.lastHeartbeatAt },
        });
        for (const g of this.groupsFor(s.examId, s.student.batchId)) {
          this.ns?.to(g.room).emit('session:disconnected', {
            sessionId: id,
            studentCode: s.student.studentCode,
            name: s.student.user.fullName,
          });
        }
      } else if (!gone && was) {
        this.disconnected.delete(id);
        await this.events.record({
          type: 'NETWORK_RECONNECT',
          severity: 'INFO',
          sessionId: s.id,
          studentId: s.studentId,
          examId: s.examId,
          details: { detectedBy: 'server' },
        });
      }
    }
    // A session that has ended is no longer tracked.
    for (const id of this.disconnected) if (!live.has(id)) this.disconnected.delete(id);
  }

  /** Warnings and criticals raised since the last pass, sent to whoever may see that student. */
  private async watchAlerts(): Promise<void> {
    const fresh = await this.prisma.securityEvent.findMany({
      where: { id: { gt: this.lastEventId } },
      orderBy: { id: 'asc' },
      take: 500,
      select: {
        id: true,
        type: true,
        severity: true,
        examId: true,
        sessionId: true,
        serverTs: true,
        student: {
          select: { batchId: true, studentCode: true, user: { select: { fullName: true } } },
        },
      },
    });
    if (fresh.length === 0) return;
    this.lastEventId = fresh[fresh.length - 1]!.id;

    for (const e of fresh) {
      if (e.severity === 'INFO' || e.examId === null) continue;
      for (const g of this.groupsFor(e.examId, e.student?.batchId ?? null)) {
        this.ns?.to(g.room).emit('security:alert', {
          id: e.id.toString(),
          type: e.type,
          severity: e.severity,
          sessionId: e.sessionId?.toString() ?? null,
          studentCode: e.student?.studentCode ?? null,
          name: e.student?.user.fullName ?? null,
          at: e.serverTs,
        });
      }
    }
  }

  /** The batched update: only the rows whose visible state changed since last time. */
  private async sendDeltas(): Promise<void> {
    for (const g of [...this.groups.values()]) {
      const { rows } = await this.rosters.roster(g.examId, { restrictBatchIds: g.restrict });
      const changed: RosterRow[] = [];
      for (const r of rows) {
        const fp = fingerprint(r);
        if (g.last.get(r.studentId) !== fp) {
          g.last.set(r.studentId, fp);
          changed.push(r);
        }
      }
      if (changed.length > 0) {
        this.ns?.to(g.room).emit('roster:delta', {
          examId: g.examId.toString(),
          rows: changed,
          summary: summarize(rows),
          at: new Date().toISOString(),
        });
      }
    }
  }
}
