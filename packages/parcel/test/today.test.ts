import { describe, expect, test } from 'bun:test';
import { arrivingToday, validTimezone, type ParcelDelivery } from '../src';

const delivery = (overrides: Partial<ParcelDelivery>): ParcelDelivery => ({
  carrier_code: 'ups', description: 'Thing', status_code: 2, tracking_number: 'T1', events: [], ...overrides,
});
const seconds = (iso: string) => Date.parse(iso) / 1000;
const codes = (list: ParcelDelivery[]) => list.map(d => d.tracking_number);

describe('validTimezone', () => {
  test('accepts IANA zones and rejects the rest', () => {
    expect(validTimezone('America/Chicago')).toBe(true);
    expect(validTimezone('UTC')).toBe(true);
    expect(validTimezone('Nowhere/Land')).toBe(false);
    expect(validTimezone('')).toBe(false);
    expect(validTimezone('+05:00')).toBe(false);
  });
});

describe('arrivingToday', () => {
  // 07:30 UTC on Dec 13 is still 23:30 on Dec 12 in Los Angeles.
  const now = Date.parse('2026-12-13T07:30:00Z');

  test('out for delivery always counts as arriving', () => {
    const result = arrivingToday([delivery({ tracking_number: 'OFD', status_code: 4 })], 'UTC', now);
    expect(codes(result.arriving)).toEqual(['OFD']);
  });

  test('a date-only expectation is compared with today in the user zone', () => {
    const list = [delivery({ tracking_number: 'D13', date_expected: '2026-12-13' })];
    expect(codes(arrivingToday(list, 'UTC', now).arriving)).toEqual(['D13']);
    expect(codes(arrivingToday(list, 'America/Los_Angeles', now).arriving)).toEqual([]);
  });

  test('the date part of a date-time string without a zone is used as is', () => {
    const list = [delivery({ tracking_number: 'DT', date_expected: '2026-12-12 18:00:00' })];
    expect(codes(arrivingToday(list, 'America/Los_Angeles', now).arriving)).toEqual(['DT']);
    expect(codes(arrivingToday(list, 'UTC', now).arriving)).toEqual([]);
  });

  test('a timestamp is converted into the user zone', () => {
    // 05:00 UTC Dec 13 is 21:00 Dec 12 in Los Angeles, and still Dec 13 in UTC.
    const list = [delivery({ tracking_number: 'TS', timestamp_expected: seconds('2026-12-13T05:00:00Z'), date_expected: '2026-12-13' })];
    expect(codes(arrivingToday(list, 'America/Los_Angeles', now).arriving)).toEqual(['TS']);
    expect(codes(arrivingToday(list, 'UTC', now).arriving)).toEqual(['TS']);
    expect(codes(arrivingToday(list, 'Asia/Tokyo', now).arriving)).toEqual(['TS']);
  });

  test('a window that spans today counts; one that ended yesterday does not', () => {
    const list = [
      delivery({ tracking_number: 'SPAN', date_expected: '2026-12-12', date_expected_end: '2026-12-14' }),
      delivery({ tracking_number: 'PAST', date_expected: '2026-12-10', date_expected_end: '2026-12-12' }),
      delivery({ tracking_number: 'NEXT', date_expected: '2026-12-14' }),
    ];
    expect(codes(arrivingToday(list, 'UTC', now).arriving)).toEqual(['SPAN']);
  });

  test('midnight belongs to the new day', () => {
    const midnight = Date.parse('2026-12-14T00:00:00Z');
    const list = [delivery({ tracking_number: 'M', date_expected: '2026-12-14' })];
    expect(codes(arrivingToday(list, 'UTC', midnight).arriving)).toEqual(['M']);
    expect(codes(arrivingToday(list, 'UTC', midnight - 1).arriving)).toEqual([]);
  });

  test('uses the right offset across the end of daylight saving time', () => {
    // New York leaves EDT (UTC-4) for EST (UTC-5) at 06:00 UTC on Nov 1, 2026.
    const afterChange = Date.parse('2026-11-01T12:00:00Z');
    // 04:30 UTC Nov 2 is 23:30 EST on Nov 1. A fixed EDT offset would put it on Nov 2.
    const list = [delivery({ tracking_number: 'DST', timestamp_expected: seconds('2026-11-02T04:30:00Z') })];
    expect(codes(arrivingToday(list, 'America/New_York', afterChange).arriving)).toEqual(['DST']);
  });

  test('delivered_today holds completed deliveries whose last event is today', () => {
    const list = [
      delivery({ tracking_number: 'TODAY', status_code: 0, events: [{ event: 'Delivered', date: '2026-12-13 09:15' }] }),
      delivery({ tracking_number: 'OLD', status_code: 0, events: [{ event: 'Delivered', date: '2026-12-11 09:15' }] }),
      delivery({ tracking_number: 'NOEVENT', status_code: 0, date_expected: '2026-12-13' }),
    ];
    const result = arrivingToday(list, 'UTC', now);
    expect(codes(result.delivered_today)).toEqual(['TODAY']);
    expect(codes(result.arriving)).toEqual([]);
  });

  test('an ISO event date with a zone is converted into the user zone', () => {
    // 20:00 UTC on Dec 12 is already 05:00 on Dec 13 in Tokyo, where it is now 16:30 on Dec 13.
    const list = [delivery({ tracking_number: 'Z', status_code: 0, events: [{ event: 'Delivered', date: '2026-12-12T20:00:00Z' }] })];
    expect(codes(arrivingToday(list, 'Asia/Tokyo', now).delivered_today)).toEqual(['Z']);
    expect(codes(arrivingToday(list, 'UTC', now).delivered_today)).toEqual([]);
  });
});
