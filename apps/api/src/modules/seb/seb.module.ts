import { Global, Module } from '@nestjs/common';
import { SebAdminController, SebProbeController } from './seb.controller';
import { SebService } from './seb.service';

/** Global because SebGuard is registered as an APP_GUARD in AppModule and needs SebService there. */
@Global()
@Module({
  controllers: [SebAdminController, SebProbeController],
  providers: [SebService],
  exports: [SebService],
})
export class SebModule {}
