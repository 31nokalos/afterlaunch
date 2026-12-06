// Afterlaunch configuration. Every definition used on the site lives here.
export const LAUNCHPADS = [
  // mode 'sample': random 1-minute windows (one per UTC hour); 'full': every pool of the day, in chunks of chunkH hours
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
  // a token is "trading" in an hour when its CoinGecko hourly candle has at least this USD volume
  activityUsdPerHour: 100,
  thresholds: [10, 100, 1000],
  // a token's life ends at the last trading hour before the first dormant gap of this many hours
  dormantHours: 72,
  // "real liquidity" at a milestone: most-liquid-pool reserve >= X and token 24h volume >= Y
  liquidReserveUsd: 10000,
  liquidVol24Usd: 100,
  milestones: [1, 7, 14, 30],
  // OHLCV fetch checkpoints (days of age); token status at day N is final once age >= N + dormant gap
  fetchAgesDays: [4, 10, 17, 33],
  // megafilter only lists pools younger than ~7 days unless they are still active, so we only sample young cohorts
  maxSampleAgeDays: 6.85, // ~164h; pruning of inactive pools was observed from ~168-174h
  minSampleDelayH: 1, // wait this long after the UTC day ends before sampling it
  firstDay: '2026-11-30',
  onchainEvery: 4, // 1 in N tracked tokens (by hash) gets the Solana RPC check
};

export const CG_BASE = 'https://pro-api.coingecko.com/api/v3';
export const DAY = 86400;
export const dayStr = ts => new Date(ts * 1000).toISOString().slice(0, 10);
export const dayStart = d => Date.parse(d + 'T00:00:00Z') / 1000;

export function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}
// deterministic pseudo-random minute offset per launchpad/day/hour (reproducible sampling frame)
export function windowOffsetSec(launchpad, day, hour, windowSec) {
  const r = fnv1a(`${launchpad}|${day}|${hour}`) / 2 ** 32;
  return Math.floor(r * (3600 - windowSec));
}
