export type AdminAuditCategory =
  | 'login_security'
  | 'user_management'
  | 'order_activities'
  | 'other';

export type AdminAuditActivityKind = 'login' | 'update' | 'security';

export type AdminAuditOutcomeStatus = 'success' | 'failed';
export type AdminAuditStatus = 'started' | AdminAuditOutcomeStatus;

export type AdminAuditEventInput = {
  actorProfileId?: string | null;
  actorRoleCode?: string | null;
  actionCode: string;
  activityKind: AdminAuditActivityKind;
  category: AdminAuditCategory;
  moduleCode: string;
  targetType?: string | null;
  targetId?: string | null;
  status: AdminAuditStatus;
  startedEventId?: string | null;
  summary: string;
  metadata?: Record<string, unknown>;
  resultCode?: string | null;
  httpStatus?: number | null;
  requestId?: string | null;
};

export type AdminAuditQuery = {
  category?: 'all' | AdminAuditCategory;
  adminName?: string;
  activity?: string;
  module?: string;
  status?: AdminAuditOutcomeStatus;
  from?: string;
  to?: string;
  page: number;
  pageSize: number;
};

export type AdminAuditLogItem = {
  id: string;
  actorProfileId: string | null;
  adminName: string | null;
  action: string;
  module: string;
  description: string;
  occurredAt: string;
  status: AdminAuditOutcomeStatus;
};

export type AdminAuditKpis = {
  totalActivities: number;
  loginActivities: number;
  updateActivities: number;
  failedActions: number;
};

export type AdminAuditLogsResponse = {
  items: AdminAuditLogItem[];
  page: number;
  pageSize: number;
  total: number;
  kpis: AdminAuditKpis;
};
