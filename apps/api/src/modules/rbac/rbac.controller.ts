import { Controller, Get } from '@nestjs/common';
import { PERMISSION_MODULES, staffGrantablePermissions, type PermissionDef } from '@exam/shared';
import { RequirePermission, Roles } from '../../common/decorators';

/** Drives the Admin "staff permissions" screen. */
@Controller('rbac')
@Roles('ADMIN')
export class RbacController {
  @Get('permissions')
  @RequirePermission('rbac.manage')
  list(): { modules: string[]; permissions: PermissionDef[] } {
    // Only grantable, non-baseline codes are listed: showing an Admin a toggle
    // for something they cannot delegate is a lie about the permission model.
    return { modules: PERMISSION_MODULES, permissions: staffGrantablePermissions() };
  }
}
