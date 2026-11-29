import { cartToBagLines } from "./cartMapping";
import type { Cart } from "./api";

describe("cartToBagLines", () => {
  it("maps dynamic cart items with imageUrl and category fallback", () => {
    const cart: Cart = {
      id: "cart-1",
      kitchenId: "k-1",
      status: "active",
      itemCount: 1,
      subtotal: 120,
      items: [
        {
          id: "ci-1",
          dishId: "d-1",
          dishCode: "paneer-bowl",
          kitchenId: "k-1",
          name: "Paneer bowl",
          unitPrice: 120,
          quantity: 2,
          lineTotal: 240,
          categoryCode: "meals",
          isAvailable: true,
          imageUrl: "https://cdn.example/paneer.jpg",
        },
      ],
    };

    const lines = cartToBagLines(cart, "k-1");
    expect(lines).toHaveLength(1);
    expect(lines[0].qty).toBe(2);
    expect(lines[0].meal).toMatchObject({
      id: "paneer-bowl",
      name: "Paneer bowl",
      price: 120,
      category: "meals",
      photo: "https://cdn.example/paneer.jpg",
      isVegetarian: null,
    });
  });

  it("filters unavailable or other-kitchen items", () => {
    const cart: Cart = {
      id: "cart-1",
      kitchenId: "k-1",
      status: "active",
      itemCount: 1,
      subtotal: 100,
      items: [
        {
          id: "ci-1",
          dishId: "d-1",
          dishCode: "a",
          kitchenId: "k-2",
          name: "Other kitchen",
          unitPrice: 100,
          quantity: 1,
          lineTotal: 100,
          categoryCode: "meals",
          isAvailable: true,
        },
        {
          id: "ci-2",
          dishId: "d-2",
          dishCode: "b",
          kitchenId: "k-1",
          name: "Unavailable",
          unitPrice: 100,
          quantity: 1,
          lineTotal: 100,
          categoryCode: "meals",
          isAvailable: false,
        },
      ],
    };
    expect(cartToBagLines(cart, "k-1")).toEqual([]);
  });
});
