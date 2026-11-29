import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SUPABASE_ADMIN_CLIENT } from '../supabase/supabase.constants';
import type {
  AdminFinanceCsvExportDto,
  AdminFinanceCustomerDto,
  AdminFinanceMetricsDto,
  AdminFinanceTransactionDetailDto,
  AdminFinanceTransactionListItemDto,
  AdminFinanceTransactionListResponseDto,
} from './admin-finance.types';
import type {
  AdminFinancePaymentStatus,
  AdminFinanceSortField,
  AdminFinanceSortOrder,
  AdminFinanceMonthQueryDto,
  ListAdminFinanceTransactionsQueryDto,
} from './dto/list-admin-finance.query.dto';

type ProfileEmbed = {
  id: string;
  full_name: string | null;
  email: string | null;
  phone: string | null;
};

type FinanceOrderRow = {
  id: string;
  order_number: string;
  payment_status: string;
  total: number | string;
  currency: string;
  kitchen_id: string;
  created_at: string;
  payment_verified_at: string | null;
  cashfree_order_id?: string | null;
  cashfree_cf_order_id?: string | null;
  cashfree_payment_id?: string | null;
  payment_verified_at_check?: string | null;
  kitchens?: { name: string } | { name: string }[] | null;
  profiles?: ProfileEmbed | ProfileEmbed[] | null;
};

const LIST_SELECT = `
  id,
  order_number,
  payment_status,
  total,
  currency,
  kitchen_id,
  created_at,
  payment_verified_at,
  cashfree_order_id,
  cashfree_cf_order_id,
  cashfree_payment_id,
  kitchens ( name ),
  profiles:profiles!orders_user_id_profiles_restrict_fkey ( id, full_name, email, phone )
`;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const EXPORT_ROW_CAP = 10_000;

const CSV_COLUMNS = [
  'order_id',
  'order_number',
  'customer_name',
  'customer_phone',
  'customer_email',
  'kitchen_name',
  'payment_provider',
  'payment_status',
  'amount',
  'currency',
  'payment_date',
  'created_at',
  'cashfree_order_id',
  'cashfree_payment_id',
] as const;

@Injectable()
export class AdminFinanceService {
  private readonly logger = new Logger(AdminFinanceService.name);

  constructor(
    @Inject(SUPABASE_ADMIN_CLIENT)
    private readonly adminClient: SupabaseClient | null,
  ) {}

  async getMetrics(
    raw: AdminFinanceMonthQueryDto,
  ): Promise<AdminFinanceMetricsDto> {
    const client = this.requireAdmin();
    const window = this.resolveReportingWindow(raw);

    const rows = await this.fetchMonthRows(client, window.startIso, window.endIso, {
      columns: 'id, total, payment_status, payment_verified_at, created_at',
    });

    let paidGmv = 0;
    let paidTransactions = 0;
    let pendingPayments = 0;
    let failedPayments = 0;

    for (const row of rows) {
      const status = String(row.payment_status ?? '');
      if (status === 'paid') {
        paidTransactions += 1;
        paidGmv += this.toNumber(row.total ?? 0);
      } else if (status === 'pending') {
        pendingPayments += 1;
      } else if (status === 'failed') {
        failedPayments += 1;
      }
    }

    return {
      month: window.month,
      from: window.from,
      to: window.to,
      timezone: 'Asia/Kolkata',
      paidGmv: Number(paidGmv.toFixed(2)),
      paidTransactions,
      pendingPayments,
      failedPayments,
      currency: 'INR',
    };
  }

  async listTransactions(
    raw: ListAdminFinanceTransactionsQueryDto,
  ): Promise<AdminFinanceTransactionListResponseDto> {
    const client = this.requireAdmin();
    const window = this.resolveReportingWindow(raw);
    const page = raw.page ?? 1;
    const pageSize = raw.pageSize ?? 20;
    const sort: AdminFinanceSortField = raw.sort ?? 'payment_date';
    const order: AdminFinanceSortOrder = raw.order ?? 'desc';
    const rangeFrom = (page - 1) * pageSize;
    const rangeTo = rangeFrom + pageSize - 1;

    let builder = client
      .from('orders')
      .select(LIST_SELECT, { count: 'exact' });

    builder = this.applyReportingMonthFilter(
      builder,
      window.startIso,
      window.endIso,
    );
    builder = this.applyTransactionFilters(builder, raw);

    const dbSort =
      sort === 'payment_date' ? 'payment_verified_at' : sort;
    const { data, error, count } = await builder
      .order(dbSort, {
        ascending: order === 'asc',
        nullsFirst: order === 'asc',
      })
      .order('created_at', { ascending: order === 'asc' })
      .order('id', { ascending: true })
      .range(rangeFrom, rangeTo);

    if (error) {
      this.logger.error(`Admin finance list failed: ${error.message}`);
      throw new ServiceUnavailableException(
        'Unable to load finance transactions.',
      );
    }

    const total = count ?? 0;
    const items = ((data ?? []) as FinanceOrderRow[]).map((row) =>
      this.toListItem(row),
    );

    return {
      items,
      total,
      page,
      pageSize,
      totalPages: total === 0 ? 0 : Math.ceil(total / pageSize),
      sort,
      order,
      month: window.month,
      from: window.from,
      to: window.to,
    };
  }

  async getTransaction(id: string): Promise<AdminFinanceTransactionDetailDto> {
    const client = this.requireAdmin();
    const { data, error } = await client
      .from('orders')
      .select(LIST_SELECT)
      .eq('id', id)
      .maybeSingle();

    if (error) {
      this.logger.error(`Admin finance detail failed: ${error.message}`);
      throw new ServiceUnavailableException(
        'Unable to load finance transaction.',
      );
    }
    if (!data) {
      throw new NotFoundException('Transaction not found');
    }
    return this.toDetail(data as FinanceOrderRow);
  }

  async exportCsv(
    raw: ListAdminFinanceTransactionsQueryDto,
  ): Promise<AdminFinanceCsvExportDto> {
    const client = this.requireAdmin();
    const window = this.resolveReportingWindow(raw);
    const sort: AdminFinanceSortField = raw.sort ?? 'payment_date';
    const order: AdminFinanceSortOrder = raw.order ?? 'desc';
    const dbSort =
      sort === 'payment_date' ? 'payment_verified_at' : sort;

    const rows: FinanceOrderRow[] = [];
    let from = 0;
    const pageSize = 500;

    while (from < EXPORT_ROW_CAP) {
      const to = Math.min(from + pageSize - 1, EXPORT_ROW_CAP - 1);
      let builder = client.from('orders').select(LIST_SELECT);
      builder = this.applyReportingMonthFilter(
        builder,
        window.startIso,
        window.endIso,
      );
      builder = this.applyTransactionFilters(builder, raw);

      const { data, error } = await builder
        .order(dbSort, {
          ascending: order === 'asc',
          nullsFirst: order === 'asc',
        })
        .order('created_at', { ascending: order === 'asc' })
        .order('id', { ascending: true })
        .range(from, to);

      if (error) {
        this.logger.error(`Admin finance export failed: ${error.message}`);
        throw new ServiceUnavailableException(
          'Unable to export finance transactions.',
        );
      }

      const batch = (data ?? []) as FinanceOrderRow[];
      rows.push(...batch);
      if (batch.length < pageSize) break;
      from += pageSize;
    }

    if (rows.length >= EXPORT_ROW_CAP) {
      throw new BadRequestException(
        `Export limited to ${EXPORT_ROW_CAP.toLocaleString('en-IN')} rows. Narrow the month or filters.`,
      );
    }

    const lines = [CSV_COLUMNS.join(',')];
    for (const row of rows) {
      const item = this.toDetail(row);
      const values = [
        item.id,
        item.orderNumber,
        item.customer?.fullName ?? '',
        item.customer?.phone ?? '',
        item.customer?.email ?? '',
        item.kitchenName ?? '',
        item.paymentProvider ?? '',
        item.paymentStatus,
        String(item.total),
        item.currency,
        item.paymentDate,
        item.createdAt,
        item.cashfreeOrderId ?? '',
        item.cashfreePaymentId ?? '',
      ];
      lines.push(values.map((v) => this.csvEscape(v)).join(','));
    }

    const fileStamp =
      window.month ??
      (window.from && window.to
        ? `${window.from}_to_${window.to}`
        : this.currentIstYearMonth());

    return {
      filename: `aahaa-finance-transactions-${fileStamp}.csv`,
      contentType: 'text/csv; charset=utf-8',
      body: `${lines.join('\r\n')}\r\n`,
    };
  }

  /** Prefer payment_verified_at; else created_at. Asia/Kolkata month window. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private applyReportingMonthFilter(builder: any, startIso: string, endIso: string) {
    const start = this.quoteFilterValue(startIso);
    const end = this.quoteFilterValue(endIso);
    return builder.or(
      [
        `and(payment_verified_at.gte.${start},payment_verified_at.lte.${end})`,
        `and(payment_verified_at.is.null,created_at.gte.${start},created_at.lte.${end})`,
      ].join(','),
    );
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private applyTransactionFilters(
    builder: any,
    raw: ListAdminFinanceTransactionsQueryDto,
  ) {
    let next = builder;
    if (raw.paymentStatus) {
      next = next.eq('payment_status', raw.paymentStatus);
    }
    if (raw.q) {
      next = this.applySearchFilter(next, raw.q);
    }
    return next;
  }

  /**
   * from+to (inclusive IST days) override month when both are provided.
   * Otherwise fall back to month (default: current IST month).
   */
  resolveReportingWindow(raw: AdminFinanceMonthQueryDto): {
    startIso: string;
    endIso: string;
    month: string | null;
    from: string | null;
    to: string | null;
  } {
    if (raw.from || raw.to) {
      if (!raw.from || !raw.to) {
        throw new BadRequestException(
          'from and to must both be provided for a date range',
        );
      }
      this.assertDayRange(raw.from, raw.to);
      return {
        startIso: `${raw.from}T00:00:00.000+05:30`,
        endIso: `${raw.to}T23:59:59.999+05:30`,
        month: null,
        from: raw.from,
        to: raw.to,
      };
    }

    const month = raw.month ?? this.currentIstYearMonth();
    const bounds = this.istMonthBounds(month);
    return {
      startIso: bounds.startIso,
      endIso: bounds.endIso,
      month,
      from: null,
      to: null,
    };
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private applySearchFilter(builder: any, q: string) {
    const escaped = this.escapeIlikePattern(q);
    const pattern = this.quoteFilterValue(`%${escaped}%`);
    const parts = [
      `order_number.ilike.${pattern}`,
      `cashfree_order_id.ilike.${pattern}`,
      `cashfree_payment_id.ilike.${pattern}`,
      `cashfree_cf_order_id.ilike.${pattern}`,
    ];
    if (UUID_RE.test(q)) {
      parts.push(`id.eq.${q}`);
    }
    return builder.or(parts.join(','));
  }

  private async fetchMonthRows(
    client: SupabaseClient,
    startIso: string,
    endIso: string,
    opts: { columns: string },
  ): Promise<
    Array<{
      total?: number | string;
      payment_status?: string;
      payment_verified_at?: string | null;
      created_at?: string;
    }>
  > {
    const rows: Array<{
      total?: number | string;
      payment_status?: string;
      payment_verified_at?: string | null;
      created_at?: string;
    }> = [];
    let from = 0;
    const pageSize = 1000;

    while (true) {
      let builder = client.from('orders').select(opts.columns);
      builder = this.applyReportingMonthFilter(builder, startIso, endIso);

      const { data, error } = await builder
        .order('id', { ascending: true })
        .range(from, from + pageSize - 1);

      if (error) {
        this.logger.error(`Admin finance metrics failed: ${error.message}`);
        throw new ServiceUnavailableException(
          'Unable to load finance metrics.',
        );
      }

      const batch = (data ?? []) as Array<{
        total?: number | string;
        payment_status?: string;
        payment_verified_at?: string | null;
        created_at?: string;
      }>;
      rows.push(...batch);
      if (batch.length < pageSize) break;
      from += pageSize;
      if (from >= EXPORT_ROW_CAP) {
        this.logger.warn(
          `Finance metrics truncated at ${EXPORT_ROW_CAP} rows for month window`,
        );
        break;
      }
    }

    return rows;
  }

  private toListItem(row: FinanceOrderRow): AdminFinanceTransactionListItemDto {
    return {
      id: row.id,
      orderNumber: row.order_number,
      paymentStatus: row.payment_status as AdminFinancePaymentStatus,
      paymentProvider: this.paymentProvider(row),
      total: this.toNumber(row.total),
      currency: row.currency || 'INR',
      kitchenId: row.kitchen_id,
      kitchenName: this.kitchenName(row.kitchens),
      customer: this.toCustomer(row.profiles),
      paymentDate: this.paymentDate(row),
      createdAt: row.created_at,
    };
  }

  private toDetail(row: FinanceOrderRow): AdminFinanceTransactionDetailDto {
    return {
      id: row.id,
      orderNumber: row.order_number,
      paymentStatus: row.payment_status as AdminFinancePaymentStatus,
      paymentProvider: this.paymentProvider(row),
      cashfreeOrderId: row.cashfree_order_id?.trim() || null,
      cashfreePaymentId: row.cashfree_payment_id?.trim() || null,
      total: this.toNumber(row.total),
      currency: row.currency || 'INR',
      kitchenId: row.kitchen_id,
      kitchenName: this.kitchenName(row.kitchens),
      customer: this.toCustomer(row.profiles),
      paymentDate: this.paymentDate(row),
      paymentVerifiedAt: row.payment_verified_at,
      createdAt: row.created_at,
    };
  }

  private paymentDate(row: FinanceOrderRow): string {
    return row.payment_verified_at || row.created_at;
  }

  private paymentProvider(row: FinanceOrderRow): 'cashfree' | null {
    if (
      row.cashfree_order_id ||
      row.cashfree_cf_order_id ||
      row.cashfree_payment_id ||
      row.payment_verified_at
    ) {
      return 'cashfree';
    }
    return null;
  }

  private toCustomer(
    raw: ProfileEmbed | ProfileEmbed[] | null | undefined,
  ): AdminFinanceCustomerDto | null {
    const profile = Array.isArray(raw) ? raw[0] : raw;
    if (!profile?.id) return null;
    return {
      id: profile.id,
      fullName: profile.full_name,
      email: profile.email,
      phone: profile.phone,
    };
  }

  private kitchenName(
    raw: { name: string } | { name: string }[] | null | undefined,
  ): string | null {
    const kitchen = Array.isArray(raw) ? raw[0] : raw;
    return kitchen?.name?.trim() || null;
  }

  private assertDayRange(from: string, to: string): void {
    if (from > to) {
      throw new BadRequestException(
        'from must be on or before to (Asia/Kolkata calendar days)',
      );
    }
  }

  /** Asia/Kolkata calendar month → inclusive ISO bounds with +05:30 offset. */
  istMonthBounds(yearMonth: string): { startIso: string; endIso: string } {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(yearMonth)) {
      throw new BadRequestException('month must be YYYY-MM');
    }
    const [yearStr, monthStr] = yearMonth.split('-');
    const year = Number(yearStr);
    const month = Number(monthStr);
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const dd = String(lastDay).padStart(2, '0');
    return {
      startIso: `${yearMonth}-01T00:00:00.000+05:30`,
      endIso: `${yearMonth}-${dd}T23:59:59.999+05:30`,
    };
  }

  currentIstYearMonth(): string {
    const now = new Date();
    const ist = new Date(
      now.toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }),
    );
    const y = ist.getFullYear();
    const m = String(ist.getMonth() + 1).padStart(2, '0');
    return `${y}-${m}`;
  }

  private csvEscape(value: string): string {
    let text = value ?? '';
    if (/^[=+\-@]/.test(text)) {
      text = `'${text}`;
    }
    if (/[",\r\n]/.test(text)) {
      return `"${text.replace(/"/g, '""')}"`;
    }
    return text;
  }

  private quoteFilterValue(value: string): string {
    return `"${value.replace(/"/g, '\\"')}"`;
  }

  private escapeIlikePattern(value: string): string {
    return value.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
  }

  private toNumber(value: number | string): number {
    const n = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(n) ? n : 0;
  }

  private requireAdmin(): SupabaseClient {
    if (!this.adminClient) {
      throw new ServiceUnavailableException(
        'Admin finance is unavailable (Supabase service role not configured).',
      );
    }
    return this.adminClient;
  }
}
