import { Module } from '@nestjs/common';
import { ExamsModule } from '../exams/exams.module';
import { EvaluationService } from './evaluation.service';
import { ExamSessionController, StudentExamsController } from './exam-session.controller';
import { ExamSessionService } from './exam-session.service';
import { StudentExamsService } from './student-exams.service';
import { SweeperService } from './sweeper.service';

@Module({
  imports: [ExamsModule],
  controllers: [ExamSessionController, StudentExamsController],
  providers: [ExamSessionService, StudentExamsService, EvaluationService, SweeperService],
  exports: [ExamSessionService, EvaluationService],
})
export class ExamSessionModule {}
