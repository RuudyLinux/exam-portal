import { Module } from '@nestjs/common';
import { ExamsController } from './exams.controller';
import { ExamsService } from './exams.service';
import { PapersService } from './papers.service';

@Module({
  controllers: [ExamsController],
  providers: [ExamsService, PapersService],
  exports: [ExamsService, PapersService],
})
export class ExamsModule {}
