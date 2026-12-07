import * as cooks from "./assets/cooks";

export type CookOffer = "meals-snacks" | "snacks";

export type Cook = {
  id: string;
  name: string;
  tagline?: string | null;
  blurb: string;
  offerLabel: string;
  offer: CookOffer;
  /** null when the kitchen has no published starting price */
  fromPrice: number | null;
  pickupLabel: string;
  photo: string;
  hasMenu: boolean;
  foodCategories?: string[];
  availabilityStart?: string | null;
  availabilityEnd?: string | null;
};

export function getDistinctCookBlurb(cook: Pick<Cook, "tagline" | "blurb">): string | null {
  const blurb = cook.blurb.trim();
  if (!blurb || blurb.toLowerCase() === cook.tagline?.trim().toLowerCase()) {
    return null;
  }
  return blurb;
}

export function getCookOfferLabel(cook: Pick<Cook, "offer" | "offerLabel">): string {
  return (
    cook.offerLabel.trim() ||
    (cook.offer === "snacks" ? "Snacks only" : "Meals & homemade snacks")
  );
}

export type MealCategory = "meals" | "breakfast" | "snacks" | "grocery";

export type Meal = {
  id: string;
  name: string;
  description: string;
  price: number;
  rating: number;
  reviews: number;
  category: MealCategory;
  photo: string;
  pack?: string;
  /** null/undefined = unknown (catalogue defaults handled by UI). */
  isVegetarian?: boolean | null;
};

/** Listing data now comes from GET /api/v1/kitchens. Kept only as seed reference. */
export const COOKS: Cook[] = [];

export const LAKSHMI_MEALS: Meal[] = [
  {
    id: "veg-lunch",
    name: "Homestyle veg lunch",
    description: "Rice, sambar, poriyal & curd",
    price: 140,
    rating: 4.6,
    reviews: 4,
    category: "meals",
    photo: cooks.mealVegLunch,
  },
  {
    id: "lemon-rice",
    name: "Lemon rice & potato fry",
    description: "Tangy lemon rice with crispy potatoes",
    price: 100,
    rating: 4.7,
    reviews: 38,
    category: "meals",
    photo: cooks.mealLemonRice,
  },
  {
    id: "idli",
    name: "Soft idli & chutney",
    description: "4 idli, chutney & sambar",
    price: 80,
    rating: 4.6,
    reviews: 52,
    category: "breakfast",
    photo: cooks.mealIdli,
  },
  {
    id: "curd-rice",
    name: "Curd rice & pickle",
    description: "A cooling homestyle favourite",
    price: 90,
    rating: 4.6,
    reviews: 29,
    category: "meals",
    photo: cooks.mealCurdRice,
  },
  {
    id: "chapati",
    name: "Chapati & vegetable curry",
    description: "3 chapati with seasonal curry",
    price: 110,
    rating: 4.7,
    reviews: 31,
    category: "meals",
    photo: cooks.mealChapati,
  },
  {
    id: "pulao",
    name: "Vegetable pulao",
    description: "Mild pulao with vegetables",
    price: 120,
    rating: 4.7,
    reviews: 6,
    category: "meals",
    photo: cooks.mealPulao,
  },
  {
    id: "banana-chips",
    name: "Banana chips",
    description: "Crispy homemade chips",
    price: 60,
    rating: 4.8,
    reviews: 27,
    category: "snacks",
    photo: cooks.mealBananaChips,
    pack: "100g pack",
  },
  {
    id: "murukku",
    name: "Murukku",
    description: "Crunchy homemade murukku",
    price: 70,
    rating: 4.7,
    reviews: 34,
    category: "snacks",
    photo: cooks.mealMurukku,
    pack: "100g pack",
  },
  {
    id: "mixture",
    name: "Spiced mixture",
    description: "Mildly spiced tea-time mix",
    price: 65,
    rating: 4.6,
    reviews: 21,
    category: "snacks",
    photo: cooks.mealMixture,
    pack: "100g pack",
  },
];

export const FROM_CITIES = ["Bangalore", "Hyderabad", "Chennai", "Kochi", "Coimbatore"] as const;
export const TO_CITIES = ["Chennai", "Salem", "Hyderabad", "Kochi", "Coimbatore"] as const;

export const FIXED_PICKUP_POINT = "Bangalore";

export const PICKUP_STOPS = [
  {
    name: FIXED_PICKUP_POINT,
    time: "1:00 PM",
    title: "Bangalore · Food pickup stop",
    detail: "Collect near the main entrance, Bangalore bus stand",
  },
] as const;

/** Mock recent lists removed — From/To recents are persisted from real selections. */
export const JOURNEY_FROM_RECENTS: readonly { title: string; action: string }[] = [];

export const JOURNEY_FROM_BOARDING = [
  { title: "Anand Rao Circle", city: "Bengaluru" },
  { title: "Madiwala", city: "Bengaluru" },
  { title: "K R Puram", city: "Bengaluru" },
  { title: "Majestic (Kempegowda)", city: "Bengaluru" },
] as const;

export const JOURNEY_TO_RECENTS: readonly { title: string; action: string }[] = [];

export const JOURNEY_TO_DROPPING = [
  { title: "Chennai Central", city: "Chennai" },
  { title: "Koyambedu", city: "Chennai" },
  { title: "Tambaram", city: "Chennai" },
  { title: "Guindy", city: "Chennai" },
] as const;

export const JOURNEY_PICKUP_RECENTS = [
  { title: FIXED_PICKUP_POINT, action: "Pick up" },
] as const;

export const JOURNEY_PICKUP_POPULAR = PICKUP_STOPS.map((stop) => ({
  title: stop.name,
  city: stop.detail,
}));

export function normalizeJourneySearch(value: string) {
  return value.toLowerCase().replace(/bengalur[ue]/g, "bangalore");
}

export function journeyPickName(title: string) {
  return title.includes(" - ") ? title.split(" - ")[0] : title;
}

export type JourneyChoice = {
  from: string;
  to: string;
  pickup: string;
  date: Date;
};

/** Local calendar day (no time-of-day) for journey defaults. */
export function todayJourneyDate(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

export function startOfMonthDate(date: Date = new Date()): Date {
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

export function monthKeyOf(date: Date): number {
  return date.getFullYear() * 12 + date.getMonth();
}

/** If a stored/selected date is before today, bump it to today. */
export function clampJourneyDateToToday(date: Date): Date {
  const today = todayJourneyDate();
  if (Number.isNaN(date.getTime()) || date < today) return today;
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

export const INITIAL_JOURNEY: JourneyChoice = {
  from: "",
  to: "",
  pickup: FIXED_PICKUP_POINT,
  date: todayJourneyDate(),
};

export function isBengaluruPlace(name: string) {
  return /^(bengalur[ue]|bangalore)$/i.test(name.trim());
}

const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

export function pickupMeta(name: string) {
  return PICKUP_STOPS.find((stop) => stop.name === name) ?? PICKUP_STOPS[0];
}

export function formatBarDate(date: Date) {
  return `${String(date.getDate()).padStart(2, "0")}-${MONTHS_SHORT[date.getMonth()]}-${date.getFullYear()}`;
}

export function formatLongDate(date: Date) {
  return `${date.getDate()} ${MONTHS_LONG[date.getMonth()]}`;
}

export function formatBannerDate(date: Date) {
  return `${date.getDate()} ${MONTHS_SHORT[date.getMonth()]}`;
}

export function formatRupees(value: number) {
  return `₹${value}`;
}
