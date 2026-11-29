import { useEffect, useMemo, useState } from "react";
import {
  ApiError,
  exportAdminFinanceTransactionsCsv,
  getAdminFinanceMetrics,
  getAdminFinanceTransaction,
  listAdminFinanceTransactions,
  type AdminFinanceListParams,
  type AdminFinanceMetrics,
  type AdminFinancePaymentStatus,
  type AdminFinanceTransaction,
  type AdminFinanceTransactionDetail,
  type AdminFinanceTransactionListResponse,
} from "../lib/api";
import { AdminDateRangePicker } from "./AdminDateRangePicker";

type FinanceTab =
  | "all"
  | "chef-payouts"
  | "rider-payouts"
  | "pending-payouts"
  | "refunds";

type DateRangePreset =
  | "today"
  | "last7"
  | "last30"
  | "thisMonth"
  | "custom";

type DateScope = "month" | "range";

type Filters = {
  q: string;
  paymentStatus: "" | AdminFinancePaymentStatus;
  dateRange: DateRangePreset;
  customFrom: string;
  customTo: string;
};

const PAGE_SIZE = 20;

const TABS: Array<{ id: FinanceTab; label: string }> = [
  { id: "all", label: "All Transactions" },
  { id: "chef-payouts", label: "Chef Payouts" },
  { id: "rider-payouts", label: "Rider Payouts" },
  { id: "pending-payouts", label: "Pending Payouts" },
  { id: "refunds", label: "Refunds" },
];

const PAYOUT_EMPTY: Record<
  Exclude<FinanceTab, "all" | "refunds">,
  { title: string; message: string }
> = {
  "chef-payouts": {
    title: "Chef payouts not available yet",
    message:
      "Payout management is not available yet because chef payout records and workflows have not been implemented. This view does not invent payouts from order totals or kitchen assignments.",
  },
  "rider-payouts": {
    title: "Rider payouts not available yet",
    message:
      "Payout management is not available yet because rider payout records and workflows have not been implemented. This view does not invent payouts from order totals or delivery assignments.",
  },
  "pending-payouts": {
    title: "Pending payouts not available yet",
    message:
      "Pending payout tracking is not available yet because payout records and workflows have not been implemented. No pending payout figures are shown here.",
  },
};

const REFUNDS_EMPTY = {
  title: "Refunds not available yet",
  message:
    "Refund amounts and a refund ledger are not yet available. A payment_status of refunded on an order is not treated as proof of a refund amount.",
};

const PAYMENT_STATUSES: AdminFinancePaymentStatus[] = [
  "paid",
  "pending",
  "failed",
  "refunded",
];

function pad2(n: number) {
  return String(n).padStart(2, "0");
}

/** Current calendar month in Asia/Kolkata as YYYY-MM. */
function currentIstYearMonth(): string {
  const now = new Date();
  const ist = new Date(
    now.toLocaleString("en-US", { timeZone: "Asia/Kolkata" }),
  );
  return `${ist.getFullYear()}-${pad2(ist.getMonth() + 1)}`;
}

function formatMonthLabel(yearMonth: string) {
  const [y, m] = yearMonth.split("-").map(Number);
  const date = new Date(Date.UTC(y!, m! - 1, 1));
  return date.toLocaleString("en-IN", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

function formatMonthShort(yearMonth: string) {
  const [y, m] = yearMonth.split("-").map(Number);
  const date = new Date(Date.UTC(y!, m! - 1, 1));
  return date.toLocaleString("en-IN", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

/** Selectable reporting years (IST): several years back through several ahead. */
function istYearOptions(): number[] {
  const current = Number(currentIstYearMonth().slice(0, 4));
  const start = current - 5;
  const end = current + 5;
  const years: number[] = [];
  for (let y = start; y <= end; y += 1) years.push(y);
  return years;
}

function yearFromYearMonth(yearMonth: string): number {
  return Number(yearMonth.slice(0, 4));
}

function monthFromYearMonth(yearMonth: string): number {
  return Number(yearMonth.slice(5, 7));
}

function CalendarIcon() {
  return (
    <svg
      width={14}
      height={14}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M3 10h18M8 3v4M16 3v4" />
    </svg>
  );
}

function ChevronIcon() {
  return (
    <svg
      width={12}
      height={12}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

function ExportIcon() {
  return (
    <svg
      width={14}
      height={14}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M12 16V4" />
      <path d="m7 9 5-5 5 5" />
      <path d="M4 20h16" />
    </svg>
  );
}

function money(value: number, currency = "INR") {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency,
    maximumFractionDigits: 2,
  }).format(value);
}

function formatCount(value: number | null | undefined) {
  if (value === null || value === undefined) return "—";
  return value.toLocaleString("en-IN");
}

function display(value: string | number | null | undefined) {
  if (value === null || value === undefined || value === "") return "—";
  return String(value);
}

function formatDateTime(value: string | null | undefined) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });
}

function sentenceCase(value: string) {
  const normalized = value.replace(/_/g, " ").toLowerCase();
  if (!normalized) return normalized;
  return normalized.charAt(0).toUpperCase() + normalized.slice(1);
}

function istTodayYmd(): string {
  const ist = new Date(
    new Date().toLocaleString("en-US", { timeZone: "Asia/Kolkata" }),
  );
  return `${ist.getFullYear()}-${pad2(ist.getMonth() + 1)}-${pad2(ist.getDate())}`;
}

function istAddDaysYmd(ymd: string, deltaDays: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const utc = new Date(Date.UTC(y!, m! - 1, d! + deltaDays));
  return `${utc.getUTCFullYear()}-${pad2(utc.getUTCMonth() + 1)}-${pad2(utc.getUTCDate())}`;
}

function isValidYmd(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const date = new Date(Date.UTC(y!, m! - 1, d!));
  return (
    date.getUTCFullYear() === y &&
    date.getUTCMonth() === m! - 1 &&
    date.getUTCDate() === d
  );
}

function resolvePresetRange(
  preset: DateRangePreset,
  customFrom: string,
  customTo: string,
): { from: string; to: string } | null {
  const today = istTodayYmd();
  if (preset === "today") return { from: today, to: today };
  if (preset === "last7") {
    return { from: istAddDaysYmd(today, -6), to: today };
  }
  if (preset === "last30") {
    return { from: istAddDaysYmd(today, -29), to: today };
  }
  if (preset === "thisMonth") {
    return { from: `${today.slice(0, 7)}-01`, to: today };
  }
  if (!customFrom || !customTo) return null;
  return { from: customFrom, to: customTo };
}

const DATE_RANGE_OPTIONS: Array<{ value: DateRangePreset; label: string }> = [
  { value: "today", label: "Today" },
  { value: "last7", label: "Last 7 Days" },
  { value: "last30", label: "Last 30 Days" },
  { value: "thisMonth", label: "This Month" },
  { value: "custom", label: "Custom Range" },
];

function KpiIcon({
  kind,
}: {
  kind: "gmv" | "paid" | "pending" | "failed";
}) {
  const common = {
    width: 16,
    height: 16,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.75,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };
  if (kind === "gmv") {
    return (
      <svg {...common}>
        <path d="M4 19h16" />
        <path d="M7 16V9" />
        <path d="M12 16V5" />
        <path d="M17 16v-7" />
      </svg>
    );
  }
  if (kind === "paid") {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="8" />
        <path d="m9 12 2 2 4-4" />
      </svg>
    );
  }
  if (kind === "pending") {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="8" />
        <path d="M12 8v4l2.5 1.5" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <circle cx="12" cy="12" r="8" />
      <path d="m9 9 6 6M15 9l-6 6" />
    </svg>
  );
}

const EMPTY_FILTERS: Filters = {
  q: "",
  paymentStatus: "",
  dateRange: "thisMonth",
  customFrom: "",
  customTo: "",
};

export function AdminFinancePage({
  initialTab = "all",
}: {
  initialTab?: FinanceTab;
}) {
  const [tab, setTab] = useState<FinanceTab>(initialTab);
  const [month, setMonth] = useState(currentIstYearMonth);
  /** Which control currently drives KPIs / list / CSV. */
  const [dateScope, setDateScope] = useState<DateScope>("month");
  const [draft, setDraft] = useState<Filters>(EMPTY_FILTERS);
  const [applied, setApplied] = useState<Filters>(EMPTY_FILTERS);
  const [filterError, setFilterError] = useState<string | null>(null);
  const [page, setPage] = useState(1);

  const [metrics, setMetrics] = useState<AdminFinanceMetrics | null>(null);
  const [kpiError, setKpiError] = useState<string | null>(null);

  const [list, setList] = useState<AdminFinanceTransactionListResponse | null>(
    null,
  );
  const [listLoading, setListLoading] = useState(false);
  const [listError, setListError] = useState<string | null>(null);

  const [detail, setDetail] = useState<AdminFinanceTransactionDetail | null>(
    null,
  );
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [monthMenuOpen, setMonthMenuOpen] = useState(false);
  const [monthPickerStep, setMonthPickerStep] = useState<"year" | "month">(
    "year",
  );
  const [pickerYear, setPickerYear] = useState(() =>
    yearFromYearMonth(currentIstYearMonth()),
  );

  const currentMonth = currentIstYearMonth();
  const yearOptions = useMemo(() => istYearOptions(), []);
  const monthButtonLabel =
    month === currentMonth ? "This Month" : formatMonthShort(month);

  function openMonthPicker() {
    setPickerYear(yearFromYearMonth(month));
    setMonthPickerStep("year");
    setMonthMenuOpen((open) => !open);
  }

  function selectPickerYear(year: number) {
    setPickerYear(year);
    setMonthPickerStep("month");
  }

  function selectPickerMonth(monthIndex: number) {
    setMonth(`${pickerYear}-${pad2(monthIndex)}`);
    setDateScope("month");
    setPage(1);
    setMonthMenuOpen(false);
    setMonthPickerStep("year");
  }

  const reportingParams = useMemo((): Pick<
    AdminFinanceListParams,
    "month" | "from" | "to"
  > => {
    if (dateScope === "range") {
      const range = resolvePresetRange(
        applied.dateRange,
        applied.customFrom,
        applied.customTo,
      );
      if (range) return { from: range.from, to: range.to };
    }
    return { month };
  }, [dateScope, applied, month]);

  const listParams = useMemo(
    () => ({
      ...reportingParams,
      q: applied.q.trim() || undefined,
      paymentStatus: applied.paymentStatus || undefined,
      page,
      pageSize: PAGE_SIZE,
      sort: "payment_date" as const,
      order: "desc" as const,
    }),
    [reportingParams, applied, page],
  );

  const activeDateLabel = useMemo(() => {
    if (dateScope === "month") {
      return `Active date filter: Month · ${formatMonthLabel(month)} (IST)`;
    }
    const option = DATE_RANGE_OPTIONS.find(
      (item) => item.value === applied.dateRange,
    );
    const range = resolvePresetRange(
      applied.dateRange,
      applied.customFrom,
      applied.customTo,
    );
    if (!range) {
      return `Active date filter: ${option?.label ?? "Date range"} (incomplete)`;
    }
    return `Active date filter: ${option?.label ?? "Date range"} · ${range.from} → ${range.to} (IST)`;
  }, [dateScope, month, applied]);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const data = await getAdminFinanceMetrics(
          reportingParams,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        setMetrics(data);
        setKpiError(null);
      } catch (err) {
        if (controller.signal.aborted) return;
        setMetrics(null);
        setKpiError(
          err instanceof ApiError
            ? err.message
            : "Unable to load finance metrics.",
        );
      }
    })();
    return () => controller.abort();
  }, [reportingParams]);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      setListLoading(true);
      setListError(null);
      try {
        const data = await listAdminFinanceTransactions(
          listParams,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        setList(data);
      } catch (err) {
        if (controller.signal.aborted) return;
        setList(null);
        setListError(
          err instanceof ApiError
            ? err.message
            : "Unable to load finance transactions.",
        );
      } finally {
        if (!controller.signal.aborted) setListLoading(false);
      }
    })();
    return () => controller.abort();
  }, [listParams]);

  const kpiCards = useMemo(
    () => [
      {
        id: "gmv",
        label: "Total Revenue",
        value: metrics ? money(metrics.paidGmv, metrics.currency) : "—",
        icon: "gmv" as const,
      },
      {
        id: "paid",
        label: "Paid Transactions",
        value: formatCount(metrics?.paidTransactions),
        icon: "paid" as const,
      },
      {
        id: "pending",
        label: "Pending Payments",
        value: formatCount(metrics?.pendingPayments),
        icon: "pending" as const,
      },
      {
        id: "failed",
        label: "Failed Payments",
        value: formatCount(metrics?.failedPayments),
        icon: "failed" as const,
      },
    ],
    [metrics],
  );

  function applyFilters() {
    if (draft.dateRange === "custom") {
      if (!isValidYmd(draft.customFrom) || !isValidYmd(draft.customTo)) {
        setFilterError("Custom range requires valid From and To dates.");
        return;
      }
      if (draft.customFrom > draft.customTo) {
        setFilterError("From date must be on or before To date.");
        return;
      }
    }
    setFilterError(null);
    setApplied({ ...draft });
    setDateScope("range");
    setPage(1);
  }

  function clearFilters() {
    setDraft(EMPTY_FILTERS);
    setApplied(EMPTY_FILTERS);
    setFilterError(null);
    setPage(1);
    // Keep month selector value; switch active scope back to month without
    // silently changing the stored date-range selection values (already reset).
    setDateScope("month");
  }

  async function openDetails(row: AdminFinanceTransaction) {
    setDetailLoading(true);
    setDetailError(null);
    setDetail(null);
    try {
      const data = await getAdminFinanceTransaction(row.id);
      setDetail(data);
    } catch (err) {
      setDetailError(
        err instanceof ApiError
          ? err.message
          : "Unable to load transaction details.",
      );
    } finally {
      setDetailLoading(false);
    }
  }

  function downloadInvoice(tx: AdminFinanceTransactionDetail) {
    const esc = (value: string) =>
      value
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");

    const row = (label: string, value: string) =>
      `<tr><th style="text-align:left;padding:8px 12px;border-bottom:1px solid #e5e7eb;color:#6b7280;font-weight:500;width:220px">${esc(label)}</th><td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;color:#111827">${esc(value)}</td></tr>`;

    const provider = tx.paymentProvider ? sentenceCase(tx.paymentProvider) : "—";
    const customer = tx.customer?.fullName || "—";
    const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Invoice ${esc(tx.orderNumber)}</title>
  <style>
    body { font-family: Arial, sans-serif; margin: 40px; color: #111827; background: #fff; }
    .invoice { max-width: 760px; margin: 0 auto; border: 1px solid #e5e7eb; border-radius: 12px; padding: 32px; }
    h1 { margin: 0 0 4px; font-size: 28px; }
    .subtitle { margin: 0 0 24px; color: #6b7280; }
    table { width: 100%; border-collapse: collapse; margin-top: 16px; }
    .total { margin-top: 24px; font-size: 20px; font-weight: 700; text-align: right; }
    .footer { margin-top: 32px; color: #6b7280; font-size: 12px; }
    @media print { body { margin: 0; } .invoice { border: none; } }
  </style>
</head>
<body>
  <div class="invoice">
    <h1>Aahaa Invoice</h1>
    <p class="subtitle">Order ${esc(tx.orderNumber)}</p>
    <table>
      <tbody>
        ${row("Order number", display(tx.orderNumber))}
        ${row("Transaction / order ID", display(tx.id))}
        ${row("Customer", customer)}
        ${row("Kitchen", display(tx.kitchenName))}
        ${row("Payment provider", provider)}
        ${row("Payment status", sentenceCase(tx.paymentStatus))}
        ${row("Cashfree order reference", display(tx.cashfreeOrderId))}
        ${row("Cashfree payment reference", display(tx.cashfreePaymentId))}
        ${row("Payment date", formatDateTime(tx.paymentDate))}
        ${row("Order created", formatDateTime(tx.createdAt))}
      </tbody>
    </table>
    <div class="total">Total: ${esc(money(tx.total, tx.currency))}</div>
    <p class="footer">Generated from Aahaa Admin Finance on ${esc(formatDateTime(new Date().toISOString()))}.</p>
  </div>
</body>
</html>`;

    const blob = new Blob([html], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `invoice-${tx.orderNumber || tx.id}.html`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  async function runExport() {
    setExporting(true);
    setExportError(null);
    try {
      const { blob, filename } = await exportAdminFinanceTransactionsCsv({
        ...listParams,
        page: undefined,
        pageSize: undefined,
      });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = filename;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setExportError(
        err instanceof ApiError
          ? err.message
          : "Unable to export finance CSV.",
      );
    } finally {
      setExporting(false);
    }
  }

  return (
    <section className="ad-finance" aria-labelledby="ad-finance-title">
      <header className="ad-orders__head ad-finance__head">
        <div>
          <h2 id="ad-finance-title">Finance</h2>
          <p>Customer payments and transaction overview</p>
        </div>

        <div className="ad-finance__top-actions">
          <div className="ad-finance__month-picker">
            <button
              type="button"
              className={`ad-finance__pill ad-finance__pill--month${dateScope === "month" ? " is-active-scope" : ""}`}
              aria-haspopup="dialog"
              aria-expanded={monthMenuOpen}
              aria-label={`Reporting month (IST): ${formatMonthLabel(month)}${dateScope === "month" ? " — active date filter" : ""}`}
              onClick={openMonthPicker}
            >
              <CalendarIcon />
              <span>{monthButtonLabel}</span>
              <ChevronIcon />
            </button>
            {monthMenuOpen ? (
              <div
                className="ad-finance__month-menu"
                role="dialog"
                aria-label="Select reporting month (IST)"
              >
                {monthPickerStep === "year" ? (
                  <>
                    <p className="ad-finance__picker-title">Select year</p>
                    <div className="ad-finance__year-grid">
                      {yearOptions.map((year) => {
                        const selected = year === yearFromYearMonth(month);
                        return (
                          <button
                            key={year}
                            type="button"
                            className={`ad-finance__picker-cell${selected ? " is-selected" : ""}`}
                            onClick={() => selectPickerYear(year)}
                          >
                            {year}
                          </button>
                        );
                      })}
                    </div>
                  </>
                ) : (
                  <>
                    <div className="ad-finance__picker-nav">
                      <button
                        type="button"
                        className="ad-finance__picker-back"
                        onClick={() => setMonthPickerStep("year")}
                      >
                        ‹ Years
                      </button>
                      <strong>{pickerYear}</strong>
                    </div>
                    <p className="ad-finance__picker-title">Select month</p>
                    <div className="ad-finance__month-grid">
                      {MONTH_NAMES.map((name, index) => {
                        const monthNum = index + 1;
                        const selected =
                          yearFromYearMonth(month) === pickerYear &&
                          monthFromYearMonth(month) === monthNum;
                        const isCurrent =
                          `${pickerYear}-${pad2(monthNum)}` === currentMonth;
                        return (
                          <button
                            key={name}
                            type="button"
                            className={`ad-finance__picker-cell${selected ? " is-selected" : ""}`}
                            onClick={() => selectPickerMonth(monthNum)}
                          >
                            {name.slice(0, 3)}
                            {isCurrent ? (
                              <span className="ad-finance__picker-now">
                                Now
                              </span>
                            ) : null}
                          </button>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>
            ) : null}
          </div>

          <button
            type="button"
            className="ad-finance__pill ad-finance__pill--export"
            disabled={exporting}
            onClick={() => void runExport()}
          >
            <ExportIcon />
            <span>{exporting ? "Exporting…" : "Export"}</span>
          </button>
        </div>
      </header>

      {exportError ? (
        <p className="ad-orders__filter-error">{exportError}</p>
      ) : null}

      {kpiError ? (
        <div className="ad-error">
          <strong>Metrics unavailable</strong>
          <p>{kpiError}</p>
        </div>
      ) : null}

      <div className="ad-orders__kpi-row" aria-label="Finance metrics">
        {kpiCards.map((card) => (
          <article key={card.id} className="ad-orders__kpi">
            <div className="ad-orders__kpi-icon">
              <KpiIcon kind={card.icon} />
            </div>
            <div className="ad-orders__kpi-body">
              <span className="ad-orders__kpi-label">{card.label}</span>
              <strong className="ad-orders__kpi-value">{card.value}</strong>
            </div>
          </article>
        ))}
      </div>

      <div
        className="ad-orders__chips"
        role="tablist"
        aria-label="Finance category"
      >
        {TABS.map((chip) => {
          const active = tab === chip.id;
          return (
            <button
              key={chip.id}
              type="button"
              role="tab"
              aria-selected={active}
              className={`ad-orders__chip${active ? " is-active" : ""}`}
              onClick={() => {
                setTab(chip.id);
                if (chip.id !== "all") {
                  setDetail(null);
                  setDetailError(null);
                }
              }}
            >
              <span>{chip.label}</span>
              {chip.id === "all" && list ? (
                <span className="ad-orders__chip-count">
                  · {formatCount(list.total)}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      {tab !== "all" ? (
        <div className="ad-card ad-orders__table-card">
          <div className="ad-empty">
            <strong>
              {tab === "refunds"
                ? REFUNDS_EMPTY.title
                : PAYOUT_EMPTY[tab].title}
            </strong>
            <p>
              {tab === "refunds"
                ? REFUNDS_EMPTY.message
                : PAYOUT_EMPTY[tab].message}
            </p>
          </div>
        </div>
      ) : null}

      {tab === "all" ? (
      <>
      <div className="ad-card ad-orders__toolbar">
        <div className="ad-orders__filters-row">
          <label className="ad-orders__filter-field ad-orders__filter-field--search">
            <span>Transaction ID / Order ID</span>
            <input
              type="search"
              value={draft.q}
              placeholder="Order no., UUID, Cashfree id"
              onChange={(event) =>
                setDraft((prev) => ({ ...prev, q: event.target.value }))
              }
              onKeyDown={(event) => {
                if (event.key === "Enter") applyFilters();
              }}
            />
          </label>

          <label className="ad-orders__filter-field">
            <span>Payment Status</span>
            <select
              value={draft.paymentStatus}
              onChange={(event) =>
                setDraft((prev) => ({
                  ...prev,
                  paymentStatus: event.target
                    .value as Filters["paymentStatus"],
                }))
              }
            >
              <option value="">All</option>
              {PAYMENT_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {sentenceCase(status)}
                </option>
              ))}
            </select>
          </label>

          <label className="ad-orders__filter-field">
            <span>Date Range</span>
            <select
              value={draft.dateRange}
              onChange={(event) =>
                setDraft((prev) => ({
                  ...prev,
                  dateRange: event.target.value as DateRangePreset,
                }))
              }
            >
              {DATE_RANGE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>

          <div className="ad-orders__filter-actions">
            <button
              type="button"
              className="ad-btn ad-btn--primary"
              onClick={applyFilters}
            >
              Apply Filters
            </button>
            <button
              type="button"
              className="ad-btn ad-btn--ghost"
              onClick={clearFilters}
            >
              Clear Filters
            </button>
          </div>
        </div>

        {draft.dateRange === "custom" ? (
          <div className="ad-finance__custom-range">
            <AdminDateRangePicker
              from={draft.customFrom}
              to={draft.customTo}
              compact
              error={
                draft.customFrom &&
                draft.customTo &&
                draft.customFrom > draft.customTo
                  ? "From date must be on or before To date."
                  : null
              }
              onChange={({ from, to }) =>
                setDraft((prev) => ({
                  ...prev,
                  customFrom: from,
                  customTo: to,
                }))
              }
            />
          </div>
        ) : null}

        <p
          className={`ad-finance__date-scope${dateScope === "range" ? " is-range" : " is-month"}`}
          aria-live="polite"
        >
          {activeDateLabel}
        </p>

        {filterError ? (
          <p className="ad-orders__filter-error">{filterError}</p>
        ) : null}
      </div>

      <div className="ad-card ad-orders__table-card">
        {listLoading ? (
          <div className="ad-empty">
            <p>Loading transactions…</p>
          </div>
        ) : null}

        {!listLoading && listError ? (
          <div className="ad-error">
            <strong>Transactions unavailable</strong>
            <p>{listError}</p>
          </div>
        ) : null}

        {!listLoading && !listError && list && list.items.length === 0 ? (
          <div className="ad-empty">
            <strong>No transactions found</strong>
            <p>
              No customer payment records match the active date filter
              {dateScope === "month"
                ? ` (${formatMonthLabel(month)})`
                : ""}{" "}
              with the current search and status filters.
            </p>
          </div>
        ) : null}

        {!listLoading && !listError && list && list.items.length > 0 ? (
          <>
            <div className="ad-table-wrap ad-orders__table-wrap">
              <table className="ad-table">
                <thead>
                  <tr>
                    <th>Transaction / Order ID</th>
                    <th>Customer</th>
                    <th>Kitchen</th>
                    <th>Payment Provider</th>
                    <th>Payment Status</th>
                    <th>Amount</th>
                    <th>Payment Date</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {list.items.map((row) => (
                    <tr key={row.id}>
                      <td>
                        <div>{display(row.orderNumber)}</div>
                        <small className="ad-finance__muted">
                          {row.id.slice(0, 8)}…
                        </small>
                      </td>
                      <td>
                        {display(
                          row.customer?.fullName?.trim() ||
                            row.customer?.phone,
                        )}
                      </td>
                      <td>{display(row.kitchenName)}</td>
                      <td>
                        {row.paymentProvider
                          ? sentenceCase(row.paymentProvider)
                          : "—"}
                      </td>
                      <td>{sentenceCase(row.paymentStatus)}</td>
                      <td>{money(row.total, row.currency)}</td>
                      <td>{formatDateTime(row.paymentDate)}</td>
                      <td>
                        <button
                          type="button"
                          className="ad-btn ad-btn--ghost ad-orders__view"
                          onClick={() => void openDetails(row)}
                        >
                          View Details
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="ad-orders__pager">
              <span>
                Page {list.page} of {Math.max(list.totalPages, 1)} ·{" "}
                {list.total.toLocaleString("en-IN")} transaction
                {list.total === 1 ? "" : "s"}
              </span>
              <div className="ad-orders__pager-actions">
                <button
                  type="button"
                  className="ad-btn ad-btn--ghost"
                  disabled={list.page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  Previous
                </button>
                <button
                  type="button"
                  className="ad-btn ad-btn--ghost"
                  disabled={list.page >= list.totalPages}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Next
                </button>
              </div>
            </div>
          </>
        ) : null}
      </div>
      </>
      ) : null}

      {tab === "all" && (detail || detailLoading || detailError) ? (
        <div
          className="ad-orders-drawer"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ad-finance-detail-title"
        >
          <button
            type="button"
            className="ad-orders-drawer__backdrop"
            aria-label="Close transaction details"
            onClick={() => {
              setDetail(null);
              setDetailError(null);
            }}
          />
          <div className="ad-orders-drawer__panel">
            <header className="ad-orders-drawer__head">
              <div>
                <h3 id="ad-finance-detail-title">
                  {detailLoading && !detail
                    ? "Loading…"
                    : display(detail?.orderNumber)}
                </h3>
                <p>Customer payment transaction</p>
              </div>
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                {detail ? (
                  <button
                    type="button"
                    className="ad-btn ad-btn--ghost"
                    onClick={() => downloadInvoice(detail)}
                  >
                    Download Invoice
                  </button>
                ) : null}
                <button
                  type="button"
                  className="ad-btn ad-btn--ghost"
                  onClick={() => {
                    setDetail(null);
                    setDetailError(null);
                  }}
                >
                  Close
                </button>
              </div>
            </header>

            {detailLoading && !detail ? (
              <div className="ad-empty">
                <p>Loading transaction details…</p>
              </div>
            ) : null}

            {detailError ? (
              <div className="ad-error">
                <strong>Details unavailable</strong>
                <p>{detailError}</p>
              </div>
            ) : null}

            {detail ? (
              <dl className="ad-orders-dl">
                <div>
                  <dt>Order number</dt>
                  <dd>{display(detail.orderNumber)}</dd>
                </div>
                <div>
                  <dt>Transaction / order ID</dt>
                  <dd>{display(detail.id)}</dd>
                </div>
                <div>
                  <dt>Customer</dt>
                  <dd>{display(detail.customer?.fullName)}</dd>
                </div>
                <div>
                  <dt>Kitchen</dt>
                  <dd>{display(detail.kitchenName)}</dd>
                </div>
                <div>
                  <dt>Payment provider</dt>
                  <dd>
                    {detail.paymentProvider
                      ? sentenceCase(detail.paymentProvider)
                      : "—"}
                  </dd>
                </div>
                <div>
                  <dt>Payment status</dt>
                  <dd>{sentenceCase(detail.paymentStatus)}</dd>
                </div>
                <div>
                  <dt>Cashfree order reference</dt>
                  <dd>{display(detail.cashfreeOrderId)}</dd>
                </div>
                <div>
                  <dt>Cashfree payment reference</dt>
                  <dd>{display(detail.cashfreePaymentId)}</dd>
                </div>
                <div>
                  <dt>Amount</dt>
                  <dd>{money(detail.total, detail.currency)}</dd>
                </div>
                <div>
                  <dt>Payment date</dt>
                  <dd>{formatDateTime(detail.paymentDate)}</dd>
                </div>
                <div>
                  <dt>Order created</dt>
                  <dd>{formatDateTime(detail.createdAt)}</dd>
                </div>
              </dl>
            ) : null}
          </div>
        </div>
      ) : null}
    </section>
  );
}
