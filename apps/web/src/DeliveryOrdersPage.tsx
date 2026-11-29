import { useEffect, useState } from "react";
import {
  ApiError,
  completeDeliveryOrder,
  confirmDeliveryCodCollection,
  listDeliveryAssignedOrders,
  type DeliveryAssignedOrder,
} from "./lib/api";
import { getAccessToken } from "./lib/authSession";
import { navigate, PATHS } from "./navigation";

export function canConfirmDeliveryCodCollection(order: {
  paymentMethod: string | null;
  paymentStatus: string;
  orderStatus: string;
}): boolean {
  return (
    order.paymentMethod === "cash_on_delivery" &&
    order.paymentStatus === "pending" &&
    order.orderStatus !== "cancelled"
  );
}

export function canCompleteDeliveryAssignment(order: {
  assignmentStatus: string;
}): boolean {
  return order.assignmentStatus === "active";
}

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
  const [collectingOrderId, setCollectingOrderId] = useState<string | null>(null);
  const [collectErrorByOrderId, setCollectErrorByOrderId] = useState<Record<string, string>>({});
  const [completingOrderId, setCompletingOrderId] = useState<string | null>(null);
  const [completionErrorByOrderId, setCompletionErrorByOrderId] = useState<Record<string, string>>({});
  const [completionNotice, setCompletionNotice] = useState<string | null>(null);

  const refreshOrders = async (signal?: AbortSignal) => {
    const rows = await listDeliveryAssignedOrders(signal);
    if (signal?.aborted) return;
    setOrders(rows);
  };

  const handleCollectCash = async (order: DeliveryAssignedOrder) => {
    if (collectingOrderId) return;
    const confirmed = window.confirm(
      `Confirm cash collected for ${order.orderNumber}? This cannot be undone.`,
    );
    if (!confirmed) return;
    setCollectingOrderId(order.orderId);
    setCollectErrorByOrderId((prev) => ({ ...prev, [order.orderId]: "" }));
    try {
      await confirmDeliveryCodCollection(order.orderId);
      await refreshOrders();
    } catch (err) {
      const message =
        err instanceof ApiError ? err.message : "Unable to confirm cash collection.";
      setCollectErrorByOrderId((prev) => ({ ...prev, [order.orderId]: message }));
    } finally {
      setCollectingOrderId(null);
    }
  };

  const handleCompleteDelivery = async (order: DeliveryAssignedOrder) => {
    if (completingOrderId || !canCompleteDeliveryAssignment(order)) return;
    const confirmed = window.confirm(
      `Mark delivery for ${order.orderNumber} as completed? Confirm only after you have delivered the order to the customer.`,
    );
    if (!confirmed) return;
    setCompletingOrderId(order.orderId);
    setCompletionErrorByOrderId((prev) => ({ ...prev, [order.orderId]: "" }));
    setCompletionNotice(null);
    try {
      await completeDeliveryOrder(order.orderId);
      setCompletionNotice(`Delivery for ${order.orderNumber} marked completed.`);
      try {
        await refreshOrders();
      } catch {
        setCompletionNotice(
          `Delivery for ${order.orderNumber} marked completed, but the order list could not be refreshed.`,
        );
      }
    } catch (err) {
      const message =
        err instanceof ApiError ? err.message : "Unable to complete this delivery.";
      setCompletionErrorByOrderId((prev) => ({ ...prev, [order.orderId]: message }));
    } finally {
      setCompletingOrderId(null);
    }
  };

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

      {completionNotice ? (
        <section className="do-card" role="status">
          <p className="do-muted">{completionNotice}</p>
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
                  <dt>Payment</dt>
                  <dd>
                    {order.paymentMethod === "cash_on_delivery"
                      ? order.paymentStatus === "paid"
                        ? `Cash on delivery - collected${
                            order.paymentCollectedAt
                              ? ` (${formatAssignedAt(order.paymentCollectedAt)})`
                              : ""
                          }`
                        : "Cash on delivery - pending collection"
                      : formatLabel(order.paymentStatus)}
                  </dd>
                </div>
                <div>
                  <dt>Assigned</dt>
                  <dd>{formatAssignedAt(order.assignedAt)}</dd>
                </div>
              </dl>
              {order.paymentMethod === "cash_on_delivery" &&
              order.paymentStatus === "pending" &&
              order.orderStatus !== "cancelled" ? (
                <div className="do-collect">
                  <button
                    type="button"
                    className="do-btn do-btn-primary"
                    onClick={() => void handleCollectCash(order)}
                    disabled={collectingOrderId === order.orderId}
                  >
                    {collectingOrderId === order.orderId
                      ? "Confirming..."
                      : "Confirm cash collected"}
                  </button>
                  {collectErrorByOrderId[order.orderId] ? (
                    <p className="do-alert" role="alert">
                      {collectErrorByOrderId[order.orderId]}
                    </p>
                  ) : null}
                  {canCompleteDeliveryAssignment(order) ? (
                    <div className="do-collect">
                      <button
                        type="button"
                        className="do-btn do-btn-primary"
                        onClick={() => void handleCompleteDelivery(order)}
                        disabled={completingOrderId === order.orderId}
                      >
                        {completingOrderId === order.orderId
                          ? "Completing..."
                          : "Mark delivery completed"}
                      </button>
                      {completionErrorByOrderId[order.orderId] ? (
                        <p className="do-alert" role="alert">
                          {completionErrorByOrderId[order.orderId]}
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : null}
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
        .do-collect { margin: 0 0 0.75rem; display: grid; gap: 0.5rem; }
        .do-collect .do-alert { margin: 0; }
        @media (max-width: 480px) {
          .do-page { padding: 1rem; }
          .do-meta div { grid-template-columns: 1fr; gap: 0.15rem; }
        }
      `}</style>
    </main>
  );
}
