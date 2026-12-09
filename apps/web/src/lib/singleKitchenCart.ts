import { addCartItem, clearCart, getCart, type Cart } from "./api";

export async function addItemToSingleKitchenCart(input: {
  kitchenId: string;
  dishCode: string;
  confirmKitchenSwitch: (currentCart: Cart) => boolean;
}): Promise<{ status: "added" | "cancelled"; cart: Cart }> {
  const currentCart = await getCart();
  const switchingKitchens =
    currentCart.itemCount > 0 && currentCart.kitchenId !== input.kitchenId;

  if (switchingKitchens && !input.confirmKitchenSwitch(currentCart)) {
    return { status: "cancelled", cart: currentCart };
  }

  if (switchingKitchens) {
    await clearCart();
    try {
      const cart = await addCartItem({
        kitchenId: input.kitchenId,
        dishCode: input.dishCode,
        quantity: 1,
      });
      return { status: "added", cart };
    } catch (error) {
      try {
        await clearCart();
        for (const item of currentCart.items) {
          await addCartItem({
            kitchenId: item.kitchenId,
            dishCode: item.dishCode,
            quantity: item.quantity,
          });
        }
      } catch {
        throw new Error(
          "The kitchen switch failed, and your previous Meal Bag could not be restored. Please refresh and check your bag.",
        );
      }
      throw error;
    }
  }

  const cart = await addCartItem({
    kitchenId: input.kitchenId,
    dishCode: input.dishCode,
    quantity: 1,
  });
  return { status: "added", cart };
}
