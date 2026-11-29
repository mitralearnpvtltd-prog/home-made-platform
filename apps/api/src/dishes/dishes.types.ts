export type DishSpiceLevel = 'Mild' | 'Medium' | 'Hot';

export type DishListItem = {
  id: string;
  kitchenId: string;
  code: string;
  name: string;
  price: number;
  description: string | null;
  /** Kitchen-supplied spice; null when the kitchen has not specified one. */
  spiceLevel: DishSpiceLevel | null;
  /** Kitchen-supplied allergen labels; empty when none have been provided. */
  allergens: string[];
  categoryCode: string | null;
  sortOrder: number;
  isAvailable: boolean;
  /** Primary gallery image URL; null when kitchen has not uploaded one. */
  photoUrl: string | null;
  /** Derived from dish tags (Veg/Non-Veg); null when not specified. */
  isVegetarian: boolean | null;
};

export type DishQueryRow = {
  id: string;
  kitchen_id: string;
  code: string;
  name: string;
  price: number | string;
  description: string | null;
  spice_level: string | null;
  sort_order: number;
  is_available: boolean;
  allergens: { label: string }[] | null;
  category: { code: string } | { code: string }[] | null;
  images?:
    | { url: string; image_kind: string | null; sort_order: number | null }[]
    | null;
  tags?: { label: string; sort_order: number | null }[] | null;
};
