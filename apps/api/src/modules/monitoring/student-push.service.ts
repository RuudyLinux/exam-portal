import { Injectable } from '@nestjs/common';
import type { Namespace } from 'socket.io';

/**
 * Pushes events to students' open exam screens. The exam gateway hands over its
 * namespace once it is up; until then (and in any process with no sockets) every
 * call is a harmless no-op, so nothing that acts on a session depends on a
 * student being connected. The paper is locked in the database first; the push
 * only makes the screen notice at once instead of at the next heartbeat.
 */
@Injectable()
export class StudentPushService {
  private ns: Namespace | null = null;

  attach(ns: Namespace): void {
    this.ns = ns;
  }

  toSession(sessionId: bigint | string, event: string, payload: unknown): void {
    this.ns?.to(`session:${sessionId}`).emit(event, payload);
  }

  toExam(examId: bigint | string, event: string, payload: unknown): void {
    this.ns?.to(`examstudents:${examId}`).emit(event, payload);
  }
}
