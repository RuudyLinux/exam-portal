import type { INestApplication } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';

import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';

/**
 * Everything about the HTTP surface that is not a route: security headers,
 * signed cookies, the API prefix, the error filter, CORS and proxy trust.
 *
 * It lives here, and not in main.ts, so the penetration tests boot the same
 * configuration the server runs. A header or cookie setting that only existed
 * in main.ts could never be tested.
 */
export function configureApp(
  app: INestApplication,
  opts: { sessionSecret: string; corsOrigin: string },
): void {
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'same-site' } }));
  app.use(cookieParser(opts.sessionSecret));

  app.setGlobalPrefix('api/v1');
  app.useGlobalFilters(new AllExceptionsFilter());

  app.enableCors({
    origin: opts.corsOrigin.split(',').map((o) => o.trim()),
    credentials: true,
  });

  // Behind nginx: needed for correct client IPs in audit logs and rate limits.
  // nginx reaches the API from a private address (a container network or the same
  // host), so those ranges are trusted to say who the real client was. Trusting
  // only loopback would make every student look like one machine, and a lab would
  // share one rate limit and one set of sign-in attempts.
  app.getHttpAdapter().getInstance().set('trust proxy', 'loopback, linklocal, uniquelocal');
}
