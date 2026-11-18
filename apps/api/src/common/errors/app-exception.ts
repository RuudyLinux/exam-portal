import { HttpException, HttpStatus } from '@nestjs/common';
import { ERROR_CODES, type ErrorCode } from '@exam/shared';

/**
 * Every deliberate failure goes through here so the client always receives the
 * documented `{ error: { code, message, details } }` shape (docs/03).
 */
export class AppException extends HttpException {
  constructor(
    readonly code: ErrorCode | string,
    message: string,
    status: HttpStatus,
    readonly details?: Record<string, unknown>,
  ) {
    super({ error: { code, message, details } }, status);
    // HttpException derives Error.message as "Http Exception" when the response
    // is an object. Keep the real text so server logs are readable.
    this.message = message;
  }

  static unauthenticated(message = 'Authentication required.'): AppException {
    return new AppException(ERROR_CODES.NOT_AUTHENTICATED, message, HttpStatus.UNAUTHORIZED);
  }

  static forbidden(message = 'You do not have access to this resource.'): AppException {
    return new AppException(ERROR_CODES.FORBIDDEN, message, HttpStatus.FORBIDDEN);
  }

  static notFound(message = 'Not found.'): AppException {
    return new AppException(ERROR_CODES.NOT_FOUND, message, HttpStatus.NOT_FOUND);
  }

  static conflict(code: ErrorCode | string, message: string): AppException {
    return new AppException(code, message, HttpStatus.CONFLICT);
  }

  static badRequest(
    code: ErrorCode | string,
    message: string,
    details?: Record<string, unknown>,
  ): AppException {
    return new AppException(code, message, HttpStatus.BAD_REQUEST, details);
  }
}
