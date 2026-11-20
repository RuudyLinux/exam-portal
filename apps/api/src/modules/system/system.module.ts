import { Module } from '@nestjs/common';
import { BackupService } from './backup.service';
import { SystemController } from './system.controller';
import { SystemService } from './system.service';

@Module({
  controllers: [SystemController],
  providers: [SystemService, BackupService],
  exports: [BackupService],
})
export class SystemModule {}
