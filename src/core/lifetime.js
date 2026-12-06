// Token lifetime measured from launch time. Pure functions (unit tested).
//
// A token's activity is split into launch-relative hours: hour k = [launch + k h, launch + (k+1) h).
// Its volume in hour k is the sum over all of its pools (launch pool / bonding curve AND graduation pool):
//  - hours fully covered by 5-minute candles (first DEF.fineHours hours) use those, each candle assigned by its start
//    (candles that started before launch belong to hour 0): launch-aligned to +-2.5 minutes;
//  - other hours use hourly clock candles: the candle that contains the launch time belongs to hour 0 (all of its
//    volume happened after launch), any other candle to the hour that contains its midpoint (+-30 minutes).
// Candles: [[ts, o, h, l, c, volumeUsd], ...] as returned by CoinGecko OHLCV.

// pools: [{ hourly: candles, fine: candles|null, fineFrom: ts, fineTo: ts }]
// Returns a Map k -> USD volume (k >= 0).
export function launchHourVolumes(createdTs, pools) {
  const vol = new Map();
  const add = (k, v) => { if (v > 0) vol.set(k, (vol.get(k) || 0) + v); };
  for (const p of pools) {
    let kFrom = Infinity, kTo = -Infinity; // fine-covered hours [kFrom, kTo)
    if (p.fine) {
      kFrom = Math.max(0, Math.ceil((p.fineFrom - createdTs) / 3600));
      kTo = Math.floor((p.fineTo - createdTs) / 3600);
      for (const c of p.fine) {
        const s = +c[0], k = s <= createdTs ? 0 : Math.floor((s - createdTs) / 3600);
        if (k >= kFrom && k < kTo && s < p.fineTo) add(k, +c[5]);
      }
    }
    for (const c of p.hourly || []) {
      const s = +c[0];
      if (s + 3600 <= createdTs) continue; // before launch (should not happen)
      const k = s <= createdTs ? 0 : Math.max(0, Math.floor((s + 1800 - createdTs) / 3600));
      if (k >= kFrom && k < kTo) continue; // covered by fine candles
      add(k, +c[5]);
    }
  }
  return vol;
}

// Does this pool need 5-minute candles? Only if a clock candle other than the launch candle, starting within the
// fine horizon, has at least half the smallest threshold (two such candles can share one launch-relative hour).
export function needsFine(hourly, createdTs, fineHours, minThr) {
  return (hourly || []).some(c => +c[0] > createdTs && +c[0] < createdTs + fineHours * 3600 && +c[5] >= minThr / 2);
}

// Lifetime from launch-hour volumes. Returns { lifeH, ended }: lifeH = end of the last trading hour (integer hours)
// before the first gap of >= gapH hours without one; ended = that gap was observed (else right-censored).
export function lifetimeFromHours(vol, obsAgeH, thr, gapH = 72) {
  const ks = [...vol.entries()].filter(([k, v]) => v >= thr && k < obsAgeH).map(([k]) => k).sort((a, b) => a - b);
  let prevEnd = 0, ended = false;
  for (const k of ks) {
    if (k - prevEnd >= gapH) { ended = true; break; }
    prevEnd = k + 1;
  }
  const lifeH = Math.min(prevEnd, Math.max(0, Math.ceil(obsAgeH)));
  if (!ended && obsAgeH - lifeH >= gapH) ended = true;
  return { lifeH, ended };
}

// Survival record for Kaplan-Meier: event at lifeH if ended; else censored at ageAtObs - gapH,
// the age up to which the status of every token is fully determined (independent of the outcome).
export function kmRecord(lifeH, ended, ageAtObsH, gapH = 72) {
  if (ended) return { t: lifeH, event: 1 };
  return { t: Math.max(ageAtObsH - gapH, 0), event: 0 };
}

export function summarizeHours(vol) {
  let first24 = 0, peak = 0;
  for (const [k, v] of vol) { if (k < 24) first24 += v; if (v > peak) peak = v; }
  return { first24, peak };
}

// compact JSON of launch-hour volumes (rounded USD, only hours with >= $1) so lifetimes can be recomputed later
export function packHours(vol) {
  const o = {};
  for (const [k, v] of [...vol.entries()].sort((a, b) => a[0] - b[0])) if (v >= 1) o[k] = Math.round(v);
  return JSON.stringify(o);
}
export function unpackHours(s) {
  const m = new Map();
  if (!s) return m;
  for (const [k, v] of Object.entries(JSON.parse(s))) m.set(+k, v);
  return m;
}
