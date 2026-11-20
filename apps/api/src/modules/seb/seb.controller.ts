import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Put,
  Query,
  Req,
  StreamableFile,
} from '@nestjs/common';
import type { Request } from 'express';
import {
  ERROR_CODES,
  sebConfigRequestSchema,
  sebKeysSchema,
  type SebConfigRequest,
  type SebKeysInput,
} from '@exam/shared';

import { Audit, Public, RequirePermission, Roles, Scope } from '../../common/decorators';
import { AppException } from '../../common/errors/app-exception';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { PrismaService } from '../../database/prisma.service';
import { buildSebSettings, encodeSebFile } from './seb-config';
import { SebService } from './seb.service';

function parseId(raw: string): bigint {
  if (!/^\d{1,18}$/.test(raw)) throw AppException.notFound('Exam not found.');
  return BigInt(raw);
}

/** Scheme, host and port students type. Port 80 is left out, as a browser would. */
export function publicOrigin(
  env: Pick<Env, 'PUBLIC_HOST' | 'PUBLIC_PORT' | 'COOKIE_SECURE'>,
): string {
  const scheme = env.COOKIE_SECURE ? 'https' : 'http';
  const defaultPort = scheme === 'https' ? 443 : 80;
  return `${scheme}://${env.PUBLIC_HOST}${env.PUBLIC_PORT === defaultPort ? '' : `:${env.PUBLIC_PORT}`}`;
}

/** Admin-only: configure Safe Exam Browser enforcement for an exam. */
@Controller('exams')
@Roles('ADMIN')
export class SebAdminController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly seb: SebService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  private async exam(id: bigint) {
    const exam = await this.prisma.exam.findUnique({ where: { id } });
    if (!exam) throw AppException.notFound('Exam not found.');
    return exam;
  }

  @Get(':id/seb')
  @RequirePermission('exam.seb_config')
  @Scope('exam')
  async info(@Param('id') id: string) {
    const exam = await this.exam(parseId(id));
    const origin = publicOrigin(this.env);
    const warnings: string[] = [];

    if (['localhost', '127.0.0.1', '0.0.0.0'].includes(this.env.PUBLIC_HOST)) {
      warnings.push(
        `PUBLIC_HOST is "${this.env.PUBLIC_HOST}", which no lab machine can reach. Set it to the server's LAN address before generating the file.`,
      );
    }
    if (exam.requireSeb && !exam.sebConfigKey && exam.sebBrowserExamKeys.length === 0) {
      warnings.push(
        'This exam requires Safe Exam Browser but has no key. Until you add one, every student is refused.',
      );
    }

    return {
      requireSeb: exam.requireSeb,
      configKey: exam.sebConfigKey,
      browserExamKeys: exam.sebBrowserExamKeys,
      startUrl: `${origin}/student/login`,
      probeUrl: `${origin}/seb-check/${exam.id}`,
      warnings,
    };
  }

  @Put(':id/seb')
  @RequirePermission('exam.seb_config')
  @Scope('exam')
  @Audit('exam.seb_keys', 'exam')
  async setKeys(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(sebKeysSchema)) body: SebKeysInput,
  ) {
    const examId = parseId(id);
    await this.exam(examId);
    const updated = await this.prisma.exam.update({
      where: { id: examId },
      data: {
        sebConfigKey: body.configKey,
        sebBrowserExamKeys: [...new Set(body.browserExamKeys)],
      },
      select: { sebConfigKey: true, sebBrowserExamKeys: true },
    });
    this.seb.invalidate(examId);
    return { configKey: updated.sebConfigKey, browserExamKeys: updated.sebBrowserExamKeys };
  }

  /**
   * Builds the .seb file. The quit password is hashed into the file and never
   * stored or logged: it is the invigilator's, not the system's.
   */
  @Post(':id/seb/config')
  @RequirePermission('exam.seb_config')
  @Scope('exam')
  @Audit('exam.seb_config_download', 'exam')
  @HttpCode(HttpStatus.OK)
  @Header('Content-Type', 'application/octet-stream')
  @Header('Cache-Control', 'no-store')
  async config(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(sebConfigRequestSchema)) body: SebConfigRequest,
  ): Promise<StreamableFile> {
    const exam = await this.exam(parseId(id));
    const file = encodeSebFile(
      buildSebSettings({ origin: publicOrigin(this.env), quitPassword: body.quitPassword }),
    );
    const safeName = exam.name.replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 60) || 'exam';
    return new StreamableFile(file, {
      type: 'application/octet-stream',
      disposition: `attachment; filename="${safeName}.seb"`,
    });
  }
}

/**
 * Public, because it has to be reachable from inside SEB on a lab machine before
 * anyone has signed in. It answers one question for the technician: does this
 * machine's SEB satisfy this exam's keys? It reveals no key, only whether the
 * headers arrived and whether they matched.
 */
@Controller('seb')
export class SebProbeController {
  constructor(private readonly seb: SebService) {}

  @Get('probe')
  @Public()
  @Header('Cache-Control', 'no-store')
  async probe(@Req() req: Request, @Query('examId') examId?: string) {
    if (!examId || !/^\d{1,18}$/.test(examId)) {
      throw AppException.badRequest(ERROR_CODES.VALIDATION_FAILED, 'examId is required.');
    }
    const config = await this.seb.configFor(BigInt(examId));
    if (!config) throw AppException.notFound('Exam not found.');

    const verdict = this.seb.verify(config, req);
    return {
      sebRequired: config.requireSeb,
      keysConfigured: Boolean(config.configKey) || config.browserExamKeys.length > 0,
      verdict: verdict.ok ? 'OK' : verdict.reason,
      via: verdict.ok ? verdict.via : null,
      // What the server believes was requested, so a mismatch caused by a
      // proxy rewriting the host or port is visible at a glance.
      urlSeen: SebService.urlsFor(req)[0] ?? '',
    };
  }
}
