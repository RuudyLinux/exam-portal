import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Response } from 'express';
import { ERROR_CODES, type ApiErrorBody } from '@exam/shared';

/**
 * Normalizes every failure into the documented error contract (docs/03).
 * Internal errors never leak a stack trace or SQL to a client; they return a
 * correlation id that appears in the server log.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exception');

  catch(exception: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const payload = exception.getResponse();

      if (typeof payload === 'object' && payload !== null && 'error' in payload) {
        res.status(status).json(payload as ApiErrorBody);
        return;
      }

      const message =
        typeof payload === 'string'
          ? payload
          : ((payload as { message?: string | string[] }).message ?? exception.message);

      res.status(status).json({
        error: {
          code: status === HttpStatus.NOT_FOUND ? ERROR_CODES.NOT_FOUND : ERROR_CODES.FORBIDDEN,
          message: Array.isArray(message) ? message.join('; ') : message,
        },
      } satisfies ApiErrorBody);
      return;
    }

    const correlationId = randomUUID();
    this.logger.error(
      `[${correlationId}] ${exception instanceof Error ? exception.message : String(exception)}`,
      exception instanceof Error ? exception.stack : undefined,
    );

    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      error: {
        code: ERROR_CODES.INTERNAL_ERROR,
        message: 'An unexpected error occurred. Please report the reference below.',
        correlationId,
      },
    } satisfies ApiErrorBody);
  }
}
