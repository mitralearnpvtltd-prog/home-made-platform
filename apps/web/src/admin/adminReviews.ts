import type {
  AdminReviewListResponse,
  AdminReviewReportListResponse,
  AdminReviewRecord,
  AdminReviewReport,
  AdminReviewType,
} from "../lib/api";

export type AdminReviewTab =
  | "all"
  | AdminReviewType
  | "reported";
export type AdminReviewStatusFilter = "" | "visible" | "hidden" | "deleted";
export type AdminReviewTypeFilter = "" | AdminReviewType | "legacy";

export type AdminReviewFilters = {
  tab: AdminReviewTab;
  query: string;
  rating: number | null;
  type: AdminReviewTypeFilter;
  status: AdminReviewStatusFilter;
};

export async function loadAllAdminReviews(
  fetchPage: (
    cursor: string | undefined,
    pageSize: number,
    signal?: AbortSignal,
  ) => Promise<AdminReviewListResponse>,
  signal?: AbortSignal,
  pageSize = 100,
): Promise<AdminReviewRecord[]> {
  const reviews: AdminReviewRecord[] = [];
  const reviewIds = new Set<string>();
  const cursors = new Set<string>();
  let cursor: string | undefined;

  while (true) {
    const result = await fetchPage(cursor, pageSize, signal);
    if (
      result.pageSize !== pageSize ||
      result.items.length > pageSize ||
      result.hasMore !== (result.nextCursor !== null) ||
      (result.hasMore && result.items.length !== pageSize) ||
      (result.hasMore && result.items.length === 0) ||
      (cursor !== undefined && result.items.length === 0)
    ) {
      throw new Error("Review data changed while loading. Please refresh.");
    }

    for (const review of result.items) {
      if (reviewIds.has(review.id)) {
        throw new Error(
          "Review pagination returned a duplicate record. Please refresh.",
        );
      }
      reviewIds.add(review.id);
      reviews.push(review);
    }

    if (!result.hasMore) return reviews;
    const nextCursor = result.nextCursor!;
    if (cursors.has(nextCursor) || nextCursor === cursor) {
      throw new Error(
        "Review pagination cursor did not advance. Please refresh.",
      );
    }
    cursors.add(nextCursor);
    cursor = nextCursor;
  }
}

export async function loadAllAdminReviewReports(
  fetchPage: (
    page: number,
    pageSize: number,
    signal?: AbortSignal,
  ) => Promise<AdminReviewReportListResponse>,
  signal?: AbortSignal,
  pageSize = 100,
): Promise<AdminReviewReport[]> {
  const first = await fetchPage(1, pageSize, signal);
  if (
    first.page !== 1 ||
    first.pageSize !== pageSize ||
    first.items.length !== Math.min(pageSize, first.total)
  ) {
    throw new Error("Report data changed while loading. Please refresh.");
  }
  const reports = [...first.items];
  const pageCount = Math.ceil(first.total / pageSize);

  for (let start = 2; start <= pageCount; start += 4) {
    const pages = Array.from(
      { length: Math.min(4, pageCount - start + 1) },
      (_, index) => start + index,
    );
    const batch = await Promise.all(
      pages.map((page) => fetchPage(page, pageSize, signal)),
    );
    for (let index = 0; index < batch.length; index += 1) {
      const result = batch[index]!;
      const expectedPage = pages[index]!;
      const expectedItems = Math.min(
        pageSize,
        Math.max(0, first.total - (expectedPage - 1) * pageSize),
      );
      if (
        result.total !== first.total ||
        result.page !== expectedPage ||
        result.pageSize !== pageSize ||
        result.items.length !== expectedItems
      ) {
        throw new Error("Report data changed while loading. Please refresh.");
      }
      reports.push(...result.items);
    }
  }

  if (reports.length !== first.total) {
    throw new Error("Could not load every report. Please refresh.");
  }
  return reports;
}

export function clampReviewPage(
  page: number,
  totalItems: number,
  pageSize: number,
): number {
  return Math.min(
    Math.max(1, page),
    Math.max(1, Math.ceil(totalItems / pageSize)),
  );
}

export function reviewStatus(
  review: AdminReviewRecord,
): Exclude<AdminReviewStatusFilter, ""> {
  if (review.deleted_at) return "deleted";
  return review.is_hidden ? "hidden" : "visible";
}

export function reviewTypeLabel(type: AdminReviewType | null): string {
  if (type === "home_chef") return "Home Chef";
  if (type === "food") return "Food";
  if (type === "rider") return "Rider";
  return "Legacy";
}

export function filterAdminReviews(
  reviews: AdminReviewRecord[],
  reports: AdminReviewReport[],
  filters: AdminReviewFilters,
): AdminReviewRecord[] {
  const reportedIds = new Set(reports.map((report) => report.review_id));
  const query = filters.query.trim().toLocaleLowerCase();

  return reviews.filter((review) => {
    if (
      filters.tab !== "all" &&
      filters.tab !== "reported" &&
      review.review_type !== filters.tab
    ) {
      return false;
    }
    if (filters.tab === "reported" && !reportedIds.has(review.id)) return false;
    if (filters.type === "legacy" && review.review_type !== null) return false;
    if (
      filters.type !== "" &&
      filters.type !== "legacy" &&
      review.review_type !== filters.type
    ) {
      return false;
    }
    if (
      filters.rating !== null &&
      Number(review.rating) !== filters.rating
    ) {
      return false;
    }
    if (filters.status && reviewStatus(review) !== filters.status) return false;
    if (
      query &&
      !`${review.author_display_name} ${review.body ?? ""}`
        .toLocaleLowerCase()
        .includes(query)
    ) {
      return false;
    }
    return true;
  });
}

export function filterAdminReports(
  reports: AdminReviewReport[],
  reviews: AdminReviewRecord[],
  filters: AdminReviewFilters,
): AdminReviewReport[] {
  const matchingReviewIds = new Set(
    filterAdminReviews(reviews, reports, filters).map((review) => review.id),
  );
  return reports.filter((report) => matchingReviewIds.has(report.review_id));
}

export function summarizeAdminReviews(
  reviews: AdminReviewRecord[],
  reports: AdminReviewReport[],
) {
  const visible = reviews.filter(
    (review) => !review.is_hidden && !review.deleted_at,
  );
  const totalRating = visible.reduce(
    (total, review) => total + Number(review.rating),
    0,
  );
  return {
    total: reviews.length,
    averageRating: visible.length ? totalRating / visible.length : null,
    fiveStarReviews: visible.filter((review) => Number(review.rating) === 5)
      .length,
    reportedReviews: new Set(reports.map((report) => report.review_id)).size,
  };
}
