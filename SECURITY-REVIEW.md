# Aahaa Home Chef Edit Security Review

**Review date:** 2026-11-26
**Scope:** Home Chef photo replacement and Admin Rating implementation, including the latest retry handling. Repository-only review; no files or database state were changed during the review.

## Summary finding

| # | Severity | File | Lines | Vulnerability | Confidence |
|---|----------|------|-------|---------------|------------|
| 1 | 🟡 MEDIUM | `apps/api/database/migrations/20261160000000_admin_home_chef_photo_rating_update.sql`; `apps/web/src/admin/AdminHomeChefsPage.tsx` | 94-100, 123-128; 714-735, 1941-1950 | A retry using a consumed photo claim returns the prior update as success without applying a changed Admin Rating. The UI allows the rating to change before retrying, so it can report success while leaving the earlier rating saved. | 9/10 |

## Checks

| # | Result | Review |
|---|---|---|
| 1 | PASS | `AdminController.updateKitchen` is protected by `AuthGuard` and `AdminGuard`; it passes the authenticated admin identity to `AdminService.updateKitchen`. See `apps/api/src/admin/admin.controller.ts` and `apps/api/src/admin/admin.service.ts`. |
| 2 | PASS (migration-defined) | `admin_update_home_chef_photo_and_rating` revokes execute from `PUBLIC`, `anon`, and `authenticated`, and grants execute to `service_role` in migration 600. Effective production grants are UNKNOWN. |
| 3 | PASS (repository flow) | The upload service validates image content, uses the fixed `kitchen-photos` bucket and a generated path, creates the URL server-side, and registers the upload to the authenticated admin. Migration 530 constrains bucket/path; migration 600 verifies the registered owner and path before replacement. Production Storage configuration and URL behavior are UNKNOWN. |
| 4 | PASS | The photo URL and Admin Rating update, and the upload claim consumption, occur in one database function call and transaction in migration 600. |
| 5 | FAIL | A retry for the same consumed claim returns the existing kitchen result. It does not reapply a changed rating, while the edit form leaves the rating editable after an uncertain outcome. Same-payload retries are idempotent; changed-payload retries can falsely appear successful. |
| 6 | PASS | Definite RPC errors run guarded upload cleanup; cleanup checks ownership and state and does not remove a consumed or non-owned upload. Thrown RPC/network errors are treated as uncertain and retain the upload claim for retry. |
| 7 | PASS | `cooks.admin_rating` is separate from customer `cooks.rating` and `review_count`; the customer-facing UI labels the Admin Rating separately. |
| 8 | PASS (repository chain) | The referenced columns and photo lifecycle RPCs are defined across migrations 530, 540, 560, and 600 (with prerequisite schema in the initial migration). Whether production applied the complete chain in order is UNKNOWN. |
| 9 | PASS | The update RPC modifies only `cooks.admin_rating` and, when a replacement is supplied, `cooks.photo_url`. It does not update kitchen or meal records. |

## Key references

- Route authorization: `apps/api/src/admin/admin.controller.ts` (`updateKitchen`); authentication and role checks in the guards used by that controller.
- Update orchestration and uncertain-result handling: `apps/api/src/admin/admin.service.ts` (`updateKitchen`).
- RPC grants, idempotent consumed-claim handling, atomic update, and column scope: `apps/api/database/migrations/20261160000000_admin_home_chef_photo_rating_update.sql` (`admin_update_home_chef_photo_and_rating`).
- Upload registration, ownership, claim, and cleanup: `apps/api/database/migrations/20261153000000_admin_kitchen_photo_uploads.sql`; create-time claim support: `apps/api/database/migrations/20261154000000_admin_create_home_chef_atomic_photo_claim.sql`.
- Retry behavior and rating edit state: `apps/web/src/admin/AdminHomeChefsPage.tsx`, `apps/web/src/admin/adminKitchenEdit.ts`.
- Service regression coverage: `apps/api/src/admin/admin-kitchen-update.service.spec.ts`.

## Recommendation

**Do not deploy yet.** Resolve the changed-rating retry behavior, then verify the complete migration chain, effective function grants, and Storage bucket/URL configuration in staging. Production migration state, grants, and Storage configuration were not checked and remain unverified.
