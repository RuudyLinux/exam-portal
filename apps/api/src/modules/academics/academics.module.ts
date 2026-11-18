import { Module } from '@nestjs/common';
import { AcademicsController } from './academics.controller';
import { CurriculumController } from './curriculum.controller';
import { AcademicsService } from './academics.service';

@Module({
  controllers: [AcademicsController, CurriculumController],
  providers: [AcademicsService],
  exports: [AcademicsService],
})
export class AcademicsModule {}
