import { ServiceUnavailableException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { SUPABASE_CLIENT } from '../supabase/supabase.constants';
import { KitchensService } from './kitchens.service';

function kitchenRow(id: string, isActive: boolean) {
  return {
    id,
    name: `Kitchen ${id}`,
    tagline: null,
    is_active: isActive,
    cook: {
      id: `cook-${id}`,
      blurb: null,
      offer_label: null,
      offer_type: null,
      from_price: null,
      photo_url: null,
      has_menu: false,
      is_verified: false,
      is_vegetarian: null,
      rating: null,
      review_count: 0,
    },
  };
}

describe('KitchensService', () => {
  it('throws when Supabase is not configured', async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        KitchensService,
        { provide: SUPABASE_CLIENT, useValue: null },
      ],
    }).compile();

    const service = module.get(KitchensService);
    await expect(service.list()).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('maps kitchen join rows into list items', async () => {
    const order = jest.fn().mockResolvedValue({
      data: [
        {
          id: 'b0eebc99-9c0b-4ef8-bb6d-6bb9bd380b11',
          name: 'Swathi’s Kitchen',
          tagline: 'South Indian comfort',
          food_categories: ['Meals', 'Breakfast'],
          availability_start: '08:00:00',
          availability_end: '14:00:00',
          is_active: true,
          cook: {
            id: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11',
            blurb: 'Everyday South Indian comfort food',
            offer_label: 'Meals & homemade snacks',
            offer_type: 'meals-snacks',
            from_price: '60.00',
            photo_url:
              'https://fdbdlwwangidgwydhhcq.supabase.co/storage/v1/object/public/kitchen-photos/Swathi/Swathi.jpeg',
            has_menu: true,
            is_verified: true,
            is_vegetarian: true,
            rating: '4.8',
            admin_rating: '4.2',
            review_count: 126,
          },
        },
      ],
      error: null,
    });
    const eq = jest.fn().mockReturnValue({ order });
    const select = jest.fn().mockReturnValue({ eq, order });
    const from = jest.fn().mockReturnValue({ select });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        KitchensService,
        { provide: SUPABASE_CLIENT, useValue: { from } },
      ],
    }).compile();

    const service = module.get(KitchensService);
    await expect(service.list()).resolves.toEqual([
      {
        id: 'b0eebc99-9c0b-4ef8-bb6d-6bb9bd380b11',
        cookId: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11',
        name: 'Swathi’s Kitchen',
        tagline: 'South Indian comfort',
        blurb: 'Everyday South Indian comfort food',
        offerLabel: 'Meals & homemade snacks',
        offerType: 'meals-snacks',
        fromPrice: 60,
        photoUrl:
          'https://fdbdlwwangidgwydhhcq.supabase.co/storage/v1/object/public/kitchen-photos/Swathi/Swathi.jpeg',
        hasMenu: true,
        isVerified: true,
        isVegetarian: true,
        rating: 4.8,
        adminRating: 4.2,
        reviewCount: 126,
        foodCategories: ['Meals', 'Breakfast'],
        availabilityStart: '08:00:00',
        availabilityEnd: '14:00:00',
      },
    ]);
    expect(from).toHaveBeenCalledWith('kitchens');
    expect(eq).toHaveBeenCalledWith('is_active', true);
  });

  it('excludes disabled kitchens from the normal listing query', async () => {
    const rows = [kitchenRow('enabled', true), kitchenRow('disabled', false)];
    let activeFilter: boolean | undefined;
    const builder: Record<string, jest.Mock> = {};
    builder.select = jest.fn(() => builder);
    builder.eq = jest.fn((column: string, value: boolean) => {
      if (column === 'is_active') activeFilter = value;
      return builder;
    });
    builder.order = jest.fn(async () => ({
      data:
        activeFilter === true
          ? rows.filter((row) => row.is_active)
          : rows,
      error: null,
    }));
    const from = jest.fn().mockReturnValue(builder);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        KitchensService,
        { provide: SUPABASE_CLIENT, useValue: { from } },
      ],
    }).compile();

    const service = module.get(KitchensService);
    await expect(service.list()).resolves.toMatchObject([{ id: 'enabled' }]);
    expect(builder.eq).toHaveBeenCalledWith('is_active', true);
  });

  it('excludes disabled kitchens from the workflow-column fallback query', async () => {
    const rows = [kitchenRow('enabled', true), kitchenRow('disabled', false)];
    const eqCalls: Array<[string, boolean]> = [];
    let queryCount = 0;
    const from = jest.fn(() => {
      queryCount += 1;
      const currentQuery = queryCount;
      let activeFilter: boolean | undefined;
      const builder: Record<string, jest.Mock> = {};
      builder.select = jest.fn(() => builder);
      builder.eq = jest.fn((column: string, value: boolean) => {
        eqCalls.push([column, value]);
        if (column === 'is_active') activeFilter = value;
        return builder;
      });
      builder.order = jest.fn(async () =>
        currentQuery === 1
          ? {
              data: null,
              error: {
                code: 'PGRST204',
                message: 'Could not find cooks.admin_rating in the schema cache',
              },
            }
          : {
              data:
                activeFilter === true
                  ? rows.filter((row) => row.is_active)
                  : rows,
              error: null,
            },
      );
      return builder;
    });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        KitchensService,
        { provide: SUPABASE_CLIENT, useValue: { from } },
      ],
    }).compile();

    const service = module.get(KitchensService);
    await expect(service.list()).resolves.toMatchObject([{ id: 'enabled' }]);
    expect(eqCalls).toEqual([
      ['is_active', true],
      ['is_active', true],
    ]);
  });

  it('retains the pre-workflow fallback when the is_active column does not exist', async () => {
    const legacyRow = kitchenRow('legacy', true);
    let queryCount = 0;
    const from = jest.fn(() => {
      queryCount += 1;
      const currentQuery = queryCount;
      const builder: Record<string, jest.Mock> = {};
      builder.select = jest.fn(() => builder);
      builder.eq = jest.fn(() => builder);
      builder.order = jest.fn(async () =>
        currentQuery < 3
          ? {
              data: null,
              error: {
                code: '42703',
                message: 'column kitchens.is_active does not exist',
              },
            }
          : { data: [legacyRow], error: null },
      );
      return builder;
    });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        KitchensService,
        { provide: SUPABASE_CLIENT, useValue: { from } },
      ],
    }).compile();

    const service = module.get(KitchensService);
    await expect(service.list()).resolves.toMatchObject([{ id: 'legacy' }]);
    expect(queryCount).toBe(3);
  });
});
