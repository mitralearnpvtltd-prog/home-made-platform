import { useEffect, useState, type ReactNode } from "react";
import { ApiError, getAdminSession } from "../lib/api";
import {
  clearAuthSession,
  getAccessToken,
  type AuthProfile,
} from "../lib/authSession";
import { navigate, PATHS } from "../navigation";
import "../styles/admin.css";
import { AdminAnalyticsPage } from "./AdminAnalyticsPage";
import { AdminBusRoutesPage } from "./AdminBusRoutesPage";
import { AdminCustomersPage } from "./AdminCustomersPage";
import { AdminDashboardPage } from "./AdminDashboardPage";
import { AdminFinancePage } from "./AdminFinancePage";
import { AdminFoodMenuPage } from "./AdminFoodMenuPage";
import { AdminHomeChefsPage } from "./AdminHomeChefsPage";
import { AdminLayout } from "./AdminLayout";
import { AdminLoginPage } from "./AdminLoginPage";
import { AdminOrdersPage } from "./AdminOrdersPage";
import { AdminRidersPage } from "./AdminRidersPage";
import { AdminSupportPage } from "./AdminSupportPage";
import {
  analyticsTabFromPath,
  findAdminNavLeaf,
  isAnalyticsPath,
  isBusRoutesPath,
  isCustomersPath,
  isFinancePath,
  isFoodMenuPath,
  isHomeChefsPath,
  isRidersPath,
  isSupportPath,
  supportTabFromPath,
} from "./adminNav";
import { AdminSectionPage } from "./AdminSectionPage";

function AdminGate({
  children,
}: {
  children: (profile: AuthProfile) => ReactNode;
}) {
  const [profile, setProfile] = useState<AuthProfile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [needsLogin, setNeedsLogin] = useState(false);
  const [loading, setLoading] = useState(true);

  // Verify once when the admin console mounts (entry or browser refresh).
  // Do not re-run on sidebar/child-route changes — AdminGate stays mounted
  // across /admin/* pages (except /admin/login, which unmounts this gate).
  useEffect(() => {
    const token = getAccessToken();
    if (!token) {
      setNeedsLogin(true);
      setLoading(false);
      setError("Sign in with an administrator account to continue.");
      // Dedicated admin login — never the customer /login overlay.
      queueMicrotask(() => navigate(PATHS.adminLogin, { replace: true }));
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    setNeedsLogin(false);
    setError(null);
    void getAdminSession(controller.signal)
      .then((session) => setProfile(session.profile))
      .catch((err) => {
        if (controller.signal.aborted) return;
        setProfile(null);
        if (err instanceof ApiError && err.status === 401) {
          setNeedsLogin(true);
          setError("Your session expired. Please sign in again.");
          queueMicrotask(() => navigate(PATHS.adminLogin, { replace: true }));
          return;
        }
        if (err instanceof ApiError && err.status === 403) {
          setNeedsLogin(false);
          setError(
            "Administrator access required. This signed-in account does not have the admin role.",
          );
          return;
        }
        setError(
          err instanceof ApiError
            ? err.message
            : "Unable to verify administrator access.",
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, []);

  if (loading) {
    return (
      <div className="ad-shell is-collapsed">
        <div className="ad-content">
          <div className="ad-empty">
            <p>Verifying administrator access…</p>
          </div>
        </div>
      </div>
    );
  }

  if (error || !profile) {
    return (
      <div className="ad-shell is-collapsed">
        <div className="ad-content">
          <div className="ad-locked">
            <h2>Admin access required</h2>
            <p>{error ?? "You cannot open the Aahaa admin dashboard with this account."}</p>
            <div className="ad-actions">
              {needsLogin ? (
                <button
                  type="button"
                  className="ad-btn ad-btn--primary"
                  onClick={() => navigate(PATHS.adminLogin)}
                >
                  Sign in
                </button>
              ) : null}
              <button
                type="button"
                className="ad-btn ad-btn--ghost"
                onClick={() => navigate(PATHS.cooks)}
              >
                Customer website
              </button>
              {!needsLogin ? (
                <button
                  type="button"
                  className="ad-btn ad-btn--ghost"
                  onClick={() => {
                    clearAuthSession();
                    navigate(PATHS.adminLogin);
                  }}
                >
                  Sign in with another account
                </button>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return <>{children(profile)}</>;
}

function AdminPage({ path }: { path: string }) {
  if (path === PATHS.admin) return <AdminDashboardPage />;
  if (path === PATHS.adminCookApplications || path === PATHS.adminApplications) {
    // Preserve cook-applications URL as Home Chefs → Cook Applications tab.
    return <AdminHomeChefsPage initialTab="applications" />;
  }
  if (isHomeChefsPath(path)) {
    // Former Home Chefs submenu routes open the unified page.
    return <AdminHomeChefsPage initialTab="all" />;
  }
  if (path === PATHS.adminDeliveryApplications) {
    // Preserve delivery-applications URL as Riders → Rider Applications tab.
    return <AdminRidersPage initialTab="applications" />;
  }
  if (path === PATHS.adminRidersKycPending) {
    return <AdminRidersPage initialTab="verification" />;
  }
  if (path === PATHS.adminRidersBusy) {
    return <AdminRidersPage initialTab="delivering" />;
  }
  if (isRidersPath(path)) {
    // Former Riders submenu routes open the unified page.
    return <AdminRidersPage initialTab="all" />;
  }
  if (path === PATHS.adminCustomersDetails) {
    // Former Customer Details route opens the unified Customers page.
    return <AdminCustomersPage initialTab="all" />;
  }
  if (isCustomersPath(path)) {
    return <AdminCustomersPage initialTab="all" />;
  }
  if (path === PATHS.adminBusTrips) {
    return <AdminBusRoutesPage initialTab="completed" />;
  }
  if (path === PATHS.adminBusPassengerOrders) {
    return <AdminBusRoutesPage initialTab="passenger-orders" />;
  }
  if (isBusRoutesPath(path)) {
    return <AdminBusRoutesPage initialTab="all" />;
  }
  if (isFinancePath(path)) {
    // Former Finance submenu routes open the Phase A Finance page.
    return <AdminFinancePage />;
  }
  if (isFoodMenuPath(path)) {
    // Former Food / Menu submenu routes open the Phase 1 management page.
    return <AdminFoodMenuPage />;
  }
  if (isAnalyticsPath(path)) {
    return <AdminAnalyticsPage initialTab={analyticsTabFromPath(path)} />;
  }
  if (isSupportPath(path)) {
    return <AdminSupportPage initialTab={supportTabFromPath(path)} />;
  }
  if (
    path === PATHS.adminOrders ||
    path === PATHS.adminOrdersLive ||
    path === PATHS.adminOrdersCancelled ||
    path === PATHS.adminOrdersScheduled ||
    path === PATHS.adminOrdersDelayed
  ) {
    // Former submenu routes open the unified Order Management page.
    return <AdminOrdersPage />;
  }

  const item = findAdminNavLeaf(path);
  if (item) {
    return (
      <AdminSectionPage
        title={item.label}
        description={
          item.dataSource === "live"
            ? undefined
            : `${item.label} will list live records here once a secure admin management API is available.`
        }
      />
    );
  }

  return (
    <AdminSectionPage
      title="Admin"
      description="This admin route is not registered in the navigation map."
    />
  );
}

export function AdminApp({ path }: { path: string }) {
  useEffect(() => {
    if (path === PATHS.adminApplications) {
      navigate(PATHS.adminCookApplications, { replace: true });
    }
  }, [path]);

  if (path === PATHS.adminLogin) {
    return <AdminLoginPage />;
  }

  return (
    <AdminGate>
      {(profile) => (
        <AdminLayout
          path={path === PATHS.adminApplications ? PATHS.adminCookApplications : path}
          profile={profile}
        >
          <AdminPage path={path} />
        </AdminLayout>
      )}
    </AdminGate>
  );
}
