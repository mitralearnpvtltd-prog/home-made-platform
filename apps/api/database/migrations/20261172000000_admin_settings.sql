-- Admin Settings persistence. Existing customer preferences and notification
-- processing remain unchanged; only the API service role can access these rows.

BEGIN;

CREATE TABLE public.admin_business_settings (
  id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  website_name TEXT
    CHECK (website_name IS NULL OR char_length(btrim(website_name)) BETWEEN 2 AND 120),
  business_email TEXT
    CHECK (business_email IS NULL OR char_length(btrim(business_email)) BETWEEN 3 AND 254),
  contact_number TEXT
    CHECK (contact_number IS NULL OR char_length(btrim(contact_number)) BETWEEN 8 AND 16),
  business_address TEXT
    CHECK (business_address IS NULL OR char_length(btrim(business_address)) BETWEEN 1 AND 500),
  updated_by UUID REFERENCES public.profiles (id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TRIGGER admin_business_settings_set_updated_at
  BEFORE UPDATE ON public.admin_business_settings
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

INSERT INTO public.admin_business_settings (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE public.admin_notification_preferences (
  user_id UUID PRIMARY KEY REFERENCES public.profiles (id) ON DELETE CASCADE,
  new_order_notifications BOOLEAN NOT NULL DEFAULT FALSE,
  home_chef_updates BOOLEAN NOT NULL DEFAULT FALSE,
  delivery_partner_updates BOOLEAN NOT NULL DEFAULT FALSE,
  payment_updates BOOLEAN NOT NULL DEFAULT FALSE,
  customer_updates BOOLEAN NOT NULL DEFAULT FALSE,
  complaints_support BOOLEAN NOT NULL DEFAULT FALSE,
  promotions BOOLEAN NOT NULL DEFAULT FALSE,
  system_updates BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TRIGGER admin_notification_preferences_set_updated_at
  BEFORE UPDATE ON public.admin_notification_preferences
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE public.admin_delivery_preferences (
  user_id UUID PRIMARY KEY REFERENCES public.profiles (id) ON DELETE CASCADE,
  in_app_notifications BOOLEAN NOT NULL DEFAULT FALSE,
  desktop_browser_notifications BOOLEAN NOT NULL DEFAULT FALSE,
  mobile_push_notifications BOOLEAN NOT NULL DEFAULT FALSE,
  email_notifications BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TRIGGER admin_delivery_preferences_set_updated_at
  BEFORE UPDATE ON public.admin_delivery_preferences
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.admin_business_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_notification_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_delivery_preferences ENABLE ROW LEVEL SECURITY;

REVOKE ALL PRIVILEGES ON TABLE
  public.admin_business_settings,
  public.admin_notification_preferences,
  public.admin_delivery_preferences
FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE ON TABLE
  public.admin_business_settings,
  public.admin_notification_preferences,
  public.admin_delivery_preferences
TO service_role;

COMMENT ON TABLE public.admin_business_settings IS
  'Singleton business contact settings managed through the authenticated Admin API.';
COMMENT ON TABLE public.admin_notification_preferences IS
  'Per-Admin notification category preferences; separate from customer preferences.';
COMMENT ON TABLE public.admin_delivery_preferences IS
  'Per-Admin notification delivery-channel preferences.';

COMMIT;
