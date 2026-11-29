import { readFileSync } from "node:fs";
import { join } from "node:path";

const pageSource = readFileSync(
  join(__dirname, "AdminReviewsPage.tsx"),
  "utf8",
);

describe("Admin Reviews page integration contracts", () => {
  it("loads reviews and reports independently and exposes report retry state", () => {
    expect(pageSource).toContain(
      "void loadAllAdminReviews(",
    );
    expect(pageSource).toContain("listAdminReviews(");
    expect(pageSource).toContain("{ pageSize, ...(cursor ? { cursor } : {}) }");
    expect(pageSource).toContain("void loadAllAdminReviewReports(");
    expect(pageSource).toContain("setReportsError(");
    expect(pageSource).toContain("setReportsRefreshKey((key) => key + 1)");
    expect(pageSource).toContain('? "Unavailable"');
    expect(pageSource).not.toContain("Promise.all([");
  });

  it("uses incrementing request versions for repeatable context refreshes", () => {
    expect(pageSource).toContain(
      "setCustomerRequestVersion((version) => version + 1)",
    );
    expect(pageSource).toContain(
      "setOrderRequestVersion((version) => version + 1)",
    );
    expect(pageSource).toContain("getAdminReviewCustomerContext(");
    expect(pageSource).toContain("getAdminReviewOrderContext(");
    expect(pageSource).not.toContain("getAdminCustomer(");
    expect(pageSource).not.toContain("getAdminOrder(");
  });

  it("clamps the review page after filtered data changes and flags history truncation", () => {
    expect(pageSource).toContain(
      "clampReviewPage(current, filteredReviews.length, PAGE_SIZE)",
    );
    expect(pageSource).toContain("history.length >= 500");
    expect(pageSource).toContain(
      "Older history may not be shown.",
    );
    expect(pageSource).toMatch(
      /setPage\(1\);\s*setReviewsRefreshKey\(\(key\) => key \+ 1\);/,
    );
  });

  it("keeps all KPI cards and hides empty review and report sections", () => {
    expect(pageSource.match(/<ReviewKpiIcon kind=/g)).toHaveLength(4);
    for (const label of [
      "Total Reviews",
      "Average Rating",
      "5-Star Reviews",
      "Reported Reviews",
    ]) {
      expect(pageSource).toContain(label);
    }
    expect(pageSource).toContain("reviews.length.toLocaleString(\"en-IN\")");
    expect(pageSource).toContain("summary.averageRating");
    expect(pageSource).toContain("summary.fiveStarReviews");
    expect(pageSource).toContain("summary.reportedReviews");
    expect(pageSource).not.toContain("No reviews match these filters");
    expect(pageSource).not.toContain(
      "No reports match the current tab and filters",
    );
    expect(pageSource).not.toContain("<p>No reports.</p>");
    expect(pageSource).toMatch(
      /reportQueueLoading\s*\|\|\s*reportQueueError\s*\|\|\s*filteredReports\.length > 0/,
    );
    expect(pageSource).toContain(
      "reportsLoading || reportsError || reports.length > 0",
    );
  });

  it("applies the draft search and dropdown filters together", () => {
    expect(pageSource).toMatch(
      /function applyFilters\(\)\s*\{\s*startApplyingFilters\(\(\) => \{\s*setFilters\(\(current\) => \(\{ \.\.\.current, \.\.\.filterDraft \}\)\);/,
    );
    expect(pageSource).toContain('value={filterDraft.query}');
    expect(pageSource).toContain('value={filterDraft.rating ?? ""}');
    expect(pageSource).toContain("value={filterDraft.type}");
    expect(pageSource).toContain("value={filterDraft.status}");
    expect(pageSource).toContain("onClick={applyFilters}");
    expect(pageSource).toContain("Applying filters…");
    expect(pageSource).toContain('aria-busy={isApplyingFilters}');
  });

  it("applies draft filters when Enter is pressed in search", () => {
    expect(pageSource).toMatch(
      /if \(event\.key === "Enter"\) \{\s*event\.preventDefault\(\);\s*applyFilters\(\);/,
    );
  });

  it("resets the search and dropdown filters to their defaults", () => {
    expect(pageSource).toContain('query: ""');
    expect(pageSource).toContain("rating: null");
    expect(pageSource).toContain('type: ""');
    expect(pageSource).toContain('status: ""');
    expect(pageSource).toMatch(
      /function resetFilters\(\)\s*\{\s*setFilterDraft\(INITIAL_FILTER_DRAFT\);/,
    );
    expect(pageSource).toContain(
      "setFilters((current) => ({ ...current, ...INITIAL_FILTER_DRAFT }))",
    );
    expect(pageSource).toContain("onClick={resetFilters}");
  });
});
