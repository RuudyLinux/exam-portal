import { ArgumentMetadata, HttpStatus, Injectable, PipeTransform } from '@nestjs/common';
import { ZodError, type ZodSchema } from 'zod';
import { ERROR_CODES } from '@exam/shared';
import { AppException } from '../errors/app-exception';

/**
 * Validates a DTO against a zod schema from @exam/shared, so the client and the
 * server validate against the identical definition.
 */
@Injectable()
export class ZodValidationPipe implements PipeTransform {
  constructor(private readonly schema: ZodSchema) {}

  transform(value: unknown, _metadata: ArgumentMetadata): unknown {
    try {
      return this.schema.parse(value);
    } catch (err) {
      if (err instanceof ZodError) {
        const fieldErrors: Record<string, string> = {};
        for (const issue of err.issues) {
          const key = issue.path.join('.') || '_';
          fieldErrors[key] ??= issue.message;
        }
        throw new AppException(
          ERROR_CODES.VALIDATION_FAILED,
          'Please correct the highlighted fields.',
          HttpStatus.BAD_REQUEST,
          { fields: fieldErrors },
        );
      }
      throw err;
    }
  }
}
