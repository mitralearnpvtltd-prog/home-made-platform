import { useEffect, useState } from "react";
import {
  ApiError,
  listDeliveryAssignedOrders,
  type DeliveryAssignedOrder,
} from "./lib/api";
import { getAccessToken } from "./lib/authSession";
import { navigate, PATHS } from "./navigation";

function formatLabel(value: string): string {
  return value.replace(/_/g, " ");
}

function formatAssignedAt(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

export function DeliveryOrdersPage() {
  const [orders, setOrders] = useState<DeliveryAssignedOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!getAccessToken()) {
      navigate(PATHS.login);
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    setError(null);

    listDeliveryAssignedOrders(controller.signal)
      .then((rows) => {
        if (controller.signal.aborted) return;
        setOrders(rows);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        if (err instanceof DOMException && err.name === "AbortError") return;
        if (err instanceof ApiError && err.status === 0) {
          // Network / abort noise — keep page usable.
          const message = err.message.toLowerCase();
          if (message.includes("abort")) return;
        }
        setError(
          err instanceof ApiError
            ? err.message
            : "Unable to load your assigned orders.",
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, []);

  return (
    <main className="do-page">
      <header className="do-header">
        <button type="button" className="do-back" onClick={() => navigate(PATHS.profile)}>
          Back
        </button>
        <h1>Assigned orders</h1>
        <p>Orders currently assigned to you for delivery.</p>
      </header>

      {loading ? (
        <section className="do-card" aria-busy="true">
          <p className="do-muted">Loading your assigned orders…</p>
        </section>
      ) : null}

      {!loading && error ? (
        <section className="do-card" role="alert">
          <p className="do-alert">{error}</p>
          <button
            type="button"
            className="do-btn do-btn-primary"
            onClick={() => window.location.reload()}
          >
            Try again
          </button>
        </section>
      ) : null}

      {!loading && !error && orders.length === 0 ? (
        <section className="do-card">
          <h2>No assignments yet</h2>
          <p className="do-muted">
            When an order is assigned to you, it will show up here with the pickup
            bus stop and status.
          </p>
          <button
            type="button"
            className="do-btn"
            onClick={() => navigate(PATHS.deliveryTracking)}
          >
            Open GPS tracking
          </button>
        </section>
      ) : null}

      {!loading && !error && orders.length > 0 ? (
        <ul className="do-list">
          {orders.map((order) => (
            <li key={order.assignmentId} className="do-card do-order">
              <div className="do-order-top">
                <h2>{order.orderNumber}</h2>
                <span className="do-pill">{formatLabel(order.orderStatus)}</span>
              </div>
              <dl className="do-meta">
                <div>
                  <dt>Pickup stop</dt>
                  <dd>{order.pickupStopName?.trim() || "Not provided"}</dd>
                </div>
                <div>
                  <dt>Assignment</dt>
                  <dd>{formatLabel(order.assignmentStatus)}</dd>
                </div>
                <div>
                  <dt>Assigned</dt>
                  <dd>{formatAssignedAt(order.assignedAt)}</dd>
                </div>
              </dl>
              <button
                type="button"
                className="do-btn do-btn-primary"
                onClick={() => navigate(PATHS.deliveryTracking)}
              >
                Open GPS tracking
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      <style>{`
        .do-page {
          min-height: 100dvh;
          padding: 1.25rem;
          background: linear-gradient(165deg, #0f2f24 0%, #1a4d3a 38%, #f3efe6 38%);
          color: #14231c;
          font-family: "Segoe UI", system-ui, sans-serif;
        }
        .do-header { color: #f4f7f5; margin-bottom: 1.35rem; max-width: 32rem; }
        .do-header h1 { margin: 0.45rem 0 0.35rem; font-size: 1.75rem; letter-spacing: -0.02em; }
        .do-header p { margin: 0; opacity: 0.9; font-size: 0.95rem; }
        .do-back {
          background: transparent;
          border: 1px solid rgba(244,247,245,.35);
          color: inherit;
          border-radius: 999px;
          padding: 0.35rem 0.85rem;
        }
        .do-list {
          list-style: none;
          margin: 0;
          padding: 0;
          display: grid;
          gap: 0.9rem;
          max-width: 32rem;
        }
        .do-card {
          background: #fffdf8;
          border-radius: 1rem;
          padding: 1.2rem;
          max-width: 32rem;
          box-shadow: 0 18px 40px rgba(15,47,36,.16);
        }
        .do-card h2 { margin: 0 0 0.45rem; font-size: 1.15rem; text-transform: none; }
        .do-order-top {
          display: flex;
          align-items: flex-start;
          justify-content: space-between;
          gap: 0.75rem;
          margin-bottom: 0.75rem;
        }
        .do-order-top h2 { margin: 0; word-break: break-word; }
        .do-pill {
          flex-shrink: 0;
          border-radius: 999px;
          background: #e7f3ed;
          color: #1f6b4f;
          font-size: 0.78rem;
          font-weight: 650;
          padding: 0.28rem 0.65rem;
          text-transform: capitalize;
        }
        .do-meta { display: grid; gap: 0.55rem; margin: 0 0 1rem; }
        .do-meta div {
          display: grid;
          grid-template-columns: 7.5rem 1fr;
          gap: 0.35rem;
          font-size: 0.92rem;
        }
        .do-meta dt { opacity: 0.65; }
        .do-meta dd { margin: 0; word-break: break-word; text-transform: capitalize; }
        .do-muted { margin: 0 0 1rem; opacity: 0.78; line-height: 1.45; }
        .do-alert { color: #8a3b12; margin: 0 0 0.9rem; }
        .do-btn {
          border-radius: 999px;
          border: 1px solid #c9d5ce;
          background: #fff;
          padding: 0.65rem 1rem;
          font-weight: 600;
        }
        .do-btn-primary { background: #1f6b4f; border-color: #1f6b4f; color: #fff; }
        @media (max-width: 480px) {
          .do-page { padding: 1rem; }
          .do-meta div { grid-template-columns: 1fr; gap: 0.15rem; }
        }
      `}</style>
    </main>
  );
}
