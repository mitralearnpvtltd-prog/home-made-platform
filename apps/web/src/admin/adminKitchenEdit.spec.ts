import {
  buildAdminKitchenUpdateBody,
  isLegacyConsumedPhotoClaimError,
  parseAdminRatingInput,
  resolveKitchenEditRequest,
  shouldRetainKitchenPhotoTokenForRetry,
} from './adminKitchenEdit';

describe('parseAdminRatingInput', () => {
  it.each<[string, number | null]>([
    ['', null],
    ['0', 0],
    ['4.7', 4.7],
    ['5', 5],
  ])('parses %s as %s', (input, value) => {
    expect(parseAdminRatingInput(input)).toEqual({ ok: true, value });
  });

  it.each(['-0.1', '5.1', '4.75', 'not a number'])(
    'rejects invalid admin rating %s',
    (input) => {
      expect(parseAdminRatingInput(input).ok).toBe(false);
    },
  );
});

describe('buildAdminKitchenUpdateBody', () => {
  it('omits a photo token when no replacement was selected', () => {
    expect(buildAdminKitchenUpdateBody(4.5, null)).toEqual({
      adminRating: 4.5,
    });
  });

  it('includes only the server-issued replacement token', () => {
    expect(buildAdminKitchenUpdateBody(null, 'opaque-upload-token')).toEqual({
      adminRating: null,
      photoUploadToken: 'opaque-upload-token',
    });
  });
});

describe('resolveKitchenEditRequest', () => {
  it('keeps the original rating and photo claim for a retry', () => {
    expect(
      resolveKitchenEditRequest(2.5, 'replacement-token-2', {
        adminRating: 4.7,
        photoUploadToken: 'replacement-token-1',
      }),
    ).toEqual({
      adminRating: 4.7,
      photoUploadToken: 'replacement-token-1',
    });
  });

  it('uses the current fields when no retry is pending', () => {
    expect(resolveKitchenEditRequest(4.7, 'replacement-token', null)).toEqual({
      adminRating: 4.7,
      photoUploadToken: 'replacement-token',
    });
  });
});

describe('shouldRetainKitchenPhotoTokenForRetry', () => {
  it('retains the token after a network failure', () => {
    expect(shouldRetainKitchenPhotoTokenForRetry(0, 'Unable to reach the API')).toBe(true);
  });

  it('retains the token when the backend reports an unknown update outcome', () => {
    expect(
      shouldRetainKitchenPhotoTokenForRetry(
        503,
        'Update outcome is unknown. Retry the save; the photo upload is retained.',
      ),
    ).toBe(true);
  });

  it('retains the token when the backend requires the original save to be retried', () => {
    expect(
      shouldRetainKitchenPhotoTokenForRetry(
        409,
        'Retry the original save before changing the rating.',
      ),
    ).toBe(true);
  });

  it.each([400, 401, 403, 409, 500, 503])(
    'does not retain the token after a definite response with status %s',
    (status) => {
      expect(
        shouldRetainKitchenPhotoTokenForRetry(status, 'Invalid upload token'),
      ).toBe(false);
    },
  );
});

describe('isLegacyConsumedPhotoClaimError', () => {
  it('identifies legacy consumed claims so the editor can recover without deleting them', () => {
    expect(
      isLegacyConsumedPhotoClaimError(
        409,
        'This photo upload was already consumed before retry protection was installed. Refresh kitchen details.',
      ),
    ).toBe(true);
  });

  it('does not classify unrelated conflicts as legacy consumed claims', () => {
    expect(isLegacyConsumedPhotoClaimError(409, 'Retry the original save.')).toBe(false);
  });
});
