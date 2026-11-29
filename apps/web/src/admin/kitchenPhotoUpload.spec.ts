/**
 * Frontend pure-helper tests (not React renderer / not live Storage).
 * Run via: npx --prefix ../api jest --rootDir . --testRegex kitchenPhotoUpload\\.spec\\.ts
 * when a web test runner is unavailable.
 */
import {
  canSubmitHomeChefCreate,
  isAcceptedKitchenPhotoFile,
  KITCHEN_PHOTO_MAX_BYTES,
} from "./kitchenPhotoUpload";

describe("kitchenPhotoUpload helpers (frontend unit — mocked)", () => {
  it("accepts jpeg/png/webp under 5 MB", () => {
    expect(
      isAcceptedKitchenPhotoFile({ type: "image/jpeg", size: 1024 }),
    ).toBeNull();
    expect(
      isAcceptedKitchenPhotoFile({ type: "image/png", size: 2048 }),
    ).toBeNull();
    expect(
      isAcceptedKitchenPhotoFile({ type: "image/webp", size: 4096 }),
    ).toBeNull();
  });

  it("rejects unsupported, empty and oversized files", () => {
    expect(
      isAcceptedKitchenPhotoFile({ type: "image/gif", size: 100 }),
    ).toMatch(/Unsupported/);
    expect(
      isAcceptedKitchenPhotoFile({ type: "image/jpeg", size: 0 }),
    ).toMatch(/Empty/);
    expect(
      isAcceptedKitchenPhotoFile({
        type: "image/jpeg",
        size: KITCHEN_PHOTO_MAX_BYTES + 1,
      }),
    ).toMatch(/5 MB/);
  });

  it("blocks Create chef while upload or cleanup is in progress", () => {
    expect(
      canSubmitHomeChefCreate({ uploadInProgress: true, createBusy: false }),
    ).toBe(false);
    expect(
      canSubmitHomeChefCreate({
        uploadInProgress: false,
        cleanupInProgress: true,
        createBusy: false,
      }),
    ).toBe(false);
    expect(
      canSubmitHomeChefCreate({
        uploadInProgress: false,
        cleanupInProgress: false,
        createBusy: true,
      }),
    ).toBe(false);
    expect(
      canSubmitHomeChefCreate({
        uploadInProgress: false,
        cleanupInProgress: false,
        createBusy: false,
      }),
    ).toBe(true);
  });
});
