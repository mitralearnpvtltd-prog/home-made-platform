import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  ApiError,
  createAdminUser,
  getAdminRolePermissions,
  listAdminPermissionHistory,
  saveAdminRolePermissions,
  type AdminAccessChange,
  type AdminPermissionModule,
  type AdminRolePermission,
  type AdminRolePermissionsResponse,
} from "../lib/api";
import {
  ASSIGNABLE_ADMIN_ROLES,
  getAssignableRolePermissions,
  getRolePermissionModules,
  permissionGroupState,
  togglePermission,
  togglePermissionGroup,
  type AssignableAdminRoleCode,
  type AdminRoleCode,
} from "./adminUsersRoles";

type UserForm = {
  email: string;
  phone: string;
  password: string;
  confirmPassword: string;
  roleCode: AssignableAdminRoleCode;
};

const EMPTY_FORM: UserForm = {
  email: "",
  phone: "",
  password: "",
  confirmPassword: "",
  roleCode: "customer",
};

function getErrorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  return error instanceof Error ? error.message : "The request could not be completed.";
}

function PermissionCheckbox({
  label,
  ariaLabel,
  checked,
  indeterminate = false,
  disabled = false,
  onChange,
}: {
  label: string;
  ariaLabel?: string;
  checked: boolean;
  indeterminate?: boolean;
  disabled?: boolean;
  onChange: (selected: boolean) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (inputRef.current) inputRef.current.indeterminate = indeterminate;
  }, [indeterminate]);

  return (
    <label className="ad-users-roles__check">
      <input
        ref={inputRef}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        aria-label={ariaLabel}
        onChange={(event) => onChange(event.currentTarget.checked)}
      />
      {label ? <span>{label}</span> : null}
    </label>
  );
}

function moduleCodes(module: AdminPermissionModule): string[] {
  return module.submodules.map((submodule) => submodule.code);
}

function isRoleDirty(
  role: AdminRolePermission,
  selectedCodes: string[],
): boolean {
  const baseline = [...role.permissionCodes].sort();
  const selected = [...selectedCodes].sort();
  return (
    baseline.length !== selected.length ||
    baseline.some((code, index) => code !== selected[index])
  );
}

export function AdminUsersRolesPage() {
  const [permissions, setPermissions] =
    useState<AdminRolePermissionsResponse | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string[]>>({});
  const [expandedModules, setExpandedModules] = useState<
    Record<string, boolean>
  >({});
  const [loadVersion, setLoadVersion] = useState(0);
  const [loadingPermissions, setLoadingPermissions] = useState(true);
  const [loadingError, setLoadingError] = useState<string | null>(null);
  const [savingRoleCode, setSavingRoleCode] = useState<string | null>(null);
  const [form, setForm] = useState<UserForm>(EMPTY_FORM);
  const [creatingUser, setCreatingUser] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);
  const [permissionMessage, setPermissionMessage] = useState<string | null>(null);
  const [historyRoleCode, setHistoryRoleCode] = useState<string | null>(null);
  const [historyItems, setHistoryItems] = useState<AdminAccessChange[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const historyRequestVersion = useRef(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoadingPermissions(true);
    setLoadingError(null);
    void getAdminRolePermissions(controller.signal)
      .then((response) => {
        setPermissions(response);
        setDrafts(
          Object.fromEntries(
            getAssignableRolePermissions(response.roles).map((role) => [
              role.code,
              [...role.permissionCodes],
            ]),
          ),
        );
        setLoadingError(null);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setLoadingError(getErrorMessage(error));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingPermissions(false);
      });

    return () => controller.abort();
  }, [loadVersion]);

  function updateForm(field: keyof UserForm, value: string) {
    setForm((current) => ({ ...current, [field]: value }));
    setFormError(null);
    setFormSuccess(null);
  }

  function updateRoleDraft(
    roleCode: string,
    next: (selectedCodes: string[]) => string[],
  ) {
    setDrafts((current) => ({
      ...current,
      [roleCode]: next(current[roleCode] ?? []),
    }));
    setPermissionMessage(null);
  }

  async function submitUser(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    setFormSuccess(null);

    if (form.password !== form.confirmPassword) {
      setFormError("Password and confirm password must match.");
      return;
    }

    setCreatingUser(true);
    try {
      const created = await createAdminUser({
        email: form.email.trim(),
        phone: form.phone.trim(),
        password: form.password,
        roleCode: form.roleCode,
      });
      setForm(EMPTY_FORM);
      setFormSuccess(
        `Created ${created.role.label} account for ${created.email}. Contact verification may be required before sign-in.`,
      );
    } catch (error) {
      setFormError(getErrorMessage(error));
    } finally {
      setCreatingUser(false);
    }
  }

  async function savePermissions(role: AdminRolePermission) {
    if (role.protected) return;
    setSavingRoleCode(role.code);
    setPermissionMessage(null);
    try {
      const permissionCodes = drafts[role.code] ?? [];
      await saveAdminRolePermissions(
        role.code as Exclude<AdminRoleCode, "admin">,
        permissionCodes,
      );
      setPermissions((current) =>
        current
          ? {
              ...current,
              roles: current.roles.map((item) =>
                item.code === role.code
                  ? { ...item, permissionCodes: [...permissionCodes] }
                  : item,
              ),
            }
          : current,
      );
      setPermissionMessage(`${role.label} permissions saved.`);
    } catch (error) {
      setPermissionMessage(getErrorMessage(error));
    } finally {
      setSavingRoleCode(null);
    }
  }

  async function toggleHistory(roleCode: string) {
    if (historyRoleCode === roleCode) {
      setHistoryRoleCode(null);
      return;
    }

    const requestVersion = ++historyRequestVersion.current;
    setHistoryRoleCode(roleCode);
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const history = await listAdminPermissionHistory(
        roleCode as AdminRoleCode,
      );
      if (requestVersion === historyRequestVersion.current) {
        setHistoryItems(history);
      }
    } catch (error) {
      if (requestVersion === historyRequestVersion.current) {
        setHistoryError(getErrorMessage(error));
      }
    } finally {
      if (requestVersion === historyRequestVersion.current) {
        setHistoryLoading(false);
      }
    }
  }

  function renderRoleCard(role: AdminRolePermission) {
    const selectedCodes = drafts[role.code] ?? [];
    const visibleModules = permissions
      ? getRolePermissionModules(role.code, permissions.modules)
      : [];
    const visiblePermissionCodes = visibleModules.flatMap(moduleCodes);
    const customerPermissionsPending =
      role.code === "customer" &&
      permissions?.customerPermissionsAvailable !== true;
    const roleState = permissionGroupState(
      selectedCodes,
      visiblePermissionCodes,
    );
    const dirty = isRoleDirty(role, selectedCodes);

    return (
      <article
        className={`ad-card ad-users-roles__role${role.protected ? " is-protected" : ""}`}
        key={role.code}
        aria-labelledby={`ad-users-roles-${role.code}`}
      >
        <header className="ad-users-roles__role-head">
          <div>
            <PermissionCheckbox
              label=""
              ariaLabel={`Select all ${role.label} permissions`}
              checked={roleState.checked}
              indeterminate={roleState.indeterminate}
              disabled={
                role.protected ||
                loadingPermissions ||
                customerPermissionsPending ||
                visiblePermissionCodes.length === 0
              }
              onChange={(selected) =>
                updateRoleDraft(role.code, (current) =>
                  togglePermissionGroup(
                    current,
                    visiblePermissionCodes,
                    selected,
                  ),
                )
              }
            />
            <h3 id={`ad-users-roles-${role.code}`}>{role.label}</h3>
            {role.protected ? (
              <span className="ad-users-roles__protected">
                Protected existing Admin role
              </span>
            ) : null}
          </div>
          <div className="ad-users-roles__role-actions">
            <button
              type="button"
              className="ad-btn ad-btn--ghost"
              disabled={historyLoading}
              onClick={() => void toggleHistory(role.code)}
            >
              {historyRoleCode === role.code ? "Hide History" : "View History"}
            </button>
            {!role.protected ? (
              <button
                type="button"
                className="ad-btn ad-btn--primary"
                disabled={
                  !dirty ||
                  savingRoleCode !== null ||
                  customerPermissionsPending
                }
                onClick={() => void savePermissions(role)}
              >
                {savingRoleCode === role.code
                  ? "Saving…"
                  : customerPermissionsPending
                    ? "Pending Migration"
                    : "Save Permissions"}
              </button>
            ) : null}
          </div>
        </header>
        <div className="ad-users-roles__modules">
          {visibleModules.map((module) => {
            const codes = moduleCodes(module);
            const state = permissionGroupState(selectedCodes, codes);
            const expandedKey = `${role.code}:${module.code}`;
            const expanded = Boolean(expandedModules[expandedKey]);
            const submodulesId = `ad-users-roles-${role.code}-${module.code}-submodules`;
            return (
              <section
                className="ad-users-roles__module"
                key={`${role.code}-${module.code}`}
              >
                <div className="ad-users-roles__module-head">
                  <PermissionCheckbox
                    label={module.label}
                    ariaLabel={`${module.label} permissions`}
                    checked={state.checked}
                    indeterminate={state.indeterminate}
                    disabled={
                      role.protected ||
                      loadingPermissions ||
                      customerPermissionsPending
                    }
                    onChange={(selected) => {
                      setExpandedModules((current) => ({
                        ...current,
                        [expandedKey]: selected,
                      }));
                      updateRoleDraft(role.code, (current) =>
                        togglePermissionGroup(current, codes, selected),
                      );
                    }}
                  />
                  <button
                    type="button"
                    className="ad-users-roles__module-indicator"
                    aria-label={`${expanded ? "Collapse" : "Expand"} ${module.label} submodules`}
                    aria-expanded={expanded}
                    aria-controls={submodulesId}
                    onClick={() =>
                      setExpandedModules((current) => ({
                        ...current,
                        [expandedKey]: !current[expandedKey],
                      }))
                    }
                  >
                    {expanded ? "−" : "+"}
                  </button>
                </div>
                {expanded ? (
                  <div
                    className="ad-users-roles__submodules"
                    id={submodulesId}
                  >
                    {module.submodules.map((submodule) => (
                      <PermissionCheckbox
                        key={submodule.code}
                        label={submodule.label}
                        checked={selectedCodes.includes(submodule.code)}
                        disabled={
                          role.protected ||
                          loadingPermissions ||
                          customerPermissionsPending
                        }
                        onChange={(selected) => {
                          const nextCodes = togglePermission(
                            selectedCodes,
                            submodule.code,
                            selected,
                          );
                          const nextState = permissionGroupState(
                            nextCodes,
                            codes,
                          );
                          if (!nextState.checked && !nextState.indeterminate) {
                            setExpandedModules((current) => ({
                              ...current,
                              [expandedKey]: false,
                            }));
                          }
                          updateRoleDraft(role.code, () => nextCodes);
                        }}
                      />
                    ))}
                  </div>
                ) : null}
              </section>
            );
          })}
        </div>
        {historyRoleCode === role.code ? (
          <div className="ad-users-roles__history" aria-live="polite">
            <h4>Permission History</h4>
            {historyLoading ? <p>Loading history…</p> : null}
            {historyError ? <p className="is-error">{historyError}</p> : null}
            {!historyLoading && !historyError && historyItems.length === 0 ? (
              <p>No permission or role changes recorded.</p>
            ) : null}
            {!historyLoading && !historyError && historyItems.length > 0 ? (
              <ul>
                {historyItems.map((item) => (
                  <li key={item.id}>
                    <strong>{item.change_type.replaceAll("_", " ")}</strong>
                    <span>
                      {item.permission_code ?? item.role_code}
                      {item.target_profile_id
                        ? ` · profile ${item.target_profile_id.slice(0, 8)}`
                        : ""}
                    </span>
                    <time dateTime={item.created_at}>
                      {new Date(item.created_at).toLocaleString()}
                    </time>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
      </article>
    );
  }

  return (
    <section className="ad-users-roles" aria-labelledby="ad-users-roles-title">
      <header className="ad-users-roles__page-head">
        <h2 id="ad-users-roles-title">Roles &amp; Permissions</h2>
        <p>Create an account and manage access for the existing application roles.</p>
      </header>

      <div className="ad-users-roles__layout">
        <section className="ad-card ad-users-roles__create" aria-labelledby="ad-users-roles-create-title">
          <header className="ad-card__head">
            <h2 id="ad-users-roles-create-title">Add New User</h2>
          </header>
          <form className="ad-users-roles__form" onSubmit={(event) => void submitUser(event)}>
            <label>
              Email
              <input
                type="email"
                autoComplete="email"
                required
                maxLength={254}
                value={form.email}
                onChange={(event) => updateForm("email", event.currentTarget.value)}
              />
            </label>
            <label>
              Mobile Number
              <input
                type="tel"
                autoComplete="tel-national"
                inputMode="numeric"
                pattern="[6-9][0-9]{9}"
                minLength={10}
                maxLength={10}
                required
                value={form.phone}
                onChange={(event) => updateForm("phone", event.currentTarget.value)}
              />
              <small>Enter a 10-digit Indian mobile number.</small>
            </label>
            <label>
              Password
              <input
                type="password"
                autoComplete="new-password"
                minLength={12}
                maxLength={128}
                required
                value={form.password}
                onChange={(event) => updateForm("password", event.currentTarget.value)}
              />
              <small>Use at least 12 characters with upper/lowercase, a number, and a symbol.</small>
            </label>
            <label>
              Confirm Password
              <input
                type="password"
                autoComplete="new-password"
                minLength={12}
                maxLength={128}
                required
                value={form.confirmPassword}
                onChange={(event) =>
                  updateForm("confirmPassword", event.currentTarget.value)
                }
              />
            </label>
            <label>
              Assign Role
              <select
                value={form.roleCode}
                onChange={(event) =>
                  updateForm(
                    "roleCode",
                    event.currentTarget.value as UserForm["roleCode"],
                  )
                }
              >
                {ASSIGNABLE_ADMIN_ROLES.map((role) => (
                  <option key={role.code} value={role.code}>
                    {role.label}
                  </option>
                ))}
              </select>
              <small>Admin access is protected and cannot be assigned here.</small>
            </label>
            {formError ? (
              <p className="ad-users-roles__message is-error" role="alert">
                {formError}
              </p>
            ) : null}
            {formSuccess ? (
              <p className="ad-users-roles__message is-success" role="status">
                {formSuccess}
              </p>
            ) : null}
            <button
              type="submit"
              className="ad-btn ad-btn--primary"
              disabled={creatingUser}
            >
              {creatingUser ? "Creating User…" : "Create User"}
            </button>
          </form>
        </section>

        <section className="ad-users-roles__permissions" aria-labelledby="ad-users-roles-permissions-title">
          <header className="ad-users-roles__permissions-head">
            <div>
              <h2 id="ad-users-roles-permissions-title">Assign Role &amp; Permissions</h2>
              <p>Admin-console selections control route access and are recorded in history.</p>
            </div>
            {loadingPermissions ? <span role="status">Loading permissions…</span> : null}
          </header>

          {loadingError ? (
            <div className="ad-error" role="alert">
              <p>{loadingError}</p>
              <button
                type="button"
                className="ad-btn ad-btn--ghost"
                onClick={() => setLoadVersion((version) => version + 1)}
              >
                Retry
              </button>
            </div>
          ) : null}

          {permissionMessage ? (
            <p className="ad-users-roles__message" role="status">
              {permissionMessage}
            </p>
          ) : null}

          {permissions && !loadingError ? (
            <div className="ad-users-roles__role-list">
              {getAssignableRolePermissions(permissions.roles).map(
                renderRoleCard,
              )}
            </div>
          ) : null}
        </section>
      </div>
    </section>
  );
}
