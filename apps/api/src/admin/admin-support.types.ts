export type AdminSupportRequesterRole =
  | 'customer'
  | 'cook'
  | 'delivery_partner';

export type AdminSupportTicketStatus =
  | 'open'
  | 'in_progress'
  | 'waiting_on_user'
  | 'resolved'
  | 'closed';

export type AdminSupportTicketPriority =
  | 'low'
  | 'normal'
  | 'high'
  | 'urgent';

export type AdminSupportTicketCategory =
  | 'order'
  | 'payment'
  | 'pickup'
  | 'cook'
  | 'account'
  | 'app'
  | 'other';

export type AdminSupportMetricsDto = {
  totalTickets: number;
  openTickets: number;
  inProgressTickets: number;
  resolvedTickets: number;
};

export type AdminSupportProfileSummaryDto = {
  id: string;
  fullName: string | null;
  email: string | null;
  phone: string | null;
};

export type AdminSupportTicketListItemDto = {
  id: string;
  publicId: string;
  subject: string;
  category: AdminSupportTicketCategory;
  status: AdminSupportTicketStatus;
  priority: AdminSupportTicketPriority;
  requesterRole: AdminSupportRequesterRole;
  requester: AdminSupportProfileSummaryDto | null;
  locationLabel: string | null;
  assignedAdmin: AdminSupportProfileSummaryDto | null;
  lastAdminMessageAt: string | null;
  lastRequesterMessageAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type AdminSupportTicketListResponseDto = {
  items: AdminSupportTicketListItemDto[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
};

export type AdminSupportOrderSummaryDto = {
  id: string;
  orderNumber: string;
  status: string;
  paymentStatus: string;
  total: number;
  currency: string;
  pickupStopName: string | null;
  createdAt: string;
};

export type AdminSupportLocationSummaryDto = {
  id: string;
  name: string;
  city: string | null;
  state: string;
  locationType: string;
};

export type AdminSupportMessageDto = {
  id: string;
  authorKind: 'requester' | 'admin' | 'system';
  author: AdminSupportProfileSummaryDto | null;
  body: string;
  isInternal: boolean;
  createdAt: string;
};

export type AdminSupportStatusEventDto = {
  id: string;
  fromStatus: AdminSupportTicketStatus | null;
  toStatus: AdminSupportTicketStatus;
  changedBy: AdminSupportProfileSummaryDto | null;
  note: string | null;
  createdAt: string;
};

export type AdminSupportTicketDetailDto = {
  id: string;
  publicId: string;
  subject: string;
  description: string | null;
  category: AdminSupportTicketCategory;
  status: AdminSupportTicketStatus;
  priority: AdminSupportTicketPriority;
  channel: string;
  requesterRole: AdminSupportRequesterRole;
  requester: AdminSupportProfileSummaryDto | null;
  assignedAdmin: AdminSupportProfileSummaryDto | null;
  createdBy: AdminSupportProfileSummaryDto | null;
  order: AdminSupportOrderSummaryDto | null;
  location: AdminSupportLocationSummaryDto | null;
  locationLabel: string | null;
  lastAdminMessageAt: string | null;
  lastRequesterMessageAt: string | null;
  resolvedAt: string | null;
  closedAt: string | null;
  createdAt: string;
  updatedAt: string;
  messages: AdminSupportMessageDto[];
  statusHistory: AdminSupportStatusEventDto[];
};

export type AdminSupportUserSearchItemDto = {
  profileId: string;
  displayName: string | null;
  email: string | null;
  phone: string | null;
  userType: AdminSupportRequesterRole;
};

export type AdminSupportUserSearchResponseDto = {
  items: AdminSupportUserSearchItemDto[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
};

export type AdminSupportAdminSearchItemDto = {
  profileId: string;
  displayName: string | null;
  email: string | null;
  phone: string | null;
};

export type AdminSupportAdminSearchResponseDto = {
  items: AdminSupportAdminSearchItemDto[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
};
