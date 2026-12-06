import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  clearAuthSession,
  clearAuthSessionAndWait,
  hasAuthSession,
  type AuthProfile,
} from "../lib/authSession";
import { logoutAccount } from "../lib/api";
import { navigate, PATHS } from "../navigation";
import {
  adminNavLeafKey,
  adminPageTitle,
  filterAdminNavigation,
  hasAdminPathPermission,
  isAdminNavGroupActive,
  isAdminNavGroupOpen,
  isAdminNavPathActive,
  isFoodMenuPath,
  type AdminNavGroup,
} from "./adminNav";

/** Header → Food / Menu page search bridge. */
export const ADMIN_FOOD_SEARCH_EVENT = "aahaa-admin-food-search";

export function publishAdminFoodSearch(q: string) {
  window.dispatchEvent(
    new CustomEvent(ADMIN_FOOD_SEARCH_EVENT, { detail: { q } }),
  );
}

function ChevronIcon({ open }: { open: boolean }) {
  return (
    <svg
      className={`ad-nav__chevron${open ? " is-open" : ""}`}
      width="14"
      height="14"
      viewBox="0 0 14 14"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M3.5 5.25 7 8.75l3.5-3.5"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function BellIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <path
        d="M9 2.25a4.5 4.5 0 0 0-4.5 4.5v1.2c0 .5-.16.99-.46 1.4L2.9 11.1a.9.9 0 0 0 .72 1.44h10.76a.9.9 0 0 0 .72-1.44l-1.14-1.75a2.4 2.4 0 0 1-.46-1.4V6.75A4.5 4.5 0 0 0 9 2.25Z"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
      <path
        d="M7.2 14.1a1.8 1.8 0 0 0 3.6 0"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function AdminLayout({
  path,
  profile,
  permissionCodes,
  children,
}: {
  path: string;
  profile: AuthProfile;
  permissionCodes: string[];
  children: ReactNode;
}) {
  const [navOpen, setNavOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [headerSearch, setHeaderSearch] = useState("");
  const [logoutError, setLogoutError] = useState("");
  const [loggingOut, setLoggingOut] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const headerSearchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const foodMenuSearch = isFoodMenuPath(path);
  const permissions = useMemo(() => new Set(permissionCodes), [permissionCodes]);
  const visibleNavigation = useMemo(
    () => filterAdminNavigation(permissions),
    [permissions],
  );
  const { title, subtitle } = adminPageTitle(path);
  const initials =
    (profile.fullName ?? profile.email ?? "A")
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? "")
      .join("") || "A";

  const activeGroupIds = useMemo(() => {
    const ids: string[] = [];
    for (const entry of visibleNavigation) {
      if (entry.kind === "group" && isAdminNavGroupActive(path, entry)) {
        ids.push(entry.id);
      }
    }
    return ids;
  }, [path, visibleNavigation]);

  useEffect(() => {
    setNavOpen(false);
    setMenuOpen(false);
    setHeaderSearch("");
    if (headerSearchTimer.current) {
      clearTimeout(headerSearchTimer.current);
      headerSearchTimer.current = null;
    }
  }, [path]);

  useEffect(() => {
    return () => {
      if (headerSearchTimer.current) clearTimeout(headerSearchTimer.current);
    };
  }, []);

  function runFoodSearch(q: string) {
    publishAdminFoodSearch(q.trim());
  }

  function onHeaderSearchChange(value: string) {
    setHeaderSearch(value);
    if (!foodMenuSearch) return;
    if (headerSearchTimer.current) clearTimeout(headerSearchTimer.current);
    headerSearchTimer.current = setTimeout(() => {
      runFoodSearch(value);
    }, 280);
  }

  useEffect(() => {
    if (activeGroupIds.length === 0) return;
    setExpandedGroups((current) => {
      const next = { ...current };
      let changed = false;
      for (const id of activeGroupIds) {
        if (!next[id]) {
          next[id] = true;
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, [activeGroupIds]);

  useEffect(() => {
    function onDocClick(event: MouseEvent) {
      if (!menuRef.current?.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    }
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  useEffect(() => {
    if (!navOpen) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setNavOpen(false);
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [navOpen]);

  async function logout() {
    setLogoutError("");
    setLoggingOut(true);
    try {
      await logoutAccount();
      await clearAuthSessionAndWait();
      navigate(PATHS.adminLogin);
    } catch (error) {
      if (!hasAuthSession()) {
        clearAuthSession();
        navigate(PATHS.adminLogin);
      } else {
        setLogoutError(
          error instanceof Error
            ? error.message
            : "Unable to log out. Please try again.",
        );
      }
    } finally {
      setLoggingOut(false);
    }
  }

  function toggleGroup(group: AdminNavGroup) {
    setExpandedGroups((current) => ({
      ...current,
      [group.id]: !isAdminNavGroupOpen(path, group, current),
    }));
  }

  function go(to: string) {
    navigate(to);
    setNavOpen(false);
  }

  return (
    <div className={`ad-shell${navOpen ? " is-nav-open" : ""}`}>
      {navOpen ? (
        <button
          type="button"
          className="ad-backdrop"
          aria-label="Close navigation"
          onClick={() => setNavOpen(false)}
        />
      ) : null}

      <aside className="ad-sidebar" aria-label="Admin navigation">
        <div className="ad-brand">
          <span className="ad-brand__mark" aria-hidden="true">
            aa
          </span>
          <div className="ad-brand__text">
            <strong>aahaa</strong>
            <small>Admin console</small>
          </div>
        </div>

        <nav className="ad-nav">
          {visibleNavigation.map((entry) => {
            if (entry.kind === "link") {
              const active = isAdminNavPathActive(path, entry.path);
              return (
                <button
                  key={adminNavLeafKey(entry)}
                  type="button"
                  className={`ad-nav__link${active ? " is-active" : ""}`}
                  aria-current={active ? "page" : undefined}
                  onClick={() => go(entry.path)}
                >
                  <span className="ad-nav__label">{entry.label}</span>
                </button>
              );
            }

            const open = isAdminNavGroupOpen(path, entry, expandedGroups);
            const hubActive =
              Boolean(entry.hubPath) && isAdminNavPathActive(path, entry.hubPath!);
            return (
              <div
                key={entry.id}
                className={`ad-nav__group${isAdminNavGroupActive(path, entry) ? " is-current" : ""}`}
              >
                <div className="ad-nav__group-row">
                  <button
                    type="button"
                    className={`ad-nav__group-btn${hubActive ? " is-hub-active" : ""}`}
                    aria-current={hubActive ? "page" : undefined}
                    onClick={() => {
                      if (entry.hubPath) {
                        setExpandedGroups((current) => ({
                          ...current,
                          [entry.id]: true,
                        }));
                        go(entry.hubPath);
                        return;
                      }
                      toggleGroup(entry);
                    }}
                  >
                    <span className="ad-nav__label">{entry.label}</span>
                  </button>
                  <button
                    type="button"
                    className="ad-nav__group-chevron"
                    aria-expanded={open}
                    aria-label={`${open ? "Collapse" : "Expand"} ${entry.label}`}
                    onClick={() => toggleGroup(entry)}
                  >
                    <ChevronIcon open={open} />
                  </button>
                </div>
                {open ? (
                  <div className="ad-nav__children" role="group" aria-label={entry.label}>
                    {entry.children.map((child) => {
                      const active = isAdminNavPathActive(path, child.path);
                      return (
                        <button
                          key={adminNavLeafKey(child)}
                          type="button"
                          className={`ad-nav__link ad-nav__link--child${active ? " is-active" : ""}`}
                          aria-current={active ? "page" : undefined}
                          onClick={() => go(child.path)}
                        >
                          <span className="ad-nav__label">{child.label}</span>
                        </button>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            );
          })}
        </nav>

        <div className="ad-sidebar__foot">
          <button type="button" className="ad-nav__link" onClick={() => go(PATHS.home)}>
            <span className="ad-nav__label">Customer website</span>
          </button>
        </div>
      </aside>

      <div className="ad-main">
        <header className="ad-header">
          <div className="ad-header__left">
            <button
              type="button"
              className="ad-icon-btn ad-icon-btn--menu"
              aria-label="Open menu"
              aria-expanded={navOpen}
              onClick={() => setNavOpen(true)}
            >
              <span aria-hidden="true">☰</span>
            </button>
            <div className="ad-header__titles">
              <h1>{title}</h1>
              {subtitle ? <p>{subtitle}</p> : null}
            </div>
          </div>

          <div className="ad-header__tools">
            {foodMenuSearch ? (
              <label className="ad-search">
                <span className="visually-hidden">Search food or chef</span>
                <input
                  type="search"
                  value={headerSearch}
                  placeholder="Search food or chef"
                  title="Search food items by name or chef"
                  onChange={(event) => onHeaderSearchChange(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      if (headerSearchTimer.current) {
                        clearTimeout(headerSearchTimer.current);
                        headerSearchTimer.current = null;
                      }
                      runFoodSearch(headerSearch);
                    }
                  }}
                />
              </label>
            ) : null}

            {hasAdminPathPermission(PATHS.adminNotifications, permissions) ? (
              <button
                type="button"
                className="ad-icon-btn"
                aria-label="Notifications"
                title="Open notifications"
                onClick={() => go(PATHS.adminNotifications)}
              >
                <BellIcon />
              </button>
            ) : null}

            <div className="ad-profile" ref={menuRef}>
              <button
                type="button"
                className="ad-profile__btn"
                aria-expanded={menuOpen}
                aria-haspopup="menu"
                onClick={() => setMenuOpen((open) => !open)}
              >
                <span className="ad-avatar">{initials}</span>
                <span className="ad-profile__meta">
                  <strong>{profile.fullName ?? "Administrator"}</strong>
                  <small>{profile.email ?? profile.phone ?? "admin"}</small>
                </span>
              </button>
              {menuOpen ? (
                <div className="ad-menu" role="menu">
                  {logoutError ? (
                    <p role="alert" className="ad-menu__error">
                      {logoutError}
                    </p>
                  ) : null}
                  {hasAdminPathPermission(PATHS.adminSettings, permissions) ? (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        go(PATHS.adminSettings);
                      }}
                    >
                      Settings
                    </button>
                  ) : null}
                  <button
                    type="button"
                    role="menuitem"
                    disabled={loggingOut}
                    onClick={() => void logout()}
                  >
                    {loggingOut ? "Logging out…" : "Log out"}
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </header>
        <div className="ad-content">{children}</div>
      </div>
    </div>
  );
}
