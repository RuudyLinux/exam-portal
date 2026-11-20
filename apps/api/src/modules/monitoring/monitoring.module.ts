import { Module } from '@nestjs/common';
import { ExamSessionModule } from '../exam-session/exam-session.module';
import { ExamGateway } from './exam.gateway';
import { MonitorGateway } from './monitor.gateway';
import { MonitoringController, SecurityEventsController } from './monitoring.controller';
import { MonitoringService } from './monitoring.service';
import { RosterService } from './roster.service';
import { SecurityReviewService } from './security-review.service';
import { StudentPushService } from './student-push.service';

@Module({
  imports: [ExamSessionModule],
  controllers: [MonitoringController, SecurityEventsController],
  providers: [
    RosterService,
    MonitoringService,
    SecurityReviewService,
    StudentPushService,
    ExamGateway,
    MonitorGateway,
  ],
  exports: [StudentPushService],
})
export class MonitoringModule {}
