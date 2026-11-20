import { Module } from '@nestjs/common';
import { ExamsModule } from '../exams/exams.module';
import { SystemModule } from '../system/system.module';
import { EvaluationService } from './evaluation.service';
import { ExamSessionController, StudentExamsController } from './exam-session.controller';
import { ExamSessionService } from './exam-session.service';
import { RankingService } from './ranking.service';
import { StudentExamsService } from './student-exams.service';
import { SweeperService } from './sweeper.service';

@Module({
  imports: [ExamsModule, SystemModule],
  controllers: [ExamSessionController, StudentExamsController],
  providers: [
    ExamSessionService,
    StudentExamsService,
    EvaluationService,
    RankingService,
    SweeperService,
  ],
  exports: [ExamSessionService, EvaluationService, RankingService],
})
export class ExamSessionModule {}
