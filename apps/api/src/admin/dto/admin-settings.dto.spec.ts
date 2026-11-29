import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  UpdateAdminAccountNameDto,
  UpdateAdminBusinessSettingsDto,
  UpdateAdminDeliveryPreferencesDto,
  UpdateAdminNotificationPreferencesDto,
} from './admin-settings.dto';

describe('Admin Settings DTOs', () => {
  it('normalizes and validates general business settings', async () => {
    const dto = plainToInstance(UpdateAdminBusinessSettingsDto, {
      websiteName: '  Aahaa  ',
      businessEmail: ' ADMIN@EXAMPLE.COM ',
      contactNumber: '+91 (98765) 43210',
      businessAddress: '  Main Street  ',
    });

    expect(dto.websiteName).toBe('Aahaa');
    expect(dto.businessEmail).toBe('admin@example.com');
    expect(dto.contactNumber).toBe('+919876543210');
    expect(dto.businessAddress).toBe('Main Street');
    expect(await validate(dto)).toHaveLength(0);

    const invalid = plainToInstance(UpdateAdminBusinessSettingsDto, {
      businessEmail: 'not-an-email',
      contactNumber: 'abc',
    });
    expect((await validate(invalid)).length).toBeGreaterThan(0);
  });

  it('accepts a name-only account update, not email or mobile changes', async () => {
    const dto = plainToInstance(UpdateAdminAccountNameDto, {
      fullName: '  Aahaa Admin ',
    });
    expect(dto.fullName).toBe('Aahaa Admin');
    expect(await validate(dto)).toHaveLength(0);

    const withUnverifiedIdentifiers = plainToInstance(
      UpdateAdminAccountNameDto,
      { fullName: 'Admin', email: 'new@example.com', phone: '+911234567890' },
    );
    expect(
      (
        await validate(withUnverifiedIdentifiers, {
          whitelist: true,
          forbidNonWhitelisted: true,
        })
      ).length,
    ).toBeGreaterThan(0);

    const nullValue = plainToInstance(UpdateAdminBusinessSettingsDto, {
      websiteName: null,
    });
    expect(await validate(nullValue)).not.toHaveLength(0);
  });

  it('validates notification and delivery settings as booleans', async () => {
    const transformOptions = { enableImplicitConversion: true };
    const validNotificationPreferences = plainToInstance(
      UpdateAdminNotificationPreferencesDto,
      { newOrderNotifications: true, promotions: false },
      transformOptions,
    );
    expect(await validate(validNotificationPreferences)).toHaveLength(0);

    const validDeliveryPreferences = plainToInstance(
      UpdateAdminDeliveryPreferencesDto,
      { inAppNotifications: true, emailNotifications: false },
      transformOptions,
    );
    expect(await validate(validDeliveryPreferences)).toHaveLength(0);

    for (const invalidValue of ['yes', 'false', '1', '0', null]) {
      const notificationDto = plainToInstance(
        UpdateAdminNotificationPreferencesDto,
        { promotions: invalidValue },
        transformOptions,
      );
      const deliveryDto = plainToInstance(
        UpdateAdminDeliveryPreferencesDto,
        { emailNotifications: invalidValue },
        transformOptions,
      );
      expect(await validate(notificationDto)).not.toHaveLength(0);
      expect(await validate(deliveryDto)).not.toHaveLength(0);
    }

    expect(
      await validate(
        plainToInstance(
          UpdateAdminNotificationPreferencesDto,
          {},
          transformOptions,
        ),
      ),
    ).toHaveLength(0);
    expect(
      await validate(
        plainToInstance(
          UpdateAdminDeliveryPreferencesDto,
          {},
          transformOptions,
        ),
      ),
    ).toHaveLength(0);
  });
});
