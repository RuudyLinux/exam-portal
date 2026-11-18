import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ERROR_CODES } from '@exam/shared';
import { HttpStatus } from '@nestjs/common';
import { IS_PUBLIC_KEY, REQUIRE_SEB_KEY } from '../decorators';
import { AppException } from '../errors/app-exception';
import {
  SEB_CONFIG_KEY_HEADER,
  SEB_REQUEST_HASH_HEADER,
  buildSebUrl,
} from '../../modules/seb/seb-keys';
import type { AuthenticatedRequest } from '../types/request';

/**
 * Guard 6: Safe Exam Browser enforcement on exam routes whose exam has
 * requireSeb = true. Runs on every request, not only at login — otherwise a
 * student could authenticate inside SEB and paste the cookie into Chrome.
 *
 * Phase 0: extracts and exposes the headers; the exam-key lookup and the
 * verification call land in Phase 6 together with the .seb generator. The
 * hashing itself is already implemented and tested in modules/seb/seb-keys.ts.
 */
@Injectable()
export class SebGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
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
    const configKeyHash = req.headers[SEB_CONFIG_KEY_HEADER] as string | undefined;
    const requestHash = req.headers[SEB_REQUEST_HASH_HEADER] as string | undefined;

    if (!configKeyHash && !requestHash) {
      throw new AppException(
        ERROR_CODES.SEB_REQUIRED,
        'This examination must be taken in Safe Exam Browser.',
        HttpStatus.FORBIDDEN,
      );
    }

    // Phase 6: load the exam's configKey / browserExamKeys and call
    // verifySebRequest({ url: buildSebUrl(...), ... }). Until then the URL
    // reconstruction is kept exercised so the proxy headers stay correct.
    void buildSebUrl({
      protocol: (req.headers['x-forwarded-proto'] as string) ?? req.protocol,
      host: req.headers.host ?? '',
      path: req.originalUrl,
    });

    req.sebVerified = false;
    return true;
  }
}
