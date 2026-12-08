import {
  checkoutBagHasItems,
  classifyCheckoutBag,
  EMPTY_CHECKOUT_CART_MESSAGE,
  ensureServerCartForCheckout,
  resolveCheckoutKitchenId,
} from "./checkoutCart";

const addCartItem = jest.fn();
const getCart = jest.fn();
const mergeGuestCartToServer = jest.fn();
const readGuestCart = jest.fn();
const writeGuestCart = jest.fn();
const hasAuthSession = jest.fn();

jest.mock("./api", () => ({
  addCartItem: (...args: unknown[]) => addCartItem(...args),
  getCart: (...args: unknown[]) => getCart(...args),
}));

jest.mock("./guestCart", () => ({
  mergeGuestCartToServer: (...args: unknown[]) => mergeGuestCartToServer(...args),
  readGuestCart: (...args: unknown[]) => readGuestCart(...args),
  writeGuestCart: (...args: unknown[]) => writeGuestCart(...args),
}));

jest.mock("./authSession", () => ({
  hasAuthSession: (...args: unknown[]) => hasAuthSession(...args),
}));

describe("checkout cart scenarios", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    hasAuthSession.mockReturnValue(true);
    readGuestCart.mockReturnValue(null);
    mergeGuestCartToServer.mockResolvedValue("merged");
  });

  it("classifies meals-only, snacks-only, grocery-only and mixed bags", () => {
    expect(
      classifyCheckoutBag([{ meal: { category: "meals" }, qty: 1 }]),
    ).toBe("meals");
    expect(
      classifyCheckoutBag([{ meal: { category: "snacks" }, qty: 2 }]),
    ).toBe("snacks");
    expect(
      classifyCheckoutBag([{ meal: { category: "grocery" }, qty: 1 }]),
    ).toBe("grocery");
    expect(
      classifyCheckoutBag([
        { meal: { category: "meals" }, qty: 1 },
        { meal: { category: "snacks" }, qty: 1 },
        { meal: { category: "grocery" }, qty: 1 },
      ]),
    ).toBe("mixed");
    expect(classifyCheckoutBag([])).toBe("empty");
  });

  it("treats the cart as non-empty when only the guest bag has items", () => {
    expect(checkoutBagHasItems([], [{ dishCode: "rice", qty: 1 }])).toBe(true);
    expect(checkoutBagHasItems([], [])).toBe(false);
    expect(
      checkoutBagHasItems([{ meal: { id: "rice" }, qty: 1 }], null),
    ).toBe(true);
  });

  it("prefers the guest/cart kitchen over the active menu kitchen", () => {
    expect(
      resolveCheckoutKitchenId({
        guestKitchenId: "grocery-kitchen",
        activeKitchenId: "cook-kitchen",
      }),
    ).toBe("grocery-kitchen");
  });

  it.each([
    ["meals", "lemon-rice", "cook-kitchen"],
    ["snacks", "murukku", "cook-kitchen"],
    ["grocery", "rice", "grocery-kitchen"],
    ["mixed", "lemon-rice", "cook-kitchen"],
  ] as const)(
    "syncs a %s cart to the server before createOrder",
    async (_scenario, dishCode, kitchenId) => {
      const bag =
        _scenario === "mixed"
          ? [
              { meal: { id: "lemon-rice", category: "meals" }, qty: 1 },
              { meal: { id: "murukku", category: "snacks" }, qty: 1 },
              { meal: { id: "mixture", category: "snacks" }, qty: 1 },
            ]
          : [{ meal: { id: dishCode, category: _scenario }, qty: 1 }];

      readGuestCart.mockReturnValue({
        kitchenId,
        items: bag.map((line) => ({ dishCode: line.meal.id, qty: line.qty })),
      });
      getCart.mockResolvedValue({
        id: "cart-1",
        kitchenId,
        status: "active",
        items: bag.map((line, index) => ({
          id: `item-${index}`,
          kitchenId,
          dishCode: line.meal.id,
          name: line.meal.id,
          unitPrice: 70,
          quantity: line.qty,
          lineTotal: 70,
          isAvailable: true,
          imageUrl: null,
          categoryCode: line.meal.category ?? null,
        })),
        itemCount: bag.length,
        subtotal: 70 * bag.length,
      });

      const result = await ensureServerCartForCheckout({ kitchenId, bag });
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.cart.itemCount).toBeGreaterThan(0);
        expect(classifyCheckoutBag(bag)).not.toBe("empty");
      }
      expect(mergeGuestCartToServer).toHaveBeenCalled();
      expect(EMPTY_CHECKOUT_CART_MESSAGE).toMatch(/empty/i);
    },
  );

  it("returns the empty-cart message only when the server cart stays empty", async () => {
    readGuestCart.mockReturnValue(null);
    mergeGuestCartToServer.mockResolvedValue("noop");
    const emptyCart = {
      id: "cart-1",
      kitchenId: null,
      status: "active",
      items: [],
      itemCount: 0,
      subtotal: 0,
    };
    getCart.mockResolvedValue(emptyCart);
    addCartItem.mockResolvedValue(emptyCart);

    const result = await ensureServerCartForCheckout({
      kitchenId: "grocery-kitchen",
      bag: [{ meal: { id: "rice", category: "grocery" }, qty: 1 }],
    });

    expect(result).toEqual({
      ok: false,
      message: EMPTY_CHECKOUT_CART_MESSAGE,
    });
  });
});
