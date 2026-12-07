import { ApiError, getKitchenDish, listKitchenDishes } from "./lib/api";
import type { Meal } from "./cookData";
import { getKitchenMeals, isCatalogueKitchenId } from "./kitchenMenus";
import { mapKitchenDishToMeal } from "./lib/kitchenDishMapping";

export type KitchenMenuLoadState = "loading" | "ready" | "error";

export type CustomerKitchenMenuCounts = {
  meals: number;
  snacks: number;
};

export type CustomerKitchenSnack = {
  kitchenId: string;
  kitchenName: string;
  meal: Meal;
};

export type CustomerKitchenLookup<T> =
  | { kind: "active"; kitchen: T }
  | { kind: "missing" }
  | { kind: "network-fallback" }
  | { kind: "network-error"; error: unknown };

export async function lookupCustomerKitchen<T extends { id: string }>(
  kitchenId: string,
  hasStaticFallback: boolean,
  loadKitchens: (signal?: AbortSignal) => Promise<T[]>,
  signal?: AbortSignal,
): Promise<CustomerKitchenLookup<T>> {
  try {
    const kitchens = await loadKitchens(signal);
    const kitchen = kitchens.find((item) => item.id === kitchenId);
    return kitchen ? { kind: "active", kitchen } : { kind: "missing" };
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      return { kind: "missing" };
    }
    return hasStaticFallback
      ? { kind: "network-fallback" }
      : { kind: "network-error", error };
  }
}

export async function loadCustomerKitchenMeals(
  kitchenId: string,
  fallbackPhoto: string,
  signal?: AbortSignal,
): Promise<Meal[]> {
  if (isCatalogueKitchenId(kitchenId)) {
    return getKitchenMeals(kitchenId);
  }

  const dishes = await listKitchenDishes(kitchenId, signal);
  return dishes
    .filter((dish) => dish.isAvailable)
    .map((dish) => mapKitchenDishToMeal(dish, fallbackPhoto));
}

export async function countCustomerKitchenMenuItems(
  kitchenIds: readonly string[],
  fallbackPhoto: string,
  signal?: AbortSignal,
): Promise<CustomerKitchenMenuCounts> {
  const summary = await loadCustomerKitchenMenuSummary(
    kitchenIds.map((id) => ({ id, name: id })),
    fallbackPhoto,
    signal,
  );
  return summary.counts;
}

export async function loadCustomerKitchenMenuSummary(
  kitchens: readonly { id: string; name: string }[],
  fallbackPhoto: string,
  signal?: AbortSignal,
): Promise<{ counts: CustomerKitchenMenuCounts; snacks: CustomerKitchenSnack[] }> {
  const menus = await Promise.all(
    kitchens.map(async (kitchen) => {
      const meals = await loadCustomerKitchenMeals(kitchen.id, fallbackPhoto, signal);
      return { kitchen, meals };
    }),
  );

  return menus.reduce<{ counts: CustomerKitchenMenuCounts; snacks: CustomerKitchenSnack[] }>(
    (summary, { kitchen, meals }) => {
      for (const meal of meals) {
        if (meal.category === "snacks") {
          summary.counts.snacks += 1;
          summary.snacks.push({
            kitchenId: kitchen.id,
            kitchenName: kitchen.name,
            meal,
          });
        } else {
          summary.counts.meals += 1;
        }
      }
      return summary;
    },
    { counts: { meals: 0, snacks: 0 }, snacks: [] },
  );
}

export async function loadCustomerKitchenMeal(
  kitchenId: string,
  dishCode: string,
  fallbackPhoto: string,
  signal?: AbortSignal,
): Promise<Meal | null> {
  if (isCatalogueKitchenId(kitchenId)) {
    return getKitchenMeals(kitchenId).find((meal) => meal.id === dishCode) ?? null;
  }

  const dish = await getKitchenDish(kitchenId, dishCode, signal);
  return dish.isAvailable ? mapKitchenDishToMeal(dish, fallbackPhoto) : null;
}

export function customerMealCartPayload(kitchenId: string, meal: Meal) {
  return { kitchenId, dishCode: meal.id };
}

export function KitchenMenuStatus({
  status,
  error,
  empty,
  onRetry,
}: {
  status: KitchenMenuLoadState;
  error: string;
  empty: boolean;
  onRetry: () => void;
}) {
  if (status === "loading") {
    return <p className="ck-empty">Loading menu?</p>;
  }
  if (status === "error") {
    return (
      <div className="ck-empty">
        <p>{error || "Unable to load menu right now."}</p>
        <button type="button" className="ck-back" onClick={onRetry}>Retry</button>
      </div>
    );
  }
  if (empty) {
    return <p className="ck-empty">No menu items available yet.</p>;
  }
  return null;
}

export function MealDietMark({ isVegetarian }: { isVegetarian?: boolean | null }) {
  if (isVegetarian === false) {
    return (
      <span className="ck-nonveg" aria-label="Non-vegetarian">
        <span className="ck-nonveg-dot" aria-hidden="true" />
      </span>
    );
  }
  if (isVegetarian === true || isVegetarian === undefined) {
    return (
      <span className="ck-veg" aria-label="Vegetarian">
        <span className="ck-veg-dot" aria-hidden="true" />
      </span>
    );
  }
  return null;
}
