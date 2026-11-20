import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';

import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { loadEnv } from './config/env';

// Postgres BIGSERIAL ids arrive as BigInt, which JSON.stringify refuses to
// serialize. Ids cross the wire as strings; the client treats them as opaque.
(BigInt.prototype as unknown as { toJSON(): string }).toJSON = function (this: bigint) {
  return this.toString();
};

async function bootstrap(): Promise<void> {
  const env = loadEnv();
  const app = await NestFactory.create(AppModule, { bufferLogs: false });

  app.use(helmet({ crossOriginResourcePolicy: { policy: 'same-site' } }));
  app.use(cookieParser(env.SESSION_SECRET));

  app.setGlobalPrefix('api/v1');
  app.useGlobalFilters(new AllExceptionsFilter());

  app.enableCors({
    origin: env.CORS_ORIGIN.split(',').map((o) => o.trim()),
    credentials: true,
  });

  // Behind nginx: needed for correct client IPs in audit logs and rate limits.
  // nginx reaches the API from a private address (a container network or the same
  // host), so those ranges are trusted to say who the real client was. Trusting
  // only loopback would make every student look like one machine, and a lab would
  // share one rate limit and one set of sign-in attempts.
  app.getHttpAdapter().getInstance().set('trust proxy', 'loopback, linklocal, uniquelocal');

  app.enableShutdownHooks();

  await app.listen(env.API_PORT, env.SERVER_BIND_IP);
  Logger.log(
    `API listening on ${env.SERVER_BIND_IP}:${env.API_PORT} (${env.NODE_ENV})`,
    'Bootstrap',
  );
}

void bootstrap();
