export type AdminPermissionModule = {
  code: string;
  label: string;
  submodules: Array<{ code: string; label: string }>;
};

export const ADMIN_PERMISSION_CATALOG: AdminPermissionModule[] = [
  {
    code: "dashboard",
    label: "Dashboard",
    submodules: [{ code: "dashboard.overview", label: "Overview" }],
  },
  {
    code: "user_management",
    label: "User Management",
    submodules: [
      { code: "user_management.all_admin_users", label: "All Admin Users" },
      { code: "user_management.customers", label: "Customers" },
      {
        code: "user_management.roles_permissions",
        label: "Roles & Permissions",
      },
    ],
  },
  {
    code: "home_chef_management",
    label: "Home Chef Management",
    submodules: [
      { code: "home_chef_management.all_home_chefs", label: "All Home Chefs" },
      { code: "home_chef_management.applications", label: "Applications" },
      {
        code: "home_chef_management.verification",
        label: "Verification Pending",
      },
    ],
  },
  {
    code: "food_menu_management",
    label: "Food & Menu Management",
    submodules: [
      { code: "food_menu_management.all_items", label: "All Items" },
      { code: "food_menu_management.breakfast", label: "Breakfast" },
      { code: "food_menu_management.meals", label: "Meals" },
      { code: "food_menu_management.snacks", label: "Snacks" },
      { code: "food_menu_management.categories", label: "Categories" },
      { code: "food_menu_management.images", label: "Images" },
      { code: "food_menu_management.chefs", label: "Chefs" },
      { code: "food_menu_management.prices", label: "Prices" },
      { code: "food_menu_management.availability", label: "Availability" },
      { code: "food_menu_management.actions", label: "Actions" },
    ],
  },
  {
    code: "order_management",
    label: "Order Management",
    submodules: [
      { code: "order_management.all_orders", label: "All Orders" },
      { code: "order_management.live_orders", label: "Live Orders" },
      { code: "order_management.unassigned_orders", label: "Unassigned Orders" },
      { code: "order_management.completed_orders", label: "Completed Orders" },
      { code: "order_management.cancelled_orders", label: "Cancelled Orders" },
      { code: "order_management.scheduled_orders", label: "Scheduled Orders" },
      { code: "order_management.delayed_orders", label: "Delayed Orders" },
      { code: "order_management.cod_collection", label: "COD Collection" },
    ],
  },
  {
    code: "rider_management",
    label: "Rider Management",
    submodules: [
      { code: "rider_management.all_riders", label: "All Riders" },
      {
        code: "rider_management.currently_delivering",
        label: "Currently Delivering",
      },
      { code: "rider_management.applications", label: "Applications" },
      {
        code: "rider_management.verification",
        label: "Verification Pending",
      },
      { code: "rider_management.online", label: "Online" },
      { code: "rider_management.busy", label: "Busy" },
      { code: "rider_management.offline", label: "Offline" },
    ],
  },
  {
    code: "delivery_location_tracking",
    label: "Delivery & Location Tracking",
    submodules: [
      { code: "delivery_location_tracking.routes", label: "Routes" },
      { code: "delivery_location_tracking.trips", label: "Trips" },
      {
        code: "delivery_location_tracking.passenger_orders",
        label: "Passenger Orders",
      },
      { code: "delivery_location_tracking.locations", label: "Locations" },
      { code: "delivery_location_tracking.zones", label: "Zones" },
      {
        code: "delivery_location_tracking.live_tracking",
        label: "Live Tracking",
      },
    ],
  },
  {
    code: "reviews_ratings",
    label: "Reviews & Ratings",
    submodules: [
      { code: "reviews_ratings.all_reviews", label: "All Reviews" },
      { code: "reviews_ratings.food_reviews", label: "Food Reviews" },
      {
        code: "reviews_ratings.home_chef_reviews",
        label: "Home Chef Reviews",
      },
      { code: "reviews_ratings.rider_reviews", label: "Rider Reviews" },
      {
        code: "reviews_ratings.reported_reviews",
        label: "Reported Reviews",
      },
      {
        code: "reviews_ratings.moderation_history",
        label: "Moderation History",
      },
      { code: "reviews_ratings.ratings", label: "Ratings" },
    ],
  },
  {
    code: "promotions_coupons",
    label: "Promotions & Coupons",
    submodules: [
      { code: "promotions_coupons.all_promotions", label: "All Promotions" },
      {
        code: "promotions_coupons.create_promotion",
        label: "Create Promotion",
      },
      {
        code: "promotions_coupons.active_promotions",
        label: "Active Promotions",
      },
      {
        code: "promotions_coupons.scheduled_promotions",
        label: "Scheduled Promotions",
      },
      {
        code: "promotions_coupons.expired_promotions",
        label: "Expired Promotions",
      },
    ],
  },
  {
    code: "finance_payments",
    label: "Finance & Payments",
    submodules: [
      { code: "finance_payments.all_transactions", label: "All Transactions" },
      { code: "finance_payments.chef_payouts", label: "Chef Payouts" },
      { code: "finance_payments.rider_payouts", label: "Rider Payouts" },
      {
        code: "finance_payments.pending_payouts",
        label: "Pending Payouts",
      },
      { code: "finance_payments.refunds", label: "Refunds" },
      { code: "finance_payments.settlements", label: "Settlements" },
    ],
  },
  {
    code: "reports_analytics",
    label: "Reports & Analytics",
    submodules: [
      { code: "reports_analytics.overview", label: "Overview" },
      { code: "reports_analytics.orders", label: "Orders" },
      { code: "reports_analytics.revenue", label: "Revenue" },
      { code: "reports_analytics.home_chefs", label: "Home Chefs" },
      { code: "reports_analytics.riders", label: "Riders" },
      { code: "reports_analytics.customers", label: "Customers" },
      { code: "reports_analytics.food_items", label: "Food Items" },
      { code: "reports_analytics.locations", label: "Locations" },
    ],
  },
  {
    code: "customer_support",
    label: "Customer Support",
    submodules: [
      { code: "customer_support.all_tickets", label: "All Tickets" },
      { code: "customer_support.new_tickets", label: "New Tickets" },
      {
        code: "customer_support.waiting_for_response",
        label: "Waiting for Response",
      },
      { code: "customer_support.resolved_tickets", label: "Resolved Tickets" },
      { code: "customer_support.closed_tickets", label: "Closed Tickets" },
      { code: "customer_support.create_ticket", label: "Create Ticket" },
    ],
  },
  {
    code: "notifications",
    label: "Notifications",
    submodules: [
      { code: "notifications.manage", label: "Notifications" },
    ],
  },
  {
    code: "settings_security",
    label: "Settings & Security",
    submodules: [
      { code: "settings_security.settings", label: "Settings" },
      { code: "settings_security.audit_logs", label: "Audit Logs" },
    ],
  },
];

export const CUSTOMER_PERMISSION_CATALOG: AdminPermissionModule[] = [
  {
    code: "customer_onboarding",
    label: "Customer Onboarding",
    submodules: [
      {
        code: "customer_onboarding.register_account",
        label: "Register Account",
      },
      {
        code: "customer_onboarding.verify_mobile_otp",
        label: "Verify Mobile / OTP",
      },
      {
        code: "customer_onboarding.login_logout",
        label: "Login / Logout",
      },
      {
        code: "customer_onboarding.forgot_reset_password",
        label: "Forgot / Reset Password",
      },
      {
        code: "customer_onboarding.accept_terms",
        label: "Accept Terms & Conditions",
      },
    ],
  },
  {
    code: "customer_profile_management",
    label: "Customer Profile Management",
    submodules: [
      {
        code: "customer_profile_management.view_own_profile",
        label: "View Own Profile",
      },
      {
        code: "customer_profile_management.edit_own_profile",
        label: "Edit Own Profile",
      },
      {
        code: "customer_profile_management.manage_delivery_addresses",
        label: "Manage Delivery Addresses",
      },
      {
        code: "customer_profile_management.change_password",
        label: "Change Password",
      },
      {
        code: "customer_profile_management.manage_account",
        label: "Manage Account",
      },
    ],
  },
  {
    code: "customer_orders",
    label: "Customer Orders",
    submodules: [
      { code: "customer_orders.browse_kitchens", label: "Browse Kitchens" },
      { code: "customer_orders.view_food_menu", label: "View Food Menu" },
      { code: "customer_orders.place_orders", label: "Place Orders" },
      { code: "customer_orders.view_own_orders", label: "View Own Orders" },
      { code: "customer_orders.track_own_orders", label: "Track Own Orders" },
      { code: "customer_orders.cancel_own_orders", label: "Cancel Own Orders" },
      { code: "customer_orders.view_order_history", label: "View Order History" },
      { code: "customer_orders.reorder", label: "Reorder" },
      {
        code: "customer_orders.view_own_payment_details",
        label: "View Own Payment Details",
      },
      {
        code: "customer_orders.view_own_reviews",
        label: "View Own Reviews",
      },
    ],
  },
];

export const ROLE_PERMISSION_CATALOG: AdminPermissionModule[] = [
  ...ADMIN_PERMISSION_CATALOG,
  ...CUSTOMER_PERMISSION_CATALOG,
];

export const SUPPORTED_ADMIN_ROLE_CODES = [
  "admin",
  "cook",
  "delivery_partner",
  "customer",
] as const;

export type SupportedAdminRoleCode =
  (typeof SUPPORTED_ADMIN_ROLE_CODES)[number];

export const ADMIN_LEAF_PERMISSION_CODES = new Set(
  ADMIN_PERMISSION_CATALOG.flatMap((module) =>
    module.submodules.map((submodule) => submodule.code),
  ),
);

export const CUSTOMER_LEAF_PERMISSION_CODES = new Set(
  CUSTOMER_PERMISSION_CATALOG.flatMap((module) =>
    module.submodules.map((submodule) => submodule.code),
  ),
);

export const ALL_ROLE_PERMISSION_CODES = new Set([
  ...ADMIN_LEAF_PERMISSION_CODES,
  ...CUSTOMER_LEAF_PERMISSION_CODES,
]);
