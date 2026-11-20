import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { AppModule } from './app.module';
import { configureApp } from './app.setup';
import { loadEnv } from './config/env';

// Postgres BIGSERIAL ids arrive as BigInt, which JSON.stringify refuses to
// serialize. Ids cross the wire as strings; the client treats them as opaque.
(BigInt.prototype as unknown as { toJSON(): string }).toJSON = function (this: bigint) {
  return this.toString();
};

async function bootstrap(): Promise<void> {
  const env = loadEnv();
  const app = await NestFactory.create(AppModule, { bufferLogs: false });

  configureApp(app, { sessionSecret: env.SESSION_SECRET, corsOrigin: env.CORS_ORIGIN });

  app.enableShutdownHooks();

  await app.listen(env.API_PORT, env.SERVER_BIND_IP);
  Logger.log(
    `API listening on ${env.SERVER_BIND_IP}:${env.API_PORT} (${env.NODE_ENV})`,
    'Bootstrap',
  );
}

void bootstrap();
