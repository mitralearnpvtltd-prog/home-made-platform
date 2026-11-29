export type KitchenListItem = {
  id: string;
  cookId: string;
  name: string;
  tagline: string | null;
  blurb: string | null;
  offerLabel: string | null;
  offerType: string | null;
  fromPrice: number | null;
  photoUrl: string | null;
  hasMenu: boolean;
  isVerified: boolean;
  isVegetarian: boolean | null;
  rating: number | null;
  adminRating: number | null;
  reviewCount: number;
  foodCategories: string[];
  availabilityStart: string | null;
  availabilityEnd: string | null;
};

export type KitchenQueryRow = {
  id: string;
  name: string;
  tagline?: string | null;
  food_categories?: string[] | null;
  availability_start?: string | null;
  availability_end?: string | null;
  is_active?: boolean | null;
  cook:
    | {
        id: string;
        blurb: string | null;
        offer_label: string | null;
        offer_type: string | null;
        from_price: number | string | null;
        photo_url: string | null;
        has_menu: boolean | null;
        is_verified: boolean | null;
        is_vegetarian: boolean | null;
        rating: number | string | null;
        admin_rating?: number | string | null;
        review_count: number | string | null;
      }
    | {
        id: string;
        blurb: string | null;
        offer_label: string | null;
        offer_type: string | null;
        from_price: number | string | null;
        photo_url: string | null;
        has_menu: boolean | null;
        is_verified: boolean | null;
        is_vegetarian: boolean | null;
        rating: number | string | null;
        admin_rating?: number | string | null;
        review_count: number | string | null;
      }[];
};
