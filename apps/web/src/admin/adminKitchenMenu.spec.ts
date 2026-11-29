import type { AdminFoodItemListItem } from "../lib/api";
import { listAdminFoodItems } from "../lib/api";
import { KITCHEN_IDS } from "../kitchenMenus";
import {
  countKitchenMenuItems,
  filterKitchenMenuItems,
  getKitchenMealCategoryOptions,
  listAllAdminKitchenMenuItems,
  resolveAdminKitchenMealImage,
} from "./adminKitchenMenu";

jest.mock("../lib/api", () => ({
  listAdminFoodItems: jest.fn(),
}));

const mockedListAdminFoodItems = jest.mocked(listAdminFoodItems);

function meal(
  id: string,
  categoryCode: "meals" | "breakfast" | "snacks",
): AdminFoodItemListItem {
  return {
    id,
    code: id,
    name: `Meal ${id}`,
    description: null,
    price: 100,
    spiceLevel: null,
    isAvailable: true,
    sortOrder: 0,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    category: {
      id: `category-${categoryCode}`,
      code: categoryCode,
      name: categoryCode,
      sortOrder: 0,
    },
    kitchenId: "kitchen-1",
    kitchenName: "Kitchen One",
    cookId: "cook-1",
    chefName: "Chef One",
    imageUrl: null,
  };
}

describe("admin kitchen menu details", () => {
  beforeEach(() => {
    mockedListAdminFoodItems.mockReset();
  });

  it("loads every page of actual kitchen menu items", async () => {
    const first = meal("dish-1", "meals");
    const second = meal("dish-2", "snacks");
    mockedListAdminFoodItems
      .mockResolvedValueOnce({
        items: [first],
        total: 2,
        page: 1,
        pageSize: 100,
        totalPages: 2,
      })
      .mockResolvedValueOnce({
        items: [second],
        total: 2,
        page: 2,
        pageSize: 100,
        totalPages: 2,
      });

    const result = await listAllAdminKitchenMenuItems(
      "kitchen-1",
      new AbortController().signal,
    );

    expect(result).toEqual([first, second]);
    expect(mockedListAdminFoodItems).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ kitchenId: "kitchen-1", page: 1 }),
      expect.any(AbortSignal),
    );
    expect(mockedListAdminFoodItems).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ kitchenId: "kitchen-1", page: 2 }),
      expect.any(AbortSignal),
    );
  });

  it("counts and filters meals by the existing menu categories", () => {
    const items = [
      meal("dish-1", "meals"),
      meal("dish-2", "breakfast"),
      meal("dish-3", "snacks"),
      meal("dish-4", "snacks"),
    ];

    expect(countKitchenMenuItems(items)).toEqual({
      all: 4,
      meals: 1,
      breakfast: 1,
      snacks: 2,
    });
    expect(filterKitchenMenuItems(items, "snacks")).toEqual([
      items[2],
      items[3],
    ]);
  });

  it("only offers menu item categories enabled by the selected kitchen categories", () => {
    expect(getKitchenMealCategoryOptions(["Meals"])).toEqual([
      { value: "meals", label: "Meals" },
    ]);
    expect(getKitchenMealCategoryOptions(["Snacks"])).toEqual([
      { value: "snacks", label: "Snacks" },
    ]);
    expect(
      getKitchenMealCategoryOptions(["Meals", "Breakfast", "Snacks"]),
    ).toEqual([
      { value: "meals", label: "Meals" },
      { value: "breakfast", label: "Breakfast" },
      { value: "snacks", label: "Snacks" },
    ]);
    expect(getKitchenMealCategoryOptions(["Beverages"])).toEqual([]);
  });

  it("uses existing catalogue photo URLs only when a stored dish image is absent", () => {
    const catalogueMeal = {
      ...meal("inchara-bisibelebath", "meals"),
      kitchenId: KITCHEN_IDS.inchara,
      imageUrl: null,
    };

    expect(resolveAdminKitchenMealImage(catalogueMeal)).toMatch(
      /\/food-images\/Inchara\/meals\/Bisibelebath\.jpeg$/,
    );
    expect(
      resolveAdminKitchenMealImage({
        ...catalogueMeal,
        imageUrl: "https://images.example.test/dish.jpg",
      }),
    ).toBe("https://images.example.test/dish.jpg");
    expect(
      resolveAdminKitchenMealImage({
        ...catalogueMeal,
        kitchenId: "new-kitchen-id",
        kitchenName: "Inchara’s Kitchen",
      }),
    ).toBeNull();
  });

  it("uses the matching catalogue map for every existing catalogue kitchen", () => {
    const catalogueItems = [
      {
        ...meal("kavita-masala-dosa", "meals"),
        kitchenId: KITCHEN_IDS.kavita,
      },
      {
        ...meal("monica-lemon-rice", "meals"),
        kitchenId: KITCHEN_IDS.monica,
      },
      { ...meal("idli", "breakfast"), kitchenId: KITCHEN_IDS.swathi },
    ];

    for (const item of catalogueItems) {
      expect(resolveAdminKitchenMealImage(item)).toMatch(/^https:\/\//);
    }
  });
});
