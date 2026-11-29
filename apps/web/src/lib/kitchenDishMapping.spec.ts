import { mapKitchenDishToMeal } from "./kitchenDishMapping";

describe("mapKitchenDishToMeal", () => {
  it("maps dynamic dish photo, veg tag, and category", () => {
    const meal = mapKitchenDishToMeal(
      {
        id: "d1",
        kitchenId: "k1",
        code: "paneer-bowl",
        name: "Paneer bowl",
        price: 120,
        description: "Fresh paneer",
        spiceLevel: "Mild",
        allergens: [],
        categoryCode: "meals",
        sortOrder: 0,
        isAvailable: true,
        photoUrl: "https://cdn.example/paneer.jpg",
        isVegetarian: true,
      },
      "fallback.jpg",
    );

    expect(meal).toMatchObject({
      id: "paneer-bowl",
      name: "Paneer bowl",
      description: "Fresh paneer",
      price: 120,
      category: "meals",
      photo: "https://cdn.example/paneer.jpg",
      isVegetarian: true,
      rating: 0,
      reviews: 0,
    });
  });

  it("falls back for missing photo/category and preserves non-veg", () => {
    const meal = mapKitchenDishToMeal(
      {
        id: "d2",
        kitchenId: "k1",
        code: "chicken-curry",
        name: "Chicken curry",
        price: 180,
        description: null,
        spiceLevel: null,
        allergens: [],
        categoryCode: "unknown",
        sortOrder: 0,
        isAvailable: true,
        photoUrl: null,
        isVegetarian: false,
      },
      "fallback.jpg",
    );

    expect(meal.photo).toBe("fallback.jpg");
    expect(meal.category).toBe("meals");
    expect(meal.isVegetarian).toBe(false);
    expect(meal.description).toBe("");
  });
});
