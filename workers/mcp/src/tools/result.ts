import type { CallToolResult } from '@modelcontextprotocol/server'

export type ToolErrorCode =
  | 'KEY_INVALID' | 'PREMIUM_REQUIRED' | 'READ_LIMIT' | 'ADD_LIMIT' | 'CARRIER_UNKNOWN'
  | 'CARRIER_NEEDS_EXTRA' | 'TRACKING_REJECTED' | 'UPSTREAM_UNAVAILABLE'

export function toolOk(text: string, structuredContent: Record<string, unknown>): CallToolResult {
  return { content: [{ type: 'text', text }], structuredContent }
}

/** One sentence the model can pass on, and a stable code for the client. */
export type ToolError = CallToolResult & { isError: true; structuredContent: { code: ToolErrorCode } }

export function toolError(code: ToolErrorCode, text: string, extra: Record<string, unknown> = {}): ToolError {
  return { isError: true, content: [{ type: 'text', text }], structuredContent: { code, ...extra } }
}

/** A clock time in the user's zone, such as "3:40 PM". Falls back to UTC for a bad zone. */
export function formatTime(at: number, timezone: string, now = Date.now()): string {
  const sameDay = at - now < 20 * 3_600_000
  const options: Intl.DateTimeFormatOptions = sameDay
    ? { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }
    : { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }
  try {
    return new Intl.DateTimeFormat('en-US', { ...options, timeZone: timezone }).format(at)
  } catch {
    return new Intl.DateTimeFormat('en-US', { ...options, timeZone: 'UTC' }).format(at)
  }
}

export function minutesAgo(at: number, now = Date.now()): string {
  const minutes = Math.max(0, Math.round((now - at) / 60_000))
  return minutes === 0 ? 'just now' : minutes === 1 ? '1 minute ago' : `${minutes} minutes ago`
}
