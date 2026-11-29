import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import {
  AssignAdminUserRoleDto,
  CreateAdminUserDto,
  SaveAdminRolePermissionsDto,
} from './admin-users.dto';

describe('Admin Users DTO validation', () => {
  it('accepts a supported role and validates email, Indian mobile, and strong password', () => {
    const dto = plainToInstance(CreateAdminUserDto, {
      email: 'admin-created@example.com',
      phone: '9876543210',
      password: 'Strong!Passw0rd',
      roleCode: 'cook',
    });

    expect(validateSync(dto)).toHaveLength(0);
  });

  it('rejects Admin self-provisioning and malformed account credentials', () => {
    const dto = plainToInstance(CreateAdminUserDto, {
      email: 'not-an-email',
      phone: '12345',
      password: 'weak',
      roleCode: 'admin',
    });

    const properties = validateSync(dto).map((error) => error.property);
    expect(properties).toEqual(
      expect.arrayContaining(['email', 'phone', 'password', 'roleCode']),
    );
  });

  it('rejects Admin role assignment and duplicate permission codes', () => {
    const assignRole = plainToInstance(AssignAdminUserRoleDto, {
      roleCode: 'admin',
    });
    const permissions = plainToInstance(SaveAdminRolePermissionsDto, {
      permissionCodes: ['dashboard.overview', 'dashboard.overview'],
    });

    expect(validateSync(assignRole).map((error) => error.property)).toContain(
      'roleCode',
    );
    expect(
      validateSync(permissions).map((error) => error.property),
    ).toContain('permissionCodes');
  });
});
