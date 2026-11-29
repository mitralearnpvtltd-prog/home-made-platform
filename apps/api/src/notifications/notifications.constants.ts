export const NOTIFICATION_CATEGORIES = [
  'order_updates',
  'offers_promotions',
  'nearby_home_cooks',
  'general_updates',
] as const;

export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];

export const ADMIN_NOTIFICATION_CATEGORIES = [
  'orders',
  'home_chefs',
  'delivery_partners',
  'customers',
  'payment',
  'system_updates',
] as const;

export type AdminNotificationCategory =
  (typeof ADMIN_NOTIFICATION_CATEGORIES)[number];

export const NOTIFICATION_PRIORITIES = ['normal', 'important'] as const;

export type NotificationPriority = (typeof NOTIFICATION_PRIORITIES)[number];

export type NotificationPreferences = {
  order_updates: boolean;
  offers_promotions: boolean;
  nearby_home_cooks: boolean;
  general_updates: boolean;
};
