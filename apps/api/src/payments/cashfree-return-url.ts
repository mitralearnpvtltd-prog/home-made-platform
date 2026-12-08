/** Production SPA used when Cashfree return URLs are not configured explicitly. */
export const DEFAULT_PRODUCTION_CASHFREE_FRONTEND_BASE_URL =
  'https://home-made-platform.vercel.app';

export function isProductionCashfreeRuntime(input: {
  nodeEnv?: string | null;
  vercelEnv?: string | null;
}): boolean {
  const nodeEnv = String(input.nodeEnv ?? '').toLowerCase();
  const vercelEnv = String(input.vercelEnv ?? '').toLowerCase();
  return (
    nodeEnv === 'production' ||
    vercelEnv === '1' ||
    vercelEnv === 'production' ||
    Boolean(String(input.vercelEnv ?? '').trim())
  );
}

export function resolveCashfreeFrontendBaseUrl(input: {
  configuredBaseUrl?: string | null;
  nodeEnv?: string | null;
  vercelEnv?: string | null;
}): string {
  const configured = String(input.configuredBaseUrl ?? '')
    .trim()
    .replace(/\/$/, '');
  const productionRuntime = isProductionCashfreeRuntime(input);

  // Production must never use localhost/127.0.0.1 — Cashfree would either reject
  // it or omit return_url, leaving website/APK stuck on Cashfree's success page.
  if (configured) {
    if (productionRuntime && isLoopbackFrontendBaseUrl(configured)) {
      return DEFAULT_PRODUCTION_CASHFREE_FRONTEND_BASE_URL;
    }
    return configured;
  }

  if (productionRuntime) {
    return DEFAULT_PRODUCTION_CASHFREE_FRONTEND_BASE_URL;
  }

  return 'http://localhost:5173';
}

export function isLoopbackFrontendBaseUrl(baseUrl: string): boolean {
  try {
    const host = new URL(baseUrl).hostname.toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '::1';
  } catch {
    return false;
  }
}

/**
 * Builds the Cashfree order_meta.return_url.
 * Includes Aahaa orderId for SPA routing and Cashfree's {order_id} placeholder.
 */
export function buildCashfreeReturnUrl(input: {
  frontendBaseUrl: string;
  kitchenId: string;
  orderId: string;
}): string {
  const base = input.frontendBaseUrl.replace(/\/$/, '');
  const kitchenId = encodeURIComponent(input.kitchenId.trim());
  const orderId = encodeURIComponent(input.orderId.trim());
  return `${base}/cooks/${kitchenId}/payment-return?orderId=${orderId}&order_id={order_id}`;
}
