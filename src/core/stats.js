// Aggregates the D1/SQLite tables into the JSON the site renders. Heavy lifting is done in SQL so the
// Worker stays inside the free-plan CPU budget; Kaplan-Meier runs on grouped counts.
import { LAUNCHPADS, LP, DEF, DAY } from './config.js';
import { kaplanMeierGrouped, survivalAt, medianSurvival, wilson } from './km.js';

const CEIL = x => `(CAST(${x} AS INTEGER) + ((${x}) > CAST(${x} AS INTEGER)))`;
const AGE_OBS_H = `((obs_ts - created_ts) / 3600.0)`;
export const CURVE_POINTS_H = [0, 1, 2, 3, 6, 12, 24, 36, 48, 72, 96, 120, 144, 168, 240, 336, 504, 720];
export const DAY_MARKS = [1, 3, 7, 14, 30];

// SQL fragments for "status at day N is known" and "alive at day N" under threshold thr
export function knownAt(thr, hours) {
  return `(gap${thr}=1 OR ${AGE_OBS_H} - ${DEF.dormantHours} >= ${hours})`;
}
export function aliveAt(thr, hours) {
  return `((gap${thr}=1 AND life${thr}_h > ${hours}) OR (gap${thr}=0 AND ${AGE_OBS_H} - ${DEF.dormantHours} >= ${hours}))`;
}

export async function computeStats(db, nowTs = Math.floor(Date.now() / 1000)) {
  const out = { generated_ts: nowTs, definitions: { ...DEF }, curve_points_h: CURVE_POINTS_H, launchpads: [], cohorts: [], calls: {}, notes: [] };

  // ---- API usage
  for (const r of await db.all('SELECT api, SUM(n) n FROM calls GROUP BY api', [])) { const k = r.api.replace(/-local$/, ''); out.calls[k] = (out.calls[k] || 0) + r.n; }

  // ---- cohorts and sampling frame
  const cohorts = await db.all('SELECT * FROM cohorts ORDER BY day, launchpad', []);
  const perCohort = await db.all(`SELECT launchpad, day, COUNT(*) tracked, SUM(obs_ts IS NOT NULL) fetched,
      MIN(obs_ts) first_obs, MAX(obs_ts) last_obs, MIN(snap_ts) first_snap, MAX(snap_ts) last_snap,
      ${DAY_MARKS.map(n => `SUM(${knownAt(100, n * 24)}) k${n}, SUM(${aliveAt(100, n * 24)}) a${n}`).join(', ')},
      SUM(grad IS NOT NULL) grad_known, SUM(grad=1) grad_n,
      SUM(grad=1 AND grad_ts - created_ts <= 86400) grad1, SUM(grad IS NOT NULL AND (snap_ts - created_ts >= 86400 OR (grad=1 AND grad_ts - created_ts <= 86400))) grad1_known,
      SUM(grad=1 AND grad_ts - created_ts <= 60) grad_instant
    FROM tokens WHERE in_sample=1 GROUP BY launchpad, day`, []);
  const pcMap = Object.fromEntries(perCohort.map(r => [r.launchpad + '|' + r.day, r]));
  const liq = await db.all(`SELECT t.launchpad, t.day, s.milestone, COUNT(*) n,
      SUM(s.reserve_usd >= ${DEF.liquidReserveUsd} AND s.vol24 >= ${DEF.liquidVol24Usd}) k,
      MIN(s.taken_ts) t0, MAX(s.taken_ts) t1, MIN(s.age_h) age_min, MAX(s.age_h) age_max
    FROM snapshots s JOIN tokens t ON t.address=s.address WHERE t.in_sample=1 GROUP BY t.launchpad, t.day, s.milestone`, []);
  const liqMap = {};
  for (const r of liq) (liqMap[r.launchpad + '|' + r.day] ||= {})[r.milestone] = r;

  for (const c of cohorts) {
    if (c.status === 'skipped') continue;
    const pc = pcMap[c.launchpad + '|' + c.day] || {};
    const lp = LP[c.launchpad];
    const est = c.mode === 'sample' && c.frame_seconds ? Math.round(c.pools_found * DAY / c.frame_seconds) : c.pools_found;
    const day = {};
    for (const n of DAY_MARKS) {
      const k = pc['k' + n] || 0, a = pc['a' + n] || 0;
      day[n] = { known: k, alive: a, complete: pc.tracked > 0 && k === pc.tracked, ...(k ? wilson(a, k) : {}) };
    }
    const lq = {};
    for (const [m, r] of Object.entries(liqMap[c.launchpad + '|' + c.day] || {})) lq[m] = { n: r.n, k: r.k, p: r.n ? r.k / r.n : null, taken_from: r.t0, taken_to: r.t1, age_min_h: r.age_min, age_max_h: r.age_max };
    out.cohorts.push({
      launchpad: c.launchpad, day: c.day, mode: c.mode, status: c.status,
      windows: c.windows_total, windows_done: c.windows_done, frame_seconds: c.frame_seconds,
      pools_found: c.pools_found, tokens_found: c.tokens_found, launches_est: est, launches_is_estimate: c.mode === 'sample',
      tracked: pc.tracked || 0, ohlcv_fetched: pc.fetched || 0, first_obs: pc.first_obs, last_obs: pc.last_obs,
      alive: day, liquidity: lq,
      graduation: lp?.curve ? { known: pc.grad_known || 0, graduated: pc.grad_n || 0, by_day1: pc.grad1 || 0, by_day1_known: pc.grad1_known || 0, instant: pc.grad_instant || 0 } : null,
    });
  }

  // ---- Kaplan-Meier per launchpad and threshold
  const kmRows = {};
  for (const thr of DEF.thresholds) {
    const rows = await db.all(`SELECT launchpad, gap${thr} ev,
        CASE WHEN gap${thr}=1 THEN ${CEIL(`life${thr}_h`)} ELSE CAST(${AGE_OBS_H} - ${DEF.dormantHours} AS INTEGER) END t,
        COUNT(*) n
      FROM tokens WHERE in_sample=1 AND obs_ts IS NOT NULL AND life${thr}_h IS NOT NULL GROUP BY launchpad, ev, t`, []);
    for (const r of rows) {
      const g = ((kmRows[thr] ||= {})[r.launchpad] ||= {});
      const e = (g[r.t] ||= { t: r.t, d: 0, c: 0 });
      if (r.ev) e.d += r.n; else e.c += r.n;
    }
  }
  const lpAgg = Object.fromEntries((await db.all(`SELECT launchpad, COUNT(*) tracked, SUM(obs_ts IS NOT NULL) fetched,
      SUM(life100_h IS NOT NULL AND life100_h = 0) never100, SUM(gap100 IS NOT NULL) n100,
      SUM(grad IS NOT NULL) grad_known, SUM(grad=1) grad_n, SUM(grad=1 AND grad_ts - created_ts <= 60) grad_instant,
      SUM(grad=1 AND grad_ts - created_ts <= 600) grad_10m, SUM(grad=1 AND snap_reserve < 100) grad_lowliq, SUM(grad=1 AND snap_reserve >= 10000) grad_liq10k,
      SUM(grad=1 AND grad_ts - created_ts <= 86400) grad1, SUM(grad IS NOT NULL AND (snap_ts - created_ts >= 86400 OR (grad=1 AND grad_ts - created_ts <= 86400))) grad1_known,
      MIN(created_ts) first_created, MAX(created_ts) last_created, MIN(obs_ts) first_obs, MAX(obs_ts) last_obs
    FROM tokens WHERE in_sample=1 GROUP BY launchpad`, [])).map(r => [r.launchpad, r]));
  const medFirst = {};
  for (const lp of LAUNCHPADS) {
    const rows = await db.all('SELECT first24_vol v FROM tokens WHERE in_sample=1 AND launchpad=? AND first24_vol IS NOT NULL ORDER BY first24_vol', [lp.id]);
    medFirst[lp.id] = rows.length ? rows[Math.floor((rows.length - 1) / 2)].v : null;
  }
  const liqLp = await db.all(`SELECT t.launchpad, s.milestone, COUNT(*) n, SUM(s.reserve_usd >= ${DEF.liquidReserveUsd} AND s.vol24 >= ${DEF.liquidVol24Usd}) k, MIN(s.age_h) amin, MAX(s.age_h) amax, MAX(s.taken_ts) t1
    FROM snapshots s JOIN tokens t ON t.address=s.address WHERE t.in_sample=1 GROUP BY t.launchpad, s.milestone`, []);

  for (const lp of LAUNCHPADS) {
    const agg = lpAgg[lp.id];
    const cs = out.cohorts.filter(c => c.launchpad === lp.id);
    const entry = { id: lp.id, name: lp.name, color: lp.color, mode: lp.mode, cohorts: cs.length, tracked: agg?.tracked || 0, ohlcv_fetched: agg?.fetched || 0 };
    const sampledDays = cs.filter(c => c.windows_done >= c.windows && c.windows > 0);
    entry.launches_per_day = sampledDays.length ? Math.round(sampledDays.reduce((a, c) => a + c.launches_est, 0) / sampledDays.length) : null;
    entry.launches_is_estimate = lp.mode === 'sample';
    entry.km = {};
    for (const thr of DEF.thresholds) {
      const grouped = Object.values(kmRows[thr]?.[lp.id] || {});
      if (!grouped.length) continue;
      const km = kaplanMeierGrouped(grouped);
      const pts = {};
      for (const h of CURVE_POINTS_H) {
        const st = survivalAt(km, h);
        if (st) pts[h] = { s: round(st.s), lo: round(st.lo), hi: round(st.hi), at_risk: grouped.filter(g => g.t >= h).reduce((a, g) => a + g.d + (g.t > 0 ? g.c : 0), 0) };
      }
      entry.km[thr] = { n: km.n, events: km.events, max_t: km.maxT, median_h: medianSurvival(km), points: pts,
        steps: thr === DEF.activityUsdPerHour ? km.steps.filter(s => s.t <= 720).map(s => [s.t, round(s.s), round(s.lo), round(s.hi)]) : undefined };
    }
    // pooled share alive at day N over cohorts whose day-N status is fully known (exact, reproducible proportion)
    entry.day = {};
    for (const n of DAY_MARKS) {
      const full = cs.filter(c => c.alive[n]?.complete && c.windows_done >= c.windows);
      const k = full.reduce((a, c) => a + c.alive[n].alive, 0), nn = full.reduce((a, c) => a + c.alive[n].known, 0);
      entry.day[n] = nn ? { ...wilson(k, nn), cohorts: full.map(c => c.day) } : null;
    }
    // first-hour survival: share with a qualifying trading hour ending > 1h after launch, over all tokens with known status at 1h
    entry.hour1 = null;
    {
      const r = await db.all(`SELECT SUM(${knownAt(100, 1)}) k, SUM(${aliveAt(100, 1)}) a FROM tokens WHERE in_sample=1 AND launchpad=? AND obs_ts IS NOT NULL`, [lp.id]);
      if (r[0]?.k) entry.hour1 = wilson(r[0].a, r[0].k);
    }
    entry.never_traded_100 = agg?.n100 ? wilson(agg.never100, agg.n100) : null;
    entry.median_first24_vol = medFirst[lp.id];
    entry.graduation = lp.curve && agg?.grad_known ? { known: agg.grad_known, graduated: agg.grad_n, share: agg.grad_n / agg.grad_known, by_day1: agg.grad1_known ? wilson(agg.grad1, agg.grad1_known) : null, instant: agg.grad_instant, instant_share_of_grads: agg.grad_n ? agg.grad_instant / agg.grad_n : null, within10m: agg.grad_10m, low_liquidity_now: agg.grad_lowliq, liquid10k_now: agg.grad_liq10k } : null;
    entry.liquidity = Object.fromEntries(liqLp.filter(r => r.launchpad === lp.id).map(r => [r.milestone, { n: r.n, k: r.k, ...wilson(r.k, r.n), age_min_h: r.amin, age_max_h: r.amax, taken_to: r.t1 }]));
    entry.first_created = agg?.first_created; entry.last_created = agg?.last_created;
    out.launchpads.push(entry);
  }

  // ---- on-chain (Solana RPC) correlation
  const oc = await db.all(`SELECT launchpad, COUNT(*) n, SUM(mint_auth=1) mint_on, SUM(freeze_auth=1) freeze_on,
      AVG(top10_pct) avg_top10 FROM tokens WHERE rpc_ts IS NOT NULL AND rpc_err IS NULL GROUP BY launchpad`, []);
  const buckets = [[0, 10], [10, 20], [20, 35], [35, 101]];
  const bk = await db.all(`SELECT CASE ${buckets.map(([a, b], i) => `WHEN top10_pct >= ${a} AND top10_pct < ${b} THEN ${i}`).join(' ')} END b,
      COUNT(*) n, SUM(${knownAt(100, 24)}) k1, SUM(${aliveAt(100, 24)}) a1, SUM(${knownAt(100, 72)}) k3, SUM(${aliveAt(100, 72)}) a3,
      SUM(mint_auth=1) mint_on, SUM(freeze_auth=1) freeze_on
    FROM tokens WHERE rpc_ts IS NOT NULL AND rpc_err IS NULL AND obs_ts IS NOT NULL GROUP BY b ORDER BY b`, []);
  const auth = await db.all(`SELECT (mint_auth=1 OR freeze_auth=1) any_auth, COUNT(*) n, SUM(${knownAt(100, 24)}) k1, SUM(${aliveAt(100, 24)}) a1
    FROM tokens WHERE rpc_ts IS NOT NULL AND rpc_err IS NULL AND obs_ts IS NOT NULL GROUP BY any_auth`, []);
  const ages = await db.all(`SELECT MIN((rpc_ts-created_ts)/3600.0) amin, MAX((rpc_ts-created_ts)/3600.0) amax, MIN(rpc_ts) t0, MAX(rpc_ts) t1, COUNT(*) n FROM tokens WHERE rpc_ts IS NOT NULL AND rpc_err IS NULL`, []);
  out.onchain = {
    per_launchpad: oc.map(r => ({ ...r, avg_top10: round(r.avg_top10, 2) })),
    top10_buckets: bk.filter(r => r.b !== null).map(r => ({ range: buckets[r.b], n: r.n, day1: r.k1 ? wilson(r.a1, r.k1) : null, day3: r.k3 ? wilson(r.a3, r.k3) : null })),
    authority: auth.map(r => ({ any_authority: !!r.any_auth, n: r.n, day1: r.k1 ? wilson(r.a1, r.k1) : null })),
    measured: ages[0] || null,
  };
  out.totals = {
    tracked: out.launchpads.reduce((a, l) => a + l.tracked, 0),
    ohlcv_fetched: out.launchpads.reduce((a, l) => a + l.ohlcv_fetched, 0),
    pools_enumerated: out.cohorts.reduce((a, c) => a + c.pools_found, 0),
    first_day: out.cohorts[0]?.day, last_day: out.cohorts.at(-1)?.day,
  };
  return out;
}

function round(x, d = 4) { return x == null ? null : Math.round(x * 10 ** d) / 10 ** d; }

// Token list for one cohort (drill-down).
export async function cohortTokens(db, launchpad, day) {
  return db.all(`SELECT address, pool, created_ts, name, quote, first_reserve, obs_ts, life100_h, gap100, life10_h, gap10, first24_vol, peak_hour_vol,
      grad, grad_ts, grad_pool, snap_ts, snap_reserve, snap_vol24, snap_top_dex, mint_auth, freeze_auth, top10_pct, rpc_ts
    FROM tokens WHERE launchpad=? AND day=? AND in_sample=1 ORDER BY COALESCE(life100_h, -1) DESC, created_ts LIMIT 1000`, [launchpad, day]);
}
