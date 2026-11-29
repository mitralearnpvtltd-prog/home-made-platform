import { readFileSync } from 'fs';
import { resolve } from 'path';

describe('COD orders migration contract (20261155000000)', () => {
  const migration = readFileSync(
    resolve(
      __dirname,
      '../../database/migrations/20261155000000_cod_orders_payment_method.sql',
    ),
    'utf8',
  ).replace(/\r\n/g, '\n');
  const compactMigration = migration.replace(/\s+/g, '');

  function sliceByAnchor(anchor: string): string {
    const start = migration.indexOf(anchor);
    expect(start).toBeGreaterThanOrEqual(0);
    const tail = migration.slice(start);
    const end = tail.indexOf('\n$$;');
    expect(end).toBeGreaterThan(0);
    return tail.slice(0, end);
  }

  function functionHeader(functionName: string, occurrence: number): string {
    const anchor = `CREATE OR REPLACE FUNCTION public.${functionName}(`;
    let start = -1;
    for (let index = 0; index <= occurrence; index += 1) {
      start = migration.indexOf(anchor, start + 1);
      expect(start).toBeGreaterThanOrEqual(0);
    }

    const remainder = migration.slice(start);
    const bodyStart = remainder.search(/\bAS\s+(?:\$\$|\$function\$)/);
    expect(bodyStart).toBeGreaterThan(0);
    return remainder.slice(0, bodyStart);
  }

  function signatureFromHeader(header: string): string {
    const name = header.match(/FUNCTION\s+public\.(\w+)\s*\(/i)?.[1];
    expect(name).toBeDefined();
    const open = header.indexOf('(');
    const close = header.indexOf(')', open);
    expect(close).toBeGreaterThan(open);

    const types = header
      .slice(open + 1, close)
      .split(',')
      .map((parameter) =>
        parameter
          .replace(/\s+DEFAULT\s+[\s\S]*$/i, '')
          .trim()
          .split(/\s+/)
          .slice(1)
          .join(' '),
      );
    return `${name}(${types.join(', ')})`;
  }

  it('defines a protected 9-arg order_apply_payment_result that rejects COD and captures methods', () => {
    const fn = sliceByAnchor(
      'CREATE OR REPLACE FUNCTION public.order_apply_payment_result(\n  p_order_id UUID,\n  p_payment_status TEXT,\n  p_cashfree_order_id TEXT,\n  p_cashfree_payment_id TEXT,\n  p_cashfree_cf_order_id TEXT,\n  p_expected_total NUMERIC,\n  p_expected_currency TEXT,\n  p_cashfree_payment_group TEXT,\n  p_cashfree_payment_method TEXT\n)',
    );
    expect(fn).toContain("COALESCE(v_order.payment_method, '') = 'cash_on_delivery'");
    expect(fn).toContain('cash_on_delivery orders cannot be updated by Cashfree payment results');
    expect(fn).toContain('cashfree_payment_group');
    expect(fn).toContain('cashfree_payment_method');
    expect(fn).toContain('payment_method = CASE');
    expect(fn).toContain("WHEN o.payment_method = 'cash_on_delivery' THEN o.payment_method");
    expect(fn).toContain('INSERT INTO public.notification_outbox');
    expect(fn).toContain('ON CONFLICT (event_key) DO NOTHING');
  });

  it('defines a legacy 7-arg overload that delegates to the protected 9-arg implementation', () => {
    const fn = sliceByAnchor(
      'CREATE OR REPLACE FUNCTION public.order_apply_payment_result(\n  p_order_id UUID,\n  p_payment_status TEXT,\n  p_cashfree_order_id TEXT DEFAULT NULL,\n  p_cashfree_payment_id TEXT DEFAULT NULL,\n  p_cashfree_cf_order_id TEXT DEFAULT NULL,\n  p_expected_total NUMERIC DEFAULT NULL,\n  p_expected_currency TEXT DEFAULT \'INR\'\n)',
    );
    expect(fn).toContain('FROM public.order_apply_payment_result(');
    expect(fn.replace(/\s+/g, '')).toContain(
      'FROMpublic.order_apply_payment_result(p_order_id,p_payment_status,p_cashfree_order_id,p_cashfree_payment_id,p_cashfree_cf_order_id,p_expected_total,p_expected_currency,NULL::TEXT,NULL::TEXT);',
    );
    expect(fn).not.toContain("UPDATE public.orders AS o");
    expect(fn).not.toContain('INSERT INTO public.notification_outbox');
  });

  it('explicitly revokes and grants EXECUTE for both 7-arg and 9-arg signatures', () => {
    const sig7 = 'order_apply_payment_result(UUID, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT)';
    const sig9 = 'order_apply_payment_result(UUID, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, TEXT, TEXT)';
    for (const sig of [sig7, sig9]) {
      const compactSignature = sig.replace(/\s+/g, '');
      expect(compactMigration).toContain(`REVOKEALLONFUNCTIONpublic.${compactSignature}FROMPUBLIC;`);
      expect(compactMigration).toContain(`REVOKEALLONFUNCTIONpublic.${compactSignature}FROManon;`);
      expect(compactMigration).toContain(`REVOKEALLONFUNCTIONpublic.${compactSignature}FROMauthenticated;`);
      expect(compactMigration).toContain(`GRANTEXECUTEONFUNCTIONpublic.${compactSignature}TOservice_role;`);
    }
  });

  it('passes every legacy order-create argument and explicitly disables payment method', () => {
    const fn = sliceByAnchor(
      'CREATE OR REPLACE FUNCTION public.order_create_from_cart(\n  p_user_id UUID,\n  p_idempotency_key TEXT,\n  p_collector_name TEXT,\n  p_collector_phone TEXT,\n  p_collection_point TEXT DEFAULT NULL,\n  p_kitchen_note TEXT DEFAULT NULL,\n  p_pickup_note TEXT DEFAULT NULL,\n  p_pickup_stop_name TEXT DEFAULT NULL,\n  p_pickup_time TEXT DEFAULT NULL,\n  p_journey_from TEXT DEFAULT NULL,\n  p_journey_to TEXT DEFAULT NULL,\n  p_journey_date DATE DEFAULT NULL,\n  p_bus_number TEXT DEFAULT NULL,\n  p_seat_number TEXT DEFAULT NULL\n)',
    );

    expect(fn.replace(/\s+/g, '')).toContain(
      'SELECTpublic.order_create_from_cart(p_user_id,p_idempotency_key,p_collector_name,p_collector_phone,p_collection_point,p_kitchen_note,p_pickup_note,p_pickup_stop_name,p_pickup_time,p_journey_from,p_journey_to,p_journey_date,p_bus_number,p_seat_number,NULL);',
    );
  });

  it('uses required extended RPC arguments and keeps legacy wrappers unambiguous', () => {
    expect(migration).toContain(
      'CREATE OR REPLACE FUNCTION public.order_create_from_cart(\n  p_user_id UUID,\n  p_idempotency_key TEXT,\n  p_collector_name TEXT,\n  p_collector_phone TEXT,\n  p_collection_point TEXT,\n  p_kitchen_note TEXT,\n  p_pickup_note TEXT,\n  p_pickup_stop_name TEXT,\n  p_pickup_time TEXT,\n  p_journey_from TEXT,\n  p_journey_to TEXT,\n  p_journey_date DATE,\n  p_bus_number TEXT,\n  p_seat_number TEXT,\n  p_payment_method TEXT\n)',
    );
    expect(migration).toContain(
      'CREATE OR REPLACE FUNCTION public.order_apply_payment_result(\n  p_order_id UUID,\n  p_payment_status TEXT,\n  p_cashfree_order_id TEXT,\n  p_cashfree_payment_id TEXT,\n  p_cashfree_cf_order_id TEXT,\n  p_expected_total NUMERIC,\n  p_expected_currency TEXT,\n  p_cashfree_payment_group TEXT,\n  p_cashfree_payment_method TEXT\n)',
    );
    expect(migration).toContain(
      'CREATE OR REPLACE FUNCTION public.order_create_from_cart(\n  p_user_id UUID,\n  p_idempotency_key TEXT,\n  p_collector_name TEXT,\n  p_collector_phone TEXT,\n  p_collection_point TEXT DEFAULT NULL,',
    );
    expect(migration).toContain(
      'CREATE OR REPLACE FUNCTION public.order_apply_payment_result(\n  p_order_id UUID,\n  p_payment_status TEXT,\n  p_cashfree_order_id TEXT DEFAULT NULL,',
    );
    expect(migration).not.toMatch(/DROP FUNCTION/i);
  });

  it('assigns every SECURITY DEFINER RPC to postgres and limits execution to service_role', () => {
    const functions = [
      {
        name: 'order_create_from_cart',
        occurrence: 0,
        signature: 'order_create_from_cart(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, DATE, TEXT, TEXT, TEXT)',
      },
      {
        name: 'order_create_from_cart',
        occurrence: 1,
        signature: 'order_create_from_cart(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, DATE, TEXT, TEXT)',
      },
      {
        name: 'order_attach_cashfree_session',
        occurrence: 0,
        signature: 'order_attach_cashfree_session(UUID, UUID, TEXT, TEXT, TEXT)',
      },
      {
        name: 'order_apply_payment_result',
        occurrence: 0,
        signature: 'order_apply_payment_result(UUID, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, TEXT, TEXT)',
      },
      {
        name: 'order_apply_payment_result',
        occurrence: 1,
        signature: 'order_apply_payment_result(UUID, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT)',
      },
      {
        name: 'order_confirm_cod_collection',
        occurrence: 0,
        signature: 'order_confirm_cod_collection(UUID, UUID, TEXT)',
      },
    ];

    for (const fn of functions) {
      const header = functionHeader(fn.name, fn.occurrence);
      expect(signatureFromHeader(header)).toBe(fn.signature);
      expect(header).toMatch(/SECURITY DEFINER\s+SET search_path = ''/);

      const compactSignature = fn.signature.replace(/\s+/g, '');
      expect(compactMigration).toContain(
        `ALTERFUNCTIONpublic.${compactSignature}OWNERTOpostgres;`,
      );
      expect(compactMigration).toContain(
        `REVOKEALLONFUNCTIONpublic.${compactSignature}FROMPUBLIC;`,
      );
      expect(compactMigration).toContain(
        `REVOKEALLONFUNCTIONpublic.${compactSignature}FROManon;`,
      );
      expect(compactMigration).toContain(
        `REVOKEALLONFUNCTIONpublic.${compactSignature}FROMauthenticated;`,
      );
      expect(compactMigration).toContain(
        `GRANTEXECUTEONFUNCTIONpublic.${compactSignature}TOservice_role;`,
      );
    }
  });

  it('keeps order_attach_cashfree_session and order_confirm_cod_collection protected', () => {
    expect(migration).toContain("COALESCE(v_order.payment_method, '') = 'cash_on_delivery'");
    expect(migration).toContain('CREATE OR REPLACE FUNCTION public.order_confirm_cod_collection(');
    expect(migration).toContain('GRANT EXECUTE ON FUNCTION public.order_confirm_cod_collection(UUID, UUID, TEXT) TO service_role;');
  });

  it('preserves COD collection audit records when a profile is deleted', () => {
    expect(compactMigration).toContain(
      'payment_collected_byUUIDREFERENCESpublic.profiles(id)ONDELETERESTRICT',
    );
    expect(compactMigration).toContain(
      'payment_collected_atISNOTNULLANDpayment_collected_byISNOTNULLANDpayment_collection_sourceISNOTNULL',
    );
  });
});
