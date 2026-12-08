import {
  buildCashfreeReturnUrl,
  DEFAULT_PRODUCTION_CASHFREE_FRONTEND_BASE_URL,
  isLoopbackFrontendBaseUrl,
  resolveCashfreeFrontendBaseUrl,
} from './cashfree-return-url';

describe('cashfree return url', () => {
  it('falls back to the Production SPA when frontend base URL is missing on Vercel', () => {
    expect(
      resolveCashfreeFrontendBaseUrl({
        configuredBaseUrl: '',
        nodeEnv: 'production',
        vercelEnv: '1',
      }),
    ).toBe(DEFAULT_PRODUCTION_CASHFREE_FRONTEND_BASE_URL);
  });

  it('keeps localhost for local development', () => {
    expect(
      resolveCashfreeFrontendBaseUrl({
        configuredBaseUrl: null,
        nodeEnv: 'development',
        vercelEnv: '',
      }),
    ).toBe('http://localhost:5173');
  });

  it('prefers an explicit configured public https base URL', () => {
    expect(
      resolveCashfreeFrontendBaseUrl({
        configuredBaseUrl: 'https://home-made-platform.vercel.app/',
        nodeEnv: 'production',
      }),
    ).toBe('https://home-made-platform.vercel.app');
  });

  it('rejects localhost as the Production return base URL', () => {
    expect(
      resolveCashfreeFrontendBaseUrl({
        configuredBaseUrl: 'http://localhost:5173',
        nodeEnv: 'production',
        vercelEnv: '1',
      }),
    ).toBe(DEFAULT_PRODUCTION_CASHFREE_FRONTEND_BASE_URL);
    expect(
      resolveCashfreeFrontendBaseUrl({
        configuredBaseUrl: 'http://127.0.0.1:5173',
        nodeEnv: 'production',
      }),
    ).toBe(DEFAULT_PRODUCTION_CASHFREE_FRONTEND_BASE_URL);
  });

  it('builds a payment-return URL Cashfree can redirect into the SPA/WebView', () => {
    const url = buildCashfreeReturnUrl({
      frontendBaseUrl: 'https://home-made-platform.vercel.app',
      kitchenId: 'b0eebc99-9c0b-4ef8-bb6d-6bb9bd380b11',
      orderId: '11111111-1111-1111-1111-111111111111',
    });
    expect(url).toBe(
      'https://home-made-platform.vercel.app/cooks/b0eebc99-9c0b-4ef8-bb6d-6bb9bd380b11/payment-return?orderId=11111111-1111-1111-1111-111111111111&order_id={order_id}',
    );
    expect(url.length).toBeLessThanOrEqual(250);
    expect(isLoopbackFrontendBaseUrl(url)).toBe(false);
  });

  it('detects loopback hosts that Cashfree WAF rejects', () => {
    expect(isLoopbackFrontendBaseUrl('http://localhost:5173')).toBe(true);
    expect(isLoopbackFrontendBaseUrl('https://home-made-platform.vercel.app')).toBe(
      false,
    );
  });
});
