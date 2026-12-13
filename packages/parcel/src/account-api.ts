import type { Failure } from './client';

/** Our own budget for an endpoint is used up; `retryAt` is when the next slot opens (epoch ms). */
export type QuotaProblem = { kind: 'read_limit' | 'add_limit'; retryAt: number };

/** Every way a ParcelAccount call can fail. */
export type AccountProblem = Failure | QuotaProblem;

export type KeyValidation = AccountProblem | { kind: 'ok' };

/** The part of ParcelAccount the auth Worker calls over its cross-Worker Durable Object binding. */
export interface ParcelAccountKeyCheck {
  validateKey(parcelKey: string, reqId: string): Promise<KeyValidation>;
}
