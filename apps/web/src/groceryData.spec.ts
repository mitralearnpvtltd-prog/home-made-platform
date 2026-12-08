import {
  getGroceryProduct,
  getGroceryProducts,
  GROCERY_KITCHEN_ID,
  GROCERY_PRODUCT_CONFIG,
  isGroceryKitchenId,
  parseGroceryPath,
} from "./groceryData";

describe("grocery catalogue", () => {
  it("uses the seeded grocery kitchen UUID for cart/checkout sync", () => {
    expect(GROCERY_KITCHEN_ID).toBe("b0eebc99-9c0b-4ef8-bb6d-6bb9bd380b99");
    expect(isGroceryKitchenId(GROCERY_KITCHEN_ID)).toBe(true);
  });

  it("exposes the nine configured grocery products", () => {
    expect(GROCERY_PRODUCT_CONFIG).toHaveLength(9);
    expect(getGroceryProducts().map((item) => item.name)).toEqual([
      "Rice",
      "Atta",
      "Oil",
      "Masoor Dal",
      "Moong Dal",
      "Toor Dal",
      "Ragi Flour",
      "Chilli Powder",
      "Salt",
    ]);
  });

  it("resolves grocery detail routes and product lookup", () => {
    expect(parseGroceryPath("/grocery/masoor-dal")).toEqual({ productId: "masoor-dal" });
    expect(getGroceryProduct("oil")?.pack).toBe("1 L");
    expect(getGroceryProduct("missing")).toBeNull();
  });
});
