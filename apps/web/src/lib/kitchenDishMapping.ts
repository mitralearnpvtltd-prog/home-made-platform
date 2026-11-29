import type { Meal, MealCategory } from "../cookData";
import type { KitchenDish } from "./api";

export function mapKitchenDishToMeal(dish: KitchenDish, fallbackPhoto: string): Meal {
  const category: MealCategory =
    dish.categoryCode === "breakfast" || dish.categoryCode === "snacks" || dish.categoryCode === "meals"
      ? dish.categoryCode
      : "meals";
  return {
    id: dish.code,
    name: dish.name,
    description: dish.description ?? "",
    price: dish.price,
    rating: 0,
    reviews: 0,
    category,
    photo: dish.photoUrl?.trim() || fallbackPhoto,
    isVegetarian: dish.isVegetarian ?? null,
  };
}
