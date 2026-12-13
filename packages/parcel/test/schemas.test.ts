import { describe, expect, spyOn, test } from 'bun:test';
import { PARCEL_KEY_SHAPE, AddDeliveryInput, ArrivingTodayInput, DeliveriesResponse, ListDeliveriesInput, LookupCarrierInput } from '../src';
import active from './fixtures/deliveries-active.json';
import recorded from './fixtures/recorded-active.json';
import errors from './fixtures/recorded-errors.json';

describe('DeliveriesResponse', () => {
  test('parses the active fixture and keeps unknown fields', () => {
    const parsed = DeliveriesResponse.parse(active);
    expect(parsed.deliveries).toHaveLength(3);
    expect(parsed.deliveries?.[1]).toMatchObject({ some_future_field: { kept: true } });
  });

  test('parses the recorded active response', () => {
    const parsed = DeliveriesResponse.parse(recorded);
    expect(parsed.deliveries?.[0]).toMatchObject({ carrier_code: 'ups', status_code: 8, events: [{ date: '2026-12-11 16:05' }] });
  });

  test('parses every recorded error answer', () => {
    for (const { body } of [errors.invalidKey, errors.missingKey, errors.addUnsupportedCarrier]) {
      expect(DeliveriesResponse.parse(body)).toMatchObject({ success: false, error_message: body.error_message });
    }
  });

  test('drops a malformed optional field instead of failing, and warns', () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => {});
    const delivery = { ...active.deliveries[0], date_expected: 20261213 };
    const parsed = DeliveriesResponse.parse({ success: true, deliveries: [delivery] });
    expect(parsed.deliveries?.[0]?.date_expected).toBeUndefined();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  test('fails when a required field is missing', () => {
    const { tracking_number: _, ...broken } = active.deliveries[0]!;
    expect(DeliveriesResponse.safeParse({ success: true, deliveries: [broken] }).success).toBe(false);
  });
});

describe('AddDeliveryInput', () => {
  const base = { tracking_number: '1Z 999 AA1 0123 4567 84', carrier_code: ' UPS ', description: ' Lamp ' };

  test('normalizes the tracking number, carrier code and description', () => {
    expect(AddDeliveryInput.parse(base)).toEqual({
      tracking_number: '1Z999AA10123456784', carrier_code: 'ups', description: 'Lamp',
      language: 'en', send_push_confirmation: false,
    });
  });

  test('rejects short tracking numbers, bad emails and bad language codes', () => {
    expect(AddDeliveryInput.safeParse({ ...base, tracking_number: '1 2 3' }).success).toBe(false);
    expect(AddDeliveryInput.safeParse({ ...base, email: 'not-an-email' }).success).toBe(false);
    expect(AddDeliveryInput.safeParse({ ...base, language: 'eng' }).success).toBe(false);
    expect(AddDeliveryInput.safeParse({ ...base, description: '   ' }).success).toBe(false);
  });

  test('lowercases the language', () => {
    expect(AddDeliveryInput.parse({ ...base, language: 'DE' }).language).toBe('de');
  });
});

describe('tool inputs', () => {
  test('list_deliveries defaults', () => {
    expect(ListDeliveriesInput.parse({})).toEqual({ filter: 'active', include_events: false, max_events: 3 });
    expect(ListDeliveriesInput.safeParse({ max_events: 21 }).success).toBe(false);
  });

  test('arriving_today accepts IANA zones only', () => {
    expect(ArrivingTodayInput.parse({ timezone: 'Europe/Berlin' }).timezone).toBe('Europe/Berlin');
    expect(ArrivingTodayInput.safeParse({ timezone: 'Mars/Olympus' }).success).toBe(false);
    expect(ArrivingTodayInput.safeParse({ timezone: '+02:00' }).success).toBe(false);
  });

  test('lookup_carrier bounds', () => {
    expect(LookupCarrierInput.parse({ query: ' dhl ' })).toEqual({ query: 'dhl', limit: 5 });
    expect(LookupCarrierInput.safeParse({ query: '' }).success).toBe(false);
    expect(LookupCarrierInput.safeParse({ query: 'x'.repeat(65) }).success).toBe(false);
  });
});

describe('PARCEL_KEY_SHAPE', () => {
  test('accepts the recorded shape and rejects obvious paste mistakes', () => {
    expect(PARCEL_KEY_SHAPE.test(`Ab1_${'x'.repeat(71)}`)).toBe(true);
    expect(PARCEL_KEY_SHAPE.test('short_key')).toBe(false);
    expect(PARCEL_KEY_SHAPE.test(`has space ${'x'.repeat(40)}`)).toBe(false);
  });
});
