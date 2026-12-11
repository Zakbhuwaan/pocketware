// Usage guards. The Workers Free plan cannot bill (over-limit calls just fail), so these exist to stop
// *before* Cloudflare's hard limits break the app, and to cap Gemini spend, which is billed by Google.
// Each check-and-record is one SQL statement, so concurrent requests can't both slip under a limit.

export interface Limits {
  aiMicroUsdPerMonth: number; // Gemini, paid from Google credits
  storageBytes: number;       // KV backups (Free plan: 1 GB)
  kvWritesPerDay: number;     // Free plan: 1,000/day
  kvDeletesPerDay: number;    // Free plan: 1,000/day
  maxPhotoBytes: number;
  credits: CreditPool;        // Google credits left to spend; AI stops before real money is used
}

/** Google credit grants (USD) with expiry dates, and what was spent before the ledger existed. */
export interface CreditPool { grants: { usd: number; expires: string }[]; since: string; usedBeforeUsd: number; marginUsd: number }

/**
 * Credits still usable, assuming Google spends the earliest-expiring grant first.
 * Expired grants contribute nothing, even if they had money left.
 */
export function creditsAvailableMicro(pool: CreditPool, usedMicro: number, now: Date) {
  let used = usedMicro + Math.round(pool.usedBeforeUsd * 1e6), available = 0, nextExpiry: string | null = null, expiringMicro = 0;
  for (const g of [...pool.grants].sort((a, b) => a.expires.localeCompare(b.expires))) {
    const amount = Math.round(g.usd * 1e6), take = Math.min(amount, used);
    used -= take;
    if (new Date(g.expires) > now) {
      available += amount - take;
      if (amount - take > 0 && (!nextExpiry || g.expires === nextExpiry)) { nextExpiry = g.expires; expiringMicro += amount - take; }
    }
  }
  return { available, nextExpiry, expiringMicro, spendable: Math.max(0, available - Math.round(pool.marginUsd * 1e6)) };
}

export const AI_CEILING_USD = 11;            // about one month of Google AI Pro credits
export const KV_FREE_STORAGE = 1_000_000_000;
export const KV_FREE_OPS_PER_DAY = 1_000;

export function limitsFrom(env: Record<string, unknown>): Limits {
  const num = (k: string, d: number) => { const v = Number(env[k]); return Number.isFinite(v) && v > 0 ? v : d; };
  const l: Limits = {
    aiMicroUsdPerMonth: Math.round(num('LIMIT_AI_USD_MONTH', 10) * 1e6),
    storageBytes: Math.round(num('LIMIT_STORAGE_MB', 900) * 1e6),
    kvWritesPerDay: num('LIMIT_KV_WRITES_DAY', 900),
    kvDeletesPerDay: num('LIMIT_KV_DELETES_DAY', 900),
    maxPhotoBytes: Math.round(num('LIMIT_MAX_PHOTO_MB', 3) * 1024 * 1024),
    credits: parsePool(env),
  };
  if (l.aiMicroUsdPerMonth > AI_CEILING_USD * 1e6) throw new Error(`LIMIT_AI_USD_MONTH may not exceed ${AI_CEILING_USD}`);
  if (l.storageBytes > KV_FREE_STORAGE || l.kvWritesPerDay > KV_FREE_OPS_PER_DAY || l.kvDeletesPerDay > KV_FREE_OPS_PER_DAY)
    throw new Error('Storage limits must stay within the Workers KV free allowance');
  return l;
}

function parsePool(env: Record<string, unknown>): CreditPool {
  let grants: CreditPool['grants'] = [];
  try { grants = JSON.parse(String(env.CREDIT_GRANTS ?? '[]')); } catch { throw new Error('CREDIT_GRANTS must be JSON: [{"usd":10,"expires":"2027-05-01"}]'); }
  if (!Array.isArray(grants) || grants.some((g) => !(g?.usd >= 0) || isNaN(Date.parse(g?.expires))))
    throw new Error('CREDIT_GRANTS entries need usd and an expires date');
  const since = String(env.CREDIT_SINCE ?? '2026-12-06');
  if (isNaN(Date.parse(since))) throw new Error('CREDIT_SINCE must be a date');
  const n = (k: string, d: number) => { const v = Number(env[k]); return Number.isFinite(v) && v >= 0 ? v : d; };
  return { grants, since, usedBeforeUsd: n('CREDIT_USED_BEFORE_USD', 0), marginUsd: n('CREDIT_MARGIN_USD', 2) };
}

const monthStart = (now: Date) => Math.floor(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1) / 1000);
const day = (now: Date) => now.toISOString().slice(0, 10);

export class Guards {
  constructor(private db: D1Database, private limits: Limits, private alert: (key: string, msg: string) => Promise<void>) {}

  async aiSpentMicroUsd(now = new Date()): Promise<number> {
    const r = await this.db.prepare('SELECT COALESCE(SUM(micro_usd), 0) AS s FROM ai_events WHERE ts >= ?').bind(monthStart(now)).first<{ s: number }>();
    return r?.s ?? 0;
  }

  async creditUsedMicro(): Promise<number> {
    const since = Math.floor(Date.parse(this.limits.credits.since) / 1000);
    const r = await this.db.prepare('SELECT COALESCE(SUM(micro_usd), 0) AS s FROM ai_events WHERE ts >= ?').bind(since).first<{ s: number }>();
    return r?.s ?? 0;
  }

  async credits(now = new Date()) { return creditsAvailableMicro(this.limits.credits, await this.creditUsedMicro(), now); }

  /** Reserves a worst-case estimate; false if it would pass the monthly cap or the credits left. */
  async reserveAi(estimate: number, now = new Date()): Promise<boolean> {
    const c = await this.credits(now);
    if (estimate > c.spendable) {
      await this.alert(`ai-credits-${day(now)}`,
        `Google credits nearly used up ($${(c.available / 1e6).toFixed(2)} left, keeping $${this.limits.credits.marginUsd} spare). AI is paused so no real money is spent.`);
      return false;
    }
    const r = await this.db.prepare(
      `INSERT INTO ai_events (ts, micro_usd) SELECT ?1, ?2
       WHERE (SELECT COALESCE(SUM(micro_usd), 0) FROM ai_events WHERE ts >= ?3) + ?2 <= ?4`,
    ).bind(Math.floor(now.getTime() / 1000), estimate, monthStart(now), this.limits.aiMicroUsdPerMonth).run();
    if (r.meta.changes === 1) return true;
    const spent = await this.aiSpentMicroUsd(now);
    await this.alert(`ai-cap-${day(now).slice(0, 7)}`,
      `AI budget reached: $${(spent / 1e6).toFixed(2)} of $${(this.limits.aiMicroUsdPerMonth / 1e6).toFixed(2)} this month. Enhancement paused until the 1st.`);
    return false;
  }

  /** Replaces a reservation with the real cost. */
  async settleAi(reserved: number, actual: number, now = new Date()): Promise<void> {
    if (actual !== reserved)
      await this.db.prepare('INSERT INTO ai_events (ts, micro_usd) VALUES (?, ?)').bind(Math.floor(now.getTime() / 1000), actual - reserved).run();
    const spent = await this.aiSpentMicroUsd(now);
    if (spent >= this.limits.aiMicroUsdPerMonth * 0.8)
      await this.alert(`ai-warn-${day(now).slice(0, 7)}`,
        `AI budget at ${Math.round((spent / this.limits.aiMicroUsdPerMonth) * 100)}%: $${(spent / 1e6).toFixed(2)} this month.`);
  }

  /** Counts one KV write or delete for today; false once today's allowance is used. */
  async takeKvOp(op: 'write' | 'delete', now = new Date()): Promise<boolean> {
    const limit = op === 'write' ? this.limits.kvWritesPerDay : this.limits.kvDeletesPerDay;
    const r = await this.db.prepare(
      `INSERT INTO kv_ops (day, op, n) VALUES (?1, ?2, 1)
       ON CONFLICT(day, op) DO UPDATE SET n = n + 1 WHERE n < ?3`,
    ).bind(day(now), op, limit).run();
    return r.meta.changes === 1;
  }

  /** Reserves space for a new photo; 'exists' if it is already backed up (same content hash). */
  async reserveObject(name: string, bytes: number, now = new Date()): Promise<'ok' | 'exists' | 'full'> {
    if (await this.db.prepare('SELECT 1 FROM objects WHERE name = ?').bind(name).first()) return 'exists';
    const r = await this.db.prepare(
      `INSERT INTO objects (name, bytes, ts) SELECT ?1, ?2, ?3
       WHERE (SELECT COALESCE(SUM(bytes), 0) FROM objects) + ?2 <= ?4
       ON CONFLICT(name) DO NOTHING`,
    ).bind(name, bytes, Math.floor(now.getTime() / 1000), this.limits.storageBytes).run();
    if (r.meta.changes === 1) return 'ok';
    if (await this.db.prepare('SELECT 1 FROM objects WHERE name = ?').bind(name).first()) return 'exists';
    await this.alert(`storage-full-${day(now).slice(0, 7)}`, 'Backup storage is full (free allowance). Delete photos to back up new ones.');
    return 'full';
  }

  releaseObject(name: string) { return this.db.prepare('DELETE FROM objects WHERE name = ?').bind(name).run(); }

  async usage(now = new Date()) {
    const [ai, st, ops, cr] = await Promise.all([
      this.aiSpentMicroUsd(now),
      this.db.prepare('SELECT COALESCE(SUM(bytes), 0) AS b, COUNT(*) AS n FROM objects').first<{ b: number; n: number }>(),
      this.db.prepare('SELECT op, n FROM kv_ops WHERE day = ?').bind(day(now)).all<{ op: string; n: number }>(),
      this.credits(now),
    ]);
    const today = Object.fromEntries(ops.results.map((r) => [r.op, r.n]));
    return {
      ai: { spentUsd: ai / 1e6, limitUsd: this.limits.aiMicroUsdPerMonth / 1e6 },
      credits: { leftUsd: cr.available / 1e6, spendableUsd: cr.spendable / 1e6, nextExpiry: cr.nextExpiry, expiringUsd: cr.expiringMicro / 1e6 },
      storage: { bytes: st?.b ?? 0, photos: st?.n ?? 0, limitBytes: this.limits.storageBytes },
      kvToday: { writes: today.write ?? 0, writeLimit: this.limits.kvWritesPerDay, deletes: today.delete ?? 0, deleteLimit: this.limits.kvDeletesPerDay },
    };
  }
}
