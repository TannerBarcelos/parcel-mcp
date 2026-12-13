import { describe, expect, test } from 'bun:test';
import { statusLabel } from '../src';

describe('statusLabel', () => {
  test('maps every documented code', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7, 8].map(statusLabel)).toEqual([
      'delivered', 'stalled', 'in_transit', 'ready_for_pickup', 'out_for_delivery',
      'not_found', 'failed_attempt', 'exception', 'info_received',
    ]);
  });

  test('marks a just-added delivery as pending and anything else as unknown', () => {
    expect(statusLabel(-1)).toBe('pending');
    expect(statusLabel(9)).toBe('unknown');
    expect(statusLabel(-2)).toBe('unknown');
  });
});
