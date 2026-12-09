import {
  addItemToSingleKitchenCart,
} from "./singleKitchenCart";
import type { Cart } from "./api";

const addCartItem = jest.fn();
const clearCart = jest.fn();
const getCart = jest.fn();

jest.mock("./api", () => ({
  addCartItem: (...args: unknown[]) => addCartItem(...args),
  clearCart: (...args: unknown[]) => clearCart(...args),
  getCart: (...args: unknown[]) => getCart(...args),
}));

function cart(kitchenId: string | null, itemCount: number): Cart {
  return {
    id: "cart-1",
    kitchenId,
    status: "active",
    itemCount,
    subtotal: 100,
    items: [],
  };
}

describe("addItemToSingleKitchenCart", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("preserves the current cart when a kitchen switch is cancelled", async () => {
    const currentCart = cart("kitchen-a", 1);
    getCart.mockResolvedValue(currentCart);

    const result = await addItemToSingleKitchenCart({
      kitchenId: "kitchen-b",
      dishCode: "dish-b",
      confirmKitchenSwitch: () => false,
    });

    expect(result).toEqual({ status: "cancelled", cart: currentCart });
    expect(clearCart).not.toHaveBeenCalled();
    expect(addCartItem).not.toHaveBeenCalled();
  });

  it("clears the previous kitchen before adding after confirmation", async () => {
    const currentCart = cart("kitchen-a", 1);
    const switchedCart = cart("kitchen-b", 1);
    getCart.mockResolvedValue(currentCart);
    clearCart.mockResolvedValue(cart(null, 0));
    addCartItem.mockResolvedValue(switchedCart);

    const result = await addItemToSingleKitchenCart({
      kitchenId: "kitchen-b",
      dishCode: "dish-b",
      confirmKitchenSwitch: () => true,
    });

    expect(result).toEqual({ status: "added", cart: switchedCart });
    expect(clearCart).toHaveBeenCalledTimes(1);
    expect(addCartItem).toHaveBeenCalledWith({
      kitchenId: "kitchen-b",
      dishCode: "dish-b",
      quantity: 1,
    });
  });

  it("adds to the existing kitchen without asking to switch", async () => {
    const currentCart = cart("kitchen-a", 1);
    const updatedCart = cart("kitchen-a", 2);
    getCart.mockResolvedValue(currentCart);
    addCartItem.mockResolvedValue(updatedCart);
    const confirmKitchenSwitch = jest.fn(() => true);

    const result = await addItemToSingleKitchenCart({
      kitchenId: "kitchen-a",
      dishCode: "dish-a",
      confirmKitchenSwitch,
    });

    expect(result).toEqual({ status: "added", cart: updatedCart });
    expect(confirmKitchenSwitch).not.toHaveBeenCalled();
    expect(clearCart).not.toHaveBeenCalled();
    expect(addCartItem).toHaveBeenCalledWith({
      kitchenId: "kitchen-a",
      dishCode: "dish-a",
      quantity: 1,
    });
  });

  it("restores the previous cart if the confirmed switch fails", async () => {
    const currentCart = {
      ...cart("kitchen-a", 2),
      items: [
        {
          id: "item-a",
          dishId: "dish-id-a",
          dishCode: "dish-a",
          kitchenId: "kitchen-a",
          name: "Dish A",
          unitPrice: 50,
          quantity: 2,
          lineTotal: 100,
          categoryCode: "meals",
          isAvailable: true,
        },
      ],
    };
    const addFailure = new Error("Add failed");
    getCart.mockResolvedValue(currentCart);
    clearCart.mockResolvedValue(cart(null, 0));
    addCartItem
      .mockRejectedValueOnce(addFailure)
      .mockResolvedValueOnce(currentCart);

    await expect(
      addItemToSingleKitchenCart({
        kitchenId: "kitchen-b",
        dishCode: "dish-b",
        confirmKitchenSwitch: () => true,
      }),
    ).rejects.toBe(addFailure);

    expect(clearCart).toHaveBeenCalledTimes(2);
    expect(addCartItem).toHaveBeenNthCalledWith(2, {
      kitchenId: "kitchen-a",
      dishCode: "dish-a",
      quantity: 2,
    });
  });
});
