import { Module } from '@nestjs/common';
import { QuestionsController } from './questions.controller';
import { QuestionsService } from './questions.service';
import { QuestionImportService } from './question-import.service';
import { ImageService } from './image.service';
import { MediaController } from './media.controller';

@Module({
  controllers: [QuestionsController, MediaController],
  providers: [QuestionsService, QuestionImportService, ImageService],
  exports: [QuestionsService],
})
export class QuestionsModule {}
