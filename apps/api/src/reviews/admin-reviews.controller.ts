import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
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
import {
  ListAdminReviewReportsQueryDto,
  ListAdminReviewsQueryDto,
  ModerateReviewDto,
  UpdateReviewReportDto,
} from './dto/reviews.dto';
import { ReviewsService } from './reviews.service';

@Controller('admin/reviews')
@UseGuards(AuthGuard, AdminGuard, AdminPermissionGuard)
@UseInterceptors(AdminAuditInterceptor)
export class AdminReviewsController {
  constructor(private readonly reviewsService: ReviewsService) {}

  @Get()
  listReviews(@Query() query: ListAdminReviewsQueryDto) {
    return this.reviewsService.listAdminReviews(query);
  }

  @Get('reports')
  listReports(@Query() query: ListAdminReviewReportsQueryDto) {
    return this.reviewsService.listAdminReports(query);
  }

  @Get('context/customers/:customerId')
  getCustomerContext(
    @Param('customerId', new ParseUUIDPipe({ version: '4' }))
    customerId: string,
  ) {
    return this.reviewsService.getAdminCustomerReviewContext(customerId);
  }

  @Get('context/orders/:orderId')
  getOrderContext(
    @Param('orderId', new ParseUUIDPipe({ version: '4' })) orderId: string,
  ) {
    return this.reviewsService.getAdminOrderReviewContext(orderId);
  }

  @Get(':reviewId/history')
  listReviewHistory(
    @Param('reviewId', new ParseUUIDPipe({ version: '4' })) reviewId: string,
  ) {
    return this.reviewsService.listAdminReviewHistory(reviewId);
  }

  @Patch(':reviewId/moderation')
  @AdminAuditAction({
    actionCode: 'review.moderated',
    category: 'other',
    moduleCode: 'reviews_ratings',
    summary: 'Review moderation updated',
    targetType: 'review',
    targetParam: 'reviewId',
  })
  moderate(
    @Req() request: AuthedRequest,
    @Param('reviewId', new ParseUUIDPipe({ version: '4' })) reviewId: string,
    @Body() body: ModerateReviewDto,
  ) {
    return this.reviewsService.moderateReview(
      request.authUser!.id,
      reviewId,
      body,
    );
  }

  @Patch('reports/:reportId')
  @AdminAuditAction({
    actionCode: 'review_report.updated',
    category: 'other',
    moduleCode: 'reviews_ratings',
    summary: 'Review report updated',
    targetType: 'review_report',
    targetParam: 'reportId',
  })
  updateReport(
    @Req() request: AuthedRequest,
    @Param('reportId', new ParseUUIDPipe({ version: '4' })) reportId: string,
    @Body() body: UpdateReviewReportDto,
  ) {
    return this.reviewsService.updateReport(
      request.authUser!.id,
      reportId,
      body,
    );
  }
}
