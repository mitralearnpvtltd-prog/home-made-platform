import { SetMetadata } from '@nestjs/common';
import type {
  AdminAuditCategory,
} from './admin-audit.types';

export const ADMIN_AUDIT_ACTION = 'adminAuditAction';

export type AdminAuditActionOptions = {
  actionCode: string;
  activityKind?: 'update' | 'security';
  category: AdminAuditCategory;
  moduleCode: string;
  summary: string;
  targetType?: string;
  targetParam?: string;
  targetResultKey?: string;
  successOutcomeMayBeMirrored?: boolean;
  reportOutcomeStatus?: boolean;
};

export const AdminAuditAction = (options: AdminAuditActionOptions) =>
  SetMetadata(ADMIN_AUDIT_ACTION, options);
