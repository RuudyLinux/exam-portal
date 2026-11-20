import { CallHandler, ExecutionContext, Injectable, NestInterceptor, Logger } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable, tap } from 'rxjs';
import { AUDIT_KEY, NO_AUDIT_KEY } from '../decorators';
import { PrismaService } from '../../database/prisma.service';
import type { AuthenticatedRequest } from '../types/request';

const MUTATING = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);

/** Never written to audit_logs, whatever the route sends. */
const REDACTED = new Set([
  'password',
  'currentPassword',
  'newPassword',
  'confirmPassword',
  'passwordHash',
  'token',
  'quitPassword',
  'csrfToken',
]);

function redact(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(redact);

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = REDACTED.has(k) ? '[redacted]' : redact(v);
  }
  return out;
}

/**
 * Writes an audit_logs row for every successful mutating request (docs/03 §1,
 * invariant 6).
 *
 * The `after` image is the request payload with credentials stripped. Routes
 * that need a true before/after diff write it themselves inside their
 * transaction; this interceptor is the floor, not the ceiling.
 */
@Injectable()
export class AuditInterceptor implements NestInterceptor {
  private readonly logger = new Logger(AuditInterceptor.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = ctx.switchToHttp().getRequest<AuthenticatedRequest>();
    const meta = this.reflector.get<{ action: string; entityType: string } | undefined>(
      AUDIT_KEY,
      ctx.getHandler(),
    );
    // Reads are not audited, except where a route says so with @Audit: a file
    // download (a backup, a results export) is a read that must leave a trace.
    if (!MUTATING.has(req.method) && !meta) return next.handle();
    if (this.reflector.get<string | undefined>(NO_AUDIT_KEY, ctx.getHandler()))
      return next.handle();

    const action = meta?.action ?? `${req.method} ${req.route?.path ?? req.originalUrl}`;
    const entityType = meta?.entityType ?? 'unknown';
    const entityId = (req.params as Record<string, string | undefined>)?.id ?? null;
    const user = req.user;

    return next.handle().pipe(
      tap(() => {
        // Fire-and-forget: a failed audit write must not fail the request the
        // user already completed, but it must be loud in the server log.
        void this.prisma.auditLog
          .create({
            data: {
              actorUserId: user ? BigInt(user.id) : null,
              actorRole: user?.role,
              action,
              entityType,
              entityId,
              after: redact(req.body) as object,
              ipAddress: req.ip?.slice(0, 45),
              userAgent: req.headers['user-agent']?.slice(0, 512),
            },
          })
          .catch((err: unknown) => {
            this.logger.error(`Audit write failed for "${action}"`, err as Error);
          });
      }),
    );
  }
}
