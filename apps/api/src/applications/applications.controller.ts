import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { AdminAuditAction } from '../audit/admin-audit-action.decorator';
import { AdminAuditInterceptor } from '../audit/admin-audit.interceptor';
import { AdminGuard } from '../auth/admin.guard';
import { AdminPermissionGuard } from '../auth/admin-permission.guard';
import { AuthGuard, type AuthedRequest } from '../auth/auth.guard';
import { type ApplicationStatus } from './applications.constants';
import { ApplicationsService } from './applications.service';
import { ReviewApplicationDto } from './dto/review-application.dto';
import { SubmitCookApplicationDto } from './dto/submit-cook-application.dto';
import { SubmitDeliveryPartnerApplicationDto } from './dto/submit-delivery-partner-application.dto';

@Controller('applications')
@UseInterceptors(AdminAuditInterceptor)
export class ApplicationsController {
  constructor(private readonly applicationsService: ApplicationsService) {}

  @Post('cook')
  submitCook(@Body() body: SubmitCookApplicationDto) {
    return this.applicationsService.submitCookApplication(body);
  }

  @Post('delivery-partner')
  submitDeliveryPartner(@Body() body: SubmitDeliveryPartnerApplicationDto) {
    return this.applicationsService.submitDeliveryPartnerApplication(body);
  }

  @Get('admin/cook')
  @UseGuards(AuthGuard, AdminGuard, AdminPermissionGuard)
  listCook(@Query('status') status?: ApplicationStatus) {
    return this.applicationsService.listCookApplications(status);
  }

  @Get('admin/delivery-partner')
  @UseGuards(AuthGuard, AdminGuard, AdminPermissionGuard)
  listDeliveryPartner(@Query('status') status?: ApplicationStatus) {
    return this.applicationsService.listDeliveryPartnerApplications(status);
  }

  @Get('admin/cook/:id')
  @UseGuards(AuthGuard, AdminGuard, AdminPermissionGuard)
  getCook(@Param('id', ParseUUIDPipe) id: string) {
    return this.applicationsService.getCookApplication(id);
  }

  @Get('admin/delivery-partner/:id')
  @UseGuards(AuthGuard, AdminGuard, AdminPermissionGuard)
  getDeliveryPartner(@Param('id', ParseUUIDPipe) id: string) {
    return this.applicationsService.getDeliveryPartnerApplication(id);
  }

  @Patch('admin/cook/:id')
  @UseGuards(AuthGuard, AdminGuard, AdminPermissionGuard)
  @AdminAuditAction({
    actionCode: 'home_chef_application.reviewed',
    category: 'user_management',
    moduleCode: 'home_chef_management',
    summary: 'Home Chef application reviewed',
    targetType: 'application',
    targetParam: 'id',
  })
  reviewCook(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ReviewApplicationDto,
    @Req() req: AuthedRequest,
  ) {
    return this.applicationsService.reviewCookApplication(
      id,
      body,
      req.authUser!.id,
    );
  }

  @Patch('admin/delivery-partner/:id')
  @UseGuards(AuthGuard, AdminGuard, AdminPermissionGuard)
  @AdminAuditAction({
    actionCode: 'rider_application.reviewed',
    category: 'user_management',
    moduleCode: 'rider_management',
    summary: 'Rider application reviewed',
    targetType: 'application',
    targetParam: 'id',
  })
  reviewDeliveryPartner(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ReviewApplicationDto,
    @Req() req: AuthedRequest,
  ) {
    return this.applicationsService.reviewDeliveryPartnerApplication(
      id,
      body,
      req.authUser!.id,
    );
  }
}
