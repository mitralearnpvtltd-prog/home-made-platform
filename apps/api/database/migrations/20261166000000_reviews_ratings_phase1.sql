
-- Aahaa - Reviews & Ratings Phase 1
-- Forward-only schema and trusted RPCs. Do not apply without production review.

BEGIN;

-- Preserve profile/order history when an Auth account is deleted.
DO $$
DECLARE
  v_constraint RECORD;
BEGIN
  FOR v_constraint IN
    SELECT conname
    FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.profiles'::regclass
      AND confrelid = 'auth.users'::regclass
      AND contype = 'f'
  LOOP
    EXECUTE pg_catalog.format(
      'ALTER TABLE public.profiles DROP CONSTRAINT %I',
      v_constraint.conname
    );
  END LOOP;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.orders'::regclass
      AND confrelid = 'public.profiles'::regclass
      AND contype = 'f'
      AND pg_catalog.pg_get_constraintdef(oid) LIKE 'FOREIGN KEY (user_id)%'
  ) THEN
    RAISE EXCEPTION 'Expected orders.user_id profile foreign key was not found';
  END IF;

  FOR v_constraint IN
    SELECT conname
    FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.orders'::regclass
      AND confrelid = 'public.profiles'::regclass
      AND contype = 'f'
      AND pg_catalog.pg_get_constraintdef(oid) LIKE 'FOREIGN KEY (user_id)%'
  LOOP
    EXECUTE pg_catalog.format(
      'ALTER TABLE public.orders DROP CONSTRAINT %I',
      v_constraint.conname
    );
  END LOOP;
END;
$$;

ALTER TABLE public.orders
  ADD CONSTRAINT orders_user_id_profiles_restrict_fkey
  FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE RESTRICT;

ALTER TABLE public.profiles
  ADD COLUMN anonymized_at TIMESTAMPTZ;

ALTER TABLE public.reviews
  ADD COLUMN review_type TEXT,
  ADD COLUMN order_id UUID,
  ADD COLUMN assignment_id UUID,
  ADD COLUMN delivery_partner_id UUID,
  ADD COLUMN is_hidden BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN hidden_at TIMESTAMPTZ,
  ADD COLUMN hidden_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN deleted_at TIMESTAMPTZ,
  ADD COLUMN deleted_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL;

-- Existing kitchen/dish reviews remain legacy rows.
ALTER TABLE public.reviews
  DROP CONSTRAINT IF EXISTS reviews_target_type_valid,
  DROP CONSTRAINT IF EXISTS reviews_target_consistency;

ALTER TABLE public.reviews
  ADD CONSTRAINT reviews_target_type_valid
    CHECK (target_type IN ('kitchen', 'dish', 'order', 'rider')),
  ADD CONSTRAINT reviews_target_consistency
    CHECK (
      (
        review_type IS NULL
        AND (
          (target_type = 'kitchen' AND kitchen_id IS NOT NULL AND dish_id IS NULL)
          OR (target_type = 'dish' AND dish_id IS NOT NULL AND kitchen_id IS NULL)
        )
        AND order_id IS NULL
        AND assignment_id IS NULL
        AND delivery_partner_id IS NULL
      )
      OR (
        review_type = 'food'
        AND target_type = 'order'
        AND kitchen_id IS NULL
        AND dish_id IS NULL
        AND order_id IS NOT NULL
        AND assignment_id IS NULL
        AND delivery_partner_id IS NULL
        AND author_profile_id IS NOT NULL
        AND rating = pg_catalog.trunc(rating)
        AND rating BETWEEN 1 AND 5
      )
      OR (
        review_type = 'home_chef'
        AND target_type = 'kitchen'
        AND kitchen_id IS NOT NULL
        AND dish_id IS NULL
        AND order_id IS NOT NULL
        AND assignment_id IS NULL
        AND delivery_partner_id IS NULL
        AND author_profile_id IS NOT NULL
        AND rating = pg_catalog.trunc(rating)
        AND rating BETWEEN 1 AND 5
      )
      OR (
        review_type = 'rider'
        AND target_type = 'rider'
        AND kitchen_id IS NULL
        AND dish_id IS NULL
        AND order_id IS NOT NULL
        AND assignment_id IS NOT NULL
        AND delivery_partner_id IS NOT NULL
        AND author_profile_id IS NOT NULL
        AND rating = pg_catalog.trunc(rating)
        AND rating BETWEEN 1 AND 5
      )
    ),
  ADD CONSTRAINT reviews_hidden_metadata_valid
    CHECK (
      (is_hidden AND hidden_at IS NOT NULL)
      OR (NOT is_hidden AND hidden_at IS NULL AND hidden_by IS NULL)
    ),
  ADD CONSTRAINT reviews_deleted_metadata_valid
    CHECK ((deleted_at IS NULL) = (deleted_by IS NULL)),
  ADD CONSTRAINT reviews_new_body_length_valid
    CHECK (review_type IS NULL OR body IS NULL OR char_length(body) <= 4000);

-- Protect kitchen and dish review history from hard deletion.
DO $$
DECLARE
  v_constraint RECORD;
BEGIN
  FOR v_constraint IN
    SELECT conname
    FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.reviews'::regclass
      AND contype = 'f'
      AND confrelid IN (
        'public.kitchens'::regclass,
        'public.dishes'::regclass
      )
  LOOP
    EXECUTE pg_catalog.format(
      'ALTER TABLE public.reviews DROP CONSTRAINT %I',
      v_constraint.conname
    );
  END LOOP;
END;
$$;

ALTER TABLE public.reviews
  ADD CONSTRAINT reviews_kitchen_restrict_fkey
    FOREIGN KEY (kitchen_id) REFERENCES public.kitchens(id) ON DELETE RESTRICT,
  ADD CONSTRAINT reviews_dish_restrict_fkey
    FOREIGN KEY (dish_id) REFERENCES public.dishes(id) ON DELETE RESTRICT,
  ADD CONSTRAINT reviews_order_restrict_fkey
    FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE RESTRICT,
  ADD CONSTRAINT reviews_assignment_restrict_fkey
    FOREIGN KEY (assignment_id)
    REFERENCES public.order_delivery_assignments(id) ON DELETE RESTRICT,
  ADD CONSTRAINT reviews_delivery_partner_restrict_fkey
    FOREIGN KEY (delivery_partner_id)
    REFERENCES public.delivery_partners(id) ON DELETE RESTRICT;

CREATE UNIQUE INDEX reviews_customer_order_type_uidx
  ON public.reviews (author_profile_id, order_id, review_type)
  WHERE review_type IN ('food', 'home_chef');

CREATE UNIQUE INDEX reviews_customer_assignment_rider_uidx
  ON public.reviews (author_profile_id, assignment_id)
  WHERE review_type = 'rider';

CREATE INDEX reviews_public_target_idx
  ON public.reviews (review_type, kitchen_id, delivery_partner_id, reviewed_at DESC)
  WHERE is_hidden = false AND deleted_at IS NULL AND review_type IS NOT NULL;

CREATE INDEX reviews_order_id_idx
  ON public.reviews (order_id)
  WHERE order_id IS NOT NULL;

CREATE INDEX reviews_assignment_id_idx
  ON public.reviews (assignment_id)
  WHERE assignment_id IS NOT NULL;

CREATE TABLE public.review_reports (
  id UUID PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  review_id UUID NOT NULL
    REFERENCES public.reviews(id) ON DELETE RESTRICT,
  reporter_profile_id UUID NOT NULL
    REFERENCES public.profiles(id) ON DELETE RESTRICT,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'resolved', 'dismissed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT review_reports_reason_nonempty
    CHECK (char_length(btrim(reason)) BETWEEN 1 AND 1000),
  CONSTRAINT review_reports_reviewer_once
    UNIQUE (review_id, reporter_profile_id)
);

CREATE INDEX review_reports_status_created_idx
  ON public.review_reports (status, created_at DESC);

CREATE TABLE public.review_moderation_events (
  id UUID PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  review_id UUID NOT NULL
    REFERENCES public.reviews(id) ON DELETE RESTRICT,
  report_id UUID REFERENCES public.review_reports(id) ON DELETE RESTRICT,
  actor_profile_id UUID REFERENCES public.profiles(id) ON DELETE RESTRICT,
  actor_kind TEXT NOT NULL CHECK (actor_kind IN ('customer', 'admin', 'system')),
  action TEXT NOT NULL CHECK (
    action IN (
      'submitted',
      'customer_deleted',
      'hidden',
      'unhidden',
      'admin_deleted',
      'reported',
      'report_resolved',
      'report_dismissed',
      'author_anonymized'
    )
  ),
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX review_moderation_events_review_created_idx
  ON public.review_moderation_events (review_id, created_at DESC);

CREATE INDEX review_moderation_events_report_created_idx
  ON public.review_moderation_events (report_id, created_at DESC)
  WHERE report_id IS NOT NULL;

ALTER TABLE public.reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.review_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.review_moderation_events ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.reject_review_hard_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'Reviews are retained; use the soft-delete workflow'
    USING ERRCODE = '55000';
  RETURN OLD;
END;
$$;

ALTER FUNCTION public.reject_review_hard_delete() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.reject_review_hard_delete()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER reviews_reject_hard_delete
  BEFORE DELETE ON public.reviews
  FOR EACH ROW EXECUTE FUNCTION public.reject_review_hard_delete();

CREATE OR REPLACE FUNCTION public.reject_review_history_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'Review moderation history is append-only'
    USING ERRCODE = '55000';
  RETURN OLD;
END;
$$;

ALTER FUNCTION public.reject_review_history_mutation() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.reject_review_history_mutation()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER review_moderation_events_append_only
  BEFORE UPDATE OR DELETE ON public.review_moderation_events
  FOR EACH ROW EXECUTE FUNCTION public.reject_review_history_mutation();

CREATE OR REPLACE FUNCTION public.customer_submit_review(
  p_customer_profile_id UUID,
  p_order_id UUID,
  p_review_type TEXT,
  p_rating INTEGER,
  p_body TEXT,
  p_assignment_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_assignment public.order_delivery_assignments%ROWTYPE;
  v_partner_profile_id UUID;
  v_author_name TEXT;
  v_review public.reviews%ROWTYPE;
BEGIN
  IF p_customer_profile_id IS NULL OR p_order_id IS NULL
     OR p_review_type IS NULL
     OR p_review_type NOT IN ('food', 'home_chef', 'rider')
     OR p_rating IS NULL OR p_rating NOT BETWEEN 1 AND 5
     OR p_body IS NOT NULL AND pg_catalog.char_length(pg_catalog.btrim(p_body)) > 4000 THEN
    RAISE EXCEPTION 'Review input is invalid' USING ERRCODE = '22023';
  END IF;

  SELECT o.* INTO v_order
  FROM public.orders AS o
  WHERE o.id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_order.user_id <> p_customer_profile_id THEN
    RAISE EXCEPTION 'Review order does not belong to this customer'
      USING ERRCODE = '42501';
  END IF;

  IF v_order.status = 'cancelled' THEN
    RAISE EXCEPTION 'Cancelled orders cannot be reviewed'
      USING ERRCODE = '23514';
  END IF;

  IF v_order.payment_status NOT IN ('paid', 'refunded') THEN
    RAISE EXCEPTION 'Only successfully paid purchases can be reviewed'
      USING ERRCODE = '23514';
  END IF;

  IF COALESCE(v_order.payment_method, '') = 'cash_on_delivery' THEN
    IF v_order.payment_collected_at IS NULL
       OR v_order.payment_collected_by IS NULL
       OR v_order.payment_collection_source IS NULL THEN
      RAISE EXCEPTION 'COD collection must be verified before reviewing'
        USING ERRCODE = '23514';
    END IF;
  ELSIF v_order.cashfree_order_id IS NULL
     OR v_order.payment_verified_at IS NULL THEN
    RAISE EXCEPTION 'Cashfree payment verification is required before reviewing'
      USING ERRCODE = '23514';
  END IF;

  IF p_review_type IN ('food', 'home_chef')
     AND (
       v_order.status <> 'completed'
       OR v_order.completed_at IS NULL
       OR v_order.completed_by IS NULL
       OR NOT EXISTS (
         SELECT 1
         FROM public.user_roles AS ur
         JOIN public.roles AS r ON r.id = ur.role_id
         WHERE ur.profile_id = v_order.completed_by
           AND r.code = 'admin'
       )
     ) THEN
    RAISE EXCEPTION 'Only orders completed by an authorized Admin can be reviewed'
      USING ERRCODE = '23514';
  END IF;

  IF p_review_type = 'rider' THEN
    IF p_assignment_id IS NULL THEN
      RAISE EXCEPTION 'A completed delivery assignment is required'
        USING ERRCODE = '22023';
    END IF;

    -- Fetch the assignment row and rider profile separately.
    -- PostgreSQL cannot put a composite row and scalar in one INTO list.
    SELECT a.*
    INTO v_assignment
    FROM public.order_delivery_assignments AS a
    WHERE a.id = p_assignment_id
      AND a.order_id = p_order_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Delivery assignment not found for this order'
        USING ERRCODE = '23514';
    END IF;

    SELECT dp.profile_id
    INTO v_partner_profile_id
    FROM public.delivery_partners AS dp
    WHERE dp.id = v_assignment.delivery_partner_id
    FOR UPDATE;

    IF NOT FOUND
       OR v_assignment.status <> 'completed'
       OR v_assignment.completed_by IS NULL
       OR v_assignment.completed_by <> v_partner_profile_id
       OR EXISTS (
         SELECT 1
         FROM public.user_roles AS ur
         JOIN public.roles AS r ON r.id = ur.role_id
         WHERE ur.profile_id = v_assignment.completed_by
           AND r.code = 'admin'
       ) THEN
      RAISE EXCEPTION 'Only the assigned rider who completed this delivery can be reviewed'
        USING ERRCODE = '23514';
    END IF;
  ELSIF p_assignment_id IS NOT NULL THEN
    RAISE EXCEPTION 'An assignment is only valid for a rider review'
      USING ERRCODE = '22023';
  END IF;

  IF p_review_type = 'home_chef'
     AND NOT EXISTS (
       SELECT 1 FROM public.kitchens AS k
       WHERE k.id = v_order.kitchen_id
     ) THEN
    RAISE EXCEPTION 'Order kitchen not found' USING ERRCODE = '23503';
  END IF;

  SELECT coalesce(
    nullif(pg_catalog.btrim(p.full_name), ''),
    'Customer'
  ) INTO v_author_name
  FROM public.profiles AS p
  WHERE p.id = p_customer_profile_id;

  IF v_author_name IS NULL THEN
    RAISE EXCEPTION 'Customer profile not found' USING ERRCODE = 'P0002';
  END IF;

  IF p_review_type = 'rider' THEN
    INSERT INTO public.reviews (
      target_type, delivery_partner_id, author_profile_id,
      author_display_name, rating, body, review_type, order_id, assignment_id
    )
    VALUES (
      'rider', v_assignment.delivery_partner_id, p_customer_profile_id,
      v_author_name, p_rating, nullif(pg_catalog.btrim(p_body), ''),
      p_review_type, p_order_id, p_assignment_id
    )
    RETURNING * INTO v_review;
  ELSIF p_review_type = 'home_chef' THEN
    INSERT INTO public.reviews (
      target_type, kitchen_id, author_profile_id,
      author_display_name, rating, body, review_type, order_id
    )
    VALUES (
      'kitchen', v_order.kitchen_id, p_customer_profile_id,
      v_author_name, p_rating, nullif(pg_catalog.btrim(p_body), ''),
      p_review_type, p_order_id
    )
    RETURNING * INTO v_review;
  ELSE
    INSERT INTO public.reviews (
      target_type, author_profile_id, author_display_name,
      rating, body, review_type, order_id
    )
    VALUES (
      'order', p_customer_profile_id, v_author_name, p_rating,
      nullif(pg_catalog.btrim(p_body), ''), p_review_type, p_order_id
    )
    RETURNING * INTO v_review;
  END IF;

  INSERT INTO public.review_moderation_events (
    review_id, actor_profile_id, actor_kind, action
  )
  VALUES (v_review.id, p_customer_profile_id, 'customer', 'submitted');

  RETURN pg_catalog.jsonb_build_object(
    'id', v_review.id,
    'reviewType', v_review.review_type,
    'targetType', v_review.target_type,
    'orderId', v_review.order_id,
    'assignmentId', v_review.assignment_id,
    'kitchenId', v_review.kitchen_id,
    'deliveryPartnerId', v_review.delivery_partner_id,
    'rating', v_review.rating,
    'body', v_review.body,
    'authorDisplayName', v_review.author_display_name,
    'reviewedAt', v_review.reviewed_at
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.customer_soft_delete_review(
  p_customer_profile_id UUID,
  p_review_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_review public.reviews%ROWTYPE;
BEGIN
  SELECT r.* INTO v_review
  FROM public.reviews AS r
  WHERE r.id = p_review_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Review not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_review.author_profile_id <> p_customer_profile_id THEN
    RAISE EXCEPTION 'Only the review author can delete this review'
      USING ERRCODE = '42501';
  END IF;

  IF v_review.deleted_at IS NOT NULL THEN
    RETURN pg_catalog.jsonb_build_object(
      'id', v_review.id, 'deleted', true, 'alreadyDeleted', true
    );
  END IF;

  UPDATE public.reviews
  SET deleted_at = pg_catalog.clock_timestamp(),
      deleted_by = p_customer_profile_id
  WHERE id = p_review_id
  RETURNING * INTO v_review;

  INSERT INTO public.review_moderation_events (
    review_id, actor_profile_id, actor_kind, action
  )
  VALUES (p_review_id, p_customer_profile_id, 'customer', 'customer_deleted');

  RETURN pg_catalog.jsonb_build_object(
    'id', v_review.id, 'deleted', true, 'deletedAt', v_review.deleted_at
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.customer_report_review(
  p_reporter_profile_id UUID,
  p_review_id UUID,
  p_reason TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_review public.reviews%ROWTYPE;
  v_report public.review_reports%ROWTYPE;
BEGIN
  IF p_reason IS NULL OR pg_catalog.char_length(pg_catalog.btrim(p_reason)) NOT BETWEEN 1 AND 1000 THEN
    RAISE EXCEPTION 'Report reason must contain 1 to 1000 characters'
      USING ERRCODE = '22023';
  END IF;

  SELECT r.* INTO v_review
  FROM public.reviews AS r
  WHERE r.id = p_review_id
  FOR UPDATE;

  IF NOT FOUND OR v_review.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Review not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_review.author_profile_id = p_reporter_profile_id THEN
    RAISE EXCEPTION 'A review author cannot report their own review'
      USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.profiles AS p WHERE p.id = p_reporter_profile_id
  ) THEN
    RAISE EXCEPTION 'Reporter profile not found' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.review_reports (review_id, reporter_profile_id, reason)
  VALUES (p_review_id, p_reporter_profile_id, pg_catalog.btrim(p_reason))
  RETURNING * INTO v_report;

  INSERT INTO public.review_moderation_events (
    review_id, report_id, actor_profile_id, actor_kind, action
  )
  VALUES (
    p_review_id, v_report.id, p_reporter_profile_id, 'customer', 'reported'
  );

  RETURN pg_catalog.jsonb_build_object(
    'id', v_report.id, 'reviewId', v_report.review_id, 'status', v_report.status
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_moderate_review(
  p_admin_profile_id UUID,
  p_review_id UUID,
  p_action TEXT,
  p_note TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_review public.reviews%ROWTYPE;
  v_now TIMESTAMPTZ := pg_catalog.clock_timestamp();
BEGIN
  IF p_action IS NULL OR p_action NOT IN ('hide', 'unhide', 'delete') THEN
    RAISE EXCEPTION 'Unsupported review moderation action'
      USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.user_roles AS ur
    JOIN public.roles AS r ON r.id = ur.role_id
    WHERE ur.profile_id = p_admin_profile_id AND r.code = 'admin'
  ) THEN
    RAISE EXCEPTION 'Admin authorization required' USING ERRCODE = '42501';
  END IF;

  SELECT r.* INTO v_review
  FROM public.reviews AS r
  WHERE r.id = p_review_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Review not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_review.deleted_at IS NOT NULL AND p_action <> 'delete' THEN
    RAISE EXCEPTION 'A soft-deleted review cannot be restored'
      USING ERRCODE = '23514';
  END IF;

  IF p_action = 'hide' AND NOT v_review.is_hidden THEN
    UPDATE public.reviews
    SET is_hidden = true, hidden_at = v_now, hidden_by = p_admin_profile_id
    WHERE id = p_review_id
    RETURNING * INTO v_review;
  ELSIF p_action = 'unhide' AND v_review.is_hidden THEN
    UPDATE public.reviews
    SET is_hidden = false, hidden_at = NULL, hidden_by = NULL
    WHERE id = p_review_id
    RETURNING * INTO v_review;
  ELSIF p_action = 'delete' AND v_review.deleted_at IS NULL THEN
    UPDATE public.reviews
    SET deleted_at = v_now,
        deleted_by = p_admin_profile_id,
        is_hidden = true,
        hidden_at = coalesce(hidden_at, v_now),
        hidden_by = coalesce(hidden_by, p_admin_profile_id)
    WHERE id = p_review_id
    RETURNING * INTO v_review;
  ELSE
    RETURN pg_catalog.jsonb_build_object(
      'id', p_review_id,
      'hidden', v_review.is_hidden,
      'deleted', v_review.deleted_at IS NOT NULL,
      'unchanged', true
    );
  END IF;

  INSERT INTO public.review_moderation_events (
    review_id, actor_profile_id, actor_kind, action, note
  )
  VALUES (
    p_review_id,
    p_admin_profile_id,
    'admin',
    CASE p_action
      WHEN 'hide' THEN 'hidden'
      WHEN 'unhide' THEN 'unhidden'
      ELSE 'admin_deleted'
    END,
    nullif(pg_catalog.btrim(p_note), '')
  );

  RETURN pg_catalog.jsonb_build_object(
    'id', v_review.id,
    'hidden', v_review.is_hidden,
    'deleted', v_review.deleted_at IS NOT NULL,
    'deletedAt', v_review.deleted_at
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_update_review_report(
  p_admin_profile_id UUID,
  p_report_id UUID,
  p_status TEXT,
  p_note TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_report public.review_reports%ROWTYPE;
BEGIN
  IF p_status IS NULL OR p_status NOT IN ('resolved', 'dismissed') THEN
    RAISE EXCEPTION 'Unsupported report status'
      USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.user_roles AS ur
    JOIN public.roles AS r ON r.id = ur.role_id
    WHERE ur.profile_id = p_admin_profile_id AND r.code = 'admin'
  ) THEN
    RAISE EXCEPTION 'Admin authorization required' USING ERRCODE = '42501';
  END IF;

  SELECT rr.* INTO v_report
  FROM public.review_reports AS rr
  WHERE rr.id = p_report_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Review report not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_report.status <> p_status THEN
    UPDATE public.review_reports
    SET status = p_status, updated_at = pg_catalog.clock_timestamp()
    WHERE id = p_report_id
    RETURNING * INTO v_report;

    INSERT INTO public.review_moderation_events (
      review_id, report_id, actor_profile_id, actor_kind, action, note
    )
    VALUES (
      v_report.review_id,
      v_report.id,
      p_admin_profile_id,
      'admin',
      CASE p_status
        WHEN 'resolved' THEN 'report_resolved'
        ELSE 'report_dismissed'
      END,
      nullif(pg_catalog.btrim(p_note), '')
    );
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'id', v_report.id, 'status', v_report.status, 'updatedAt', v_report.updated_at
  );
END;
$$;

-- Auth deletion removes PII but retains profile identity, orders and reviews.
CREATE OR REPLACE FUNCTION public.anonymize_profile_before_auth_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.cooks AS c WHERE c.account_id = OLD.id
  ) OR EXISTS (
    SELECT 1 FROM public.delivery_partners AS dp WHERE dp.profile_id = OLD.id
  ) THEN
    RAISE EXCEPTION
      'Cook or delivery-partner account deletion requires its role-specific retention workflow'
      USING ERRCODE = '23514';
  END IF;

  UPDATE public.profiles
  SET full_name = 'Deleted customer',
      phone = NULL,
      email = NULL,
      avatar_url = NULL,
      anonymized_at = pg_catalog.clock_timestamp(),
      updated_at = pg_catalog.clock_timestamp()
  WHERE id = OLD.id;

  UPDATE public.orders
  SET collector_name = 'Deleted customer',
      collector_phone = 'REDACTED',
      kitchen_note = NULL,
      pickup_note = NULL,
      updated_at = pg_catalog.clock_timestamp()
  WHERE user_id = OLD.id;

  WITH anonymized_reviews AS (
    UPDATE public.reviews
    SET author_display_name = 'Deleted customer'
    WHERE author_profile_id = OLD.id
    RETURNING id
  )
  INSERT INTO public.review_moderation_events (
    review_id, actor_profile_id, actor_kind, action
  )
  SELECT id, OLD.id, 'system', 'author_anonymized'
  FROM anonymized_reviews;

  DELETE FROM public.user_roles WHERE profile_id = OLD.id;

  RETURN OLD;
END;
$$;

ALTER FUNCTION public.anonymize_profile_before_auth_delete() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.anonymize_profile_before_auth_delete()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER auth_user_anonymize_profile_before_delete
  BEFORE DELETE ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.anonymize_profile_before_auth_delete();

ALTER FUNCTION public.customer_submit_review(UUID, UUID, TEXT, INTEGER, TEXT, UUID)
  OWNER TO postgres;
ALTER FUNCTION public.customer_soft_delete_review(UUID, UUID) OWNER TO postgres;
ALTER FUNCTION public.customer_report_review(UUID, UUID, TEXT) OWNER TO postgres;
ALTER FUNCTION public.admin_moderate_review(UUID, UUID, TEXT, TEXT) OWNER TO postgres;
ALTER FUNCTION public.admin_update_review_report(UUID, UUID, TEXT, TEXT)
  OWNER TO postgres;

REVOKE ALL ON FUNCTION public.customer_submit_review(UUID, UUID, TEXT, INTEGER, TEXT, UUID)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.customer_soft_delete_review(UUID, UUID)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.customer_report_review(UUID, UUID, TEXT)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_moderate_review(UUID, UUID, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_update_review_report(UUID, UUID, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.customer_submit_review(UUID, UUID, TEXT, INTEGER, TEXT, UUID)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.customer_soft_delete_review(UUID, UUID)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.customer_report_review(UUID, UUID, TEXT)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_moderate_review(UUID, UUID, TEXT, TEXT)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_update_review_report(UUID, UUID, TEXT, TEXT)
  TO service_role;

REVOKE ALL ON TABLE public.reviews, public.review_reports,
  public.review_moderation_events FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.reviews, public.review_reports,
  public.review_moderation_events TO service_role;

COMMIT;
