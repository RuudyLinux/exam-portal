import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  createStaffSchema,
  paginationSchema,
  setStaffPermissionsSchema,
  staffAssignmentsSchema,
  updateStaffSchema,
  type AuthenticatedUser,
  type CreateStaffInput,
  type PaginationInput,
  type SetStaffPermissionsInput,
  type StaffAssignmentsInput,
  type UpdateStaffInput,
} from '@exam/shared';

import { Audit, CurrentUser, RequirePermission, Roles } from '../../common/decorators';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { StaffService } from './staff.service';

/**
 * Admin-only throughout. Staff must never read or modify another Staff or any
 * Admin account (docs/03 §1, invariant 5), which is why `staff.manage` and
 * `rbac.manage` are not grantable.
 */
@Controller('staff')
@Roles('ADMIN')
export class StaffController {
  constructor(private readonly staff: StaffService) {}

  @Get()
  @RequirePermission('staff.manage')
  list(@Query(new ZodValidationPipe(paginationSchema)) query: PaginationInput) {
    return this.staff.list(query);
  }

  @Get(':id')
  @RequirePermission('staff.manage')
  findOne(@Param('id') id: string) {
    return this.staff.findOne(BigInt(id));
  }

  @Post()
  @RequirePermission('staff.manage')
  @Audit('staff.create', 'staff')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(createStaffSchema)) body: CreateStaffInput,
  ) {
    return this.staff.create(body, BigInt(user.id));
  }

  @Patch(':id')
  @RequirePermission('staff.manage')
  @Audit('staff.update', 'staff')
  update(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateStaffSchema)) body: UpdateStaffInput,
  ) {
    return this.staff.update(BigInt(id), body);
  }

  @Delete(':id')
  @RequirePermission('staff.manage')
  @Audit('staff.deactivate', 'staff')
  @HttpCode(HttpStatus.NO_CONTENT)
  deactivate(@Param('id') id: string) {
    return this.staff.deactivate(BigInt(id));
  }

  @Post(':id/reset-password')
  @RequirePermission('staff.manage')
  @Audit('staff.reset_password', 'staff')
  resetPassword(@Param('id') id: string) {
    return this.staff.resetPassword(BigInt(id));
  }

  @Put(':id/assignments')
  @RequirePermission('staff.manage')
  @Audit('staff.set_assignments', 'staff')
  setAssignments(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(staffAssignmentsSchema)) body: StaffAssignmentsInput,
  ) {
    return this.staff.setAssignments(BigInt(id), body);
  }

  @Get(':id/permissions')
  @RequirePermission('rbac.manage')
  getPermissions(@Param('id') id: string) {
    return this.staff.getPermissions(BigInt(id));
  }

  @Put(':id/permissions')
  @RequirePermission('rbac.manage')
  @Audit('staff.set_permissions', 'staff')
  setPermissions(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(setStaffPermissionsSchema)) body: SetStaffPermissionsInput,
  ) {
    return this.staff.setPermissions(BigInt(id), body.granted, BigInt(user.id));
  }
}
