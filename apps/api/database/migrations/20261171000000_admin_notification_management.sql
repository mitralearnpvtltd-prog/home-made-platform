-- Add explicit Admin-facing classification, priority, and reversible archival
-- without changing the existing customer notification preference categories.

BEGIN;

ALTER TABLE public.notifications
  ADD COLUMN admin_category TEXT,
  ADD COLUMN priority TEXT NOT NULL DEFAULT 'normal',
  ADD COLUMN archived_at TIMESTAMPTZ,
  ADD COLUMN archived_by UUID REFERENCES public.profiles (id) ON DELETE SET NULL,
  ADD CONSTRAINT notifications_admin_category_check
    CHECK (
      admin_category IS NULL
      OR admin_category IN (
        'orders',
        'home_chefs',
        'delivery_partners',
        'customers',
        'payment',
        'system_updates'
      )
    ),
  ADD CONSTRAINT notifications_priority_check
    CHECK (priority IN ('normal', 'important')),
  ADD CONSTRAINT notifications_archive_actor_check
    CHECK (archived_at IS NOT NULL OR archived_by IS NULL);

-- Classify only records supported by their stored category or stable payment
-- event key. Promotions have no matching Admin tab and remain unclassified.
UPDATE public.notifications
SET admin_category = CASE
  WHEN source_event_key LIKE 'payment_confirmed:%' THEN 'payment'
  WHEN category = 'order_updates' THEN 'orders'
  WHEN category = 'nearby_home_cooks' THEN 'home_chefs'
  WHEN category = 'general_updates' THEN 'system_updates'
  ELSE NULL
END;

CREATE INDEX notifications_admin_created_idx
  ON public.notifications (created_at DESC, id DESC)
  WHERE archived_at IS NULL;
CREATE INDEX notifications_admin_category_created_idx
  ON public.notifications (admin_category, created_at DESC, id DESC)
  WHERE archived_at IS NULL;
CREATE INDEX notifications_admin_read_created_idx
  ON public.notifications (is_read, created_at DESC)
  WHERE archived_at IS NULL;
CREATE INDEX notifications_admin_priority_created_idx
  ON public.notifications (priority, created_at DESC)
  WHERE archived_at IS NULL;

COMMENT ON COLUMN public.notifications.admin_category IS
  'Admin notification category; NULL means the existing record cannot be safely classified.';
COMMENT ON COLUMN public.notifications.priority IS
  'Admin-facing priority. Existing records default to normal unless explicitly marked important.';
COMMENT ON COLUMN public.notifications.archived_at IS
  'Reversible Admin archive timestamp; archived notifications remain stored.';
COMMENT ON COLUMN public.notifications.archived_by IS
  'Admin profile that archived the notification, when available.';

COMMIT;
