import { useEffect, useState } from "react";
import { AdminApp } from "./admin/AdminApp";
import { AuthOverlay } from "./AuthOverlay";
import { CookPages } from "./CookPages";
import { LandingPage } from "./LandingPage";
import { parseGroceryPath } from "./groceryData";
import {
  AUTH_PATHS,
  currentPath,
  navigate,
  parseKitchenPath,
  PATHS,
  rewriteLegacyKitchenPath,
  shouldNavigateToCustomerHomeAfterMobileRestore,
} from "./navigation";
import { DeliveryOrdersPage } from "./DeliveryOrdersPage";
import { DeliveryTrackingPage } from "./DeliveryTrackingPage";
import { BecomeCookPage, BecomeDeliveryPartnerPage } from "./PartnerApplyPages";
import { PlaceholderPage } from "./PlaceholderPage";
import { ApiError, getMyProfile } from "./lib/api";
import {
  AUTH_SESSION_EXPIRED_EVENT,
  clearAuthSession,
  getAccessToken,
  getRefreshToken,
  hasAuthSession,
  logMobileAuthDiagnostic,
  MOBILE_APP_START_EVENT,
  MOBILE_SESSION_RESTORED_EVENT,
} from "./lib/authSession";

export function App() {
  const [path, setPath] = useState(currentPath);
  const [phone, setPhone] = useState("");

  useEffect(() => {
    const onPop = () => setPath(currentPath());
    window.addEventListener("popstate", onPop);
    // Child effects can navigate before this listener exists; resync once mounted.
    setPath(currentPath());
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  useEffect(() => {
    let startupStarted = false;
    const mobileWindow = window as Window & {
      __AAHAA_MOBILE_STARTUP_HANDLER_READY?: boolean;
      __AAHAA_MOBILE_STARTUP_REQUESTED?: boolean;
      __AAHAA_MOBILE_STARTUP_COMPLETE?: boolean;
    };
    mobileWindow.__AAHAA_MOBILE_STARTUP_HANDLER_READY = true;

    const markStartupComplete = () => {
      mobileWindow.__AAHAA_MOBILE_STARTUP_COMPLETE = true;
      window.dispatchEvent(new Event(MOBILE_SESSION_RESTORED_EVENT));
    };

    const restoreMobileSession = () => {
      if (startupStarted) return;
      startupStarted = true;
      logMobileAuthDiagnostic("web_startup_started");

      void (async () => {
        try {
          if (!getAccessToken() || !getRefreshToken()) {
            logMobileAuthDiagnostic("web_startup_session_missing");
            clearAuthSession();
            navigate(PATHS.login, { replace: true });
            return;
          }

          try {
            logMobileAuthDiagnostic("web_startup_profile_started");
            await getMyProfile();
            logMobileAuthDiagnostic("web_startup_profile_succeeded");
          } catch (error: unknown) {
            logMobileAuthDiagnostic(
              "web_startup_profile_failed",
              error instanceof ApiError ? error.status : undefined,
            );
            if (!hasAuthSession()) {
              clearAuthSession();
              navigate(PATHS.login, { replace: true });
              return;
            }
            console.error(
              "Could not verify the saved Aahaa session during mobile startup.",
            );
          }

          if (shouldNavigateToCustomerHomeAfterMobileRestore(currentPath())) {
            navigate(PATHS.cooks, { replace: true });
          }
        } finally {
          logMobileAuthDiagnostic("web_startup_completed");
          markStartupComplete();
        }
      })();
    };

    const onExpiredSession = () => {
      logMobileAuthDiagnostic("web_session_expired");
      navigate(PATHS.login, { replace: true });
      markStartupComplete();
    };

    window.addEventListener(MOBILE_APP_START_EVENT, restoreMobileSession);
    window.addEventListener(AUTH_SESSION_EXPIRED_EVENT, onExpiredSession);
    if (mobileWindow.__AAHAA_MOBILE_STARTUP_REQUESTED) {
      restoreMobileSession();
    }

    return () => {
      window.removeEventListener(MOBILE_APP_START_EVENT, restoreMobileSession);
      window.removeEventListener(AUTH_SESSION_EXPIRED_EVENT, onExpiredSession);
    };
  }, []);

  const kitchenRoute = parseKitchenPath(path);
  const groceryRoute = parseGroceryPath(path);
  const legacyKitchenPath = rewriteLegacyKitchenPath(path);

  useEffect(() => {
    if (!legacyKitchenPath) return;
    window.history.replaceState({}, "", legacyKitchenPath);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, [legacyKitchenPath]);

  if (path === PATHS.becomeCook) {
    return <BecomeCookPage />;
  }
  if (path === PATHS.becomeDeliveryPartner) {
    return <BecomeDeliveryPartnerPage />;
  }
  if (path === PATHS.deliveryOrders) {
    return <DeliveryOrdersPage />;
  }
  if (path === PATHS.deliveryTracking) {
    return <DeliveryTrackingPage />;
  }
  if (path === PATHS.admin || path.startsWith(`${PATHS.admin}/`)) {
    return <AdminApp path={path} />;
  }

  if (
    path === PATHS.cooks ||
    path === PATHS.snacks ||
    path === PATHS.grocery ||
    groceryRoute !== null ||
    path === PATHS.cart ||
    kitchenRoute !== null ||
    legacyKitchenPath !== null ||
    path === PATHS.profile ||
    path === PATHS.accountDetails ||
    path === PATHS.myOrders ||
    path === PATHS.notifications ||
    path === PATHS.appSettings ||
    path === PATHS.helpSupport ||
    path === PATHS.faqs ||
    path === PATHS.chatSupport ||
    path === PATHS.emailSupport ||
    path === PATHS.reportIssue ||
    path === PATHS.safetyGuidelines ||
    path === PATHS.about ||
    path === PATHS.logout ||
    path === PATHS.editJourney
  ) {
    return <CookPages path={path} />;
  }

  if (path === PATHS.terms || path === PATHS.privacy || (!AUTH_PATHS.has(path) && path !== PATHS.home)) {
    return <PlaceholderPage path={path} />;
  }

  const authScreen =
    path === PATHS.login
      ? "login"
      : path === PATHS.register
        ? "register"
        : path === PATHS.otp
          ? "otp"
          : path === PATHS.registerOtp
            ? "register-otp"
            : path === PATHS.registerSuccess
              ? "register-success"
              : null;

  return (
    <>
      <LandingPage />
      {authScreen ? <AuthOverlay screen={authScreen} phone={phone} setPhone={setPhone} /> : null}
    </>
  );
}
