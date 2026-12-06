import { useEffect, useState, type ReactNode } from "react";
import {
  ApiError,
  getAdminSession,
  logoutAccount,
  type AdminSession,
} from "../lib/api";
import {
  clearAuthSession,
  clearAuthSessionAndWait,
  getAccessToken,
} from "../lib/authSession";
import { navigate, PATHS } from "../navigation";
import "../styles/admin.css";
import { AdminAnalyticsPage } from "./AdminAnalyticsPage";
import { AdminAuditLogsPage } from "./AdminAuditLogsPage";
import { AdminBusRoutesPage } from "./AdminBusRoutesPage";
import { AdminCustomersPage } from "./AdminCustomersPage";
import { AdminDashboardPage } from "./AdminDashboardPage";
import { AdminFinancePage } from "./AdminFinancePage";
import { AdminFoodMenuPage } from "./AdminFoodMenuPage";
import AdminHomeChefsPage from "./AdminHomeChefsPage";
import { AdminLayout } from "./AdminLayout";
import { AdminLoginPage } from "./AdminLoginPage";
import { AdminOrdersPage } from "./AdminOrdersPage";
import { AdminNotificationsPage } from "./AdminNotificationsPage";
import { AdminPromotionsPage } from "./AdminPromotionsPage";
import { AdminReviewsPage } from "./AdminReviewsPage";
import { AdminRidersPage } from "./AdminRidersPage";
import { AdminSettingsPage } from "./AdminSettingsPage";
import { AdminSupportPage } from "./AdminSupportPage";
import { AdminUsersRolesPage } from "./AdminUsersRolesPage";
import {
  busRoutesViewFromPath,
  adminOrdersViewFromPath,
  analyticsTabFromPath,
  customersTabFromPath,
  financeViewFromPath,
  foodMenuViewFromPath,
  getAdminLandingPath,
  findAdminNavLeaf,
  hasAdminPathPermission,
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
  path,
  children,
}: {
  path: string;
  children: (session: AdminSession) => ReactNode;
}) {
  const [session, setSession] = useState<AdminSession | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [needsLogin, setNeedsLogin] = useState(false);
  const [loading, setLoading] = useState(true);
  const [logoutError, setLogoutError] = useState("");
  const [loggingOut, setLoggingOut] = useState(false);

  async function signInWithAnotherAccount() {
    setLogoutError("");
    setLoggingOut(true);
    try {
      await logoutAccount();
      await clearAuthSessionAndWait();
      navigate(PATHS.adminLogin);
    } catch (logoutFailure) {
      if (!getAccessToken()) {
        clearAuthSession();
        navigate(PATHS.adminLogin);
      } else {
        setLogoutError(
          logoutFailure instanceof Error
            ? logoutFailure.message
            : "Unable to log out. Please try again.",
        );
      }
    } finally {
      setLoggingOut(false);
    }
  }

  // Verify once when the admin console mounts (entry or browser refresh).
  // Do not re-run on sidebar/child-route changes — AdminGate stays mounted
  // across /admin/* pages (except /admin/login, which unmounts this gate).
  useEffect(() => {
    const token = getAccessToken();
    if (!token) {
      setNeedsLogin(true);
      setLoading(false);
      setError("Sign in with an authorized Admin Console account to continue.");
      // Dedicated admin login — never the customer /login overlay.
      queueMicrotask(() => navigate(PATHS.adminLogin, { replace: true }));
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    setNeedsLogin(false);
    setError(null);
    void getAdminSession(controller.signal)
      .then((adminSession) => {
        setSession(adminSession);
        const permissions = new Set(adminSession.permissions);
        if (
          path === PATHS.admin &&
          !hasAdminPathPermission(path, permissions)
        ) {
          navigate(getAdminLandingPath(permissions), { replace: true });
        }
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setSession(null);
        if (err instanceof ApiError && err.status === 401) {
          setNeedsLogin(true);
          setError("Your session expired. Please sign in again.");
          queueMicrotask(() => navigate(PATHS.adminLogin, { replace: true }));
          return;
        }
        if (err instanceof ApiError && err.status === 403) {
          setNeedsLogin(false);
          setError(
            "Admin Console access required. This account has no assigned Admin-console permissions.",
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

  if (error || !session) {
    return (
      <div className="ad-shell is-collapsed">
        <div className="ad-content">
          <div className="ad-locked">
            <h2>Admin access required</h2>
            <p>{error ?? "You cannot open the Aahaa admin dashboard with this account."}</p>
            {logoutError ? <p role="alert">{logoutError}</p> : null}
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
                  disabled={loggingOut}
                  onClick={() => void signInWithAnotherAccount()}
                >
                  {loggingOut ? "Signing out…" : "Sign in with another account"}
                </button>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    );
  }

  const permissions = new Set(session.permissions);
  if (!hasAdminPathPermission(path, permissions)) {
    const landingPath = getAdminLandingPath(permissions);
    return (
      <div className="ad-shell is-collapsed">
        <div className="ad-content">
          <div className="ad-locked">
            <h2>Permission required</h2>
            <p>Your role does not have access to this Admin Console module.</p>
            <button
              type="button"
              className="ad-btn ad-btn--primary"
              onClick={() => navigate(landingPath, { replace: true })}
            >
              Open an assigned module
            </button>
          </div>
        </div>
      </div>
    );
  }

  return <>{children(session)}</>;
}

function AdminPage({ path }: { path: string }) {
  if (path === PATHS.admin) return <AdminDashboardPage />;
  if (path === PATHS.adminUsersRoles) return <AdminUsersRolesPage />;
  if (path === PATHS.adminCookApplications || path === PATHS.adminApplications) {
    // Preserve cook-applications URL as Home Chefs → Cook Applications tab.
    return <AdminHomeChefsPage initialTab="applications" />;
  }
  if (isHomeChefsPath(path)) {
    return (
      <AdminHomeChefsPage
        initialTab={path === PATHS.adminChefsPending ? "verification" : "all"}
      />
    );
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
    return <AdminCustomersPage initialTab={customersTabFromPath(path)} />;
  }
  if (path === PATHS.adminBusTrips) {
    return <AdminBusRoutesPage initialTab="completed" />;
  }
  if (path === PATHS.adminBusCancelledTrips) {
    return <AdminBusRoutesPage initialTab="cancelled" />;
  }
  if (path === PATHS.adminBusPassengerOrders) {
    return <AdminBusRoutesPage initialTab="passenger-orders" />;
  }
  if (isBusRoutesPath(path)) {
    return (
      <AdminBusRoutesPage
        key={path}
        initialTab={busRoutesViewFromPath(path)}
      />
    );
  }
  if (isFinancePath(path)) {
    return (
      <AdminFinancePage
        key={path}
        initialTab={financeViewFromPath(path)}
      />
    );
  }
  if (isFoodMenuPath(path)) {
    return (
      <AdminFoodMenuPage
        key={path}
        initialTab={foodMenuViewFromPath(path)}
      />
    );
  }
  if (isAnalyticsPath(path)) {
    return <AdminAnalyticsPage initialTab={analyticsTabFromPath(path)} />;
  }
  if (isSupportPath(path)) {
    return <AdminSupportPage initialTab={supportTabFromPath(path)} />;
  }
  if (
    path === PATHS.adminOrders ||
    path === PATHS.adminOrdersUnassigned ||
    path === PATHS.adminOrdersCompleted ||
    path === PATHS.adminOrdersLive ||
    path === PATHS.adminOrdersCancelled ||
    path === PATHS.adminOrdersScheduled ||
    path === PATHS.adminOrdersDelayed
  ) {
    return (
      <AdminOrdersPage
        key={path}
        initialView={adminOrdersViewFromPath(path)}
      />
    );
  }
  if (
    path === PATHS.adminOffers ||
    path === PATHS.adminPromotionsCreate
  ) {
    return <AdminPromotionsPage path={path} />;
  }
  if (
    path === PATHS.adminReviews ||
    path === PATHS.adminReviewsRatings
  ) {
    return <AdminReviewsPage />;
  }
  if (path === PATHS.adminNotifications) {
    return <AdminNotificationsPage />;
  }
  if (path === PATHS.adminAuditLogs) {
    return <AdminAuditLogsPage />;
  }
  if (path === PATHS.adminSettings) {
    return <AdminSettingsPage />;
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
    <AdminGate path={path}>
      {(session) => (
        <AdminLayout
          path={path === PATHS.adminApplications ? PATHS.adminCookApplications : path}
          profile={session.profile}
          permissionCodes={session.permissions}
        >
          <AdminPage path={path} />
        </AdminLayout>
      )}
    </AdminGate>
  );
}
