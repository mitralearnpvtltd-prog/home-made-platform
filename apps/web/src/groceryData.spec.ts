import {
  getGroceryProduct,
  getGroceryProducts,
  GROCERY_PRODUCT_CONFIG,
  parseGroceryPath,
} from "./groceryData";

describe("grocery catalogue", () => {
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
