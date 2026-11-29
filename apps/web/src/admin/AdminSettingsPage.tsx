import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import {
  ApiError,
  getAdminAccountSettings,
  getAdminDeliveryPreferences,
  getAdminGeneralSettings,
  getAdminNotificationPreferences,
  updateAdminAccountName,
  updateAdminDeliveryPreferences,
  updateAdminGeneralSettings,
  updateAdminNotificationPreferences,
  type AdminAccountSettings,
  type AdminDeliveryPreferences,
  type AdminGeneralSettings,
  type AdminNotificationPreferences,
  type AdminSettingsAuditOutcome,
  type AdminSettingsUpdate,
} from "../lib/api";

type SettingsSection = "general" | "account" | "notifications" | "delivery";

type SectionStatus = {
  loading: boolean;
  loaded: boolean;
  saving: boolean;
  error: string | null;
  message: string | null;
  auditOutcome: AdminSettingsAuditOutcome | null;
};

const INITIAL_STATUS: SectionStatus = {
  loading: true,
  loaded: false,
  saving: false,
  error: null,
  message: null,
  auditOutcome: null,
};

const EMPTY_GENERAL: AdminGeneralSettings = {
  websiteName: null,
  businessEmail: null,
  contactNumber: null,
  businessAddress: null,
  updatedAt: null,
};

const EMPTY_NOTIFICATIONS: AdminNotificationPreferences = {
  newOrderNotifications: false,
  homeChefUpdates: false,
  deliveryPartnerUpdates: false,
  paymentUpdates: false,
  customerUpdates: false,
  complaintsSupport: false,
  promotions: false,
  systemUpdates: false,
  updatedAt: null,
};

const EMPTY_DELIVERY: AdminDeliveryPreferences = {
  inAppNotifications: false,
  desktopBrowserNotifications: false,
  mobilePushNotifications: false,
  emailNotifications: false,
  updatedAt: null,
};

const NOTIFICATION_OPTIONS: Array<{
  key: keyof Omit<AdminNotificationPreferences, "updatedAt">;
  label: string;
}> = [
  { key: "newOrderNotifications", label: "New Order" },
  { key: "homeChefUpdates", label: "Home Chef" },
  { key: "deliveryPartnerUpdates", label: "Delivery Partner" },
  { key: "paymentUpdates", label: "Payment" },
  { key: "customerUpdates", label: "Customer" },
  { key: "complaintsSupport", label: "Complaints & Support" },
  { key: "promotions", label: "Promotions" },
  { key: "systemUpdates", label: "System Updates" },
];

const DELIVERY_OPTIONS: Array<{
  key: keyof Omit<AdminDeliveryPreferences, "updatedAt">;
  label: string;
}> = [
  { key: "inAppNotifications", label: "In-App" },
  { key: "desktopBrowserNotifications", label: "Desktop / Browser" },
  { key: "mobilePushNotifications", label: "Mobile Push" },
  { key: "emailNotifications", label: "Email" },
];

function getErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return "Your session has expired. Sign in again.";
    if (error.status === 403) {
      return "You do not have permission to manage Admin Settings.";
    }
    return error.message;
  }
  return error instanceof Error
    ? error.message
    : "The request could not be completed. Please try again.";
}

function auditMessage(outcome: AdminSettingsAuditOutcome): string {
  if (outcome === "persisted") return "Audit record persisted.";
  if (outcome === "not-persisted") {
    return "Settings were saved, but the audit record was not persisted.";
  }
  return "Settings were saved, but the API did not return an audit status.";
}

function SectionFeedback({ status }: { status: SectionStatus }) {
  return (
    <>
      {status.error ? (
        <p className="ad-settings__feedback is-error" role="alert">
          {status.error}
        </p>
      ) : null}
      {status.message ? (
        <p
          className={`ad-settings__feedback ${
            status.auditOutcome !== "persisted" ? "is-warning" : "is-success"
          }`}
          role="status"
          aria-live="polite"
        >
          {status.message}
        </p>
      ) : null}
    </>
  );
}

function SectionLoading({
  status,
  onRetry,
}: {
  status: SectionStatus;
  onRetry: () => void;
}) {
  if (status.loading) {
    return (
      <p className="ad-settings__feedback" role="status">
        Loading settings…
      </p>
    );
  }
  if (status.loaded) return null;
  return (
    <div className="ad-settings__load-error">
      <SectionFeedback status={status} />
      <button type="button" className="ad-btn ad-btn--ghost" onClick={onRetry}>
        Retry
      </button>
    </div>
  );
}

function SettingField({
  label,
  type = "text",
  value,
  disabled,
  readOnly = false,
  onChange,
}: {
  label: string;
  type?: string;
  value: string;
  disabled?: boolean;
  readOnly?: boolean;
  onChange?: (value: string) => void;
}) {
  return (
    <label className="ad-settings__field">
      <span>{label}</span>
      <input
        type={type}
        value={value}
        disabled={disabled}
        readOnly={readOnly}
        onChange={(event) => onChange?.(event.currentTarget.value)}
      />
    </label>
  );
}

function PreferenceSwitch({
  label,
  checked,
  disabled,
  variant = "checkbox",
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled: boolean;
  variant?: "checkbox" | "toggle";
  onChange: (checked: boolean) => void;
}) {
  return (
    <label
      className={`ad-settings__switch-row${
        variant === "toggle" ? " ad-settings__switch-row--toggle" : ""
      }`}
    >
      <span>{label}</span>
      <input
        type="checkbox"
        role="switch"
        className={variant === "toggle" ? "is-toggle" : undefined}
        aria-label={label}
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.currentTarget.checked)}
      />
    </label>
  );
}

function SettingsCard({
  id,
  title,
  description,
  children,
}: {
  id: string;
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section className="ad-card ad-settings__card" aria-labelledby={`${id}-title`}>
      <header className="ad-card__head">
        <div>
          <h2 id={`${id}-title`}>{title}</h2>
          {description ? <p>{description}</p> : null}
        </div>
      </header>
      {children}
    </section>
  );
}

export function AdminSettingsPage() {
  const [reloadVersion, setReloadVersion] = useState(0);
  const [general, setGeneral] = useState(EMPTY_GENERAL);
  const [savedGeneral, setSavedGeneral] = useState(EMPTY_GENERAL);
  const [account, setAccount] = useState<AdminAccountSettings | null>(null);
  const [notifications, setNotifications] = useState(EMPTY_NOTIFICATIONS);
  const [delivery, setDelivery] = useState(EMPTY_DELIVERY);
  const [status, setStatus] = useState<Record<SettingsSection, SectionStatus>>({
    general: INITIAL_STATUS,
    account: INITIAL_STATUS,
    notifications: INITIAL_STATUS,
    delivery: INITIAL_STATUS,
  });

  function updateStatus(
    section: SettingsSection,
    patch: Partial<SectionStatus>,
  ) {
    setStatus((current) => ({
      ...current,
      [section]: { ...current[section], ...patch },
    }));
  }

  useEffect(() => {
    const controller = new AbortController();
    const loadSection = async <T,>(
      section: SettingsSection,
      request: (signal: AbortSignal) => Promise<T>,
      onSuccess: (value: T) => void,
    ) => {
      updateStatus(section, {
        loading: true,
        loaded: false,
        error: null,
        message: null,
        auditOutcome: null,
      });
      try {
        const result = await request(controller.signal);
        if (controller.signal.aborted) return;
        onSuccess(result);
        updateStatus(section, { loading: false, loaded: true });
      } catch (error) {
        if (controller.signal.aborted) return;
        updateStatus(section, {
          loading: false,
          loaded: false,
          error: getErrorMessage(error),
        });
      }
    };

    void loadSection("general", getAdminGeneralSettings, (settings) => {
      setGeneral(settings);
      setSavedGeneral(settings);
    });
    void loadSection("account", getAdminAccountSettings, setAccount);
    void loadSection(
      "notifications",
      getAdminNotificationPreferences,
      setNotifications,
    );
    void loadSection("delivery", getAdminDeliveryPreferences, setDelivery);
    return () => controller.abort();
  }, [reloadVersion]);

  async function saveSection<T>(
    section: SettingsSection,
    save: () => Promise<AdminSettingsUpdate<T>>,
    onSuccess: (settings: T) => void,
  ) {
    updateStatus(section, {
      saving: true,
      error: null,
      message: null,
      auditOutcome: null,
    });
    try {
      const result = await save();
      onSuccess(result.settings);
      updateStatus(section, {
        saving: false,
        loaded: true,
        message: auditMessage(result.auditOutcome),
        auditOutcome: result.auditOutcome,
      });
    } catch (error) {
      updateStatus(section, {
        saving: false,
        error: getErrorMessage(error),
      });
    }
  }

  function saveGeneral(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = [
      ["websiteName", "Website Name"],
      ["businessEmail", "Business Email"],
      ["contactNumber", "Contact Number"],
      ["businessAddress", "Business Address"],
    ] as const;
    const patch: Partial<
      Pick<
        AdminGeneralSettings,
        "websiteName" | "businessEmail" | "contactNumber" | "businessAddress"
      >
    > = {};
    for (const [key, label] of fields) {
      const value = (general[key] ?? "").trim();
      const current = (savedGeneral[key] ?? "").trim();
      if (value === current) continue;
      if (!value) {
        updateStatus("general", {
          error: `${label} cannot be cleared with the current API.`,
          message: null,
        });
        return;
      }
      patch[key] = value;
    }
    if (Object.keys(patch).length === 0) {
      updateStatus("general", {
        message: "There are no changes to save.",
        error: null,
      });
      return;
    }
    void saveSection(
      "general",
      () => updateAdminGeneralSettings(patch),
      (settings) => {
        setGeneral(settings);
        setSavedGeneral(settings);
      },
    );
  }

  function saveAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!account) return;
    void saveSection(
      "account",
      () => updateAdminAccountName(account.fullName ?? ""),
      setAccount,
    );
  }

  function saveNotifications(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void saveSection(
      "notifications",
      () =>
        updateAdminNotificationPreferences({
          newOrderNotifications: notifications.newOrderNotifications,
          homeChefUpdates: notifications.homeChefUpdates,
          deliveryPartnerUpdates: notifications.deliveryPartnerUpdates,
          paymentUpdates: notifications.paymentUpdates,
          customerUpdates: notifications.customerUpdates,
          complaintsSupport: notifications.complaintsSupport,
          promotions: notifications.promotions,
          systemUpdates: notifications.systemUpdates,
        }),
      setNotifications,
    );
  }

  function saveDelivery(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void saveSection(
      "delivery",
      () =>
        updateAdminDeliveryPreferences({
          inAppNotifications: delivery.inAppNotifications,
          desktopBrowserNotifications: delivery.desktopBrowserNotifications,
          mobilePushNotifications: delivery.mobilePushNotifications,
          emailNotifications: delivery.emailNotifications,
        }),
      setDelivery,
    );
  }

  return (
    <section className="ad-section ad-settings" aria-label="Settings">
      <div className="ad-settings__grid">
        <SettingsCard
          id="general-settings"
          title="General Settings"
          description="Business information shown across the service."
        >
          <SectionLoading
            status={status.general}
            onRetry={() => setReloadVersion((version) => version + 1)}
          />
          {status.general.loaded ? (
            <form className="ad-settings__form" onSubmit={saveGeneral}>
              <div className="ad-settings__fields">
                <SettingField
                  label="Website Name"
                  value={general.websiteName ?? ""}
                  disabled={status.general.saving}
                  onChange={(websiteName) =>
                    setGeneral((current) => ({ ...current, websiteName }))
                  }
                />
                <SettingField
                  label="Business Email"
                  type="email"
                  value={general.businessEmail ?? ""}
                  disabled={status.general.saving}
                  onChange={(businessEmail) =>
                    setGeneral((current) => ({ ...current, businessEmail }))
                  }
                />
                <SettingField
                  label="Contact Number"
                  type="tel"
                  value={general.contactNumber ?? ""}
                  disabled={status.general.saving}
                  onChange={(contactNumber) =>
                    setGeneral((current) => ({ ...current, contactNumber }))
                  }
                />
                <SettingField
                  label="Business Address"
                  value={general.businessAddress ?? ""}
                  disabled={status.general.saving}
                  onChange={(businessAddress) =>
                    setGeneral((current) => ({ ...current, businessAddress }))
                  }
                />
              </div>
              <p className="ad-settings__hint">
                Existing values can be updated. Clearing a value is not supported by
                the current API.
              </p>
              <SectionFeedback status={status.general} />
              <button
                type="submit"
                className="ad-btn ad-btn--primary"
                disabled={status.general.saving}
              >
                {status.general.saving ? "Saving…" : "Save General Settings"}
              </button>
            </form>
          ) : null}
        </SettingsCard>

        <SettingsCard
          id="account-settings"
          title="Account Settings"
          description="Update your Admin name. Verified contact details are read-only."
        >
          <SectionLoading
            status={status.account}
            onRetry={() => setReloadVersion((version) => version + 1)}
          />
          {status.account.loaded && account ? (
            <form className="ad-settings__form" onSubmit={saveAccount}>
              <div className="ad-settings__fields">
                <SettingField
                  label="Admin Name"
                  value={account.fullName ?? ""}
                  disabled={status.account.saving}
                  onChange={(fullName) =>
                    setAccount((current) =>
                      current ? { ...current, fullName } : current,
                    )
                  }
                />
                <SettingField
                  label="Email Address"
                  type="email"
                  value={account.email ?? ""}
                  disabled
                  readOnly
                />
                <SettingField
                  label="Mobile Number"
                  type="tel"
                  value={account.mobileNumber ?? ""}
                  disabled
                  readOnly
                />
              </div>
              <div className="ad-settings__password">
                <div>
                  <strong>Change Password</strong>
                  <p>
                    Unavailable until a secure password-change flow is implemented.
                  </p>
                </div>
                <button type="button" className="ad-btn ad-btn--ghost" disabled>
                  Unavailable
                </button>
              </div>
              <SectionFeedback status={status.account} />
              <button
                type="submit"
                className="ad-btn ad-btn--primary"
                disabled={status.account.saving}
              >
                {status.account.saving ? "Saving…" : "Save Admin Name"}
              </button>
            </form>
          ) : null}
        </SettingsCard>

        <SettingsCard
          id="notification-preferences"
          title="Notification Preferences"
          description="These category preferences are saved to your Admin profile."
        >
          <SectionLoading
            status={status.notifications}
            onRetry={() => setReloadVersion((version) => version + 1)}
          />
          {status.notifications.loaded ? (
            <form className="ad-settings__form" onSubmit={saveNotifications}>
              <div className="ad-settings__switches">
                {NOTIFICATION_OPTIONS.map(({ key, label }) => (
                  <PreferenceSwitch
                    key={key}
                    label={label}
                    checked={notifications[key]}
                    disabled={status.notifications.saving}
                    variant="toggle"
                    onChange={(checked) =>
                      setNotifications((current) => ({ ...current, [key]: checked }))
                    }
                  />
                ))}
              </div>
              <SectionFeedback status={status.notifications} />
              <button
                type="submit"
                className="ad-btn ad-btn--primary"
                disabled={status.notifications.saving}
              >
                {status.notifications.saving
                  ? "Saving…"
                  : "Save Notification Preferences"}
              </button>
            </form>
          ) : null}
        </SettingsCard>

        <SettingsCard
          id="delivery-preferences"
          title="Delivery Preferences"
          description="Saved preferences only; delivery channels are not active."
        >
          <SectionLoading
            status={status.delivery}
            onRetry={() => setReloadVersion((version) => version + 1)}
          />
          {status.delivery.loaded ? (
            <form className="ad-settings__form" onSubmit={saveDelivery}>
              <p className="ad-settings__notice">
                These settings do not enable browser notifications, mobile push
                delivery, or email notifications. Channel integrations are not
                available yet.
              </p>
              <div className="ad-settings__switches">
                {DELIVERY_OPTIONS.map(({ key, label }) => (
                  <PreferenceSwitch
                    key={key}
                    label={label}
                    checked={delivery[key]}
                    disabled={status.delivery.saving}
                    onChange={(checked) =>
                      setDelivery((current) => ({ ...current, [key]: checked }))
                    }
                  />
                ))}
              </div>
              <SectionFeedback status={status.delivery} />
              <button
                type="submit"
                className="ad-btn ad-btn--primary"
                disabled={status.delivery.saving}
              >
                {status.delivery.saving
                  ? "Saving…"
                  : "Save Delivery Preferences"}
              </button>
            </form>
          ) : null}
        </SettingsCard>
      </div>
    </section>
  );
}
