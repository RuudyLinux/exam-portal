import { Module } from '@nestjs/common';
import { ExamSessionModule } from '../exam-session/exam-session.module';
import { ResultsAdminService } from './results-admin.service';
import {
  ExamResultsController,
  ResultsController,
  StudentResultsController,
} from './results.controller';
import { ResultsService } from './results.service';

@Module({
  imports: [ExamSessionModule],
  controllers: [ResultsController, ExamResultsController, StudentResultsController],
  providers: [ResultsService, ResultsAdminService],
  exports: [ResultsService],
})
export class ResultsModule {}
