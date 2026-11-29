import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard, type AuthedRequest } from '../auth/auth.guard';
import {
  CustomerPermissionGuard,
  RequireCustomerPermission,
} from '../auth/customer-permission.guard';
import {
  ListPublicReviewsQueryDto,
  ReportReviewDto,
  SubmitReviewDto,
} from './dto/reviews.dto';
import { ReviewsService } from './reviews.service';

@Controller('reviews')
export class ReviewsController {
  constructor(private readonly reviewsService: ReviewsService) {}

  @Get()
  listPublic(@Query() query: ListPublicReviewsQueryDto) {
    return this.reviewsService.listPublicReviews(query.type, query.targetId);
  }

  @Get('me')
  @UseGuards(AuthGuard, CustomerPermissionGuard)
  @RequireCustomerPermission('customer_orders.view_own_reviews', {
    requireCustomerRole: true,
    requireRolloutEnabled: true,
  })
  listOwn(@Req() request: AuthedRequest) {
    return this.reviewsService.listOwnReviews(request.authUser!.id);
  }

  @Post()
  @UseGuards(AuthGuard)
  submit(
    @Req() request: AuthedRequest,
    @Body() body: SubmitReviewDto,
  ) {
    return this.reviewsService.submitReview(request.authUser!.id, body);
  }

  @Delete(':reviewId')
  @UseGuards(AuthGuard)
  softDelete(
    @Req() request: AuthedRequest,
    @Param('reviewId', new ParseUUIDPipe({ version: '4' })) reviewId: string,
  ) {
    return this.reviewsService.softDeleteReview(
      request.authUser!.id,
      reviewId,
    );
  }

  @Post(':reviewId/reports')
  @UseGuards(AuthGuard)
  report(
    @Req() request: AuthedRequest,
    @Param('reviewId', new ParseUUIDPipe({ version: '4' })) reviewId: string,
    @Body() body: ReportReviewDto,
  ) {
    return this.reviewsService.reportReview(
      request.authUser!.id,
      reviewId,
      body,
    );
  }
}
