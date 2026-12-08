import { addCartItem, getCart, type Cart } from "./api";
import { hasAuthSession } from "./authSession";
import {
  mergeGuestCartToServer,
  readGuestCart,
  writeGuestCart,
  type GuestCartItem,
} from "./guestCart";

export const EMPTY_CHECKOUT_CART_MESSAGE =
  "Your Meal Bag is empty. Add food before placing an order.";

export type CheckoutBagLine = {
  meal: { id: string; category?: string };
  qty: number;
  cartItemId?: string;
};

export type CheckoutCartScenario = "meals" | "snacks" | "grocery" | "mixed";

/** Classify a bag by product categories for checkout coverage tests. */
export function classifyCheckoutBag(
  lines: Array<{ meal: { category?: string }; qty: number }>,
): CheckoutCartScenario | "empty" {
  const active = lines.filter((line) => line.qty > 0);
  if (active.length === 0) return "empty";
  const categories = new Set(
    active.map((line) => {
      const category = line.meal.category ?? "meals";
      if (category === "snacks") return "snacks";
      if (category === "grocery") return "grocery";
      return "meals";
    }),
  );
  if (categories.size > 1) return "mixed";
  if (categories.has("grocery")) return "grocery";
  if (categories.has("snacks")) return "snacks";
  return "meals";
}

export function checkoutBagHasItems(
  bag: CheckoutBagLine[],
  guestItems?: GuestCartItem[] | null,
): boolean {
  if (bag.some((line) => line.qty > 0)) return true;
  return Boolean(guestItems?.some((item) => item.qty > 0));
}

export function resolveCheckoutKitchenId(input: {
  bagKitchenId?: string | null;
  guestKitchenId?: string | null;
  activeKitchenId?: string | null;
}): string | null {
  const guest = input.guestKitchenId?.trim() || null;
  const bag = input.bagKitchenId?.trim() || null;
  const active = input.activeKitchenId?.trim() || null;
  return guest || bag || active || null;
}

/**
 * Ensures the signed-in server cart contains the local/guest bag before
 * order_create_from_cart runs. Grocery and listing-snack adds are guest-persisted
 * today, so checkout must sync them or the API reports an empty Meal Bag.
 */
export async function ensureServerCartForCheckout(input: {
  kitchenId: string;
  bag: CheckoutBagLine[];
}): Promise<{ ok: true; cart: Cart } | { ok: false; message: string }> {
  if (!hasAuthSession()) {
    return { ok: false, message: "Please sign in to place your order." };
  }

  const kitchenId = input.kitchenId.trim();
  if (!kitchenId) {
    return { ok: false, message: EMPTY_CHECKOUT_CART_MESSAGE };
  }

  const guest = readGuestCart();
  if (guest?.items.length) {
    writeGuestCart(
      guest.kitchenId === kitchenId ? kitchenId : guest.kitchenId,
      guest.items,
    );
  } else if (input.bag.some((line) => line.qty > 0)) {
    writeGuestCart(
      kitchenId,
      input.bag
        .filter((line) => line.qty > 0)
        .map((line) => ({ dishCode: line.meal.id, qty: line.qty })),
    );
  }

  const mergeResult = await mergeGuestCartToServer();
  if (mergeResult === "conflict") {
    return {
      ok: false,
      message:
        "Your cart has items from another kitchen. Keep one kitchen’s items, then try again.",
    };
  }

  let cart = await getCart();
  if (cart.itemCount > 0 && (!cart.kitchenId || cart.kitchenId === kitchenId)) {
    return { ok: true, cart };
  }

  // Guest merge may no-op when session storage was already cleared but React bag
  // still holds lines (e.g. signed-in grocery/snack adds that never reached the API).
  const unsynced = input.bag.filter((line) => line.qty > 0 && !line.cartItemId);
  try {
    for (const line of unsynced) {
      cart = await addCartItem({
        kitchenId,
        dishCode: line.meal.id,
        quantity: line.qty,
      });
    }
    cart = await getCart();
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof Error && error.message.trim()
          ? error.message
          : EMPTY_CHECKOUT_CART_MESSAGE,
    };
  }

  if (cart.itemCount < 1) {
    return { ok: false, message: EMPTY_CHECKOUT_CART_MESSAGE };
  }
  return { ok: true, cart };
}
