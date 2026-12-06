-- Afterlaunch schema v2 (Cloudflare D1 / SQLite). Designed for the D1 free tier (100k rows written per day):
-- only sampled tokens are stored, enumeration results are kept per window (one row), milestone snapshots are
-- columns on the token row, and secondary indexes are few (every index entry written counts as a row written).
CREATE TABLE IF NOT EXISTS cohorts (
  launchpad TEXT NOT NULL,
  day TEXT NOT NULL,                 -- UTC launch day YYYY-MM-DD
  mode TEXT NOT NULL,                -- 'full' (every pool enumerated) | 'sample' (one-minute windows)
  windows_total INTEGER NOT NULL,
  windows_done INTEGER NOT NULL DEFAULT 0,
  frame_seconds INTEGER NOT NULL,    -- seconds of the day covered by the sampling frame
  pools_found INTEGER NOT NULL DEFAULT 0,
  sample_n INTEGER,                  -- tokens selected for tracking
  window_rule TEXT,                  -- how window minutes were chosen ('fnv1a-legacy' | 'sha256' | 'full')
  status TEXT NOT NULL DEFAULT 'sampling', -- sampling | tracking | skipped
  note TEXT,
  created_ts INTEGER NOT NULL,
  finalized_ts INTEGER,
  PRIMARY KEY (launchpad, day)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS windows (
  id TEXT PRIMARY KEY,               -- launchpad|start_ts[|end_ts]
  launchpad TEXT NOT NULL,
  day TEXT NOT NULL,
  start_ts INTEGER NOT NULL,
  end_ts INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', -- pending | done | split
  pages INTEGER,
  pools_found INTEGER,
  cand TEXT,                         -- JSON: the lowest-hash pools of this window (candidates for the tracked sample)
  fetched_ts INTEGER,
  err TEXT
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS tokens (
  address TEXT PRIMARY KEY,
  launchpad TEXT NOT NULL,
  day TEXT NOT NULL,
  pool TEXT NOT NULL,                -- launch pool (bonding curve)
  created_ts INTEGER NOT NULL,
  name TEXT,
  quote TEXT,
  first_reserve REAL,
  h INTEGER NOT NULL,                -- FNV-1a hash of the mint address (reproducible subsample)
  onchain_sample INTEGER NOT NULL DEFAULT 0,
  -- lifetime from launch-pool + graduation-pool OHLCV, launch-relative hours
  obs_ts INTEGER,                    -- when OHLCV was last fetched
  hv TEXT,                           -- JSON {launch hour k: USD volume}
  fine INTEGER,                      -- number of pools for which 5-minute candles were used
  pools_used INTEGER,                -- 1 = launch pool only, 2 = launch + graduation pool
  first24_vol REAL,
  peak_hour_vol REAL,
  life10_h REAL, life100_h REAL, life1000_h REAL,
  gap10 INTEGER, gap100 INTEGER, gap1000 INTEGER,  -- 1 if a >= 72h dormant gap was observed (lifetime ended)
  next_fetch_ts INTEGER,
  fetches INTEGER NOT NULL DEFAULT 0,
  ohlcv_err TEXT,
  -- CoinGecko token snapshots (tokens/multi)
  grad INTEGER, grad_ts INTEGER, grad_pool TEXT, grad_pct REAL,
  snap_ts INTEGER, snap_reserve REAL, snap_vol24 REAL, snap_top_dex TEXT,
  liq TEXT,                          -- JSON {milestone: [taken_ts, age_h, reserve_usd, vol24]}
  next_snap INTEGER,                 -- next milestone to take (0 = first look), NULL = done
  next_snap_ts INTEGER,
  -- Solana RPC checks
  mint_auth INTEGER, freeze_auth INTEGER, top10_pct REAL, holders_n INTEGER, pda_pct REAL, rpc_ts INTEGER, rpc_err TEXT
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS tokens_lp_day ON tokens(launchpad, day);
CREATE INDEX IF NOT EXISTS tokens_due ON tokens(next_fetch_ts) WHERE next_fetch_ts IS NOT NULL;
CREATE INDEX IF NOT EXISTS tokens_snapdue ON tokens(next_snap_ts) WHERE next_snap_ts IS NOT NULL;
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT, updated_ts INTEGER) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS calls (day TEXT NOT NULL, api TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(day, api)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS runs (id INTEGER PRIMARY KEY AUTOINCREMENT, started_ts INTEGER, ended_ts INTEGER, source TEXT, cg_calls INTEGER, rpc_calls INTEGER, rows_written INTEGER, summary TEXT);
