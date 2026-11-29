import {
  listAdminFoodItems,
  type AdminFoodCategoryCode,
  type AdminFoodItemListItem,
} from "../lib/api";
import { INCHARA_FOOD_IMAGE_URLS } from "../incharaFoodImages";
import { KAVITA_FOOD_IMAGE_URLS } from "../kavitaFoodImages";
import { MONICA_FOOD_IMAGE_URLS } from "../monicaFoodImages";
import { SWATHI_FOOD_IMAGE_URLS } from "../swathiFoodImages";
import { KITCHEN_IDS } from "../kitchenMenus";

export type KitchenMenuCategory = "all" | AdminFoodCategoryCode;
export type KitchenMealCategoryOption = {
  value: AdminFoodCategoryCode;
  label: string;
};

export const KITCHEN_MENU_CATEGORIES: Array<{
  code: KitchenMenuCategory;
  label: string;
}> = [
  { code: "all", label: "All" },
  { code: "meals", label: "Meals" },
  { code: "breakfast", label: "Breakfast" },
  { code: "snacks", label: "Snacks" },
];

const KITCHEN_CATEGORY_TO_MEAL_CATEGORY: Record<
  string,
  AdminFoodCategoryCode | null
> = {
  Meals: "meals",
  Snacks: "snacks",
  Breakfast: "breakfast",
  Lunch: "meals",
  Dinner: "meals",
  Beverages: null,
};

const MEAL_CATEGORY_LABELS: Record<AdminFoodCategoryCode, string> = {
  meals: "Meals",
  breakfast: "Breakfast",
  snacks: "Snacks",
};

export function getKitchenMealCategoryOptions(
  kitchenCategories: readonly string[],
): KitchenMealCategoryOption[] {
  const enabled = new Set(
    kitchenCategories
      .map((category) => KITCHEN_CATEGORY_TO_MEAL_CATEGORY[category])
      .filter((category): category is AdminFoodCategoryCode => category !== null),
  );
  return (["meals", "breakfast", "snacks"] as const)
    .filter((category) => enabled.has(category))
    .map((value) => ({ value, label: MEAL_CATEGORY_LABELS[value] }));
}

const CATALOGUE_IMAGE_URLS_BY_KITCHEN: Record<
  string,
  Readonly<Record<string, string>>
> = {
  [KITCHEN_IDS.inchara]: INCHARA_FOOD_IMAGE_URLS,
  [KITCHEN_IDS.kavita]: KAVITA_FOOD_IMAGE_URLS,
  [KITCHEN_IDS.monica]: MONICA_FOOD_IMAGE_URLS,
  [KITCHEN_IDS.swathi]: SWATHI_FOOD_IMAGE_URLS,
};

export async function listAllAdminKitchenMenuItems(
  kitchenId: string,
  signal: AbortSignal,
): Promise<AdminFoodItemListItem[]> {
  const pageSize = 100;
  const firstPage = await listAdminFoodItems(
    { kitchenId, page: 1, pageSize, sort: "name", order: "asc" },
    signal,
  );
  const remainingPages = await Promise.all(
    Array.from({ length: Math.max(0, firstPage.totalPages - 1) }, (_, index) =>
      listAdminFoodItems(
        { kitchenId, page: index + 2, pageSize, sort: "name", order: "asc" },
        signal,
      ),
    ),
  );

  return [firstPage, ...remainingPages].flatMap((page) => page.items);
}

export function resolveAdminKitchenMealImage(
  item: AdminFoodItemListItem,
): string | null {
  const storedUrl = item.imageUrl?.trim();
  if (storedUrl) return storedUrl;

  const catalogueUrl = CATALOGUE_IMAGE_URLS_BY_KITCHEN[item.kitchenId]?.[
    item.code ?? ""
  ]?.trim();
  return catalogueUrl || null;
}

export function countKitchenMenuItems(
  items: AdminFoodItemListItem[],
): Record<KitchenMenuCategory, number> {
  return {
    all: items.length,
    meals: items.filter((item) => item.category?.code === "meals").length,
    breakfast: items.filter((item) => item.category?.code === "breakfast").length,
    snacks: items.filter((item) => item.category?.code === "snacks").length,
  };
}

export function filterKitchenMenuItems(
  items: AdminFoodItemListItem[],
  category: KitchenMenuCategory,
): AdminFoodItemListItem[] {
  return category === "all"
    ? items
    : items.filter((item) => item.category?.code === category);
}
