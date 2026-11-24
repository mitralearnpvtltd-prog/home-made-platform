import { GUARDS_METADATA } from '@nestjs/common/constants';
import { AdminGuard } from '../auth/admin.guard';
import { AuthGuard } from '../auth/auth.guard';
import { ApplicationsController } from './applications.controller';

describe('ApplicationsController admin route guards (metadata)', () => {
  it('protects cook application admin list with AuthGuard and AdminGuard', () => {
    const guards = Reflect.getMetadata(
      GUARDS_METADATA,
      ApplicationsController.prototype.listCook,
    ) as unknown[];
    expect(guards).toEqual(expect.arrayContaining([AuthGuard, AdminGuard]));
  });

  it('protects cook application review with AuthGuard and AdminGuard', () => {
    const guards = Reflect.getMetadata(
      GUARDS_METADATA,
      ApplicationsController.prototype.reviewCook,
    ) as unknown[];
    expect(guards).toEqual(expect.arrayContaining([AuthGuard, AdminGuard]));
  });
});
