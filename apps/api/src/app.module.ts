import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';

import { ConfigModule } from './config/config.module';
import { DatabaseModule } from './database/database.module';
import { HealthModule } from './modules/health/health.module';

import { SessionGuard } from './common/guards/session.guard';
import { RolesGuard } from './common/guards/roles.guard';
import { PermissionsGuard } from './common/guards/permissions.guard';
import { ScopeGuard } from './common/guards/scope.guard';
import { SebGuard } from './common/guards/seb.guard';

@Module({
  imports: [ConfigModule, DatabaseModule, ScheduleModule.forRoot(), HealthModule],
  providers: [
    // Order matters and mirrors docs/01 §2. Nest applies APP_GUARD providers in
    // registration order: session → role → permission → scope → SEB.
    { provide: APP_GUARD, useClass: SessionGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
    { provide: APP_GUARD, useClass: ScopeGuard },
    { provide: APP_GUARD, useClass: SebGuard },
  ],
})
export class AppModule {}
