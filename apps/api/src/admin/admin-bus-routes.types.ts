import type {
  AdminBusRouteSortField,
  AdminBusRouteSortOrder,
  AdminBusRouteStatus,
} from './dto/list-admin-bus-routes.query.dto';
import type {
  AdminTripSortField,
  AdminTripSortOrder,
  AdminTripStatus,
} from './dto/list-admin-trips.query.dto';

export type AdminBusRouteLocationDto = {
  id: string;
  name: string;
  city: string | null;
  state: string;
  locationType: string;
};

export type AdminBusRouteListItemDto = {
  id: string;
  name: string;
  busNumber: string;
  status: AdminBusRouteStatus;
  fromLocation: AdminBusRouteLocationDto;
  toLocation: AdminBusRouteLocationDto;
  createdAt: string;
  updatedAt: string;
};

export type AdminBusRouteListResponseDto = {
  items: AdminBusRouteListItemDto[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  sort: AdminBusRouteSortField;
  order: AdminBusRouteSortOrder;
};

export type AdminBusRouteMetricsDto = {
  totalRoutes: number;
  activeRoutes: number;
  inactiveRoutes: number;
  cancelledTrips: number;
};

export type AdminTripRouteSummaryDto = {
  id: string;
  name: string;
  busNumber: string;
  status: AdminBusRouteStatus;
};

export type AdminTripListItemDto = {
  id: string;
  busRouteId: string;
  serviceDate: string;
  status: AdminTripStatus;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
  route: AdminTripRouteSummaryDto | null;
};

export type AdminTripListResponseDto = {
  items: AdminTripListItemDto[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  sort: AdminTripSortField;
  order: AdminTripSortOrder;
};
