-- =============================================================================
-- Aahaa Grocery catalogue kitchen + dishes
-- Migration: 20261208000000_seed_aahaa_grocery_catalogue
--
-- Allows grocery-only carts to sync into the authenticated Meal Bag and
-- order_create_from_cart (same path as meals/snacks).
-- Idempotent upserts for fixed cook/kitchen/dish IDs only.
-- =============================================================================

BEGIN;

DO $$
BEGIN
  IF to_regclass('public.cooks') IS NULL
     OR to_regclass('public.kitchens') IS NULL
     OR to_regclass('public.dishes') IS NULL
     OR to_regclass('public.food_categories') IS NULL THEN
    RAISE EXCEPTION 'Required catalogue tables are missing';
  END IF;
END;
$$;

INSERT INTO public.food_categories (code, name, sort_order)
VALUES ('grocery', 'Grocery', 4)
ON CONFLICT (code) DO UPDATE
SET name = EXCLUDED.name,
    sort_order = EXCLUDED.sort_order;

INSERT INTO public.cooks (
  id,
  account_id,
  display_name,
  blurb,
  offer_label,
  offer_type,
  from_price,
  photo_url,
  has_menu,
  is_verified,
  is_vegetarian,
  rating,
  review_count,
  created_at,
  updated_at
)
VALUES (
  'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a99',
  NULL,
  'Aahaa Grocery',
  'Everyday grocery staples for your journey',
  'Grocery essentials',
  'snacks',
  25.00,
  NULL,
  true,
  true,
  true,
  NULL,
  0,
  '2026-12-08 00:00:01+00',
  '2026-12-08 00:00:01+00'
)
ON CONFLICT (id) DO UPDATE SET
  account_id = COALESCE(public.cooks.account_id, EXCLUDED.account_id),
  display_name = EXCLUDED.display_name,
  blurb = EXCLUDED.blurb,
  offer_label = EXCLUDED.offer_label,
  offer_type = EXCLUDED.offer_type,
  from_price = EXCLUDED.from_price,
  has_menu = EXCLUDED.has_menu,
  is_verified = EXCLUDED.is_verified,
  is_vegetarian = EXCLUDED.is_vegetarian,
  updated_at = EXCLUDED.updated_at;

INSERT INTO public.kitchens (
  id,
  cook_id,
  name,
  tagline,
  created_at,
  updated_at
)
VALUES (
  'b0eebc99-9c0b-4ef8-bb6d-6bb9bd380b99',
  'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a99',
  'Aahaa Grocery',
  'Everyday grocery staples for your journey',
  '2026-12-08 00:00:01+00',
  '2026-12-08 00:00:01+00'
)
ON CONFLICT (id) DO UPDATE SET
  cook_id = EXCLUDED.cook_id,
  name = EXCLUDED.name,
  tagline = EXCLUDED.tagline,
  updated_at = EXCLUDED.updated_at;

-- Keep grocery orderable when kitchen workflow columns exist.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'kitchens'
      AND column_name = 'is_active'
  ) THEN
    UPDATE public.kitchens
    SET is_active = true,
        archived_at = NULL
    WHERE id = 'b0eebc99-9c0b-4ef8-bb6d-6bb9bd380b99';
  END IF;
END;
$$;

WITH cats AS (
  SELECT id AS grocery_id
  FROM public.food_categories
  WHERE code = 'grocery'
),
seed(code, name, price, description, pack_label, sort_order) AS (
  VALUES
    ('rice', 'Rice', 70.00, 'Clean, everyday cooking rice for home meals.', '1 kg', 1),
    ('atta', 'Atta', 55.00, 'Whole wheat atta for soft rotis and chapati.', '1 kg', 2),
    ('oil', 'Oil', 160.00, 'Refined cooking oil for everyday kitchen use.', '1 L', 3),
    ('masoor-dal', 'Masoor Dal', 75.00, 'Split masoor dal, ready for dals and curries.', '500 g', 4),
    ('moong-dal', 'Moong Dal', 85.00, 'Yellow moong dal for light, everyday meals.', '500 g', 5),
    ('toor-dal', 'Toor Dal', 90.00, 'Toor dal for classic South Indian sambar and dal.', '500 g', 6),
    ('ragi-flour', 'Ragi Flour', 60.00, 'Fine ragi flour for porridge, dosas and bhakri.', '500 g', 7),
    ('chilli-powder', 'Chilli Powder', 45.00, 'Ground red chilli powder for everyday seasoning.', '100 g', 8),
    ('salt', 'Salt', 25.00, 'Iodised cooking salt for daily kitchen use.', '1 kg', 9)
)
INSERT INTO public.dishes (
  kitchen_id,
  code,
  name,
  price,
  description,
  spice_level,
  category_id,
  sort_order,
  is_available
)
SELECT
  'b0eebc99-9c0b-4ef8-bb6d-6bb9bd380b99'::uuid,
  seed.code,
  seed.name,
  seed.price,
  seed.description || ' Packed as ' || seed.pack_label || '.',
  NULL,
  cats.grocery_id,
  seed.sort_order,
  true
FROM seed
CROSS JOIN cats
ON CONFLICT (kitchen_id, code) DO UPDATE SET
  name = EXCLUDED.name,
  price = EXCLUDED.price,
  description = EXCLUDED.description,
  category_id = EXCLUDED.category_id,
  sort_order = EXCLUDED.sort_order,
  is_available = EXCLUDED.is_available;

COMMIT;
