import { Module } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerModule } from '@nestjs/throttler';
import { AppThrottlerGuard, limitFor } from './common/guards/app-throttler.guard';

import { ConfigModule } from './config/config.module';
import { DatabaseModule } from './database/database.module';
import { AuthModule } from './modules/auth/auth.module';
import { RbacModule } from './modules/rbac/rbac.module';
import { SecurityEventsModule } from './modules/security-events/security-events.module';
import { AcademicsModule } from './modules/academics/academics.module';
import { StaffModule } from './modules/staff/staff.module';
import { StudentsModule } from './modules/students/students.module';
import { QuestionsModule } from './modules/questions/questions.module';
import { ExamsModule } from './modules/exams/exams.module';
import { ExamSessionModule } from './modules/exam-session/exam-session.module';
import { ResultsModule } from './modules/results/results.module';
import { SebModule } from './modules/seb/seb.module';
import { SystemModule } from './modules/system/system.module';
import { MonitoringModule } from './modules/monitoring/monitoring.module';
import { AnalyticsModule } from './modules/analytics/analytics.module';
import { ExportsModule } from './modules/exports/exports.module';
import { HealthModule } from './modules/health/health.module';

import { SessionGuard } from './common/guards/session.guard';
import { CsrfGuard } from './common/guards/csrf.guard';
import { PasswordChangeGuard } from './common/guards/password-change.guard';
import { RolesGuard } from './common/guards/roles.guard';
import { PermissionsGuard } from './common/guards/permissions.guard';
import { ScopeGuard } from './common/guards/scope.guard';
import { SebGuard } from './common/guards/seb.guard';
import { AuditInterceptor } from './common/interceptors/audit.interceptor';

@Module({
  imports: [
    ConfigModule,
    DatabaseModule,
    ThrottlerModule.forRoot([{ name: 'default', ttl: 60_000, limit: limitFor }]),
    ScheduleModule.forRoot(),
    RbacModule,
    SecurityEventsModule,
    SebModule,
    AuthModule,
    AcademicsModule,
    StaffModule,
    StudentsModule,
    QuestionsModule,
    ExamsModule,
    ExamSessionModule,
    ResultsModule,
    SystemModule,
    MonitoringModule,
    AnalyticsModule,
    ExportsModule,
    HealthModule,
  ],
  providers: [
    // Order matters and mirrors docs/01 §2. Nest applies APP_GUARD providers in
    // registration order:
    //   throttle → session → csrf → forced password change
    //           → role → permission → scope → SEB
    // Session must precede CSRF (which needs the session token) and every
    // authorization guard (which need the resolved user).
    { provide: APP_GUARD, useClass: AppThrottlerGuard },
    { provide: APP_GUARD, useClass: SessionGuard },
    { provide: APP_GUARD, useClass: CsrfGuard },
    { provide: APP_GUARD, useClass: PasswordChangeGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
    { provide: APP_GUARD, useClass: ScopeGuard },
    { provide: APP_GUARD, useClass: SebGuard },

    { provide: APP_INTERCEPTOR, useClass: AuditInterceptor },
  ],
})
export class AppModule {}
