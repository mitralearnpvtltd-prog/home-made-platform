import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SUPABASE_ADMIN_CLIENT } from '../supabase/supabase.constants';
import type {
  AdminAnalyticsChefsDto,
  AdminAnalyticsCustomersDto,
  AdminAnalyticsDayPointDto,
  AdminAnalyticsMetricsDto,
  AdminAnalyticsNamedCountDto,
  AdminAnalyticsOverviewDto,
  AdminAnalyticsRevenueDto,
  AdminAnalyticsRidersDto,
} from './admin-analytics.types';
import type { AdminAnalyticsRangeQueryDto } from './dto/list-admin-analytics.query.dto';

const TIMEZONE = 'Asia/Kolkata';
const CURRENCY = 'INR';
const PAGE_SIZE = 1000;
const ROW_CAP = 50_000;
const TOP_N = 10;

const ORDER_STATUSES = [
  'placed',
  'confirmed',
  'preparing',
  'ready_for_pickup',
  'completed',
  'cancelled',
] as const;

const PAYMENT_STATUSES = ['pending', 'paid', 'failed', 'refunded'] as const;

type OrderAnalyticsRow = {
  id: string;
  status: string;
  payment_status: string;
  total: number | string;
  created_at: string;
  payment_verified_at: string | null;
  kitchen_id: string;
  user_id: string;
  kitchens?:
    | { id: string; name: string; cook?: { display_name: string } | { display_name: string }[] | null }
    | { id: string; name: string; cook?: { display_name: string } | { display_name: string }[] | null }[]
    | null;
};

@Injectable()
export class AdminAnalyticsService {
  private readonly logger = new Logger(AdminAnalyticsService.name);

  constructor(
    @Inject(SUPABASE_ADMIN_CLIENT)
    private readonly adminClient: SupabaseClient | null,
  ) {}

  async getMetrics(): Promise<AdminAnalyticsMetricsDto> {
    const client = this.requireAdmin();
    const [
      totalOrders,
      paidRows,
      totalCustomers,
      totalHomeChefs,
      totalRiders,
    ] = await Promise.all([
      this.count(client, 'orders'),
      this.fetchAllPaidTotals(client),
      this.countCustomerProfiles(client),
      this.count(client, 'kitchens'),
      this.count(client, 'delivery_partners'),
    ]);

    const grossPaidRevenue = paidRows.reduce(
      (sum, total) => sum + total,
      0,
    );

    return {
      totalOrders,
      grossPaidRevenue: Number(grossPaidRevenue.toFixed(2)),
      totalCustomers,
      totalHomeChefs,
      totalRiders,
      currency: CURRENCY,
      timezone: TIMEZONE,
    };
  }

  async getOverview(
    raw: AdminAnalyticsRangeQueryDto,
  ): Promise<AdminAnalyticsOverviewDto> {
    const client = this.requireAdmin();
    const { from, to, startIso, endIso } = this.resolveRange(raw);
    const days = this.enumerateDays(from, to);

    const createdRows = await this.fetchOrdersInCreatedRange(
      client,
      startIso,
      endIso,
      'id, status, payment_status, total, created_at, payment_verified_at, kitchen_id, user_id',
    );
    const paidForRevenue = await this.fetchPaidOrdersInPaymentRange(
      client,
      startIso,
      endIso,
    );

    const ordersOverTime = this.emptySeries(days);
    const statusMap = new Map<string, number>(
      ORDER_STATUSES.map((s) => [s, 0]),
    );
    for (const row of createdRows) {
      const day = this.toIstDate(row.created_at);
      const bucket = ordersOverTime.find((d) => d.date === day);
      if (bucket) bucket.value += 1;
      const status = String(row.status ?? '');
      if (statusMap.has(status)) {
        statusMap.set(status, (statusMap.get(status) ?? 0) + 1);
      }
    }

    const revenueOverTime = this.emptySeries(days);
    for (const row of paidForRevenue) {
      const day = this.toIstDate(this.paymentReportingAt(row));
      const bucket = revenueOverTime.find((d) => d.date === day);
      if (bucket) bucket.value += this.toNumber(row.total);
    }

    return {
      from,
      to,
      timezone: TIMEZONE,
      ordersOverTime: this.roundSeries(ordersOverTime),
      revenueOverTime: this.roundSeries(revenueOverTime),
      orderStatusDistribution: ORDER_STATUSES.map((id) => ({
        id,
        label: this.sentenceCase(id),
        count: statusMap.get(id) ?? 0,
      })),
    };
  }

  async getRevenue(
    raw: AdminAnalyticsRangeQueryDto,
  ): Promise<AdminAnalyticsRevenueDto> {
    const client = this.requireAdmin();
    const { from, to, startIso, endIso } = this.resolveRange(raw);
    const days = this.enumerateDays(from, to);

    const rows = await this.fetchOrdersInPaymentReportingRange(
      client,
      startIso,
      endIso,
    );

    const series = this.emptySeries(days);
    const paymentMap = new Map<string, number>(
      PAYMENT_STATUSES.map((s) => [s, 0]),
    );
    let grossPaidRevenueTotal = 0;

    for (const row of rows) {
      const status = String(row.payment_status ?? '');
      if (paymentMap.has(status)) {
        paymentMap.set(status, (paymentMap.get(status) ?? 0) + 1);
      }
      if (status === 'paid') {
        const amount = this.toNumber(row.total);
        grossPaidRevenueTotal += amount;
        const day = this.toIstDate(this.paymentReportingAt(row));
        const bucket = series.find((d) => d.date === day);
        if (bucket) bucket.value += amount;
      }
    }

    return {
      from,
      to,
      timezone: TIMEZONE,
      grossPaidRevenueOverTime: this.roundSeries(series),
      paymentStatusDistribution: PAYMENT_STATUSES.map((id) => ({
        id,
        label: this.sentenceCase(id),
        count: paymentMap.get(id) ?? 0,
      })),
      grossPaidRevenueTotal: Number(grossPaidRevenueTotal.toFixed(2)),
      currency: CURRENCY,
    };
  }

  async getChefs(
    raw: AdminAnalyticsRangeQueryDto,
  ): Promise<AdminAnalyticsChefsDto> {
    const client = this.requireAdmin();
    const { from, to, startIso, endIso } = this.resolveRange(raw);

    const rows = await this.fetchOrdersInCreatedRange(
      client,
      startIso,
      endIso,
      `
      id, status, payment_status, total, created_at, payment_verified_at, kitchen_id, user_id,
      kitchens (
        id,
        name,
        cook:cooks ( display_name )
      )
      `,
    );

    const byKitchen = new Map<
      string,
      { label: string; count: number }
    >();
    for (const row of rows) {
      const kitchen = this.one(row.kitchens);
      const cook = kitchen ? this.one(kitchen.cook) : null;
      const id = row.kitchen_id;
      const chefName = cook?.display_name?.trim() || 'Unknown chef';
      const kitchenName = kitchen?.name?.trim() || 'Unknown kitchen';
      const label = `${chefName} · ${kitchenName}`;
      const existing = byKitchen.get(id) ?? { label, count: 0 };
      existing.count += 1;
      byKitchen.set(id, existing);
    }

    const ordersByChef: AdminAnalyticsNamedCountDto[] = [...byKitchen.entries()]
      .map(([id, v]) => ({ id, label: v.label, count: v.count }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));

    const verificationDistribution = await this.chefVerificationSnapshot(client);

    return {
      from,
      to,
      timezone: TIMEZONE,
      ordersByChef: ordersByChef.slice(0, 25),
      topChefsByOrderVolume: ordersByChef.slice(0, TOP_N),
      verificationDistribution,
    };
  }

  async getRiders(): Promise<AdminAnalyticsRidersDto> {
    const client = this.requireAdmin();

    const [{ data: partners, error: partnerError }, { data: assignments, error: assignError }] =
      await Promise.all([
        client
          .from('delivery_partners')
          .select('id, display_name, status'),
        client
          .from('order_delivery_assignments')
          .select('id, delivery_partner_id, status')
          .eq('status', 'active'),
      ]);

    if (partnerError) {
      this.logger.error(`Analytics riders partners failed: ${partnerError.message}`);
      throw new ServiceUnavailableException('Unable to load rider analytics.');
    }
    if (assignError) {
      this.logger.error(`Analytics riders assignments failed: ${assignError.message}`);
      throw new ServiceUnavailableException('Unable to load rider analytics.');
    }

    const partnerName = new Map<string, string>();
    const statusCounts = new Map<string, number>([
      ['active', 0],
      ['inactive', 0],
      ['suspended', 0],
    ]);
    for (const row of (partners ?? []) as Array<{
      id: string;
      display_name: string | null;
      status: string;
    }>) {
      partnerName.set(
        row.id,
        row.display_name?.trim() || 'Unnamed rider',
      );
      if (statusCounts.has(row.status)) {
        statusCounts.set(
          row.status,
          (statusCounts.get(row.status) ?? 0) + 1,
        );
      }
    }

    const assignCounts = new Map<string, number>();
    for (const row of (assignments ?? []) as Array<{
      delivery_partner_id: string;
    }>) {
      const id = row.delivery_partner_id;
      assignCounts.set(id, (assignCounts.get(id) ?? 0) + 1);
    }

    const activeAssignmentsByRider: AdminAnalyticsNamedCountDto[] = [
      ...assignCounts.entries(),
    ]
      .map(([id, count]) => ({
        id,
        label: partnerName.get(id) ?? 'Unknown rider',
        count,
      }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
      .slice(0, 25);

    return {
      timezone: TIMEZONE,
      activeAssignmentsByRider,
      accountStatusDistribution: ['active', 'inactive', 'suspended'].map(
        (id) => ({
          id,
          label: this.sentenceCase(id),
          count: statusCounts.get(id) ?? 0,
        }),
      ),
    };
  }

  async getCustomers(
    raw: AdminAnalyticsRangeQueryDto,
  ): Promise<AdminAnalyticsCustomersDto> {
    const client = this.requireAdmin();
    const { from, to, startIso, endIso } = this.resolveRange(raw);
    const days = this.enumerateDays(from, to);

    const customerIds = await this.loadCustomerProfileIds(client);
    const customerIdSet = new Set(customerIds);

    const profiles = await this.fetchCustomerProfilesCreatedInRange(
      client,
      customerIds,
      startIso,
      endIso,
    );

    const registrationsOverTime = this.emptySeries(days);
    for (const row of profiles) {
      const day = this.toIstDate(row.created_at);
      const bucket = registrationsOverTime.find((d) => d.date === day);
      if (bucket) bucket.value += 1;
    }

    const orderStats = await this.loadOrderStatsByUser(client);
    const frequency = {
      zero: 0,
      one: 0,
      twoToFive: 0,
      sixPlus: 0,
    };
    for (const id of customerIds) {
      const total = orderStats.get(id)?.totalOrders ?? 0;
      if (total === 0) frequency.zero += 1;
      else if (total === 1) frequency.one += 1;
      else if (total <= 5) frequency.twoToFive += 1;
      else frequency.sixPlus += 1;
    }

    const topCustomersByCompletedOrders = [...orderStats.entries()]
      .filter(([id]) => customerIdSet.has(id))
      .map(([id, stats]) => ({
        id,
        completedOrders: stats.completedOrders,
        label: stats.label,
      }))
      .filter((row) => row.completedOrders > 0)
      .sort(
        (a, b) =>
          b.completedOrders - a.completedOrders ||
          a.label.localeCompare(b.label),
      )
      .slice(0, TOP_N)
      .map((row) => ({
        id: row.id,
        label: row.label,
        completedOrders: row.completedOrders,
      }));

    return {
      from,
      to,
      timezone: TIMEZONE,
      registrationsOverTime: this.roundSeries(registrationsOverTime),
      orderFrequencyDistribution: [
        { id: '0', label: '0 orders', count: frequency.zero },
        { id: '1', label: '1 order', count: frequency.one },
        { id: '2-5', label: '2–5 orders', count: frequency.twoToFive },
        { id: '6+', label: '6+ orders', count: frequency.sixPlus },
      ],
      topCustomersByCompletedOrders,
    };
  }

  // ---------------------------------------------------------------------------
  // Range / IST helpers
  // ---------------------------------------------------------------------------

  resolveRange(raw: AdminAnalyticsRangeQueryDto): {
    from: string;
    to: string;
    startIso: string;
    endIso: string;
  } {
    if (!raw.from || !raw.to) {
      throw new BadRequestException(
        'from and to must both be provided (YYYY-MM-DD, Asia/Kolkata)',
      );
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw.from) || !/^\d{4}-\d{2}-\d{2}$/.test(raw.to)) {
      throw new BadRequestException('from and to must be YYYY-MM-DD');
    }
    if (raw.from > raw.to) {
      throw new BadRequestException(
        'from must be on or before to (Asia/Kolkata calendar days)',
      );
    }
    return {
      from: raw.from,
      to: raw.to,
      startIso: `${raw.from}T00:00:00.000+05:30`,
      endIso: `${raw.to}T23:59:59.999+05:30`,
    };
  }

  private enumerateDays(from: string, to: string): string[] {
    const days: string[] = [];
    let cursor = from;
    while (cursor <= to) {
      days.push(cursor);
      cursor = this.addIstDays(cursor, 1);
    }
    return days;
  }

  private addIstDays(ymd: string, delta: number): string {
    const [y, m, d] = ymd.split('-').map(Number);
    const utc = new Date(Date.UTC(y!, m! - 1, d! + delta));
    return `${utc.getUTCFullYear()}-${String(utc.getUTCMonth() + 1).padStart(2, '0')}-${String(utc.getUTCDate()).padStart(2, '0')}`;
  }

  private emptySeries(days: string[]): AdminAnalyticsDayPointDto[] {
    return days.map((date) => ({ date, value: 0 }));
  }

  private roundSeries(
    series: AdminAnalyticsDayPointDto[],
  ): AdminAnalyticsDayPointDto[] {
    return series.map((d) => ({
      date: d.date,
      value: Number(d.value.toFixed(2)),
    }));
  }

  private toIstDate(iso: string): string {
    const date = new Date(iso);
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: TIMEZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    const y = parts.find((p) => p.type === 'year')?.value ?? '1970';
    const m = parts.find((p) => p.type === 'month')?.value ?? '01';
    const d = parts.find((p) => p.type === 'day')?.value ?? '01';
    return `${y}-${m}-${d}`;
  }

  private paymentReportingAt(row: {
    payment_verified_at: string | null;
    created_at: string;
  }): string {
    return row.payment_verified_at || row.created_at;
  }

  // ---------------------------------------------------------------------------
  // Data loaders
  // ---------------------------------------------------------------------------

  private async fetchAllPaidTotals(client: SupabaseClient): Promise<number[]> {
    const totals: number[] = [];
    let from = 0;
    while (from < ROW_CAP) {
      const to = Math.min(from + PAGE_SIZE - 1, ROW_CAP - 1);
      const { data, error } = await client
        .from('orders')
        .select('total')
        .eq('payment_status', 'paid')
        .range(from, to);
      if (error) {
        this.logger.error(`Analytics paid totals failed: ${error.message}`);
        throw new ServiceUnavailableException(
          'Unable to load analytics metrics.',
        );
      }
      const rows = (data ?? []) as Array<{ total: number | string }>;
      for (const row of rows) totals.push(this.toNumber(row.total));
      if (rows.length < PAGE_SIZE) break;
      from += PAGE_SIZE;
    }
    return totals;
  }

  private async fetchOrdersInCreatedRange(
    client: SupabaseClient,
    startIso: string,
    endIso: string,
    columns: string,
  ): Promise<OrderAnalyticsRow[]> {
    const rows: OrderAnalyticsRow[] = [];
    let from = 0;
    while (from < ROW_CAP) {
      const to = Math.min(from + PAGE_SIZE - 1, ROW_CAP - 1);
      const { data, error } = await client
        .from('orders')
        .select(columns)
        .gte('created_at', startIso)
        .lte('created_at', endIso)
        .order('created_at', { ascending: true })
        .range(from, to);
      if (error) {
        this.logger.error(`Analytics orders (created) failed: ${error.message}`);
        throw new ServiceUnavailableException(
          'Unable to load analytics overview.',
        );
      }
      const batch = (data ?? []) as unknown as OrderAnalyticsRow[];
      rows.push(...batch);
      if (batch.length < PAGE_SIZE) break;
      from += PAGE_SIZE;
    }
    return rows;
  }

  /**
   * Paid orders whose coalesce(payment_verified_at, created_at) falls in range.
   * Fetches paid rows overlapping a slightly wider created_at window is hard in
   * PostgREST without OR; use the same OR filter as Finance.
   */
  private async fetchPaidOrdersInPaymentRange(
    client: SupabaseClient,
    startIso: string,
    endIso: string,
  ): Promise<OrderAnalyticsRow[]> {
    return this.fetchOrdersWithPaymentWindow(
      client,
      startIso,
      endIso,
      true,
    );
  }

  private async fetchOrdersInPaymentReportingRange(
    client: SupabaseClient,
    startIso: string,
    endIso: string,
  ): Promise<OrderAnalyticsRow[]> {
    return this.fetchOrdersWithPaymentWindow(
      client,
      startIso,
      endIso,
      false,
    );
  }

  private async fetchOrdersWithPaymentWindow(
    client: SupabaseClient,
    startIso: string,
    endIso: string,
    paidOnly: boolean,
  ): Promise<OrderAnalyticsRow[]> {
    const rows: OrderAnalyticsRow[] = [];
    let from = 0;
    const start = this.quoteFilterValue(startIso);
    const end = this.quoteFilterValue(endIso);
    const orFilter = [
      `and(payment_verified_at.gte.${start},payment_verified_at.lte.${end})`,
      `and(payment_verified_at.is.null,created_at.gte.${start},created_at.lte.${end})`,
    ].join(',');

    while (from < ROW_CAP) {
      const to = Math.min(from + PAGE_SIZE - 1, ROW_CAP - 1);
      let builder = client
        .from('orders')
        .select(
          'id, status, payment_status, total, created_at, payment_verified_at, kitchen_id, user_id',
        )
        .or(orFilter)
        .order('created_at', { ascending: true })
        .range(from, to);
      if (paidOnly) {
        builder = builder.eq('payment_status', 'paid');
      }
      const { data, error } = await builder;
      if (error) {
        this.logger.error(
          `Analytics orders (payment window) failed: ${error.message}`,
        );
        throw new ServiceUnavailableException(
          'Unable to load revenue analytics.',
        );
      }
      const batch = (data ?? []) as unknown as OrderAnalyticsRow[];
      // Defensive: ensure reporting instant is inside window.
      for (const row of batch) {
        const at = this.paymentReportingAt(row);
        if (at >= startIso && at <= endIso) {
          if (!paidOnly || row.payment_status === 'paid') {
            rows.push(row);
          }
        }
      }
      if (batch.length < PAGE_SIZE) break;
      from += PAGE_SIZE;
    }
    return rows;
  }

  private async chefVerificationSnapshot(
    client: SupabaseClient,
  ): Promise<AdminAnalyticsNamedCountDto[]> {
    const { data, error } = await client
      .from('cooks')
      .select('id, is_verified');
    if (error) {
      this.logger.error(`Analytics chef verification failed: ${error.message}`);
      throw new ServiceUnavailableException('Unable to load chef analytics.');
    }
    let verified = 0;
    let unverified = 0;
    for (const row of (data ?? []) as Array<{ is_verified: boolean }>) {
      if (row.is_verified) verified += 1;
      else unverified += 1;
    }
    return [
      { id: 'verified', label: 'Verified', count: verified },
      { id: 'unverified', label: 'Unverified', count: unverified },
    ];
  }

  private async loadCustomerProfileIds(
    client: SupabaseClient,
  ): Promise<string[]> {
    const { data: role, error: roleError } = await client
      .from('roles')
      .select('id')
      .eq('code', 'customer')
      .maybeSingle();
    if (roleError || !role?.id) return [];

    const ids: string[] = [];
    let from = 0;
    while (from < ROW_CAP) {
      const to = Math.min(from + PAGE_SIZE - 1, ROW_CAP - 1);
      const { data, error } = await client
        .from('user_roles')
        .select('profile_id')
        .eq('role_id', role.id)
        .range(from, to);
      if (error) {
        this.logger.error(`Analytics customer ids failed: ${error.message}`);
        throw new ServiceUnavailableException(
          'Unable to load customer analytics.',
        );
      }
      const batch = (data ?? []) as Array<{ profile_id: string }>;
      for (const row of batch) {
        if (row.profile_id) ids.push(row.profile_id);
      }
      if (batch.length < PAGE_SIZE) break;
      from += PAGE_SIZE;
    }
    return ids;
  }

  private async fetchCustomerProfilesCreatedInRange(
    client: SupabaseClient,
    customerIds: string[],
    startIso: string,
    endIso: string,
  ): Promise<Array<{ id: string; created_at: string }>> {
    if (customerIds.length === 0) return [];
    const rows: Array<{ id: string; created_at: string }> = [];
    // Chunk .in() filters to avoid URL limits.
    const chunkSize = 200;
    for (let i = 0; i < customerIds.length; i += chunkSize) {
      const chunk = customerIds.slice(i, i + chunkSize);
      const { data, error } = await client
        .from('profiles')
        .select('id, created_at')
        .in('id', chunk)
        .gte('created_at', startIso)
        .lte('created_at', endIso);
      if (error) {
        this.logger.error(
          `Analytics customer registrations failed: ${error.message}`,
        );
        throw new ServiceUnavailableException(
          'Unable to load customer analytics.',
        );
      }
      rows.push(
        ...((data ?? []) as Array<{ id: string; created_at: string }>),
      );
    }
    return rows;
  }

  private async loadOrderStatsByUser(client: SupabaseClient): Promise<
    Map<
      string,
      { totalOrders: number; completedOrders: number; label: string }
    >
  > {
    const map = new Map<
      string,
      { totalOrders: number; completedOrders: number; label: string }
    >();
    let from = 0;
    while (from < ROW_CAP) {
      const to = Math.min(from + PAGE_SIZE - 1, ROW_CAP - 1);
      const { data, error } = await client
        .from('orders')
        .select(
          `
          user_id,
          status,
          profiles ( full_name, phone, email )
        `,
        )
        .range(from, to);
      if (error) {
        this.logger.error(`Analytics customer order stats failed: ${error.message}`);
        throw new ServiceUnavailableException(
          'Unable to load customer analytics.',
        );
      }
      const batch = (data ?? []) as Array<{
        user_id: string;
        status: string;
        profiles?:
          | { full_name: string | null; phone: string | null; email: string | null }
          | { full_name: string | null; phone: string | null; email: string | null }[]
          | null;
      }>;
      for (const row of batch) {
        if (!row.user_id) continue;
        const profile = this.one(row.profiles);
        const label =
          profile?.full_name?.trim() ||
          profile?.phone?.trim() ||
          profile?.email?.trim() ||
          'Customer';
        const existing = map.get(row.user_id) ?? {
          totalOrders: 0,
          completedOrders: 0,
          label,
        };
        existing.totalOrders += 1;
        if (row.status === 'completed') existing.completedOrders += 1;
        if (!existing.label || existing.label === 'Customer') {
          existing.label = label;
        }
        map.set(row.user_id, existing);
      }
      if (batch.length < PAGE_SIZE) break;
      from += PAGE_SIZE;
    }
    return map;
  }

  private async countCustomerProfiles(client: SupabaseClient): Promise<number> {
    const { data: role, error: roleError } = await client
      .from('roles')
      .select('id')
      .eq('code', 'customer')
      .maybeSingle();
    if (roleError || !role?.id) return 0;
    const { count, error } = await client
      .from('user_roles')
      .select('id', { count: 'exact', head: true })
      .eq('role_id', role.id);
    if (error) {
      throw new ServiceUnavailableException(
        'Unable to count registered customers.',
      );
    }
    return count ?? 0;
  }

  private async count(
    client: SupabaseClient,
    table: string,
  ): Promise<number> {
    const { count, error } = await client
      .from(table)
      .select('id', { count: 'exact', head: true });
    if (error) {
      this.logger.error(`Analytics count ${table} failed: ${error.message}`);
      throw new ServiceUnavailableException(
        `Unable to load analytics metric for ${table}.`,
      );
    }
    return count ?? 0;
  }

  private one<T>(value: T | T[] | null | undefined): T | null {
    if (!value) return null;
    return Array.isArray(value) ? (value[0] ?? null) : value;
  }

  private toNumber(value: number | string): number {
    const n = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(n) ? n : 0;
  }

  private sentenceCase(value: string): string {
    return value
      .split('_')
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(' ');
  }

  private quoteFilterValue(value: string): string {
    return `"${value.replace(/"/g, '\\"')}"`;
  }

  private requireAdmin(): SupabaseClient {
    if (!this.adminClient) {
      throw new ServiceUnavailableException(
        'Admin analytics is unavailable because Supabase service role is not configured.',
      );
    }
    return this.adminClient;
  }
}
