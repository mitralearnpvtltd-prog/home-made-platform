-- =============================================================================
-- Aahaa - Public reads for available dish images and tags
-- Migration: 20261159000000_public_available_dish_media_select
--
-- The customer dishes API embeds dish_images and dish_tags while using the
-- public Supabase client. Restrict those reads to available dishes belonging
-- to active kitchens, matching the public kitchen and dish listing rules.
-- =============================================================================

BEGIN;

GRANT SELECT ON TABLE public.dish_images TO anon, authenticated;
GRANT SELECT ON TABLE public.dish_tags TO anon, authenticated;

CREATE POLICY dish_images_select_available_listed_kitchens
  ON public.dish_images
  FOR SELECT
  TO anon, authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.dishes AS d
      INNER JOIN public.kitchens AS k
        ON k.id = d.kitchen_id
      WHERE d.id = dish_images.dish_id
        AND d.is_available IS TRUE
        AND k.is_active IS TRUE
    )
  );

CREATE POLICY dish_tags_select_available_listed_kitchens
  ON public.dish_tags
  FOR SELECT
  TO anon, authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.dishes AS d
      INNER JOIN public.kitchens AS k
        ON k.id = d.kitchen_id
      WHERE d.id = dish_tags.dish_id
        AND d.is_available IS TRUE
        AND k.is_active IS TRUE
    )
  );

COMMIT;
