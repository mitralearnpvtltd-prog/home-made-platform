import { AdminAuditService } from './admin-audit.service';

describe('AdminAuditService', () => {
  it('stores only the allowlisted event fields and sanitized metadata', async () => {
    const single = jest
      .fn()
      .mockResolvedValue({ data: { id: 'event-id' }, error: null });
    const select = jest.fn(() => ({ single }));
    const insert = jest.fn(() => ({ select }));
    const service = new AdminAuditService({
      from: jest.fn(() => ({ insert })),
    } as never);

    await expect(service.record({
      actorProfileId: 'admin-profile-id',
      actorRoleCode: 'admin',
      actionCode: 'order.completed',
      activityKind: 'update',
      category: 'order_activities',
      moduleCode: 'order_management',
      targetType: 'order',
      targetId: 'order-id',
      status: 'success',
      summary: 'Order marked completed',
      metadata: { result: 'changed', role_code: 'cook' },
      requestId: 'request-id',
    })).resolves.toBe('event-id');

    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({
        actor_profile_id: 'admin-profile-id',
        action_code: 'order.completed',
        target_id: 'order-id',
        status: 'success',
        started_event_id: null,
        metadata: { result: 'changed', role_code: 'cook' },
        request_id: 'request-id',
      }),
    );
    expect(JSON.stringify(insert.mock.calls)).not.toMatch(
      /password|otp|token|secret|phone|email/i,
    );
  });

  it.each([
    { password: 'nope' },
    { otp_attempt: 2 },
    { phone_tail: '1234' },
    { message: 'private text' },
    { 'unsafe key': 'value' },
  ])('rejects prohibited audit metadata keys: %o', async (metadata) => {
    const insert = jest.fn();
    const service = new AdminAuditService({
      from: jest.fn(() => ({ insert })),
    } as never);

    await expect(
      service.record({
        actionCode: 'user.updated',
        activityKind: 'update',
        category: 'user_management',
        moduleCode: 'user_management',
        status: 'success',
        summary: 'User updated',
        metadata,
      }),
    ).rejects.toThrow(TypeError);
    expect(insert).not.toHaveBeenCalled();
  });
});
