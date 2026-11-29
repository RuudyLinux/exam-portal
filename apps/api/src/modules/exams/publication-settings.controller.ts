import { Body, Controller, Get, Put } from '@nestjs/common';
import {
  publicationSettingsSchema,
  type AuthenticatedUser,
  type PublicationSettings,
} from '@exam/shared';

import { Audit, CurrentUser, RequirePermission, Roles } from '../../common/decorators';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { PublicationSettingsService } from './publication-settings.service';

/** Admin-only publication policy (docs/03-permissions-and-api.md, Publication handoff). */
@Controller('system/settings/publication')
export class PublicationSettingsController {
  constructor(private readonly settings: PublicationSettingsService) {}

  @Get()
  @Roles('ADMIN')
  @RequirePermission('exam.publish')
  get() {
    return this.settings.get();
  }

  @Put()
  @Roles('ADMIN')
  @RequirePermission('exam.publish')
  @Audit('settings.publication', 'system_setting')
  set(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(publicationSettingsSchema)) body: PublicationSettings,
  ) {
    return this.settings.set(user, body);
  }
}
