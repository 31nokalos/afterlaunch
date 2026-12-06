// Afterlaunch configuration. Every definition used on the site lives here.
export const LAUNCHPADS = [
  // mode 'sample': 24 one-minute windows per UTC day (one per hour); 'full': every pool of the day, in chunks of chunkH hours
  { id: 'pump-fun', name: 'pump.fun', mode: 'sample', windowSec: 60, cap: 600, curve: true, color: '#3987e5' },
  { id: 'meteora-dbc', name: 'Meteora DBC', mode: 'full', chunkH: 1, cap: 300, curve: true, color: '#d95926' },
  { id: 'raydium-launchlab', name: 'Raydium LaunchLab', mode: 'full', chunkH: 3, cap: 300, curve: true, color: '#199e70' },
  { id: 'stonkfun', name: 'Stonk.fun', mode: 'full', chunkH: 2, cap: 300, curve: true, color: '#c98500' },
  { id: 'bags-fm', name: 'Bags', mode: 'full', chunkH: 6, cap: 300, curve: true, color: '#d55181' },
  { id: 'letsbonk-fun', name: 'LetsBonk.fun', mode: 'full', chunkH: 12, cap: 300, curve: true, color: '#008300' },
  { id: 'moonit', name: 'Moonit', mode: 'full', chunkH: 24, cap: 300, curve: true, color: '#9085e9' },
  { id: 'moonshot', name: 'Moonshot', mode: 'full', chunkH: 24, cap: 300, curve: true, color: '#e66767' },
  { id: 'boop-fun', name: 'boop.fun', mode: 'full', chunkH: 24, cap: 300, curve: true, color: '#8a8a85' },
];
export const LP = Object.fromEntries(LAUNCHPADS.map(l => [l.id, l]));

export const DEF = {
  // a token is "trading" in a launch-relative hour [launch + k h, launch + (k+1) h) when its pools traded at least this USD volume in it
  activityUsdPerHour: 100,
  thresholds: [10, 100, 1000],
  // a token's life ends at the end of its last trading hour before the first gap of this many hours without one
  dormantHours: 72,
  // the first FINE_HOURS hours after launch are measured from 5-minute candles (launch-aligned to +-2.5 min);
  // later hours from hourly candles, assigned to the launch-relative hour that contains the candle midpoint (+-30 min)
  fineHours: 25,
  fineSec: 300,
  fineLimit: 300,
  // "real liquidity" at a milestone: most-liquid-pool reserve >= X and token 24h volume >= Y
  liquidReserveUsd: 10000,
  liquidVol24Usd: 100,
  // snapshots at these ages (days); the day-1 snapshot also supplies graduation info before the day-4 measurement.
  // (Day 7/14 snapshots were dropped to keep D1 writes low: the account's 100k rows/day are shared with other projects.)
  milestones: [1],
  // OHLCV fetch checkpoints (days of age); a token's status at day N is final once age >= N + dormant gap
  fetchAgesDays: [4, 10, 17, 33],
  // megafilter only lists pools younger than ~7 days unless they are still active, so we only sample young cohorts
  maxSampleAgeDays: 6.85, // ~164h; pruning of inactive pools was observed from ~168-174h
  minSampleDelayH: 1, // wait this long after the UTC day ends before sampling it
  firstDay: '2026-11-30',
  lastDay: '2026-12-12', // last launch day that is sampled (API budget); tracking of sampled tokens continues
  // first launch day whose pump.fun minutes are drawn with SHA-256 (earlier days used FNV-1a, see LEGACY_WINDOWS_NOTE)
  sha256WindowsFrom: '2026-12-06',
  onchainEvery: 4, // 1 in N tracked tokens (by hash) gets the Solana RPC check
  // ranking rules for the leaderboard
  rankMinN: 100,
  rankMinCohorts: 3,
};

export const LEGACY_WINDOWS_NOTE = 'For launch days 30 Nov - 5 Dec 2026 the minute inside each hour came from an FNV-1a hash of "launchpad|day|hour". Those inputs differ only in their last characters, so the hash picked nearly the same minute for blocks of consecutive hours (for example 1 Dec: minute 30-34 in 20 of 24 hours). The sample is therefore 24 one-minute slices per day concentrated in 3-4 distinct minutes of the hour, not 24 independent random minutes. Launch days from 6 Dec 2026 use SHA-256.';

// Hard guard on CoinGecko usage (key shared with other projects): calls recorded from this day on, all sources
export const CG_BUDGET = { since: '2026-12-06', total: 63000, perDay: 4500 };

export const CG_BASE = 'https://pro-api.coingecko.com/api/v3';
export const DAY = 86400;
export const dayStr = ts => new Date(ts * 1000).toISOString().slice(0, 10);
export const dayStart = d => Date.parse(d + 'T00:00:00Z') / 1000;

// FNV-1a: used for the reproducible token subsample (input = random base58 mint addresses) and for legacy windows
export function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}
export async function sha256u32(str) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
  return new DataView(buf).getUint32(0);
}
// Minute offset of the sampling window inside a UTC hour. From sha256WindowsFrom on: SHA-256 of
// "afterlaunch-v2|launchpad|day|hour" (uniform, independent per hour). Earlier days: legacy FNV-1a (kept for reproducibility).
export async function windowOffsetSec(launchpad, day, hour, windowSec) {
  const span = 3600 - windowSec;
  if (day < DEF.sha256WindowsFrom) return Math.floor(fnv1a(`${launchpad}|${day}|${hour}`) / 2 ** 32 * span);
  return Math.floor((await sha256u32(`afterlaunch-v2|${launchpad}|${day}|${hour}`)) / 2 ** 32 * span);
}
