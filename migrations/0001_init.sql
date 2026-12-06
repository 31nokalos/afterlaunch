-- Afterlaunch schema (Cloudflare D1 / SQLite)
CREATE TABLE IF NOT EXISTS cohorts (
  launchpad TEXT NOT NULL,
  day TEXT NOT NULL,                 -- UTC launch day YYYY-MM-DD
  mode TEXT NOT NULL,                -- 'full' (every pool enumerated) | 'sample' (random time windows)
  windows_total INTEGER NOT NULL,
  windows_done INTEGER NOT NULL DEFAULT 0,
  frame_seconds INTEGER NOT NULL,    -- seconds of the day covered by the sampling frame
  pools_found INTEGER NOT NULL DEFAULT 0,
  tokens_found INTEGER NOT NULL DEFAULT 0,
  sample_n INTEGER,                  -- tokens selected for tracking
  status TEXT NOT NULL DEFAULT 'sampling', -- sampling | tracking | skipped
  note TEXT,
  created_ts INTEGER NOT NULL,
  finalized_ts INTEGER,
  PRIMARY KEY (launchpad, day)
);
CREATE TABLE IF NOT EXISTS windows (
  id TEXT PRIMARY KEY,               -- launchpad|start_ts
  launchpad TEXT NOT NULL,
  day TEXT NOT NULL,
  start_ts INTEGER NOT NULL,
  end_ts INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', -- pending | done | capped | error
  pages INTEGER,
  pools_found INTEGER,
  fetched_ts INTEGER,
  err TEXT
);
CREATE INDEX IF NOT EXISTS windows_pending ON windows(status, start_ts);
CREATE TABLE IF NOT EXISTS tokens (
  address TEXT PRIMARY KEY,
  launchpad TEXT NOT NULL,
  day TEXT NOT NULL,
  pool TEXT NOT NULL,
  created_ts INTEGER NOT NULL,
  name TEXT,
  quote TEXT,
  first_reserve REAL,
  h INTEGER NOT NULL,                -- FNV-1a hash of address, used for reproducible subsampling
  in_sample INTEGER NOT NULL DEFAULT 0,
  onchain_sample INTEGER NOT NULL DEFAULT 0,
  -- lifetime from CoinGecko hourly token OHLCV
  obs_ts INTEGER,                    -- when OHLCV was last fetched
  candles INTEGER,
  first24_vol REAL,                  -- USD volume in candles starting < 24h after launch
  peak_hour_vol REAL,
  life10_h REAL, life100_h REAL, life1000_h REAL,   -- lifetime (hours) for thresholds $10/$100/$1000 per hour
  gap10 INTEGER, gap100 INTEGER, gap1000 INTEGER,     -- 1 if a >=72h dormant gap was observed (lifetime ended)
  next_fetch_ts INTEGER,
  fetches INTEGER NOT NULL DEFAULT 0,
  ohlcv_err TEXT,
  -- latest CoinGecko token snapshot
  grad INTEGER, grad_ts INTEGER, grad_pool TEXT, grad_pct REAL,
  snap_ts INTEGER, snap_reserve REAL, snap_vol24 REAL, snap_top_dex TEXT,
  -- Solana RPC checks
  mint_auth INTEGER, freeze_auth INTEGER, top10_pct REAL, holders_n INTEGER, pda_pct REAL, rpc_ts INTEGER, rpc_err TEXT
);
CREATE INDEX IF NOT EXISTS tokens_lp_day ON tokens(launchpad, day);
CREATE INDEX IF NOT EXISTS tokens_due ON tokens(in_sample, next_fetch_ts);
CREATE TABLE IF NOT EXISTS snapshots (
  address TEXT NOT NULL,
  milestone INTEGER NOT NULL,        -- 0 = first look after sampling, 1/7/14/30 = day-N milestone
  taken_ts INTEGER NOT NULL,
  age_h REAL NOT NULL,
  reserve_usd REAL,                  -- reserve_in_usd of the token's most liquid pool
  vol24 REAL,                        -- token 24h USD volume
  top_pool TEXT, top_dex TEXT,
  grad INTEGER,
  PRIMARY KEY (address, milestone)
);
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT, updated_ts INTEGER);
CREATE TABLE IF NOT EXISTS calls (day TEXT NOT NULL, api TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(day, api));
CREATE TABLE IF NOT EXISTS runs (id INTEGER PRIMARY KEY AUTOINCREMENT, started_ts INTEGER, ended_ts INTEGER, source TEXT, cg_calls INTEGER, rpc_calls INTEGER, summary TEXT);
