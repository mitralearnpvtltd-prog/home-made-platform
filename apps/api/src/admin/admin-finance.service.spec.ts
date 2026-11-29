import {
  BadRequestException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { AdminFinanceService } from './admin-finance.service';
import { AdminController } from './admin.controller';
import { AdminGuard } from '../auth/admin.guard';
import { AuthGuard } from '../auth/auth.guard';

type FilterCall = { op: string; col?: string; val: unknown };

function createFinanceMock(options: {
  listRows?: unknown[];
  listCount?: number;
  listError?: { message: string } | null;
  detailRow?: unknown | null;
  metricRows?: unknown[];
}) {
  const {
    listRows = [],
    listCount = listRows.length,
    listError = null,
    detailRow = null,
    metricRows = listRows,
  } = options;

  const filters: FilterCall[] = [];
  let selectCols = '';
  const selections: string[] = [];

  const builder: Record<string, unknown> = {};
  builder.select = jest.fn((cols: string) => {
    selectCols = cols;
    selections.push(cols);
    return builder;
  });
  builder.eq = jest.fn((col: string, val: unknown) => {
    filters.push({ op: 'eq', col, val });
    return builder;
  });
  builder.gte = jest.fn((col: string, val: unknown) => {
    filters.push({ op: 'gte', col, val });
    return builder;
  });
  builder.lte = jest.fn((col: string, val: unknown) => {
    filters.push({ op: 'lte', col, val });
    return builder;
  });
  builder.or = jest.fn((expr: string) => {
    filters.push({ op: 'or', val: expr });
    return builder;
  });
  builder.order = jest.fn(() => builder);
  builder.range = jest.fn(() => builder);
  builder.maybeSingle = jest.fn(() =>
    Promise.resolve({
      data: detailRow,
      error: detailRow ? null : { message: 'not found' },
    }),
  );
  builder.then = (
    onFulfilled?: (value: unknown) => unknown,
    onRejected?: (reason: unknown) => unknown,
  ) => {
    const isMetrics =
      selectCols.includes('payment_status') &&
      !selectCols.includes('order_number');
    const rows = isMetrics ? metricRows : listRows;
    return Promise.resolve({
      data: listError ? null : rows,
      error: listError,
      count: listError ? null : listCount,
    }).then(onFulfilled, onRejected);
  };

  return {
    filters,
    selections,
    client: {
      from: jest.fn(() => builder),
    },
  };
}

const sampleRow = {
  id: '11111111-1111-4111-8111-111111111111',
  order_number: 'AHA-20261124-000001',
  payment_status: 'paid',
  total: 118,
  currency: 'INR',
  kitchen_id: '22222222-2222-4222-8222-222222222222',
  created_at: '2026-11-10T10:00:00.000Z',
  payment_verified_at: '2026-11-10T10:05:00.000Z',
  cashfree_order_id: 'cf-order-1',
  cashfree_cf_order_id: null,
  cashfree_payment_id: 'pay-1',
  kitchens: { name: "Swathi's Kitchen" },
  profiles: {
    id: '33333333-3333-4333-8333-333333333333',
    full_name: 'Mitra',
    email: 'mitra@example.com',
    phone: '9999999999',
  },
};

describe('AdminFinanceService', () => {
  it('computes month KPIs from payment_status (Paid GMV = paid totals)', async () => {
    const mock = createFinanceMock({
      metricRows: [
        { ...sampleRow, payment_status: 'paid', total: 100 },
        { ...sampleRow, id: 'a', payment_status: 'paid', total: 50.5 },
        { ...sampleRow, id: 'b', payment_status: 'pending', total: 20 },
        { ...sampleRow, id: 'c', payment_status: 'failed', total: 10 },
        { ...sampleRow, id: 'd', payment_status: 'refunded', total: 5 },
      ],
    });
    const service = new AdminFinanceService(mock.client as never);
    const metrics = await service.getMetrics({ month: '2026-11' });
    expect(metrics.month).toBe('2026-11');
    expect(metrics.timezone).toBe('Asia/Kolkata');
    expect(metrics.paidGmv).toBe(150.5);
    expect(metrics.paidTransactions).toBe(2);
    expect(metrics.pendingPayments).toBe(1);
    expect(metrics.failedPayments).toBe(1);
    expect(mock.filters.some((f) => f.op === 'or')).toBe(true);
  });

  it('uses Asia/Kolkata month bounds', () => {
    const service = new AdminFinanceService(null);
    expect(service.istMonthBounds('2026-11')).toEqual({
      startIso: '2026-11-01T00:00:00.000+05:30',
      endIso: '2026-11-30T23:59:59.999+05:30',
    });
    expect(service.istMonthBounds('2026-02').endIso).toBe(
      '2026-02-28T23:59:59.999+05:30',
    );
  });

  it('rejects invalid custom day ranges', async () => {
    const mock = createFinanceMock({});
    const service = new AdminFinanceService(mock.client as never);
    await expect(
      service.listTransactions({
        from: '2026-11-20',
        to: '2026-11-10',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('uses from/to IST day bounds when provided (overrides month)', () => {
    const service = new AdminFinanceService(null);
    const window = service.resolveReportingWindow({
      month: '2026-10',
      from: '2026-11-01',
      to: '2026-11-07',
    });
    expect(window.month).toBeNull();
    expect(window.from).toBe('2026-11-01');
    expect(window.to).toBe('2026-11-07');
    expect(window.startIso).toBe('2026-11-01T00:00:00.000+05:30');
    expect(window.endIso).toBe('2026-11-07T23:59:59.999+05:30');
  });

  it('lists transactions and maps paymentDate from payment_verified_at', async () => {
    const mock = createFinanceMock({ listRows: [sampleRow], listCount: 1 });
    const service = new AdminFinanceService(mock.client as never);
    const result = await service.listTransactions({ month: '2026-11' });
    expect(result.total).toBe(1);
    expect(result.items[0]?.paymentDate).toBe('2026-11-10T10:05:00.000Z');
    expect(result.items[0]?.paymentProvider).toBe('cashfree');
    expect(result.items[0]?.customer?.fullName).toBe('Mitra');
  });

  it('uses the customer FK embed for transaction list, detail, and export queries', async () => {
    const mock = createFinanceMock({
      listRows: [sampleRow],
      listCount: 1,
      detailRow: sampleRow,
    });
    const service = new AdminFinanceService(mock.client as never);

    await service.listTransactions({ month: '2026-11' });
    await service.getTransaction(sampleRow.id);
    await service.exportCsv({ month: '2026-11' });

    const profileSelections = mock.selections.filter((select) =>
      select.includes('profiles'),
    );
    expect(profileSelections).toHaveLength(3);
    for (const select of profileSelections) {
      expect(select.replace(/\s+/g, '')).toContain(
        'profiles:profiles!orders_user_id_profiles_restrict_fkey(id,full_name,email,phone)',
      );
    }
  });

  it('falls back paymentDate to created_at when unverified', async () => {
    const mock = createFinanceMock({
      listRows: [{ ...sampleRow, payment_verified_at: null }],
      listCount: 1,
    });
    const service = new AdminFinanceService(mock.client as never);
    const result = await service.listTransactions({ month: '2026-11' });
    expect(result.items[0]?.paymentDate).toBe('2026-11-10T10:00:00.000Z');
  });

  it('searches order number and Cashfree ids; never selects session id', async () => {
    const mock = createFinanceMock({ listRows: [sampleRow] });
    const service = new AdminFinanceService(mock.client as never);
    await service.listTransactions({ month: '2026-11', q: 'AHA%_x' });
    const orCall = mock.filters.find((f) => f.op === 'or' && String(f.val).includes('order_number'));
    expect(String(orCall?.val)).toContain('order_number.ilike');
    expect(String(orCall?.val)).toContain('cashfree_order_id.ilike');
    expect(String(orCall?.val)).toContain('cashfree_payment_id.ilike');
    expect(JSON.stringify(mock.filters)).not.toContain(
      'cashfree_payment_session_id',
    );
  });

  it('exports CSV with allowlisted columns and formula injection guard', async () => {
    const mock = createFinanceMock({
      listRows: [
        {
          ...sampleRow,
          profiles: {
            ...sampleRow.profiles,
            full_name: '=CMD()',
          },
        },
      ],
    });
    const service = new AdminFinanceService(mock.client as never);
    const file = await service.exportCsv({ month: '2026-11' });
    expect(file.filename).toBe('aahaa-finance-transactions-2026-11.csv');
    expect(file.body).toContain('order_id,order_number,customer_name');
    expect(file.body).toContain("'=CMD()");
    expect(file.body).not.toContain('payment_session');
    expect(file.body).not.toContain('cashfree_payment_session_id');
  });

  it('throws 404 when transaction missing', async () => {
    const empty = {
      from: jest.fn(() => {
        const b: Record<string, unknown> = {};
        b.select = jest.fn(() => b);
        b.eq = jest.fn(() => b);
        b.maybeSingle = jest.fn(() =>
          Promise.resolve({ data: null, error: null }),
        );
        return b;
      }),
    };
    const service = new AdminFinanceService(empty as never);
    await expect(
      service.getTransaction(sampleRow.id),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('surfaces list errors as 503', async () => {
    const mock = createFinanceMock({
      listError: { message: 'permission denied' },
    });
    const service = new AdminFinanceService(mock.client as never);
    await expect(
      service.listTransactions({ month: '2026-11' }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});

describe('AdminController finance guards (metadata)', () => {
  it('keeps AuthGuard and AdminGuard on the controller', () => {
    const guards = Reflect.getMetadata(GUARDS_METADATA, AdminController) as
      | unknown[]
      | undefined;
    expect(guards).toEqual(expect.arrayContaining([AuthGuard, AdminGuard]));
  });
});
