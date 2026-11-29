import { Module } from '@nestjs/common';
import { ExamsController } from './exams.controller';
import { ExamsService } from './exams.service';
import { PapersService } from './papers.service';
import { PublicationSettingsController } from './publication-settings.controller';
import { PublicationSettingsService } from './publication-settings.service';

@Module({
  controllers: [ExamsController, PublicationSettingsController],
  providers: [ExamsService, PapersService, PublicationSettingsService],
  exports: [ExamsService, PapersService, PublicationSettingsService],
})
export class ExamsModule {}
