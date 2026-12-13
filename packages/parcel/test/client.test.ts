import { afterEach, describe, expect, mock, test } from 'bun:test';
import { ParcelClient } from '../src';
import errors from './fixtures/recorded-errors.json';
import recorded from './fixtures/recorded-active.json';

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

function answer(status: number, body: unknown) {
  globalThis.fetch = mock(async () => Response.json(body, { status })) as unknown as typeof fetch;
}

describe('ParcelClient against recorded answers', () => {
  test('a valid read', async () => {
    answer(200, recorded);
    const result = await new ParcelClient('k').listDeliveries('active');
    expect(result).toMatchObject({ kind: 'ok', status: 200 });
  });

  test('an unknown key is key_invalid', async () => {
    answer(errors.invalidKey.status, errors.invalidKey.body);
    expect(await new ParcelClient('k').listDeliveries('active')).toEqual({ kind: 'key_invalid', status: 401 });
  });

  test('a missing key is key_invalid', async () => {
    answer(errors.missingKey.status, errors.missingKey.body);
    expect((await new ParcelClient('').listDeliveries('active')).kind).toBe('key_invalid');
  });

  test("a rejected add carries Parcel's message", async () => {
    answer(errors.addUnsupportedCarrier.status, errors.addUnsupportedCarrier.body);
    const result = await new ParcelClient('k').addDelivery({ tracking_number: '0000', carrier_code: 'nope', description: 'x', language: 'en', send_push_confirmation: false });
    expect(result).toEqual({ kind: 'rejected', message: 'Unsupported carrier code was submitted', status: 400 });
  });

  test('a 429 is rate_limited (assumed; not recorded yet)', async () => {
    answer(429, { success: false, error_message: 'Too many requests' });
    expect((await new ParcelClient('k').listDeliveries('active')).kind).toBe('rate_limited');
  });

  test('a network failure is upstream_error', async () => {
    globalThis.fetch = mock(async () => { throw new TypeError('network'); }) as unknown as typeof fetch;
    expect((await new ParcelClient('k').listDeliveries('active')).kind).toBe('upstream_error');
  });
});
