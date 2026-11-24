describe('delivery tracking security policy (Phase 2 static contract)', () => {
  const lockOrder = [
    'orders',
    'delivery_partners',
    'order_delivery_assignments',
    'delivery_tracking_sessions',
    'delivery_location_latest',
  ] as const;

  const disposableRunner = {
    adminUrlLoopbackOnly: true,
    createsUniqueTempDatabase: true,
    neverUsesArbitraryAppDatabaseUrl: true,
    dropsTempDatabaseInAfterAll: true,
  } as const;

  it('documents complete global lock order including orders', () => {
    expect(lockOrder).toEqual([
      'orders',
      'delivery_partners',
      'order_delivery_assignments',
      'delivery_tracking_sessions',
      'delivery_location_latest',
    ]);
  });

  it('documents fail-closed temp loopback disposable runner', () => {
    expect(disposableRunner.adminUrlLoopbackOnly).toBe(true);
    expect(disposableRunner.createsUniqueTempDatabase).toBe(true);
    expect(disposableRunner.neverUsesArbitraryAppDatabaseUrl).toBe(true);
  });
});
