import { describe, expect, test } from 'bun:test';
import { DeliveriesResponse, findCarrier, shapeDelivery } from '../src';
import active from './fixtures/deliveries-active.json';

const [lamp, books, phoneCase] = DeliveriesResponse.parse(active).deliveries!;
const carrierName = (code: string) => findCarrier(code)?.name;

describe('shapeDelivery', () => {
  test('normalizes and trims a delivery', () => {
    expect(shapeDelivery(lamp!, { carrierName })).toEqual({
      tracking_number: '1Z999AA10123456784',
      carrier: { code: 'ups', name: 'UPS' },
      description: 'Desk lamp',
      status: { code: 4, label: 'out_for_delivery' },
      expected: { start: '2026-12-13', end: null, timestamp: null },
      last_event: { event: 'Out for delivery', date: '2026-12-13 07:02', location: 'Springfield, IL' },
    });
  });

  test('includes at most max_events events, without the additional text', () => {
    const shaped = shapeDelivery(lamp!, { carrierName, includeEvents: true, maxEvents: 2 });
    expect(shaped.events).toHaveLength(2);
    expect(shapeDelivery(lamp!, { carrierName, includeEvents: true, maxEvents: 20 }).events?.[3]).toEqual({
      event: 'Label created', date: '2026-12-10 15:00',
    });
  });

  test('drops unknown fields and extra_information', () => {
    expect(shapeDelivery(books!, { carrierName })).not.toHaveProperty('some_future_field');
    expect(JSON.stringify(shapeDelivery(phoneCase!, { carrierName }))).not.toContain('example.com');
  });

  test('handles no events, no expectation and an unknown carrier', () => {
    const shaped = shapeDelivery({ ...phoneCase!, carrier_code: 'gone' }, { carrierName });
    expect(shaped).toMatchObject({ carrier: { code: 'gone', name: 'gone' }, expected: null, last_event: null });
  });
});
