import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SUPABASE_ADMIN_CLIENT } from '../supabase/supabase.constants';
import type {
  AdminBusRouteListItemDto,
  AdminBusRouteListResponseDto,
  AdminBusRouteLocationDto,
  AdminBusRouteMetricsDto,
  AdminTripListItemDto,
  AdminTripListResponseDto,
  AdminTripRouteSummaryDto,
} from './admin-bus-routes.types';
import type {
  AdminBusRouteSortField,
  AdminBusRouteSortOrder,
  AdminBusRouteStatus,
  ListAdminBusRoutesQueryDto,
} from './dto/list-admin-bus-routes.query.dto';
import type {
  AdminTripSortField,
  AdminTripSortOrder,
  AdminTripStatus,
  ListAdminTripsQueryDto,
} from './dto/list-admin-trips.query.dto';
import type {
  CreateAdminBusRouteDto,
  UpdateAdminBusRouteDto,
} from './dto/upsert-admin-bus-route.dto';

type LocationRow = {
  id: string;
  name: string;
  city: string | null;
  state: string;
  location_type: string;
};

type BusRouteRow = {
  id: string;
  name: string;
  bus_number: string;
  status: string;
  created_at: string;
  updated_at: string;
  from_location_id: string;
  to_location_id: string;
  from_location?: LocationRow | LocationRow[] | null;
  to_location?: LocationRow | LocationRow[] | null;
};

type TripRow = {
  id: string;
  bus_route_id: string;
  service_date: string;
  status: string;
  notes: string | null;
  created_at: string;
  updated_at: string;
  bus_routes?:
    | {
        id: string;
        name: string;
        bus_number: string;
        status: string;
      }
    | {
        id: string;
        name: string;
        bus_number: string;
        status: string;
      }[]
    | null;
};

const ROUTE_SELECT = `
  id,
  name,
  bus_number,
  status,
  created_at,
  updated_at,
  from_location_id,
  to_location_id,
  from_location:locations!bus_routes_from_location_id_fkey (
    id, name, city, state, location_type
  ),
  to_location:locations!bus_routes_to_location_id_fkey (
    id, name, city, state, location_type
  )
`;

@Injectable()
export class AdminBusRoutesService {
  private readonly logger = new Logger(AdminBusRoutesService.name);

  constructor(
    @Inject(SUPABASE_ADMIN_CLIENT)
    private readonly adminClient: SupabaseClient | null,
  ) {}

  async getMetrics(): Promise<AdminBusRouteMetricsDto> {
    const client = this.requireAdmin();
    const [total, active, inactive, cancelledTrips] = await Promise.all([
      this.countTable(client, 'bus_routes'),
      this.countTable(client, 'bus_routes', (q) => q.eq('status', 'active')),
      this.countTable(client, 'bus_routes', (q) => q.eq('status', 'inactive')),
      this.countTable(client, 'trips', (q) => q.eq('status', 'cancelled')),
    ]);
    return {
      totalRoutes: total,
      activeRoutes: active,
      inactiveRoutes: inactive,
      cancelledTrips,
    };
  }

  async listRoutes(
    raw: ListAdminBusRoutesQueryDto,
  ): Promise<AdminBusRouteListResponseDto> {
    const client = this.requireAdmin();
    const page = raw.page ?? 1;
    const pageSize = raw.pageSize ?? 20;
    const sort: AdminBusRouteSortField = raw.sort ?? 'created_at';
    const order: AdminBusRouteSortOrder = raw.order ?? 'desc';
    const rangeFrom = (page - 1) * pageSize;
    const rangeTo = rangeFrom + pageSize - 1;

    let builder = client
      .from('bus_routes')
      .select(ROUTE_SELECT, { count: 'exact' });

    if (raw.name) {
      builder = builder.ilike(
        'name',
        `%${this.escapeIlikePattern(raw.name)}%`,
      );
    }
    if (raw.busNumber) {
      builder = builder.ilike(
        'bus_number',
        `%${this.escapeIlikePattern(raw.busNumber)}%`,
      );
    }
    if (raw.status) {
      builder = builder.eq('status', raw.status);
    }

    const { data, error, count } = await builder
      .order(sort, { ascending: order === 'asc' })
      .order('id', { ascending: true })
      .range(rangeFrom, rangeTo);

    if (error) {
      this.logger.error(`Admin bus routes list failed: ${error.message}`);
      throw new ServiceUnavailableException(
        'Unable to load admin bus routes.',
      );
    }

    const total = count ?? 0;
    const items = ((data ?? []) as BusRouteRow[]).map((row) =>
      this.toRouteItem(row),
    );

    return {
      items,
      total,
      page,
      pageSize,
      totalPages: total === 0 ? 0 : Math.ceil(total / pageSize),
      sort,
      order,
    };
  }

  async getRoute(id: string): Promise<AdminBusRouteListItemDto> {
    const client = this.requireAdmin();
    const { data, error } = await client
      .from('bus_routes')
      .select(ROUTE_SELECT)
      .eq('id', id)
      .maybeSingle();

    if (error) {
      this.logger.error(`Admin bus route detail failed: ${error.message}`);
      throw new ServiceUnavailableException(
        'Unable to load admin bus route.',
      );
    }
    if (!data) {
      throw new NotFoundException('Bus route not found');
    }
    return this.toRouteItem(data as BusRouteRow);
  }

  async createRoute(
    dto: CreateAdminBusRouteDto,
  ): Promise<AdminBusRouteListItemDto> {
    const client = this.requireAdmin();
    await this.assertLocationPair(client, dto.fromLocationId, dto.toLocationId);

    const payload = {
      name: dto.name.trim(),
      from_location_id: dto.fromLocationId,
      to_location_id: dto.toLocationId,
      bus_number: this.normalizeBusNumber(dto.busNumber),
      status: (dto.status ?? 'active') as AdminBusRouteStatus,
    };

    const { data, error } = await client
      .from('bus_routes')
      .insert(payload)
      .select(ROUTE_SELECT)
      .single();

    if (error || !data) {
      this.logger.error(
        `Admin bus route create failed: ${error?.message ?? 'unknown'}`,
      );
      throw this.mapWriteError(error?.message ?? 'Unable to create bus route.');
    }
    return this.toRouteItem(data as BusRouteRow);
  }

  async updateRoute(
    id: string,
    dto: UpdateAdminBusRouteDto,
  ): Promise<AdminBusRouteListItemDto> {
    const client = this.requireAdmin();
    const existing = await this.getRoute(id);

    const fromId = dto.fromLocationId ?? existing.fromLocation.id;
    const toId = dto.toLocationId ?? existing.toLocation.id;
    if (dto.fromLocationId || dto.toLocationId) {
      await this.assertLocationPair(client, fromId, toId);
    }

    const patch: Record<string, unknown> = {};
    if (dto.name !== undefined) patch.name = dto.name.trim();
    if (dto.fromLocationId !== undefined) {
      patch.from_location_id = dto.fromLocationId;
    }
    if (dto.toLocationId !== undefined) patch.to_location_id = dto.toLocationId;
    if (dto.busNumber !== undefined) {
      patch.bus_number = this.normalizeBusNumber(dto.busNumber);
    }
    if (dto.status !== undefined) patch.status = dto.status;

    if (Object.keys(patch).length === 0) {
      return existing;
    }

    const { data, error } = await client
      .from('bus_routes')
      .update(patch)
      .eq('id', id)
      .select(ROUTE_SELECT)
      .maybeSingle();

    if (error) {
      this.logger.error(`Admin bus route update failed: ${error.message}`);
      throw this.mapWriteError(error.message);
    }
    if (!data) {
      throw new NotFoundException('Bus route not found');
    }
    return this.toRouteItem(data as BusRouteRow);
  }

  async setRouteStatus(
    id: string,
    status: AdminBusRouteStatus,
  ): Promise<AdminBusRouteListItemDto> {
    return this.updateRoute(id, { status });
  }

  async deleteRoute(id: string): Promise<{ id: string; deleted: true }> {
    const client = this.requireAdmin();
    await this.getRoute(id);

    const { count, error: tripError } = await client
      .from('trips')
      .select('id', { count: 'exact', head: true })
      .eq('bus_route_id', id);

    if (tripError) {
      this.logger.error(
        `Admin bus route trip check failed: ${tripError.message}`,
      );
      throw new ServiceUnavailableException(
        'Unable to delete bus route.',
      );
    }
    if ((count ?? 0) > 0) {
      throw new ConflictException(
        'This route has trips and cannot be deleted. Deactivate it instead, or remove its trips first.',
      );
    }

    const { error } = await client.from('bus_routes').delete().eq('id', id);
    if (error) {
      this.logger.error(`Admin bus route delete failed: ${error.message}`);
      if (/foreign key|restrict/i.test(error.message)) {
        throw new ConflictException(
          'This route is still referenced and cannot be deleted.',
        );
      }
      throw new ServiceUnavailableException('Unable to delete bus route.');
    }
    return { id, deleted: true };
  }

  async listTrips(
    raw: ListAdminTripsQueryDto,
  ): Promise<AdminTripListResponseDto> {
    const client = this.requireAdmin();
    const page = raw.page ?? 1;
    const pageSize = raw.pageSize ?? 20;
    const sort: AdminTripSortField = raw.sort ?? 'service_date';
    const order: AdminTripSortOrder = raw.order ?? 'desc';
    const rangeFrom = (page - 1) * pageSize;
    const rangeTo = rangeFrom + pageSize - 1;

    let builder = client
      .from('trips')
      .select(
        `
        id,
        bus_route_id,
        service_date,
        status,
        notes,
        created_at,
        updated_at,
        bus_routes ( id, name, bus_number, status )
      `,
        { count: 'exact' },
      );

    if (raw.busRouteId) {
      builder = builder.eq('bus_route_id', raw.busRouteId);
    }
    if (raw.routeName) {
      builder = builder.ilike(
        'bus_routes.name',
        `%${this.escapeIlikePattern(raw.routeName)}%`,
      );
    }
    if (raw.busNumber) {
      builder = builder.ilike(
        'bus_routes.bus_number',
        `%${this.escapeIlikePattern(raw.busNumber)}%`,
      );
    }
    if (raw.status) {
      builder = builder.eq('status', raw.status);
    }
    if (raw.serviceDateFrom) {
      builder = builder.gte('service_date', raw.serviceDateFrom);
    }
    if (raw.serviceDateTo) {
      builder = builder.lte('service_date', raw.serviceDateTo);
    }

    const { data, error, count } = await builder
      .order(sort, { ascending: order === 'asc' })
      .order('id', { ascending: true })
      .range(rangeFrom, rangeTo);

    if (error) {
      this.logger.error(`Admin trips list failed: ${error.message}`);
      throw new ServiceUnavailableException('Unable to load admin trips.');
    }

    const total = count ?? 0;
    const items = ((data ?? []) as TripRow[]).map((row) =>
      this.toTripItem(row),
    );

    return {
      items,
      total,
      page,
      pageSize,
      totalPages: total === 0 ? 0 : Math.ceil(total / pageSize),
      sort,
      order,
    };
  }

  private async assertLocationPair(
    client: SupabaseClient,
    fromId: string,
    toId: string,
  ): Promise<void> {
    if (fromId === toId) {
      throw new BadRequestException(
        'Origin and destination must be different locations.',
      );
    }

    const { data, error } = await client
      .from('locations')
      .select('id, location_type')
      .in('id', [fromId, toId]);

    if (error) {
      this.logger.error(`Location validation failed: ${error.message}`);
      throw new ServiceUnavailableException(
        'Unable to validate route locations.',
      );
    }

    const rows = (data ?? []) as Array<{ id: string; location_type: string }>;
    const from = rows.find((r) => r.id === fromId);
    const to = rows.find((r) => r.id === toId);

    if (!from) {
      throw new BadRequestException('From location was not found.');
    }
    if (!to) {
      throw new BadRequestException('To location was not found.');
    }
    if (from.location_type !== 'from_locality') {
      throw new BadRequestException(
        'From location must be a from_locality catalogue entry.',
      );
    }
    if (to.location_type !== 'to_destination') {
      throw new BadRequestException(
        'To location must be a to_destination catalogue entry.',
      );
    }
  }

  private toRouteItem(row: BusRouteRow): AdminBusRouteListItemDto {
    const from = this.oneLocation(row.from_location);
    const to = this.oneLocation(row.to_location);
    if (!from || !to) {
      throw new ServiceUnavailableException(
        'Bus route is missing location details.',
      );
    }
    return {
      id: row.id,
      name: row.name,
      busNumber: row.bus_number,
      status: row.status as AdminBusRouteStatus,
      fromLocation: from,
      toLocation: to,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  private toTripItem(row: TripRow): AdminTripListItemDto {
    return {
      id: row.id,
      busRouteId: row.bus_route_id,
      serviceDate: row.service_date,
      status: row.status as AdminTripStatus,
      notes: row.notes,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      route: this.oneTripRoute(row.bus_routes),
    };
  }

  private oneLocation(
    raw: LocationRow | LocationRow[] | null | undefined,
  ): AdminBusRouteLocationDto | null {
    const loc = Array.isArray(raw) ? raw[0] : raw;
    if (!loc?.id) return null;
    return {
      id: loc.id,
      name: loc.name,
      city: loc.city,
      state: loc.state,
      locationType: loc.location_type,
    };
  }

  private oneTripRoute(
    raw: TripRow['bus_routes'],
  ): AdminTripRouteSummaryDto | null {
    const route = Array.isArray(raw) ? raw[0] : raw;
    if (!route?.id) return null;
    return {
      id: route.id,
      name: route.name,
      busNumber: route.bus_number,
      status: route.status as AdminBusRouteStatus,
    };
  }

  private normalizeBusNumber(value: string): string {
    return value.trim().replace(/\s+/g, ' ');
  }

  private escapeIlikePattern(value: string): string {
    return value.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
  }

  private mapWriteError(message: string): never {
    if (/from_locality|to_destination|23514/i.test(message)) {
      throw new BadRequestException(message);
    }
    if (/origin and destination|distinct/i.test(message)) {
      throw new BadRequestException(
        'Origin and destination must be different locations.',
      );
    }
    if (/permission denied|42501/i.test(message)) {
      throw new ServiceUnavailableException(
        'Bus route storage is not ready. Apply migration 20261146000000_bus_routes_and_trips.sql, then retry.',
      );
    }
    throw new ServiceUnavailableException(
      'Unable to save bus route. Please try again.',
    );
  }

  private async countTable(
    client: SupabaseClient,
    table: string,
    apply?: (query: {
      eq: (col: string, val: string) => unknown;
    }) => unknown,
  ): Promise<number> {
    let query = client.from(table).select('id', { count: 'exact', head: true });
    if (apply) {
      query = apply(query as never) as typeof query;
    }
    const { count, error } = await query;
    if (error) {
      this.logger.error(`Admin ${table} count failed: ${error.message}`);
      throw new ServiceUnavailableException(
        'Unable to load bus route metrics.',
      );
    }
    return count ?? 0;
  }

  private requireAdmin(): SupabaseClient {
    if (!this.adminClient) {
      throw new ServiceUnavailableException(
        'Admin service is unavailable (Supabase service role not configured).',
      );
    }
    return this.adminClient;
  }
}
