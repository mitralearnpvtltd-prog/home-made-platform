-- =============================================================================
-- Aahaa — Admin Promotions Phase 1
-- Migration: 20261163000000_admin_promotions
--
-- Adds admin-managed promotion configuration, permanent coupon-code history,
-- and a private usage-history foundation. Usage rows are not written by this
-- phase; checkout, orders, and payment lifecycles are unchanged.
-- =============================================================================

BEGIN;

CREATE TABLE public.promotions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL
    CONSTRAINT promotions_name_valid
      CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  description TEXT
    CONSTRAINT promotions_description_valid
      CHECK (
        description IS NULL
        OR char_length(btrim(description)) BETWEEN 1 AND 1000
      ),
  promotion_type TEXT NOT NULL
    CONSTRAINT promotions_type_valid
      CHECK (promotion_type IN ('coupon', 'automatic')),
  discount_type TEXT NOT NULL
    CONSTRAINT promotions_discount_type_valid
      CHECK (discount_type IN ('percentage', 'fixed_amount')),
  discount_value NUMERIC(12, 2) NOT NULL
    CONSTRAINT promotions_discount_value_valid
      CHECK (
        discount_value > 0
        AND (discount_type <> 'percentage' OR discount_value <= 100)
      ),
  maximum_discount_cap NUMERIC(12, 2)
    CONSTRAINT promotions_discount_cap_valid
      CHECK (
        maximum_discount_cap IS NULL
        OR (discount_type = 'percentage' AND maximum_discount_cap > 0)
      ),
  target_audience TEXT NOT NULL
    CONSTRAINT promotions_audience_valid
      CHECK (target_audience IN ('all', 'new', 'existing')),
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  is_enabled BOOLEAN NOT NULL DEFAULT false,
  overall_usage_limit INTEGER
    CONSTRAINT promotions_overall_limit_valid
      CHECK (overall_usage_limit IS NULL OR overall_usage_limit > 0),
  per_customer_usage_limit INTEGER
    CONSTRAINT promotions_customer_limit_valid
      CHECK (per_customer_usage_limit IS NULL OR per_customer_usage_limit > 0),
  archived_at TIMESTAMPTZ,
  created_by_profile_id UUID
    REFERENCES public.profiles (id) ON DELETE SET NULL,
  updated_by_profile_id UUID
    REFERENCES public.profiles (id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT promotions_schedule_valid CHECK (starts_at < ends_at),
  CONSTRAINT promotions_archived_disabled
    CHECK (archived_at IS NULL OR NOT is_enabled)
);

CREATE INDEX promotions_created_at_idx
  ON public.promotions (created_at DESC, id);

CREATE INDEX promotions_enabled_window_idx
  ON public.promotions (starts_at, ends_at)
  WHERE is_enabled AND archived_at IS NULL;

CREATE INDEX promotions_filter_idx
  ON public.promotions (promotion_type, discount_type, target_audience)
  WHERE archived_at IS NULL;

CREATE TRIGGER promotions_set_updated_at
  BEFORE UPDATE ON public.promotions
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE public.promotion_coupon_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  promotion_id UUID NOT NULL
    REFERENCES public.promotions (id) ON DELETE RESTRICT,
  canonical_code TEXT NOT NULL
    CONSTRAINT promotion_coupon_codes_format_valid
      CHECK (
        canonical_code = upper(btrim(canonical_code))
        AND canonical_code ~ '^[A-Z0-9-]{1,40}$'
      ),
  created_by_profile_id UUID
    REFERENCES public.profiles (id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  retired_at TIMESTAMPTZ,
  CONSTRAINT promotion_coupon_codes_canonical_unique UNIQUE (canonical_code)
);

CREATE UNIQUE INDEX promotion_coupon_codes_one_current_per_promotion_uidx
  ON public.promotion_coupon_codes (promotion_id)
  WHERE retired_at IS NULL;

CREATE INDEX promotion_coupon_codes_promotion_history_idx
  ON public.promotion_coupon_codes (promotion_id, created_at);

CREATE TABLE public.promotion_order_usages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  promotion_id UUID NOT NULL
    REFERENCES public.promotions (id) ON DELETE RESTRICT,
  order_id UUID
    REFERENCES public.orders (id) ON DELETE SET NULL,
  order_id_snapshot UUID NOT NULL,
  customer_key TEXT NOT NULL
    CONSTRAINT promotion_order_usages_customer_key_valid
      CHECK (char_length(btrim(customer_key)) BETWEEN 1 AND 128),
  promotion_name_snapshot TEXT NOT NULL
    CONSTRAINT promotion_order_usages_name_valid
      CHECK (char_length(btrim(promotion_name_snapshot)) BETWEEN 1 AND 120),
  coupon_code_snapshot TEXT
    CONSTRAINT promotion_order_usages_code_valid
      CHECK (
        coupon_code_snapshot IS NULL
        OR (
          coupon_code_snapshot = upper(btrim(coupon_code_snapshot))
          AND coupon_code_snapshot ~ '^[A-Z0-9-]{1,40}$'
        )
      ),
  promotion_type_snapshot TEXT NOT NULL
    CONSTRAINT promotion_order_usages_type_valid
      CHECK (promotion_type_snapshot IN ('coupon', 'automatic')),
  discount_type_snapshot TEXT NOT NULL
    CONSTRAINT promotion_order_usages_discount_type_valid
      CHECK (discount_type_snapshot IN ('percentage', 'fixed_amount')),
  discount_value_snapshot NUMERIC(12, 2) NOT NULL
    CONSTRAINT promotion_order_usages_discount_value_valid
      CHECK (
        discount_value_snapshot > 0
        AND (
          discount_type_snapshot <> 'percentage'
          OR discount_value_snapshot <= 100
        )
      ),
  discount_amount NUMERIC(12, 2) NOT NULL
    CONSTRAINT promotion_order_usages_amount_valid CHECK (discount_amount > 0),
  state TEXT NOT NULL DEFAULT 'reserved'
    CONSTRAINT promotion_order_usages_state_valid
      CHECK (state IN ('reserved', 'redeemed', 'released')),
  reserved_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  redeemed_at TIMESTAMPTZ,
  released_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT promotion_order_usages_order_unique UNIQUE (order_id),
  CONSTRAINT promotion_order_usages_state_timestamps_valid
    CHECK (
      (state = 'reserved' AND redeemed_at IS NULL AND released_at IS NULL)
      OR (state = 'redeemed' AND redeemed_at IS NOT NULL AND released_at IS NULL)
      OR (state = 'released' AND released_at IS NOT NULL AND redeemed_at IS NULL)
    )
);

CREATE INDEX promotion_order_usages_promotion_state_idx
  ON public.promotion_order_usages (promotion_id, state, reserved_at);

CREATE INDEX promotion_order_usages_customer_state_idx
  ON public.promotion_order_usages (promotion_id, customer_key, state);

CREATE INDEX promotion_order_usages_order_snapshot_idx
  ON public.promotion_order_usages (order_id_snapshot);

COMMENT ON TABLE public.promotions IS
  'Admin-managed promotion configuration. Usage limits are configuration only until checkout integration is implemented.';
COMMENT ON TABLE public.promotion_coupon_codes IS
  'Append-only coupon code history. Retired codes remain reserved permanently and cannot be reused.';
COMMENT ON TABLE public.promotion_order_usages IS
  'Private promotion usage-history foundation. Phase 1 does not create or transition usage records.';

ALTER TABLE public.promotions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.promotion_coupon_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.promotion_order_usages ENABLE ROW LEVEL SECURITY;

REVOKE ALL PRIVILEGES ON TABLE
  public.promotions,
  public.promotion_coupon_codes,
  public.promotion_order_usages
FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT ON TABLE
  public.promotions,
  public.promotion_coupon_codes,
  public.promotion_order_usages
TO service_role;

CREATE OR REPLACE FUNCTION public.admin_promotions_assert_admin(
  p_actor_profile_id UUID
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_actor_profile_id IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.user_roles AS ur
    JOIN public.roles AS r ON r.id = ur.role_id
    WHERE ur.profile_id = p_actor_profile_id
      AND r.code = 'admin'
  ) THEN
    RAISE EXCEPTION 'administrator authorization required'
      USING ERRCODE = '42501';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_promotions_validate_input(
  p_name TEXT,
  p_description TEXT,
  p_promotion_type TEXT,
  p_coupon_code TEXT,
  p_discount_type TEXT,
  p_discount_value NUMERIC,
  p_maximum_discount_cap NUMERIC,
  p_target_audience TEXT,
  p_starts_at TIMESTAMPTZ,
  p_ends_at TIMESTAMPTZ,
  p_overall_usage_limit INTEGER,
  p_per_customer_usage_limit INTEGER
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_name IS NULL OR char_length(btrim(p_name)) NOT BETWEEN 1 AND 120 THEN
    RAISE EXCEPTION 'name must contain 1 to 120 characters'
      USING ERRCODE = '22023';
  END IF;
  IF p_description IS NOT NULL
     AND char_length(btrim(p_description)) NOT BETWEEN 1 AND 1000 THEN
    RAISE EXCEPTION 'description must contain 1 to 1000 characters'
      USING ERRCODE = '22023';
  END IF;
  IF p_promotion_type IS NULL
     OR p_promotion_type NOT IN ('coupon', 'automatic') THEN
    RAISE EXCEPTION 'invalid promotion_type' USING ERRCODE = '22023';
  END IF;
  IF p_discount_type IS NULL
     OR p_discount_type NOT IN ('percentage', 'fixed_amount') THEN
    RAISE EXCEPTION 'invalid discount_type' USING ERRCODE = '22023';
  END IF;
  IF p_target_audience IS NULL
     OR p_target_audience NOT IN ('all', 'new', 'existing') THEN
    RAISE EXCEPTION 'invalid target_audience' USING ERRCODE = '22023';
  END IF;
  IF p_discount_value IS NULL OR p_discount_value <= 0
     OR p_discount_value <> round(p_discount_value, 2)
     OR (p_discount_type = 'percentage' AND p_discount_value > 100) THEN
    RAISE EXCEPTION 'discount_value is outside the allowed range'
      USING ERRCODE = '22023';
  END IF;
  IF p_maximum_discount_cap IS NOT NULL
     AND (
       p_discount_type <> 'percentage'
       OR p_maximum_discount_cap <= 0
       OR p_maximum_discount_cap <> round(p_maximum_discount_cap, 2)
     ) THEN
    RAISE EXCEPTION 'maximum_discount_cap is only valid for percentage discounts and must be positive'
      USING ERRCODE = '22023';
  END IF;
  IF p_overall_usage_limit IS NOT NULL AND p_overall_usage_limit <= 0 THEN
    RAISE EXCEPTION 'overall_usage_limit must be a positive whole number'
      USING ERRCODE = '22023';
  END IF;
  IF p_per_customer_usage_limit IS NOT NULL
     AND p_per_customer_usage_limit <= 0 THEN
    RAISE EXCEPTION 'per_customer_usage_limit must be a positive whole number'
      USING ERRCODE = '22023';
  END IF;
  IF p_starts_at IS NULL OR p_ends_at IS NULL OR p_starts_at >= p_ends_at THEN
    RAISE EXCEPTION 'starts_at must be before ends_at'
      USING ERRCODE = '22023';
  END IF;
  IF p_promotion_type = 'coupon' THEN
    IF p_coupon_code IS NULL
       OR p_coupon_code !~ '^[A-Z0-9-]{1,40}$' THEN
      RAISE EXCEPTION 'coupon promotions require a valid uppercase coupon code'
        USING ERRCODE = '22023';
    END IF;
  ELSIF p_coupon_code IS NOT NULL THEN
    RAISE EXCEPTION 'automatic promotions cannot have a coupon code'
      USING ERRCODE = '22023';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_promotions_record_json(
  p_promotion_id UUID,
  p_include_code_history BOOLEAN DEFAULT false
)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'id', p.id,
    'name', p.name,
    'description', p.description,
    'promotionType', p.promotion_type,
    'couponCode', current_code.canonical_code,
    'couponCodeHistory',
      CASE
        WHEN COALESCE(p_include_code_history, false) THEN
          COALESCE(code_history.items, '[]'::JSONB)
        ELSE '[]'::JSONB
      END,
    'discountType', p.discount_type,
    'discountValue', p.discount_value,
    'maximumDiscountCap', p.maximum_discount_cap,
    'targetAudience', p.target_audience,
    'startsAt', p.starts_at,
    'endsAt', p.ends_at,
    'isEnabled', p.is_enabled,
    'overallUsageLimit', p.overall_usage_limit,
    'perCustomerUsageLimit', p.per_customer_usage_limit,
    'archivedAt', p.archived_at,
    'status',
      CASE
        WHEN p.archived_at IS NOT NULL THEN 'archived'
        WHEN p.ends_at <= now() THEN 'expired'
        WHEN NOT p.is_enabled THEN 'draft'
        WHEN p.starts_at > now() THEN 'scheduled'
        ELSE 'active'
      END,
    'createdAt', p.created_at,
    'updatedAt', p.updated_at
  )
  FROM public.promotions AS p
  LEFT JOIN LATERAL (
    SELECT c.canonical_code
    FROM public.promotion_coupon_codes AS c
    WHERE c.promotion_id = p.id
      AND c.retired_at IS NULL
    LIMIT 1
  ) AS current_code ON true
  LEFT JOIN LATERAL (
    SELECT jsonb_agg(
      jsonb_build_object(
        'code', c.canonical_code,
        'createdAt', c.created_at,
        'retiredAt', c.retired_at
      )
      ORDER BY c.created_at ASC, c.id ASC
    ) AS items
    FROM public.promotion_coupon_codes AS c
    WHERE c.promotion_id = p.id
  ) AS code_history ON true
  WHERE p.id = p_promotion_id;
$$;

CREATE OR REPLACE FUNCTION public.admin_promotions_list(
  p_actor_profile_id UUID,
  p_search TEXT DEFAULT NULL,
  p_status TEXT DEFAULT NULL,
  p_promotion_type TEXT DEFAULT NULL,
  p_discount_type TEXT DEFAULT NULL,
  p_target_audience TEXT DEFAULT NULL,
  p_include_archived BOOLEAN DEFAULT false,
  p_page INTEGER DEFAULT 1,
  p_page_size INTEGER DEFAULT 25
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_now TIMESTAMPTZ := now();
  v_search TEXT := lower(btrim(COALESCE(p_search, '')));
  v_total BIGINT;
  v_items JSONB;
BEGIN
  PERFORM public.admin_promotions_assert_admin(p_actor_profile_id);

  IF p_page IS NULL OR p_page NOT BETWEEN 1 AND 10000
     OR p_page_size IS NULL OR p_page_size NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'invalid pagination values' USING ERRCODE = '22023';
  END IF;
  IF p_status IS NOT NULL
     AND p_status NOT IN ('all', 'active', 'scheduled', 'expired', 'draft', 'archived') THEN
    RAISE EXCEPTION 'invalid status filter' USING ERRCODE = '22023';
  END IF;
  IF p_promotion_type IS NOT NULL
     AND p_promotion_type NOT IN ('coupon', 'automatic') THEN
    RAISE EXCEPTION 'invalid promotion_type filter' USING ERRCODE = '22023';
  END IF;
  IF p_discount_type IS NOT NULL
     AND p_discount_type NOT IN ('percentage', 'fixed_amount') THEN
    RAISE EXCEPTION 'invalid discount_type filter' USING ERRCODE = '22023';
  END IF;
  IF p_target_audience IS NOT NULL
     AND p_target_audience NOT IN ('all', 'new', 'existing') THEN
    RAISE EXCEPTION 'invalid target_audience filter' USING ERRCODE = '22023';
  END IF;

  WITH filtered AS (
    SELECT p.id, p.created_at
    FROM public.promotions AS p
    WHERE (
        COALESCE(p_include_archived, false)
        OR p.archived_at IS NULL
        OR p_status = 'archived'
      )
      AND (p_status IS DISTINCT FROM 'archived' OR p.archived_at IS NOT NULL)
      AND (
        v_search = ''
        OR strpos(lower(p.name), v_search) > 0
        OR EXISTS (
          SELECT 1
          FROM public.promotion_coupon_codes AS c
          WHERE c.promotion_id = p.id
            AND c.retired_at IS NULL
            AND strpos(lower(c.canonical_code), v_search) > 0
        )
      )
      AND (p_promotion_type IS NULL OR p.promotion_type = p_promotion_type)
      AND (p_discount_type IS NULL OR p.discount_type = p_discount_type)
      AND (p_target_audience IS NULL OR p.target_audience = p_target_audience)
      AND (
        p_status IS NULL OR p_status = 'all'
        OR (
          p_status = 'active'
          AND p.archived_at IS NULL
          AND p.is_enabled
          AND p.starts_at <= v_now
          AND p.ends_at > v_now
        )
        OR (
          p_status = 'scheduled'
          AND p.archived_at IS NULL
          AND p.is_enabled
          AND p.starts_at > v_now
          AND p.ends_at > v_now
        )
        OR (
          p_status = 'expired'
          AND p.archived_at IS NULL
          AND p.ends_at <= v_now
        )
        OR (
          p_status = 'draft'
          AND p.archived_at IS NULL
          AND NOT p.is_enabled
          AND p.ends_at > v_now
        )
        OR (p_status = 'archived' AND p.archived_at IS NOT NULL)
      )
  )
  SELECT count(*) INTO v_total FROM filtered;

  WITH filtered AS (
    SELECT p.id, p.created_at
    FROM public.promotions AS p
    WHERE (
        COALESCE(p_include_archived, false)
        OR p.archived_at IS NULL
        OR p_status = 'archived'
      )
      AND (p_status IS DISTINCT FROM 'archived' OR p.archived_at IS NOT NULL)
      AND (
        v_search = ''
        OR strpos(lower(p.name), v_search) > 0
        OR EXISTS (
          SELECT 1
          FROM public.promotion_coupon_codes AS c
          WHERE c.promotion_id = p.id
            AND c.retired_at IS NULL
            AND strpos(lower(c.canonical_code), v_search) > 0
        )
      )
      AND (p_promotion_type IS NULL OR p.promotion_type = p_promotion_type)
      AND (p_discount_type IS NULL OR p.discount_type = p_discount_type)
      AND (p_target_audience IS NULL OR p.target_audience = p_target_audience)
      AND (
        p_status IS NULL OR p_status = 'all'
        OR (
          p_status = 'active'
          AND p.archived_at IS NULL
          AND p.is_enabled
          AND p.starts_at <= v_now
          AND p.ends_at > v_now
        )
        OR (
          p_status = 'scheduled'
          AND p.archived_at IS NULL
          AND p.is_enabled
          AND p.starts_at > v_now
          AND p.ends_at > v_now
        )
        OR (
          p_status = 'expired'
          AND p.archived_at IS NULL
          AND p.ends_at <= v_now
        )
        OR (
          p_status = 'draft'
          AND p.archived_at IS NULL
          AND NOT p.is_enabled
          AND p.ends_at > v_now
        )
        OR (p_status = 'archived' AND p.archived_at IS NOT NULL)
      )
  ),
  page_rows AS (
    SELECT f.id, f.created_at
    FROM filtered AS f
    ORDER BY f.created_at DESC, f.id
    LIMIT p_page_size
    OFFSET ((p_page - 1) * p_page_size)
  )
  SELECT COALESCE(
    jsonb_agg(
      public.admin_promotions_record_json(page_rows.id, false)
      ORDER BY page_rows.created_at DESC, page_rows.id
    ),
    '[]'::JSONB
  )
  INTO v_items
  FROM page_rows;

  RETURN jsonb_build_object(
    'items', v_items,
    'page', p_page,
    'pageSize', p_page_size,
    'total', v_total,
    'totalPages', CASE
      WHEN v_total = 0 THEN 0
      ELSE ceil(v_total::NUMERIC / p_page_size)::INTEGER
    END
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_promotions_create(
  p_actor_profile_id UUID,
  p_name TEXT,
  p_description TEXT,
  p_promotion_type TEXT,
  p_coupon_code TEXT,
  p_discount_type TEXT,
  p_discount_value NUMERIC,
  p_maximum_discount_cap NUMERIC,
  p_target_audience TEXT,
  p_starts_at TIMESTAMPTZ,
  p_ends_at TIMESTAMPTZ,
  p_is_enabled BOOLEAN,
  p_overall_usage_limit INTEGER,
  p_per_customer_usage_limit INTEGER
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_promotion_id UUID;
  v_coupon_code TEXT := NULLIF(upper(btrim(COALESCE(p_coupon_code, ''))), '');
  v_description TEXT := NULLIF(btrim(COALESCE(p_description, '')), '');
BEGIN
  PERFORM public.admin_promotions_assert_admin(p_actor_profile_id);
  IF p_is_enabled IS NULL THEN
    RAISE EXCEPTION 'is_enabled is required' USING ERRCODE = '22023';
  END IF;
  PERFORM public.admin_promotions_validate_input(
    p_name,
    v_description,
    p_promotion_type,
    v_coupon_code,
    p_discount_type,
    p_discount_value,
    p_maximum_discount_cap,
    p_target_audience,
    p_starts_at,
    p_ends_at,
    p_overall_usage_limit,
    p_per_customer_usage_limit
  );
  IF COALESCE(p_is_enabled, false) AND p_ends_at <= now() THEN
    RAISE EXCEPTION 'an ended promotion cannot be enabled'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.promotions (
    name,
    description,
    promotion_type,
    discount_type,
    discount_value,
    maximum_discount_cap,
    target_audience,
    starts_at,
    ends_at,
    is_enabled,
    overall_usage_limit,
    per_customer_usage_limit,
    created_by_profile_id,
    updated_by_profile_id
  )
  VALUES (
    btrim(p_name),
    v_description,
    p_promotion_type,
    p_discount_type,
    p_discount_value,
    p_maximum_discount_cap,
    p_target_audience,
    p_starts_at,
    p_ends_at,
    COALESCE(p_is_enabled, false),
    p_overall_usage_limit,
    p_per_customer_usage_limit,
    p_actor_profile_id,
    p_actor_profile_id
  )
  RETURNING id INTO v_promotion_id;

  IF v_coupon_code IS NOT NULL THEN
    INSERT INTO public.promotion_coupon_codes (
      promotion_id,
      canonical_code,
      created_by_profile_id
    )
    VALUES (v_promotion_id, v_coupon_code, p_actor_profile_id);
  END IF;

  RETURN public.admin_promotions_record_json(v_promotion_id, true);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_promotions_update(
  p_actor_profile_id UUID,
  p_promotion_id UUID,
  p_expected_updated_at TIMESTAMPTZ,
  p_name TEXT,
  p_description TEXT,
  p_promotion_type TEXT,
  p_coupon_code TEXT,
  p_discount_type TEXT,
  p_discount_value NUMERIC,
  p_maximum_discount_cap NUMERIC,
  p_target_audience TEXT,
  p_starts_at TIMESTAMPTZ,
  p_ends_at TIMESTAMPTZ,
  p_is_enabled BOOLEAN,
  p_overall_usage_limit INTEGER,
  p_per_customer_usage_limit INTEGER
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_promotion public.promotions%ROWTYPE;
  v_coupon_code TEXT := NULLIF(upper(btrim(COALESCE(p_coupon_code, ''))), '');
  v_description TEXT := NULLIF(btrim(COALESCE(p_description, '')), '');
  v_current_code TEXT;
  v_has_redeemed_usage BOOLEAN;
  v_now TIMESTAMPTZ := now();
BEGIN
  PERFORM public.admin_promotions_assert_admin(p_actor_profile_id);
  IF p_is_enabled IS NULL THEN
    RAISE EXCEPTION 'is_enabled is required' USING ERRCODE = '22023';
  END IF;
  PERFORM public.admin_promotions_validate_input(
    p_name,
    v_description,
    p_promotion_type,
    v_coupon_code,
    p_discount_type,
    p_discount_value,
    p_maximum_discount_cap,
    p_target_audience,
    p_starts_at,
    p_ends_at,
    p_overall_usage_limit,
    p_per_customer_usage_limit
  );

  SELECT *
  INTO v_promotion
  FROM public.promotions
  WHERE id = p_promotion_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'promotion not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_promotion.archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'archived promotions cannot be edited'
      USING ERRCODE = '55000';
  END IF;
  IF p_expected_updated_at IS NULL
     OR p_expected_updated_at <> v_promotion.updated_at THEN
    RAISE EXCEPTION 'promotion changed since it was loaded; refresh and retry'
      USING ERRCODE = '40001';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.promotion_order_usages AS u
    WHERE u.promotion_id = p_promotion_id
      AND u.state = 'redeemed'
  )
  INTO v_has_redeemed_usage;

  IF v_has_redeemed_usage
     AND (
       v_promotion.discount_type <> p_discount_type
       OR v_promotion.discount_value <> p_discount_value
       OR v_promotion.maximum_discount_cap
          IS DISTINCT FROM p_maximum_discount_cap
       OR v_promotion.target_audience <> p_target_audience
     ) THEN
    RAISE EXCEPTION 'discount type, discount value, maximum discount cap, and target audience cannot change after a redeemed usage'
      USING ERRCODE = '55000';
  END IF;

  SELECT c.canonical_code
  INTO v_current_code
  FROM public.promotion_coupon_codes AS c
  WHERE c.promotion_id = p_promotion_id
    AND c.retired_at IS NULL
  FOR UPDATE;

  IF v_current_code IS DISTINCT FROM v_coupon_code THEN
    UPDATE public.promotion_coupon_codes
    SET retired_at = v_now
    WHERE promotion_id = p_promotion_id
      AND retired_at IS NULL;

    IF v_coupon_code IS NOT NULL THEN
      INSERT INTO public.promotion_coupon_codes (
        promotion_id,
        canonical_code,
        created_by_profile_id
      )
      VALUES (p_promotion_id, v_coupon_code, p_actor_profile_id);
    END IF;
  END IF;

  UPDATE public.promotions
  SET
    name = btrim(p_name),
    description = v_description,
    promotion_type = p_promotion_type,
    discount_type = p_discount_type,
    discount_value = p_discount_value,
    maximum_discount_cap = p_maximum_discount_cap,
    target_audience = p_target_audience,
    starts_at = p_starts_at,
    ends_at = p_ends_at,
    is_enabled = COALESCE(p_is_enabled, false),
    overall_usage_limit = p_overall_usage_limit,
    per_customer_usage_limit = p_per_customer_usage_limit,
    updated_by_profile_id = p_actor_profile_id
  WHERE id = p_promotion_id;

  RETURN public.admin_promotions_record_json(p_promotion_id, true);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_promotions_enable(
  p_actor_profile_id UUID,
  p_promotion_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_promotion public.promotions%ROWTYPE;
BEGIN
  PERFORM public.admin_promotions_assert_admin(p_actor_profile_id);
  SELECT *
  INTO v_promotion
  FROM public.promotions
  WHERE id = p_promotion_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'promotion not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_promotion.archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'archived promotions cannot be enabled'
      USING ERRCODE = '55000';
  END IF;
  IF v_promotion.ends_at <= now() THEN
    RAISE EXCEPTION 'an ended promotion cannot be enabled'
      USING ERRCODE = '22023';
  END IF;
  IF v_promotion.promotion_type = 'coupon' AND NOT EXISTS (
    SELECT 1
    FROM public.promotion_coupon_codes AS c
    WHERE c.promotion_id = p_promotion_id
      AND c.retired_at IS NULL
  ) THEN
    RAISE EXCEPTION 'coupon promotion requires a current coupon code'
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.promotions
  SET is_enabled = true, updated_by_profile_id = p_actor_profile_id
  WHERE id = p_promotion_id;
  RETURN public.admin_promotions_record_json(p_promotion_id, true);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_promotions_disable(
  p_actor_profile_id UUID,
  p_promotion_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_promotion public.promotions%ROWTYPE;
BEGIN
  PERFORM public.admin_promotions_assert_admin(p_actor_profile_id);
  SELECT *
  INTO v_promotion
  FROM public.promotions
  WHERE id = p_promotion_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'promotion not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_promotion.archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'archived promotions cannot be changed'
      USING ERRCODE = '55000';
  END IF;

  UPDATE public.promotions
  SET is_enabled = false, updated_by_profile_id = p_actor_profile_id
  WHERE id = p_promotion_id;
  RETURN public.admin_promotions_record_json(p_promotion_id, true);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_promotions_archive(
  p_actor_profile_id UUID,
  p_promotion_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_promotion public.promotions%ROWTYPE;
  v_now TIMESTAMPTZ := now();
BEGIN
  PERFORM public.admin_promotions_assert_admin(p_actor_profile_id);
  SELECT *
  INTO v_promotion
  FROM public.promotions
  WHERE id = p_promotion_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'promotion not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_promotion.archived_at IS NOT NULL THEN
    RETURN public.admin_promotions_record_json(p_promotion_id, true);
  END IF;

  UPDATE public.promotions
  SET
    is_enabled = false,
    archived_at = v_now,
    updated_by_profile_id = p_actor_profile_id
  WHERE id = p_promotion_id;

  UPDATE public.promotion_coupon_codes
  SET retired_at = v_now
  WHERE promotion_id = p_promotion_id
    AND retired_at IS NULL;

  RETURN public.admin_promotions_record_json(p_promotion_id, true);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_promotions_preserve_promotion_history()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'promotions cannot be deleted; archive them instead'
      USING ERRCODE = '55000';
  END IF;
  IF OLD.archived_at IS NOT NULL
     AND NEW.archived_at IS DISTINCT FROM OLD.archived_at THEN
    RAISE EXCEPTION 'archived promotions cannot be restored'
      USING ERRCODE = '55000';
  END IF;
  IF NEW.archived_at IS NOT NULL AND NEW.is_enabled THEN
    RAISE EXCEPTION 'archived promotions must be disabled'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER promotions_preserve_history
  BEFORE UPDATE OR DELETE ON public.promotions
  FOR EACH ROW
  EXECUTE FUNCTION public.admin_promotions_preserve_promotion_history();

CREATE OR REPLACE FUNCTION public.admin_promotions_preserve_coupon_history()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'coupon codes cannot be deleted'
      USING ERRCODE = '55000';
  END IF;
  IF OLD.promotion_id IS DISTINCT FROM NEW.promotion_id
     OR OLD.canonical_code IS DISTINCT FROM NEW.canonical_code
     OR OLD.created_at IS DISTINCT FROM NEW.created_at
     OR (
       OLD.created_by_profile_id IS DISTINCT FROM NEW.created_by_profile_id
       AND NOT (
         OLD.created_by_profile_id IS NOT NULL
         AND NEW.created_by_profile_id IS NULL
       )
     ) THEN
    RAISE EXCEPTION 'coupon history is immutable except for one-way retirement'
      USING ERRCODE = '55000';
  END IF;
  IF OLD.retired_at IS DISTINCT FROM NEW.retired_at THEN
    IF OLD.retired_at IS NULL AND NEW.retired_at IS NOT NULL THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'coupon retirement cannot be reversed'
      USING ERRCODE = '55000';
  END IF;
  IF OLD.created_by_profile_id IS DISTINCT FROM NEW.created_by_profile_id THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'coupon history is immutable except for one-way retirement'
    USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER promotion_coupon_codes_preserve_history
  BEFORE UPDATE OR DELETE ON public.promotion_coupon_codes
  FOR EACH ROW
  EXECUTE FUNCTION public.admin_promotions_preserve_coupon_history();

CREATE OR REPLACE FUNCTION public.admin_promotions_preserve_usage_history()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'promotion usage history cannot be deleted'
      USING ERRCODE = '55000';
  END IF;
  IF OLD.id IS DISTINCT FROM NEW.id
     OR OLD.promotion_id IS DISTINCT FROM NEW.promotion_id
     OR OLD.order_id_snapshot IS DISTINCT FROM NEW.order_id_snapshot
     OR (
       OLD.order_id IS DISTINCT FROM NEW.order_id
       AND NOT (OLD.order_id IS NOT NULL AND NEW.order_id IS NULL)
     )
     OR OLD.customer_key IS DISTINCT FROM NEW.customer_key
     OR OLD.promotion_name_snapshot IS DISTINCT FROM NEW.promotion_name_snapshot
     OR OLD.coupon_code_snapshot IS DISTINCT FROM NEW.coupon_code_snapshot
     OR OLD.promotion_type_snapshot IS DISTINCT FROM NEW.promotion_type_snapshot
     OR OLD.discount_type_snapshot IS DISTINCT FROM NEW.discount_type_snapshot
     OR OLD.discount_value_snapshot IS DISTINCT FROM NEW.discount_value_snapshot
     OR OLD.discount_amount IS DISTINCT FROM NEW.discount_amount
     OR OLD.reserved_at IS DISTINCT FROM NEW.reserved_at
     OR OLD.created_at IS DISTINCT FROM NEW.created_at THEN
    RAISE EXCEPTION 'promotion usage snapshots are immutable'
      USING ERRCODE = '55000';
  END IF;
  IF OLD.state = NEW.state
     AND OLD.state IN ('reserved', 'redeemed', 'released')
     AND (
       OLD.order_id IS NOT DISTINCT FROM NEW.order_id
       OR (OLD.order_id IS NOT NULL AND NEW.order_id IS NULL)
     )
     AND OLD.redeemed_at IS NOT DISTINCT FROM NEW.redeemed_at
     AND OLD.released_at IS NOT DISTINCT FROM NEW.released_at THEN
    RETURN NEW;
  END IF;
  IF OLD.state <> 'reserved'
     OR NEW.state NOT IN ('redeemed', 'released') THEN
    RAISE EXCEPTION 'promotion usage can only transition from reserved to redeemed or released'
      USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER promotion_order_usages_preserve_history
  BEFORE UPDATE OR DELETE ON public.promotion_order_usages
  FOR EACH ROW
  EXECUTE FUNCTION public.admin_promotions_preserve_usage_history();

ALTER FUNCTION public.admin_promotions_assert_admin(UUID) OWNER TO postgres;
ALTER FUNCTION public.admin_promotions_validate_input(TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, INTEGER, INTEGER) OWNER TO postgres;
ALTER FUNCTION public.admin_promotions_record_json(UUID, BOOLEAN) OWNER TO postgres;
ALTER FUNCTION public.admin_promotions_list(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, INTEGER, INTEGER) OWNER TO postgres;
ALTER FUNCTION public.admin_promotions_create(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, BOOLEAN, INTEGER, INTEGER) OWNER TO postgres;
ALTER FUNCTION public.admin_promotions_update(UUID, UUID, TIMESTAMPTZ, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, BOOLEAN, INTEGER, INTEGER) OWNER TO postgres;
ALTER FUNCTION public.admin_promotions_enable(UUID, UUID) OWNER TO postgres;
ALTER FUNCTION public.admin_promotions_disable(UUID, UUID) OWNER TO postgres;
ALTER FUNCTION public.admin_promotions_archive(UUID, UUID) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.admin_promotions_assert_admin(UUID) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.admin_promotions_validate_input(TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.admin_promotions_record_json(UUID, BOOLEAN) FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_promotions_list(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_promotions_create(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, BOOLEAN, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_promotions_update(UUID, UUID, TIMESTAMPTZ, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, BOOLEAN, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_promotions_enable(UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_promotions_disable(UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_promotions_archive(UUID, UUID) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.admin_promotions_list(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, INTEGER, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_promotions_create(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, BOOLEAN, INTEGER, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_promotions_update(UUID, UUID, TIMESTAMPTZ, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, BOOLEAN, INTEGER, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_promotions_enable(UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_promotions_disable(UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_promotions_archive(UUID, UUID) TO service_role;

COMMIT;
