import { CanActivate, ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ERROR_CODES } from '@exam/shared';
import { IS_PUBLIC_KEY, REQUIRE_SEB_KEY } from '../decorators';
import { AppException } from '../errors/app-exception';
import { SebService } from '../../modules/seb/seb.service';
import type { AuthenticatedRequest } from '../types/request';

/**
 * Guard 6: Safe Exam Browser enforcement on exam routes whose exam has
 * requireSeb = true (docs/04 §2).
 *
 * Runs on every request, not only at login. Verifying once and trusting the
 * cookie afterwards would let a student sign in inside SEB and paste the cookie
 * into Chrome, which would then carry on happily. Because every request is
 * checked, the copied cookie is refused on its very next call.
 *
 * It fails closed: an exam that demands SEB but has no keys configured refuses
 * everyone, rather than waving them through because there is nothing to compare.
 */
@Injectable()
export class SebGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly seb: SebService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (
      this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [ctx.getHandler(), ctx.getClass()])
    )
      return true;

    const required = this.reflector.getAllAndOverride<boolean>(REQUIRE_SEB_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!required) return true;

    const req = ctx.switchToHttp().getRequest<AuthenticatedRequest>();

    // Only students sit exams. Staff and admin are refused earlier by role.
    const target = await this.seb.resolve(req);
    if (!target) return true; // an unknown id is a 404 further on, not a SEB matter

    const config = await this.seb.configFor(target.examId);
    if (!config || !config.requireSeb) return true;

    const verdict = this.seb.verify(config, req);
    if (verdict.ok) {
      req.sebVerified = true;
      if (target.sessionId) void this.seb.markVerified(target.sessionId);
      return true;
    }

    await this.seb.recordRefusal({
      type: verdict.reason === 'MISSING_HEADERS' ? 'SEB_MISSING' : 'SEB_KEY_MISMATCH',
      examId: target.examId,
      sessionId: target.sessionId,
      studentUserId: req.user ? BigInt(req.user.id) : null,
      url: SebService.urlsFor(req)[0] ?? '',
    });

    if (verdict.reason === 'MISSING_HEADERS') {
      throw new AppException(
        ERROR_CODES.SEB_REQUIRED,
        'This examination must be taken in Safe Exam Browser.',
        HttpStatus.FORBIDDEN,
      );
    }
    if (verdict.reason === 'NOT_CONFIGURED') {
      throw new AppException(
        ERROR_CODES.SEB_REQUIRED,
        'This examination requires Safe Exam Browser but is not configured for it yet. Tell your invigilator.',
        HttpStatus.FORBIDDEN,
      );
    }
    throw new AppException(
      ERROR_CODES.SEB_KEY_MISMATCH,
      'Safe Exam Browser could not be verified. Use the configuration file provided by your examiner.',
      HttpStatus.FORBIDDEN,
    );
  }
}
