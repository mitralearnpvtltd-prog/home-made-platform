import { GUARDS_METADATA } from '@nestjs/common/constants';
import { AdminGuard } from '../auth/admin.guard';
import { AdminPermissionGuard } from '../auth/admin-permission.guard';
import { AuthGuard } from '../auth/auth.guard';
import { AdminReviewsController } from './admin-reviews.controller';
import { ReviewsService } from './reviews.service';

describe('AdminReviewsController', () => {
  const service = {
    listAdminReviews: jest.fn(),
    listAdminReports: jest.fn(),
    listAdminReviewHistory: jest.fn(),
    getAdminCustomerReviewContext: jest.fn(),
    getAdminOrderReviewContext: jest.fn(),
    moderateReview: jest.fn(),
    updateReport: jest.fn(),
  };
  const controller = new AdminReviewsController(
    service as unknown as ReviewsService,
  );

  beforeEach(() => jest.clearAllMocks());

  it('keeps every Admin Reviews route behind authentication, Admin, and permission guards', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, AdminReviewsController)).toEqual(
      [AuthGuard, AdminGuard, AdminPermissionGuard],
    );
  });

  it('forwards paginated report query parameters to the service', () => {
    const query = { page: 4, pageSize: 75, status: 'open' as const };

    controller.listReports(query);

    expect(service.listAdminReports).toHaveBeenCalledWith(query);
  });

  it('routes customer and order context lookups to the narrow service methods', () => {
    const customerId = 'c14fb2ec-3455-4320-9cbf-041a99f7c09d';
    const orderId = 'de2ef1c9-24f2-4c64-bbef-f2aeb00ffac8';

    controller.getCustomerContext(customerId);
    controller.getOrderContext(orderId);

    expect(service.getAdminCustomerReviewContext).toHaveBeenCalledWith(
      customerId,
    );
    expect(service.getAdminOrderReviewContext).toHaveBeenCalledWith(orderId);
  });
});
