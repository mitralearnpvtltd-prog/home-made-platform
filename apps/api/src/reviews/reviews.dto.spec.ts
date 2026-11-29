import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { SubmitReviewDto } from './dto/reviews.dto';

describe('SubmitReviewDto', () => {
  const valid = {
    orderId: 'de2ef1c9-24f2-4c64-bbef-f2aeb00ffac8',
    type: 'food',
    rating: 5,
  };

  it.each([1, 5])('accepts integer rating %s', (rating) => {
    const dto = plainToInstance(SubmitReviewDto, { ...valid, rating });
    expect(validateSync(dto)).toHaveLength(0);
  });

  it.each([0, 5.1, 3.5, 6])('rejects invalid rating %s', (rating) => {
    const dto = plainToInstance(SubmitReviewDto, { ...valid, rating });
    expect(validateSync(dto).some((error) => error.property === 'rating')).toBe(
      true,
    );
  });

  it('rejects customer identity supplied in the request body', () => {
    const dto = plainToInstance(SubmitReviewDto, {
      ...valid,
      customerProfileId: 'c14fb2ec-3455-4320-9cbf-041a99f7c09d',
    });

    expect(
      validateSync(dto, {
        whitelist: true,
        forbidNonWhitelisted: true,
      }).some((error) => error.property === 'customerProfileId'),
    ).toBe(true);
  });
});
