type Level = 'debug' | 'info' | 'warn' | 'error';

/**
 * An allowlist: a field that isn't here can't be logged. Never add the Parcel key, OAuth tokens,
 * headers, form bodies, delivery descriptions, event text, emails or postcodes.
 */
export type LogFields = {
  reqId: string;
  account?: string;
  tool?: string;
  tracking?: string;
  cache?: 'hit' | 'miss' | 'stale' | 'coalesced';
  upstreamStatus?: number;
  upstreamMs?: number;
  readsLeft?: number;
  addsLeft?: number;
  code?: string;
};

// A last line of defence for a value that slipped into an allowed field. Parcel keys are long runs of
// letters, digits and underscores (75 characters when recorded), far longer than any field we log.
const SECRET_SHAPES = [/bearer\s+\S+/i, /api-key/i, /[A-Za-z0-9_]{48,}/];

/** One JSON line per event, which Workers Logs indexes field by field. */
export function log(level: Level, msg: string, fields: LogFields): void {
  const { reqId, account, tool, tracking, cache, upstreamStatus, upstreamMs, readsLeft, addsLeft, code } = fields;
  const line = JSON.stringify({
    level, msg, reqId, tool, account: account?.slice(0, 8), tracking: tracking && `…${tracking.slice(-4)}`,
    cache, upstreamStatus, upstreamMs, readsLeft, addsLeft, code,
  });
  if (SECRET_SHAPES.some(shape => shape.test(line))) {
    console.error(JSON.stringify({ level: 'error', msg: 'log.dropped_secret_shape', reqId }));
    return;
  }
  const sink = level === 'error' ? console.error : level === 'warn' ? console.warn : level === 'debug' ? console.debug : console.log;
  sink(line);
}

/** The cf-ray header when it looks like one, so a tool call can be tied to its request. */
export function requestId(request: Request): string {
  const ray = request.headers.get('cf-ray');
  return ray && /^[a-f\d]{16,32}(?:-[A-Z]{3})?$/i.test(ray) ? ray : crypto.randomUUID();
}
