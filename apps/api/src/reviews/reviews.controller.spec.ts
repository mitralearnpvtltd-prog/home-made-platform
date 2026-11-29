import { ReviewsController } from './reviews.controller';
import { AdminReviewsController } from './admin-reviews.controller';
import type { ReviewsService } from './reviews.service';

describe('ReviewsController', () => {
  it('derives customer identity from the authenticated request, not the body', async () => {
    const reviewsService = {
      submitReview: jest.fn().mockResolvedValue({ id: 'new-review' }),
    } as unknown as ReviewsService;
    const controller = new ReviewsController(reviewsService);
    const customerId = 'c14fb2ec-3455-4320-9cbf-041a99f7c09d';

    await controller.submit(
      { authUser: { id: customerId, email: null, accessToken: 'token' } } as never,
      {
        orderId: 'de2ef1c9-24f2-4c64-bbef-f2aeb00ffac8',
        type: 'food',
        rating: 5,
      },
    );

    expect(reviewsService.submitReview).toHaveBeenCalledWith(customerId, {
      orderId: 'de2ef1c9-24f2-4c64-bbef-f2aeb00ffac8',
      type: 'food',
      rating: 5,
    });
  });

  it('passes the authenticated Admin actor to moderation', async () => {
    const reviewsService = {
      moderateReview: jest.fn().mockResolvedValue({ id: 'review-id' }),
    } as unknown as ReviewsService;
    const controller = new AdminReviewsController(reviewsService);
    const adminId = 'c14fb2ec-3455-4320-9cbf-041a99f7c09d';

    await controller.moderate(
      { authUser: { id: adminId, email: null, accessToken: 'token' } } as never,
      'de2ef1c9-24f2-4c64-bbef-f2aeb00ffac8',
      { action: 'hide' },
    );

    expect(reviewsService.moderateReview).toHaveBeenCalledWith(
      adminId,
      'de2ef1c9-24f2-4c64-bbef-f2aeb00ffac8',
      { action: 'hide' },
    );
  });
});
