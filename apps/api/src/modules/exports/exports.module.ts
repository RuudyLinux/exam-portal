import { Module } from '@nestjs/common';
import { AnalyticsModule } from '../analytics/analytics.module';
import { ResultsModule } from '../results/results.module';
import { ExportsController } from './exports.controller';
import { ExportsService } from './exports.service';

@Module({
  imports: [AnalyticsModule, ResultsModule],
  controllers: [ExportsController],
  providers: [ExportsService],
})
export class ExportsModule {}
