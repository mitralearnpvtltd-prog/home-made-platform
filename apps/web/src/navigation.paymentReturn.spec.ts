import {
  kitchenPaths,
  parseKitchenPath,
  shouldNavigateToCustomerHomeAfterMobileRestore,
} from "./navigation";

const GROCERY_KITCHEN_ID = "b0eebc99-9c0b-4ef8-bb6d-6bb9bd380b11";
const ORDER_ID = "11111111-1111-1111-1111-111111111111";

describe("payment-return kitchen route", () => {
  it("registers /cooks/:kitchenId/payment-return for SPA navigation", () => {
    const routes = kitchenPaths(GROCERY_KITCHEN_ID);
    expect(routes.paymentReturn).toBe(
      `/cooks/${GROCERY_KITCHEN_ID}/payment-return`,
    );

    expect(parseKitchenPath(routes.paymentReturn)).toEqual({
      kitchenId: GROCERY_KITCHEN_ID,
      page: "payment-return",
    });
  });

  it("parses Cashfree return paths without requiring a trailing slash", () => {
    const path = `/cooks/${GROCERY_KITCHEN_ID}/payment-return`;
    expect(parseKitchenPath(path)?.page).toBe("payment-return");
    expect(parseKitchenPath(`${path}/`)).toBeNull();
  });

  it("keeps payment-return distinct from payment and payment-status", () => {
    const routes = kitchenPaths(GROCERY_KITCHEN_ID);
    expect(parseKitchenPath(routes.paymentMethod)?.page).toBe("payment");
    expect(parseKitchenPath(routes.paymentReturn)?.page).toBe("payment-return");
    expect(parseKitchenPath(routes.paymentStatus)?.page).toBe("payment-status");
  });

  it("matches the backend Cashfree return path shape used in Production", () => {
    const returnPath = new URL(
      `https://home-made-platform.vercel.app/cooks/${GROCERY_KITCHEN_ID}/payment-return?orderId=${ORDER_ID}&order_id={order_id}`,
    ).pathname;

    expect(parseKitchenPath(returnPath)).toEqual({
      kitchenId: GROCERY_KITCHEN_ID,
      page: "payment-return",
    });
  });

  it("preserves the payment-return route while Android restores secure auth", () => {
    const routes = kitchenPaths(GROCERY_KITCHEN_ID);
    expect(shouldNavigateToCustomerHomeAfterMobileRestore(routes.paymentReturn)).toBe(
      false,
    );
    expect(shouldNavigateToCustomerHomeAfterMobileRestore(routes.menu)).toBe(
      true,
    );
  });
});
