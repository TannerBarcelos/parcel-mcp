import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import { log } from '../src';

const lines: string[] = [];
const spies = [spyOn(console, 'log'), spyOn(console, 'warn'), spyOn(console, 'error')].map(spy =>
  spy.mockImplementation((line: string) => { lines.push(line); }));
afterEach(() => { lines.length = 0; });

describe('log', () => {
  test('writes one JSON line, shortening the account and tracking number', () => {
    log('info', 'tool.done', { reqId: 'r1', account: 'abcdefghijklmnop', tracking: '1Z999AA10123456784', readsLeft: 3 });
    expect(JSON.parse(lines[0]!)).toEqual({ level: 'info', msg: 'tool.done', reqId: 'r1', account: 'abcdefgh', tracking: '…6784', readsLeft: 3 });
  });

  test('drops a line that contains something shaped like a Parcel key', () => {
    log('warn', 'oops', { reqId: 'r2', code: `Ab1_${'x'.repeat(71)}` });
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!)).toEqual({ level: 'error', msg: 'log.dropped_secret_shape', reqId: 'r2' });
  });

  test('drops a line that contains a bearer token', () => {
    log('info', 'oops', { reqId: 'r3', code: 'Bearer abc.def' });
    expect(JSON.parse(lines[0]!).msg).toBe('log.dropped_secret_shape');
  });
});

void spies;
