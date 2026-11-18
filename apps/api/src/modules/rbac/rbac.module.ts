import { Global, Module } from '@nestjs/common';
import { PermissionsService } from './permissions.service';
import { ScopeService } from './scope.service';
import { RbacController } from './rbac.controller';

@Global()
@Module({
  controllers: [RbacController],
  providers: [PermissionsService, ScopeService],
  exports: [PermissionsService, ScopeService],
})
export class RbacModule {}
