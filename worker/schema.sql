-- D1 schema for the pocketware Worker. Apply with: npx wrangler d1 execute pocketware --file worker/schema.sql
-- Gemini spend in micro-USD: reservations (positive) and true-ups (positive or negative).
CREATE TABLE IF NOT EXISTS ai_events (ts INTEGER NOT NULL, micro_usd INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS ix_ai_ts ON ai_events(ts);
-- Photos backed up in KV, so storage is known without listing KV (lists are a limited operation).
CREATE TABLE IF NOT EXISTS objects (name TEXT PRIMARY KEY, bytes INTEGER NOT NULL, ts INTEGER NOT NULL);
-- KV writes/deletes per UTC day (the Free plan allows 1,000 of each per day).
CREATE TABLE IF NOT EXISTS kv_ops (day TEXT NOT NULL, op TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (day, op));
-- Alerts already sent (one per key per month).
CREATE TABLE IF NOT EXISTS alerts (key TEXT PRIMARY KEY, ts INTEGER NOT NULL);
