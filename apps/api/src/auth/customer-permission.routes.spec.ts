import { AuthController } from './auth.controller';
import {
  CUSTOMER_PERMISSION_ACCESS_MODE_METADATA_KEY,
  CUSTOMER_PERMISSION_METADATA_KEY,
  CUSTOMER_PERMISSION_REQUIRE_ROLLOUT_METADATA_KEY,
  CUSTOMER_PERMISSION_STRICT_ROLE_METADATA_KEY,
  EXISTING_ENFORCED_CUSTOMER_PERMISSION_CODES,
} from './customer-permission.guard';
import { CustomerAddressesController } from '../customer-addresses/customer-addresses.controller';
import { CartController } from '../cart/cart.controller';
import { OrdersController } from '../orders/orders.controller';
import { PaymentsController } from '../payments/payments.controller';
import { DishesController } from '../dishes/dishes.controller';
import { KitchensController } from '../kitchens/kitchens.controller';
import { ReviewsController } from '../reviews/reviews.controller';

function permissionFor(target: object, method?: string): string | undefined {
  if (method) {
    const handler = Reflect.get(target, method);
    if (typeof handler !== 'function') return undefined;
    return Reflect.getMetadata(
      CUSTOMER_PERMISSION_METADATA_KEY,
      handler,
    ) as string | undefined;
  }
  return Reflect.getMetadata(
    CUSTOMER_PERMISSION_METADATA_KEY,
    target,
  ) as string | undefined;
}

describe('Customer permission route mapping', () => {
  it('protects customer profile, cart, order, and payment routes with the matching leaf code', () => {
    expect(permissionFor(AuthController.prototype, 'me')).toBe(
      'customer_profile_management.view_own_profile',
    );
    expect(permissionFor(AuthController.prototype, 'updateMe')).toBe(
      'customer_profile_management.edit_own_profile',
    );
    expect(permissionFor(CartController)).toBe('customer_orders.place_orders');
    expect(permissionFor(OrdersController.prototype, 'createOrder')).toBe(
      'customer_orders.place_orders',
    );
    expect(permissionFor(OrdersController.prototype, 'listOrders')).toBe(
      'customer_orders.view_own_orders',
    );
    expect(permissionFor(OrdersController.prototype, 'getOrder')).toBe(
      'customer_orders.view_own_orders',
    );
    expect(
      permissionFor(OrdersController.prototype, 'getDeliveryLocation'),
    ).toBe('customer_orders.track_own_orders');
    expect(permissionFor(OrdersController.prototype, 'deleteOrder')).toBe(
      'customer_orders.cancel_own_orders',
    );
    expect(
      permissionFor(OrdersController.prototype, 'listOrderHistory'),
    ).toBe('customer_orders.view_order_history');
    expect(permissionFor(OrdersController.prototype, 'reorder')).toBe(
      'customer_orders.reorder',
    );
    expect(permissionFor(PaymentsController.prototype, 'createSession')).toBe(
      'customer_orders.place_orders',
    );
    expect(permissionFor(PaymentsController.prototype, 'verifyPayment')).toBe(
      'customer_orders.place_orders',
    );
    expect(permissionFor(PaymentsController.prototype, 'getStatus')).toBe(
      'customer_orders.view_own_payment_details',
    );
  });

  it('preserves public guest routes and maps remaining Customer permissions', () => {
    for (const method of ['sendOtp', 'register', 'login']) {
      expect(permissionFor(AuthController.prototype, method)).toBeUndefined();
    }
    expect(permissionFor(KitchensController.prototype, 'list')).toBe(
      'customer_orders.browse_kitchens',
    );
    expect(permissionFor(DishesController.prototype, 'list')).toBe(
      'customer_orders.view_food_menu',
    );
    expect(permissionFor(DishesController.prototype, 'getOne')).toBe(
      'customer_orders.view_food_menu',
    );
    expect(
      permissionFor(ReviewsController.prototype, 'listPublic'),
    ).toBeUndefined();
    expect(permissionFor(ReviewsController.prototype, 'listOwn')).toBe(
      'customer_orders.view_own_reviews',
    );
    expect(
      permissionFor(AuthController.prototype, 'listCustomerTermsAcceptances'),
    ).toBe('customer_onboarding.accept_terms');
    expect(
      permissionFor(CustomerAddressesController.prototype, 'list'),
    ).toBe('customer_profile_management.manage_delivery_addresses');
    expect(
      permissionFor(AuthController.prototype, 'getCustomerAccount'),
    ).toBe('customer_profile_management.manage_account');
    expect(
      permissionFor(PaymentsController.prototype, 'handleWebhook'),
    ).toBeUndefined();
  });

  it('keeps all seven existing permission mappings outside staged rollout mode', () => {
    const mappedRoutes: Array<[object, string?]> = [
      [AuthController.prototype, 'me'],
      [AuthController.prototype, 'updateMe'],
      [CartController],
      [OrdersController.prototype, 'createOrder'],
      [OrdersController.prototype, 'listOrders'],
      [OrdersController.prototype, 'getOrder'],
      [OrdersController.prototype, 'getDeliveryLocation'],
      [OrdersController.prototype, 'deleteOrder'],
      [PaymentsController.prototype, 'createSession'],
      [PaymentsController.prototype, 'verifyPayment'],
      [PaymentsController.prototype, 'getStatus'],
    ];
    const codes = mappedRoutes.map(([target, method]) => {
      const code = permissionFor(target, method);
      expect(code).toBeDefined();
      const decoratedTarget = method
        ? Reflect.get(target, method) as object
        : target;
      expect(
        Reflect.getMetadata(
          CUSTOMER_PERMISSION_ACCESS_MODE_METADATA_KEY,
          decoratedTarget,
        ),
      ).toBeUndefined();
      return code!;
    });

    expect(new Set(codes)).toEqual(EXISTING_ENFORCED_CUSTOMER_PERMISSION_CODES);
  });

  it('keeps kitchen and menu browsing public while recording permission metadata', () => {
    for (const [target, method] of [
      [KitchensController.prototype, 'list'],
      [DishesController.prototype, 'list'],
      [DishesController.prototype, 'getOne'],
    ] as Array<[object, string]>) {
      const handler = Reflect.get(target, method) as object;
      expect(
        Reflect.getMetadata(
          CUSTOMER_PERMISSION_ACCESS_MODE_METADATA_KEY,
          handler,
        ),
      ).toBe('public');
    }
  });

  it('requires explicit rollout and Customer role on new private endpoints', () => {
    const protectedRoutes: Array<[object, string]> = [
      [CustomerAddressesController.prototype, 'list'],
      [AuthController.prototype, 'getCustomerAccount'],
      [AuthController.prototype, 'listCustomerTermsAcceptances'],
      [OrdersController.prototype, 'listOrderHistory'],
      [OrdersController.prototype, 'reorder'],
      [ReviewsController.prototype, 'listOwn'],
    ];
    for (const [target, method] of protectedRoutes) {
      const handler = Reflect.get(target, method) as object;
      expect(
        Reflect.getMetadata(
          CUSTOMER_PERMISSION_STRICT_ROLE_METADATA_KEY,
          handler,
        ),
      ).toBe(true);
      expect(
        Reflect.getMetadata(
          CUSTOMER_PERMISSION_REQUIRE_ROLLOUT_METADATA_KEY,
          handler,
        ),
      ).toBe(true);
    }
  });
});
