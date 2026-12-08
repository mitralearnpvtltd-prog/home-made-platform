import { groceryImages } from "./assets/grocery";
import type { Meal } from "./cookData";

/**
 * Fixed grocery kitchen id (matches apps/api seed migration).
 * Used so grocery lines reuse the existing guest/server Meal Bag cart.
 */
export const GROCERY_KITCHEN_ID = "b0eebc99-9c0b-4ef8-bb6d-6bb9bd380b99";

/**
 * Suggested pack sizes and prices (INR) for Mitra approval before launch.
 * Edit these values after approval — do not treat them as final until confirmed.
 */
export const GROCERY_PRICE_APPROVED = false;

export type GroceryProductConfig = {
  id: string;
  name: string;
  description: string;
  pack: string;
  /** Suggested selling price in INR — pending approval when GROCERY_PRICE_APPROVED is false. */
  priceInr: number;
  photo: string;
  available: boolean;
  isVegetarian: true;
};

export const GROCERY_PRODUCT_CONFIG: readonly GroceryProductConfig[] = [
  {
    id: "rice",
    name: "Rice",
    description: "Clean, everyday cooking rice for home meals.",
    pack: "1 kg",
    priceInr: 70,
    photo: groceryImages.rice,
    available: true,
    isVegetarian: true,
  },
  {
    id: "atta",
    name: "Atta",
    description: "Whole wheat atta for soft rotis and chapati.",
    pack: "1 kg",
    priceInr: 55,
    photo: groceryImages.atta,
    available: true,
    isVegetarian: true,
  },
  {
    id: "oil",
    name: "Oil",
    description: "Refined cooking oil for everyday kitchen use.",
    pack: "1 L",
    priceInr: 160,
    photo: groceryImages.oil,
    available: true,
    isVegetarian: true,
  },
  {
    id: "masoor-dal",
    name: "Masoor Dal",
    description: "Split masoor dal, ready for dals and curries.",
    pack: "500 g",
    priceInr: 75,
    photo: groceryImages.masoorDal,
    available: true,
    isVegetarian: true,
  },
  {
    id: "moong-dal",
    name: "Moong Dal",
    description: "Yellow moong dal for light, everyday meals.",
    pack: "500 g",
    priceInr: 85,
    photo: groceryImages.moongDal,
    available: true,
    isVegetarian: true,
  },
  {
    id: "toor-dal",
    name: "Toor Dal",
    description: "Toor dal for classic South Indian sambar and dal.",
    pack: "500 g",
    priceInr: 90,
    photo: groceryImages.toorDal,
    available: true,
    isVegetarian: true,
  },
  {
    id: "ragi-flour",
    name: "Ragi Flour",
    description: "Fine ragi flour for porridge, dosas and bhakri.",
    pack: "500 g",
    priceInr: 60,
    photo: groceryImages.ragiFlour,
    available: true,
    isVegetarian: true,
  },
  {
    id: "chilli-powder",
    name: "Chilli Powder",
    description: "Ground red chilli powder for everyday seasoning.",
    pack: "100 g",
    priceInr: 45,
    photo: groceryImages.chilliPowder,
    available: true,
    isVegetarian: true,
  },
  {
    id: "salt",
    name: "Salt",
    description: "Iodised cooking salt for daily kitchen use.",
    pack: "1 kg",
    priceInr: 25,
    photo: groceryImages.salt,
    available: true,
    isVegetarian: true,
  },
] as const;

export function groceryConfigToMeal(product: GroceryProductConfig): Meal {
  return {
    id: product.id,
    name: product.name,
    description: product.description,
    price: product.priceInr,
    rating: 0,
    reviews: 0,
    category: "grocery",
    photo: product.photo,
    pack: product.pack,
    isVegetarian: product.isVegetarian,
  };
}

export function getGroceryProducts(includeUnavailable = false): Meal[] {
  return GROCERY_PRODUCT_CONFIG.filter((product) => includeUnavailable || product.available).map(
    groceryConfigToMeal,
  );
}

export function getGroceryProduct(productId: string): Meal | null {
  const product = GROCERY_PRODUCT_CONFIG.find((item) => item.id === productId);
  if (!product || !product.available) return null;
  return groceryConfigToMeal(product);
}

export function isGroceryKitchenId(kitchenId: string): boolean {
  return kitchenId === GROCERY_KITCHEN_ID;
}

export function groceryDetailPath(productId: string): string {
  return `/grocery/${encodeURIComponent(productId)}`;
}

export function parseGroceryPath(path: string): { productId: string } | null {
  const match = path.match(/^\/grocery\/([^/]+)\/?$/);
  if (!match) return null;
  return { productId: decodeURIComponent(match[1]) };
}
