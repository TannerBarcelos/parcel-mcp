import { describe, expect, test } from 'bun:test';
import { CarrierMap, bundledCarriers, carrierNeeds, closeCarriers, findCarrier, lookupCarrier } from '../src';

describe('bundled snapshot', () => {
  test('parses and includes the placeholder carrier', () => {
    expect(CarrierMap.safeParse(bundledCarriers).success).toBe(true);
    expect(findCarrier('pholder')?.name).toBe('Placeholder Delivery');
  });
});

describe('extra_required rules', () => {
  test('1 is a postcode, 2 is an email, anything else is nothing', () => {
    expect(carrierNeeds(1)).toBe('postcode');
    expect(carrierNeeds(2)).toBe('email');
    expect(carrierNeeds(undefined)).toBeNull();
    expect(carrierNeeds(3)).toBeNull();
  });

  test('Apple needs an email', () => {
    expect(findCarrier('apple')).toEqual({ code: 'apple', name: 'Apple Store Orders', needs: 'email' });
  });

  test('Allied Express needs a postcode', () => {
    expect(findCarrier('allied')?.needs).toBe('postcode');
  });
});

describe('findCarrier', () => {
  test('matches the exact code, ignoring case and spaces', () => {
    expect(findCarrier(' UPS ')).toEqual({ code: 'ups', name: 'UPS', needs: null });
  });

  test('returns null for an unknown code, and ignores prototype keys', () => {
    expect(findCarrier('nope')).toBeNull();
    expect(findCarrier('constructor')).toBeNull();
    expect(findCarrier('__proto__')).toBeNull();
  });
});

describe('lookupCarrier', () => {
  const carriers: CarrierMap = {
    dhl: { name: 'DHL Express' },
    dhlde: { name: 'DHL Paket', name_variations: { de: 'Deutsche Post DHL' } },
    belpost: { name: 'Belpost', name_variations: { ru: 'Белпочта' } },
    rm: { name: 'Royal Mail' },
    pholder: { name: 'Placeholder Delivery' },
  };

  test('ranks the exact code first', () => {
    expect(lookupCarrier('dhl', 5, carriers).map(c => c.code)).toEqual(['dhl', 'dhlde']);
  });

  test('matches names and name variations case-insensitively', () => {
    expect(lookupCarrier('royal mail', 5, carriers).map(c => c.code)).toEqual(['rm']);
    expect(lookupCarrier('БЕЛПОЧТА', 5, carriers).map(c => c.code)).toEqual(['belpost']);
    expect(lookupCarrier('deutsche', 5, carriers).map(c => c.code)).toEqual(['dhlde']);
  });

  test('respects the limit and returns nothing for an empty query', () => {
    expect(lookupCarrier('d', 1, carriers)).toHaveLength(1);
    expect(lookupCarrier('   ', 5, carriers)).toEqual([]);
  });

  test('works against the bundled list', () => {
    expect(lookupCarrier('fedex')[0]?.code).toBe('fedex');
  });
});

describe('closeCarriers', () => {
  test('suggests carriers a typo away', () => {
    expect(closeCarriers('upz').map(c => c.code)).toContain('ups');
  });

  test('caps suggestions at three', () => {
    expect(closeCarriers('dhl').length).toBeLessThanOrEqual(3);
  });
});
