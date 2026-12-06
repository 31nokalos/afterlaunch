// Lifetime of a token from hourly OHLCV candles. Pure functions (unit tested).
// candles: [[ts, o, h, l, c, volumeUsd], ...] hourly, any order. createdTs, obsTs in seconds.
// Returns { lifeH, ended } where lifeH = hours from launch to the end of the last "trading hour"
// (candle volume >= thr) before the first dormant gap of >= gapH hours; ended = true if that gap was observed.
// If ended is false the lifetime is right-censored: we only know the token was still alive.
export function lifetime(candles, createdTs, obsTs, thr, gapH = 72) {
  const act = candles.filter(c => +c[5] >= thr).map(c => +c[0]).sort((a, b) => a - b);
  const gap = gapH * 3600;
  let lastEnd = null; // end of last active candle in the current alive streak
  let gapSeen = false;
  for (const t of act) {
    const start = Math.max(t, createdTs);
    const ref = lastEnd ?? createdTs;
    if (start - ref >= gap) { gapSeen = true; break; } // dormant gap observed: life ended at ref
    lastEnd = Math.max(t + 3600, lastEnd ?? 0);
  }
  const end = lastEnd ?? createdTs;
  const ended = gapSeen || obsTs - end >= gap;
  return { lifeH: Math.max(0, (Math.min(end, obsTs) - createdTs) / 3600), ended };
}

// Survival record for Kaplan-Meier: event at lifeH if ended; else censored at (obs - created)/3600 - gapH,
// the age up to which the status of every token is fully determined (non-informative censoring).
export function kmRecord(lifeH, ended, ageAtObsH, gapH = 72) {
  if (ended) return { t: lifeH, event: 1 };
  const c = ageAtObsH - gapH;
  return { t: Math.max(c, 0), event: 0 };
}

export function summarizeCandles(candles, createdTs) {
  let first24 = 0, peak = 0;
  for (const c of candles) {
    const v = +c[5];
    if (+c[0] < createdTs + 24 * 3600) first24 += v;
    if (v > peak) peak = v;
  }
  return { first24, peak };
}
