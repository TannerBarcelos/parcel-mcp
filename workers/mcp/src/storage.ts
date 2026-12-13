export const hour = 3_600_000
export const day = 24 * hour
export type Kind = 'read' | 'add'
export type Mode = 'active' | 'recent'

export class AccountStorage {
  constructor(private readonly sql: SqlStorage) {
    sql.exec(`CREATE TABLE IF NOT EXISTS calls (kind TEXT NOT NULL, at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS calls_by_kind ON calls(kind, at);
      CREATE TABLE IF NOT EXISTS cache (mode TEXT PRIMARY KEY, body TEXT NOT NULL, fetched_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS blocks (kind TEXT PRIMARY KEY, until INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS additions (tracking TEXT PRIMARY KEY, at INTEGER NOT NULL, body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS activity (id INTEGER PRIMARY KEY, at INTEGER NOT NULL)`)
  }

  touch(now: number) {
    this.sql.exec('INSERT OR REPLACE INTO activity VALUES (1, ?)', now)
  }

  prune(now: number) {
    this.sql.exec("DELETE FROM calls WHERE (kind = 'read' AND at <= ?) OR at <= ?", now - hour, now - day)
    this.sql.exec('DELETE FROM blocks WHERE until <= ?', now)
    this.sql.exec('DELETE FROM additions WHERE at <= ?', now - day)
    this.sql.exec('DELETE FROM activity WHERE at <= ?', now - day)
    this.sql.exec('DELETE FROM cache WHERE NOT EXISTS (SELECT 1 FROM activity)')
  }

  lastActivity() {
    return this.sql.exec<{ at: number }>('SELECT at FROM activity').toArray()[0]?.at
  }

  budget(kind: Kind, limit: number, now: number) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 20) throw new Error('Invalid quota configuration')
    const window = kind === 'read' ? hour : day
    const block = this.sql.exec<{ until: number }>('SELECT until FROM blocks WHERE kind = ? AND until > ?', kind, now).toArray()[0]
    const calls = this.sql.exec<{ at: number }>('SELECT at FROM calls WHERE kind = ? AND at > ? ORDER BY at', kind, now - window).toArray()
    const retry = calls.length >= limit ? calls[calls.length - limit]!.at + window : 0
    const until = Math.max(block?.until ?? 0, retry)
    return { left: until ? 0 : limit - calls.length, until }
  }

  record(kind: Kind, now: number) {
    this.sql.exec('INSERT INTO calls VALUES (?, ?)', kind, now)
  }

  block(kind: Kind, now: number) {
    this.sql.exec('INSERT OR REPLACE INTO blocks VALUES (?, ?)', kind, now + (kind === 'read' ? hour : day))
  }

  cached(mode: Mode) {
    return this.sql.exec<{ body: string; fetched_at: number }>('SELECT body, fetched_at FROM cache WHERE mode = ?', mode).toArray()[0]
  }

  save(mode: Mode, body: string, now: number) {
    this.sql.exec('INSERT OR REPLACE INTO cache VALUES (?, ?, ?)', mode, body, now)
  }

  added(tracking: string, now: number) {
    return this.sql.exec<{ body: string }>('SELECT body FROM additions WHERE tracking = ? AND at > ?', tracking, now - day).toArray()[0]?.body
  }

  remember(tracking: string, body: string, now: number) {
    this.sql.exec('INSERT OR REPLACE INTO additions VALUES (?, ?, ?)', tracking, now, body)
  }
}
