import { useEffect, useMemo, useRef, useState } from "react";

const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

function pad2(n: number) {
  return String(n).padStart(2, "0");
}

function toYmd(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function parseYmd(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [y, m, d] = value.split("-").map(Number);
  const date = new Date(y!, (m ?? 1) - 1, d ?? 1);
  if (
    Number.isNaN(date.getTime()) ||
    date.getFullYear() !== y ||
    date.getMonth() !== (m ?? 1) - 1 ||
    date.getDate() !== d
  ) {
    return null;
  }
  return date;
}

function formatDisplay(value: string): string {
  const date = parseYmd(value);
  if (!date) return value || "Select date";
  return date.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function startOfMonth(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

function addMonths(date: Date, delta: number) {
  return new Date(date.getFullYear(), date.getMonth() + delta, 1);
}

function sameDay(a: Date, b: Date) {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function buildMonthCells(month: Date): Array<Date | null> {
  const first = startOfMonth(month);
  const startPad = first.getDay();
  const daysInMonth = new Date(
    month.getFullYear(),
    month.getMonth() + 1,
    0,
  ).getDate();
  const cells: Array<Date | null> = [];
  for (let i = 0; i < startPad; i += 1) cells.push(null);
  for (let day = 1; day <= daysInMonth; day += 1) {
    cells.push(new Date(month.getFullYear(), month.getMonth(), day));
  }
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

type Field = "from" | "to";

export function AdminDateRangePicker({
  from,
  to,
  onChange,
  error,
  compact = false,
}: {
  from: string;
  to: string;
  onChange: (next: { from: string; to: string }) => void;
  error?: string | null;
  /** Hide the inline Clear dates control (toolbar Clear Filters covers it). */
  compact?: boolean;
}) {
  const [openField, setOpenField] = useState<Field | null>(null);
  const [viewMonth, setViewMonth] = useState(() => startOfMonth(new Date()));
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!openField) return;
    const seed = parseYmd(openField === "from" ? from : to) ?? new Date();
    setViewMonth(startOfMonth(seed));
  }, [openField, from, to]);

  useEffect(() => {
    if (!openField) return;
    function onDoc(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpenField(null);
      }
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpenField(null);
    }
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [openField]);

  const cells = useMemo(() => buildMonthCells(viewMonth), [viewMonth]);
  const fromDate = parseYmd(from);
  const toDate = parseYmd(to);
  const monthLabel = viewMonth.toLocaleDateString("en-IN", {
    month: "long",
    year: "numeric",
  });

  function selectDay(date: Date) {
    const ymd = toYmd(date);
    if (openField === "from") {
      const nextTo = to && to < ymd ? "" : to;
      onChange({ from: ymd, to: nextTo });
      setOpenField("to");
      return;
    }
    if (openField === "to") {
      if (from && ymd < from) {
        onChange({ from: ymd, to: from });
      } else {
        onChange({ from, to: ymd });
      }
      setOpenField(null);
    }
  }

  function clearDates() {
    onChange({ from: "", to: "" });
    setOpenField(null);
  }

  function renderField(field: Field, value: string, label: string) {
    const open = openField === field;
    return (
      <div className="ad-date-range__field">
        <span className="ad-date-range__label">{label}</span>
        <button
          type="button"
          className={`ad-date-range__trigger${open ? " is-open" : ""}${value ? "" : " is-placeholder"}`}
          aria-expanded={open}
          aria-haspopup="dialog"
          onClick={() => setOpenField(open ? null : field)}
        >
          <span>{formatDisplay(value)}</span>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <rect x="2.5" y="3.5" width="11" height="10" rx="1.5" stroke="currentColor" />
            <path d="M2.5 6.5h11M5.5 2.5v2M10.5 2.5v2" stroke="currentColor" strokeLinecap="round" />
          </svg>
        </button>
      </div>
    );
  }

  return (
    <div
      className={`ad-date-range${compact ? " ad-date-range--compact" : ""}`}
      ref={rootRef}
    >
      <div className="ad-date-range__fields">
        {renderField("from", from, "Start date")}
        {renderField("to", to, "End date")}
        {!compact && (from || to) ? (
          <button
            type="button"
            className="ad-btn ad-btn--ghost ad-date-range__clear"
            onClick={clearDates}
          >
            Clear dates
          </button>
        ) : null}
      </div>

      {error ? (
        <p className="ad-orders__filter-error" role="alert">
          {error}
        </p>
      ) : null}

      {openField ? (
        <div className="ad-date-range__popover" role="dialog" aria-label="Choose date">
          <div className="ad-date-range__nav">
            <button
              type="button"
              className="ad-date-range__nav-btn"
              aria-label="Previous month"
              onClick={() => setViewMonth((m) => addMonths(m, -1))}
            >
              ‹
            </button>
            <strong>{monthLabel}</strong>
            <button
              type="button"
              className="ad-date-range__nav-btn"
              aria-label="Next month"
              onClick={() => setViewMonth((m) => addMonths(m, 1))}
            >
              ›
            </button>
          </div>
          <div className="ad-date-range__weekdays">
            {WEEKDAYS.map((day) => (
              <span key={day}>{day}</span>
            ))}
          </div>
          <div className="ad-date-range__grid">
            {cells.map((cell, index) => {
              if (!cell) {
                return <span key={`empty-${index}`} className="ad-date-range__day is-empty" />;
              }
              const ymd = toYmd(cell);
              const isFrom = fromDate ? sameDay(cell, fromDate) : false;
              const isTo = toDate ? sameDay(cell, toDate) : false;
              const inRange =
                fromDate &&
                toDate &&
                cell.getTime() > fromDate.getTime() &&
                cell.getTime() < toDate.getTime();
              return (
                <button
                  key={ymd}
                  type="button"
                  className={[
                    "ad-date-range__day",
                    isFrom || isTo ? "is-selected" : "",
                    inRange ? "is-in-range" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  onClick={() => selectDay(cell)}
                >
                  {cell.getDate()}
                </button>
              );
            })}
          </div>
          <p className="ad-date-range__hint">
            Selecting {openField === "from" ? "start" : "end"} date · format dd MMM yyyy
          </p>
        </div>
      ) : null}
    </div>
  );
}
