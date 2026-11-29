# Aahaa Home Chef Edit Security Review

**Review date:** 2026-11-26
**Scope:** Home Chef photo replacement, Admin Rating, and retry handling. Repository-only review; no production database was accessed.

## Historical findings and current disposition

| Finding | Current disposition |
|---|---|
| A changed Admin Rating could be accepted as a successful retry of a consumed photo claim. | **Fixed in repository.** Migration 610 records the Admin Rating with the consumed claim and rejects a different rating. The edit form retains the original request and locks its fields after an uncertain result. |
| A PostgREST fetch failure returned with status `0` could be treated as a definite failure. | **Fixed in repository.** The service treats status-0 RPC results like thrown transport errors: it returns an “outcome unknown” response and skips cleanup. The frontend retains the original token and payload for retry. Confirmed nonzero RPC failures retain guarded cleanup. |
| A claim consumed before migration 610 has no stored original rating. | **Safely rejected; automatic compatibility is not possible.** Migration 610 fails closed for these claims. The current `cooks.admin_rating` cannot prove the original payload because a later rating edit may have changed it. The API reports a legacy-claim conflict; the UI preserves the consumed photo, refreshes the kitchen list, and allows a separate rating-only edit after reopening the kitchen. |
| The report checklist did not reflect the retry remediation. | **Updated in this report.** Historical issues and remaining live checks are now distinguished. |

## Repository checks

| Check | Result | Evidence |
|---|---|---|
| Status-0 and thrown network errors retain the photo claim and original request. | PASS | `AdminService.updateKitchen` checks the RPC response status before failure cleanup; uncertain errors return a retryable message. The UI snapshots the rating/token and resolves retries from that snapshot. Regression tests cover returned status `0` and thrown transport errors. |
| A post-610 retry with a changed Admin Rating is rejected. | PASS | Migration 610 records `consumed_admin_rating` and checks it with `IS DISTINCT FROM`; mismatches raise an error without changing the cook or upload record. |
| A same-payload retry after migration 610 is idempotent. | PASS | Matching consumed claim, kitchen, and rating sets the already-updated path and skips the cook update. |
| A rating-only update can follow a successful photo update. | PASS | The service sends null claim arguments without a photo token; the SQL retains the current `photo_url`. |
| Pre-610 consumed claims are handled without guessing. | PASS (fail-closed recovery) | The original rating was not stored. Migration 610 rejects unrecorded legacy claims; it does not backfill from the possibly changed current rating. The UI refreshes and supports a separate rating-only edit. |
| Admin authorization and RPC permissions remain restricted. | PASS (repository-defined) | The controller remains guarded by `AuthGuard` and `AdminGuard`. The update RPC remains `SECURITY DEFINER`, owned by `postgres`, and executable only by `service_role` per migrations 600 and 610. |
| Unrelated kitchen, meal, customer rating, and review data remain unchanged. | PASS | The update function changes `cooks.admin_rating`, conditionally `cooks.photo_url`, and upload-claim metadata only. |

## Migration and production status

Run the existing migration chain through `20261160000000_admin_home_chef_photo_rating_update` before `20261161000000_admin_home_chef_photo_rating_retry_binding`. Migration 610 replaces the same RPC signature, adds claim metadata, and reasserts the existing service-role-only grants.

**UNKNOWN / not live-verified:** Whether production has applied these migrations, effective function grants, Storage bucket configuration, and whether outstanding pre-610 consumed claims exist. Pre-610 claims will not be automatically replayed; they fail closed so the original rating is never inferred from mutable current data.

## Recommendation

**Do not deploy to production until staging verification is complete.** Apply and verify migrations in order, test both status-0 retry and legacy-claim recovery, and confirm effective grants and Storage behavior. No migration was applied and no production connection was made during this review.
