import {
  formatKitchenCategories,
  kitchenAdminRatingLabel,
  kitchenRatingDesk,
  kitchenRatingMobile,
  toMenuKitchen,
} from "./menuKitchen";
import type { KitchenListItem } from "./lib/api";

describe("formatKitchenCategories", () => {
  it("joins kitchen categories with a correctly encoded bullet separator", () => {
    expect(formatKitchenCategories(["Meals", "Breakfast", "Lunch", "Snacks"])).toBe(
      "Meals • Breakfast • Lunch • Snacks",
    );
  });

  describe("customer admin rating display", () => {
    const kitchen: KitchenListItem = {
      id: "home-chef-1",
      cookId: "cook-1",
      name: "Asha's Kitchen",
      tagline: null,
      blurb: null,
      offerLabel: null,
      offerType: "meals-snacks",
      fromPrice: null,
      photoUrl: null,
      hasMenu: true,
      isVerified: false,
      isVegetarian: null,
      rating: null,
      adminRating: 4.7,
      reviewCount: 0,
      foodCategories: [],
      availabilityStart: null,
      availabilityEnd: null,
    };

    it("labels an admin rating separately and does not present it as a customer review", () => {
      const mapped = toMenuKitchen(kitchen);
      expect(kitchenAdminRatingLabel(mapped)).toBe("Admin rating: 4.7 / 5");
      expect(kitchenRatingDesk(mapped)).toBe("No reviews yet");
      expect(mapped.reviewCount).toBe(0);
    });

    it("omits the admin rating label when no admin rating is set", () => {
      const mapped = toMenuKitchen({ ...kitchen, adminRating: null });
      expect(kitchenAdminRatingLabel(mapped)).toBeNull();
    });
  });

  it("returns an empty string when no categories are provided", () => {
    expect(formatKitchenCategories([])).toBe("");
  });

  it("shows 120 reviews without parentheses or a plus sign on mobile", () => {
    const mapped = toMenuKitchen({
      id: "home-chef-1",
      cookId: "cook-1",
      name: "Asha's Kitchen",
      tagline: null,
      blurb: null,
      offerLabel: null,
      offerType: "meals-snacks",
      fromPrice: null,
      photoUrl: null,
      hasMenu: true,
      isVerified: false,
      isVegetarian: null,
      rating: 4.8,
      adminRating: null,
      reviewCount: 126,
      foodCategories: [],
      availabilityStart: null,
      availabilityEnd: null,
    });

    expect(kitchenRatingMobile(mapped)).toBe("4.8 120");
  });
});
