import { getCookOfferLabel, getDistinctCookBlurb } from "./cookData";

describe("getDistinctCookBlurb", () => {
  it("omits a blurb that repeats the tagline", () => {
    expect(
      getDistinctCookBlurb({
        tagline: " Everyday South Indian comfort food ",
        blurb: "everyday south indian comfort food",
      }),
    ).toBeNull();
  });

  it("keeps a distinct kitchen description", () => {
    expect(
      getDistinctCookBlurb({
        tagline: "Fresh homemade food",
        blurb: "Enjoy delicious homemade meals prepared fresh.",
      }),
    ).toBe("Enjoy delicious homemade meals prepared fresh.");
  });

  it("omits an empty blurb", () => {
    expect(getDistinctCookBlurb({ tagline: null, blurb: "  " })).toBeNull();
  });
});

describe("getCookOfferLabel", () => {
  it("shows the meals and homemade snacks label when the API label is missing", () => {
    expect(getCookOfferLabel({ offer: "meals-snacks", offerLabel: "" })).toBe(
      "Meals & homemade snacks",
    );
  });

  it("shows the snacks-only fallback for a snacks-only kitchen", () => {
    expect(getCookOfferLabel({ offer: "snacks", offerLabel: "" })).toBe(
      "Snacks only",
    );
  });

  it("preserves an existing kitchen-specific offer label", () => {
    expect(
      getCookOfferLabel({
        offer: "meals-snacks",
        offerLabel: "Meals & crispy homemade snacks",
      }),
    ).toBe("Meals & crispy homemade snacks");
  });
});
