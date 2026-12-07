import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  ApiError,
  getKitchenDish,
  listKitchenDishes,
  type KitchenDish,
} from "./lib/api";
import { getKitchenMeals, KITCHEN_IDS } from "./kitchenMenus";
import {
  countCustomerKitchenMenuItems,
  customerMealCartPayload,
  KitchenMenuStatus,
  loadCustomerKitchenMeal,
  loadCustomerKitchenMeals,
  loadCustomerKitchenMenuSummary,
  lookupCustomerKitchen,
  MealDietMark,
} from "./customerKitchenMenu";
import type { Meal } from "./cookData";

jest.mock("./lib/api", () => ({
  ApiError: class ApiError extends Error {
    readonly status: number;

    constructor(message: string, status: number) {
      super(message);
      this.status = status;
    }
  },
  getKitchenDish: jest.fn(),
  listKitchenDishes: jest.fn(),
}));

const listDishesMock = jest.mocked(listKitchenDishes);
const getDishMock = jest.mocked(getKitchenDish);

function dish(overrides: Partial<KitchenDish> = {}): KitchenDish {
  return {
    id: "dish-id-1",
    kitchenId: "new-kitchen-id",
    code: "paneer-bowl",
    name: "Paneer bowl",
    price: 125,
    description: "Fresh paneer with rice",
    spiceLevel: "Mild",
    allergens: [],
    categoryCode: "meals",
    sortOrder: 0,
    isAvailable: true,
    photoUrl: "https://cdn.example/paneer-bowl.jpg",
    isVegetarian: true,
    ...overrides,
  };
}

describe("customer Home Chef dynamic menu", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("loads real dishes for non-catalogue kitchens and maps customer-visible details", async () => {
    listDishesMock.mockResolvedValue([
      dish(),
      dish({
        id: "dish-id-2",
        code: "chicken-curry",
        name: "Chicken curry",
        price: 210,
        description: "Slow-cooked chicken",
        categoryCode: "snacks",
        photoUrl: null,
        isVegetarian: false,
        sortOrder: 1,
      }),
      dish({
        id: "dish-id-3",
        code: "hidden-dish",
        name: "Unavailable dish",
        isAvailable: false,
      }),
    ]);

    const meals = await loadCustomerKitchenMeals("new-kitchen-id", "kitchen.jpg");

    expect(listDishesMock).toHaveBeenCalledWith("new-kitchen-id", undefined);
    expect(meals).toHaveLength(2);
    expect(meals[0]).toMatchObject({
      id: "paneer-bowl",
      name: "Paneer bowl",
      description: "Fresh paneer with rice",
      price: 125,
      category: "meals",
      photo: "https://cdn.example/paneer-bowl.jpg",
      isVegetarian: true,
      rating: 0,
      reviews: 0,
    });
    expect(meals[1]).toMatchObject({
      id: "chicken-curry",
      name: "Chicken curry",
      description: "Slow-cooked chicken",
      price: 210,
      category: "snacks",
      photo: "kitchen.jpg",
      isVegetarian: false,
      rating: 0,
      reviews: 0,
    });
    expect(meals.some((meal) => meal.id === "hidden-dish")).toBe(false);
  });

  it("counts available meals and snacks across every kitchen menu", async () => {
    listDishesMock.mockImplementation(async (kitchenId) => [
      dish({
        id: `${kitchenId}-meal`,
        kitchenId,
        categoryCode: "meals",
      }),
      dish({
        id: `${kitchenId}-breakfast`,
        kitchenId,
        categoryCode: "breakfast",
      }),
      dish({
        id: `${kitchenId}-snack`,
        kitchenId,
        categoryCode: "snacks",
      }),
      dish({
        id: `${kitchenId}-unavailable`,
        kitchenId,
        categoryCode: "snacks",
        isAvailable: false,
      }),
    ]);

    await expect(
      countCustomerKitchenMenuItems(["kitchen-one", "kitchen-two"], "kitchen.jpg"),
    ).resolves.toEqual({ meals: 4, snacks: 2 });
  });

  it("lists available snacks from every kitchen for the cooks snacks filter", async () => {
    listDishesMock.mockImplementation(async (kitchenId) => [
      dish({
        id: `${kitchenId}-meal`,
        kitchenId,
        categoryCode: "meals",
      }),
      dish({
        id: `${kitchenId}-snack`,
        kitchenId,
        code: `${kitchenId}-snack`,
        name: `${kitchenId} mixture`,
        categoryCode: "snacks",
      }),
      dish({
        id: `${kitchenId}-hidden-snack`,
        kitchenId,
        categoryCode: "snacks",
        isAvailable: false,
      }),
    ]);

    const summary = await loadCustomerKitchenMenuSummary(
      [
        { id: "kitchen-one", name: "One's Kitchen" },
        { id: "kitchen-two", name: "Two's Kitchen" },
      ],
      "kitchen.jpg",
    );

    expect(summary.counts).toEqual({ meals: 2, snacks: 2 });
    expect(summary.snacks).toEqual([
      {
        kitchenId: "kitchen-one",
        kitchenName: "One's Kitchen",
        meal: expect.objectContaining({
          id: "kitchen-one-snack",
          name: "kitchen-one mixture",
          category: "snacks",
        }),
      },
      {
        kitchenId: "kitchen-two",
        kitchenName: "Two's Kitchen",
        meal: expect.objectContaining({
          id: "kitchen-two-snack",
          name: "kitchen-two mixture",
          category: "snacks",
        }),
      },
    ]);
  });

  it("keeps all four catalogue menus static and does not request dynamic dishes", async () => {
    const meals = await loadCustomerKitchenMeals(KITCHEN_IDS.swathi, "unused.jpg");

    expect(meals).toEqual(getKitchenMeals(KITCHEN_IDS.swathi));
    expect(meals.length).toBeGreaterThan(0);
    expect(listDishesMock).not.toHaveBeenCalled();
    expect(getKitchenMeals(KITCHEN_IDS.kavita)).not.toHaveLength(0);
    expect(getKitchenMeals(KITCHEN_IDS.monica)).not.toHaveLength(0);
    expect(getKitchenMeals(KITCHEN_IDS.inchara)).not.toHaveLength(0);
  });

  it("keeps an active catalogue kitchen on its static menu", async () => {
    const catalogueKitchen = {
      id: KITCHEN_IDS.swathi,
      hasMenu: true,
    };
    const lookup = await lookupCustomerKitchen(
      KITCHEN_IDS.swathi,
      true,
      async () => [catalogueKitchen],
    );

    expect(lookup).toEqual({ kind: "active", kitchen: catalogueKitchen });
    expect(await loadCustomerKitchenMeals(KITCHEN_IDS.swathi, "unused.jpg")).toEqual(
      getKitchenMeals(KITCHEN_IDS.swathi),
    );
    expect(listDishesMock).not.toHaveBeenCalled();
  });

  it("blocks an archived catalogue kitchen instead of using its static fallback", async () => {
    const lookup = await lookupCustomerKitchen(
      KITCHEN_IDS.swathi,
      true,
      async () => [],
    );

    expect(lookup).toEqual({ kind: "missing" });
    expect(listDishesMock).not.toHaveBeenCalled();
  });

  it("treats a confirmed API 404 as missing, not as a catalogue network fallback", async () => {
    const lookup = await lookupCustomerKitchen(
      KITCHEN_IDS.swathi,
      true,
      async () => {
        throw new ApiError("Kitchen not found", 404);
      },
    );

    expect(lookup).toEqual({ kind: "missing" });
  });

  it("preserves static catalogue fallback on transient network errors", async () => {
    const lookup = await lookupCustomerKitchen(
      KITCHEN_IDS.swathi,
      true,
      async () => {
        throw new Error("Network unavailable");
      },
    );

    expect(lookup).toEqual({ kind: "network-fallback" });
  });

  it("allows an active non-catalogue kitchen to load its dynamic menu", async () => {
    const dynamicKitchen = { id: "new-kitchen-id", hasMenu: true };
    const lookup = await lookupCustomerKitchen(
      dynamicKitchen.id,
      false,
      async () => [dynamicKitchen],
    );
    listDishesMock.mockResolvedValue([dish()]);

    expect(lookup).toEqual({ kind: "active", kitchen: dynamicKitchen });
    await expect(
      loadCustomerKitchenMeals(dynamicKitchen.id, "kitchen.jpg"),
    ).resolves.toMatchObject([{ id: "paneer-bowl", price: 125 }]);
  });

  it("surfaces API errors so the menu can show its retry state", async () => {
    const failure = new Error("Kitchen menu unavailable");
    listDishesMock.mockRejectedValue(failure);

    await expect(loadCustomerKitchenMeals("new-kitchen-id", "kitchen.jpg")).rejects.toBe(failure);
  });

  it("does not load an archived kitchen menu when the public dishes API denies access", async () => {
    const archivedKitchenError = Object.assign(new Error("Kitchen not found"), {
      status: 404,
    });
    listDishesMock.mockRejectedValue(archivedKitchenError);

    await expect(
      loadCustomerKitchenMeals("archived-kitchen-id", "kitchen.jpg"),
    ).rejects.toBe(archivedKitchenError);
  });

  it("returns an empty menu without manufacturing placeholder meals", async () => {
    listDishesMock.mockResolvedValue([]);

    await expect(
      loadCustomerKitchenMeals("new-kitchen-id", "kitchen.jpg"),
    ).resolves.toEqual([]);
  });

  it("loads a dynamic meal detail by kitchen and dish code and preserves real details", async () => {
    const dynamicDish = dish();
    getDishMock.mockResolvedValue(dynamicDish);

    const meal = await loadCustomerKitchenMeal(
      "new-kitchen-id",
      "paneer-bowl",
      "kitchen.jpg",
    );

    expect(getDishMock).toHaveBeenCalledWith("new-kitchen-id", "paneer-bowl", undefined);
    expect(meal).toMatchObject({
      id: "paneer-bowl",
      name: "Paneer bowl",
      description: "Fresh paneer with rice",
      price: 125,
      category: "meals",
      photo: "https://cdn.example/paneer-bowl.jpg",
      isVegetarian: true,
      rating: 0,
      reviews: 0,
    });
  });

  it("does not return unavailable dynamic meal details", async () => {
    getDishMock.mockResolvedValue(dish({ isAvailable: false }));

    await expect(
      loadCustomerKitchenMeal("new-kitchen-id", "paneer-bowl", "kitchen.jpg"),
    ).resolves.toBeNull();
  });

  it("does not return dynamic meal details when the API denies access", async () => {
    const archivedKitchenError = Object.assign(new Error("Kitchen not found"), {
      status: 404,
    });
    getDishMock.mockRejectedValue(archivedKitchenError);

    await expect(
      loadCustomerKitchenMeal("archived-kitchen-id", "dish-code", "kitchen.jpg"),
    ).rejects.toBe(archivedKitchenError);
  });

  it("keeps catalogue meal details local and does not make an API request", async () => {
    const catalogueMeal = getKitchenMeals(KITCHEN_IDS.swathi)[0];

    await expect(
      loadCustomerKitchenMeal(KITCHEN_IDS.swathi, catalogueMeal.id, "unused.jpg"),
    ).resolves.toEqual(catalogueMeal);
    expect(getDishMock).not.toHaveBeenCalled();
  });

  it("maps dynamic cart adds to the selected kitchen and server dish code", () => {
    const meal: Meal = {
      id: "admin-generated-code",
      name: "Admin-created meal",
      description: "Actual description",
      price: 175,
      rating: 0,
      reviews: 0,
      category: "breakfast",
      photo: "https://cdn.example/meal.jpg",
      isVegetarian: false,
    };

    expect(customerMealCartPayload("new-kitchen-id", meal)).toEqual({
      kitchenId: "new-kitchen-id",
      dishCode: "admin-generated-code",
    });
  });
});

describe("customer menu presentation states and dietary labels", () => {
  it("renders loading and empty-menu states", () => {
    expect(
      renderToStaticMarkup(
        createElement(KitchenMenuStatus, {
          status: "loading",
          error: "",
          empty: false,
          onRetry: jest.fn(),
        }),
      ),
    ).toContain("Loading menu?");

    expect(
      renderToStaticMarkup(
        createElement(KitchenMenuStatus, {
          status: "ready",
          error: "",
          empty: true,
          onRetry: jest.fn(),
        }),
      ),
    ).toContain("No menu items available yet.");
  });

  it("renders API error and wires Retry to reload", () => {
    const onRetry = jest.fn();
    const statusView = KitchenMenuStatus({
      status: "error",
      error: "Please try again",
      empty: false,
      onRetry,
    }) as ReactElement<{ children: ReactElement[] }>;

    expect(renderToStaticMarkup(statusView)).toContain("Please try again");
    const retryButton = statusView.props.children[1] as ReactElement<{
      onClick: () => void;
      children: string;
    }>;
    expect(retryButton.props.children).toBe("Retry");
    retryButton.props.onClick();
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("renders correct Veg and Non-Veg labels without inventing unspecified tags", () => {
    expect(
      renderToStaticMarkup(createElement(MealDietMark, { isVegetarian: true })),
    ).toContain('aria-label="Vegetarian"');
    expect(
      renderToStaticMarkup(createElement(MealDietMark, { isVegetarian: false })),
    ).toContain('aria-label="Non-vegetarian"');
    expect(
      renderToStaticMarkup(createElement(MealDietMark, { isVegetarian: null })),
    ).toBe("");
  });
});
