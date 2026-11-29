import type { AdminReviewRecord, AdminReviewReport } from "../lib/api";
import {
  clampReviewPage,
  filterAdminReports,
  filterAdminReviews,
  loadAllAdminReviews,
  loadAllAdminReviewReports,
  reviewStatus,
  summarizeAdminReviews,
} from "./adminReviews";

const review = (
  id: string,
  values: Partial<AdminReviewRecord> = {},
): AdminReviewRecord => ({
  id,
  review_type: "food",
  target_type: "order",
  order_id: `order-${id}`,
  assignment_id: null,
  kitchen_id: null,
  delivery_partner_id: null,
  author_profile_id: `customer-${id}`,
  author_display_name: `Customer ${id}`,
  rating: 5,
  body: null,
  reviewed_at: "2026-11-27T00:00:00.000Z",
  is_hidden: false,
  hidden_at: null,
  hidden_by: null,
  deleted_at: null,
  deleted_by: null,
  created_at: "2026-11-27T00:00:00.000Z",
  ...values,
});

const report = (
  reviewId: string,
  status: AdminReviewReport["status"] = "open",
): AdminReviewReport => ({
  id: `report-${reviewId}`,
  review_id: reviewId,
  reporter_profile_id: `reporter-${reviewId}`,
  reason: "Concern",
  status,
  created_at: "2026-11-27T00:00:00.000Z",
  updated_at: "2026-11-27T00:00:00.000Z",
});

describe("Admin Reviews helpers", () => {
  const reviews = [
    review("1", { body: "Fresh and delicious" }),
    review("2", {
      review_type: "home_chef",
      rating: 3,
      is_hidden: true,
      hidden_at: "2026-11-27T00:00:00.000Z",
    }),
    review("3", {
      review_type: "rider",
      rating: 4,
      deleted_at: "2026-11-27T00:00:00.000Z",
      deleted_by: "admin",
    }),
    review("4", { review_type: null, target_type: "dish" }),
  ];

  it("filters by tab, text, type, rating, status, and reported review", () => {
    expect(
      filterAdminReviews(reviews, [report("1")], {
        tab: "food",
        query: "delicious",
        rating: 5,
        type: "",
        status: "visible",
      }).map((item) => item.id),
    ).toEqual(["1"]);

    expect(
      filterAdminReviews(reviews, [report("2")], {
        tab: "reported",
        query: "",
        rating: null,
        type: "",
        status: "hidden",
      }).map((item) => item.id),
    ).toEqual(["2"]);
  });

  it("keeps deleted records classifiable and excludes hidden/deleted reviews from rating KPIs", () => {
    expect(reviewStatus(reviews[2]!)).toBe("deleted");
    expect(
      summarizeAdminReviews(reviews, [report("1"), report("1")]),
    ).toEqual({
      total: 4,
      averageRating: 5,
      fiveStarReviews: 2,
      reportedReviews: 1,
    });
  });

  it("loads every report page and rejects incomplete or changing page responses", async () => {
    const fetchPage = jest.fn(async (page: number, pageSize: number) => ({
      items: Array.from(
        { length: page === 3 ? 37 : pageSize },
        (_, index) => report(`${page}-${index}`),
      ),
      page,
      pageSize,
      total: 237,
    }));

    await expect(loadAllAdminReviewReports(fetchPage, undefined, 100)).resolves
      .toHaveLength(237);
    expect(fetchPage).toHaveBeenCalledTimes(3);
    expect(fetchPage.mock.calls.map(([page]) => page)).toEqual([1, 2, 3]);

    await expect(
      loadAllAdminReviewReports(
        async (page, pageSize) => ({
          items: page === 1 ? [report("first")] : [],
          page,
          pageSize,
          total: 101,
        }),
        undefined,
        100,
      ),
    ).rejects.toThrow("Report data changed");

    await expect(
      loadAllAdminReviewReports(
        async (page, pageSize) => {
          if (page === 2) throw new Error("network error");
          return {
            items: Array.from({ length: pageSize }, (_, index) =>
              report(`first-${index}`),
            ),
            page,
            pageSize,
            total: 101,
          };
        },
        undefined,
        100,
      ),
    ).rejects.toThrow("network error");
  });

  it("filters report rows by matching review tab, type, customer text, rating, and status", () => {
    const allReports = [
      report("1"),
      report("2", "resolved"),
      report("3"),
    ];

    expect(
      filterAdminReports(allReports, reviews, {
        tab: "food",
        query: "customer 1",
        rating: 5,
        type: "",
        status: "visible",
      }).map((item) => item.review_id),
    ).toEqual(["1"]);

    expect(
      filterAdminReports(allReports, reviews, {
        tab: "reported",
        query: "",
        rating: null,
        type: "home_chef",
        status: "hidden",
      }).map((item) => item.review_id),
    ).toEqual(["2"]);
  });

  it("clamps moderation pagination to the remaining result range", () => {
    expect(clampReviewPage(5, 51, 25)).toBe(3);
    expect(clampReviewPage(3, 50, 25)).toBe(2);
    expect(clampReviewPage(0, 0, 25)).toBe(1);
  });

  it("loads every keyset page without losing existing reviews when a new review arrives", async () => {
    const initial = [
      review("newest", { created_at: "2026-11-27T09:00:00.000Z" }),
      review("middle", { created_at: "2026-11-27T08:00:00.000Z" }),
      review("older", { created_at: "2026-11-27T07:00:00.000Z" }),
      review("oldest", { created_at: "2026-11-27T06:00:00.000Z" }),
    ];
    const inserted = review("concurrent", {
      created_at: "2026-11-27T10:00:00.000Z",
    });
    const cursorBounds = new Map([
      ["cursor-middle", initial[1]!],
    ]);
    const fetchPage = jest.fn(
      async (cursor: string | undefined, pageSize: number) => {
        if (cursor) {
          expect(cursorBounds.has(cursor)).toBe(true);
        }
        const currentRecords = cursor ? [inserted, ...initial] : [...initial];
        const bound = cursor ? cursorBounds.get(cursor)! : null;
        const candidates = currentRecords
          .filter(
            (item) =>
              !bound ||
              item.created_at < bound.created_at ||
              (item.created_at === bound.created_at && item.id < bound.id),
          )
          .sort((left, right) =>
            left.created_at === right.created_at
              ? right.id.localeCompare(left.id)
              : right.created_at.localeCompare(left.created_at),
          );
        const items = candidates.slice(0, pageSize);
        const hasMore = candidates.length > pageSize;
        const nextCursor = hasMore ? "cursor-middle" : null;
        if (hasMore && !cursorBounds.has(nextCursor!)) {
          cursorBounds.set(nextCursor!, items[items.length - 1]!);
        }
        return {
          items,
          pageSize,
          nextCursor,
          hasMore,
        };
      },
    );

    const loaded = await loadAllAdminReviews(fetchPage, undefined, 2);

    expect(loaded.map((item) => item.id)).toEqual(
      initial.map((item) => item.id),
    );
    expect(new Set(loaded.map((item) => item.id)).size).toBe(initial.length);
    expect(loaded).not.toContain(inserted);
    expect(fetchPage).toHaveBeenCalledTimes(2);
  });

  it("rejects duplicate IDs, empty continuation pages, and non-advancing cursors", async () => {
    await expect(
      loadAllAdminReviews(
        async () => ({
          items: [review("same"), review("same")],
          pageSize: 2,
          nextCursor: null,
          hasMore: false,
        }),
        undefined,
        2,
      ),
    ).rejects.toThrow("duplicate");

    await expect(
      loadAllAdminReviews(
        async (cursor) =>
          cursor
            ? {
                items: [],
                pageSize: 1,
                nextCursor: null,
                hasMore: false,
              }
            : {
                items: [review("first")],
                pageSize: 1,
                nextCursor: "next",
                hasMore: true,
              },
        undefined,
        1,
      ),
    ).rejects.toThrow("data changed");

    let responseNumber = 0;
    await expect(
      loadAllAdminReviews(
        async () => {
          responseNumber += 1;
          return {
            items: [review(`item-${responseNumber}`)],
            pageSize: 1,
            nextCursor: "same-cursor",
            hasMore: true,
          };
        },
        undefined,
        1,
      ),
    ).rejects.toThrow("cursor did not advance");
  });
});
