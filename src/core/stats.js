// Aggregates the D1/SQLite tables into the JSON the site renders. Heavy lifting is done in a few SQL scans
// (rows read are cheap on D1, Worker CPU is not); Kaplan-Meier runs on grouped counts.
import { LAUNCHPADS, LP, DEF, DAY, LEGACY_WINDOWS_NOTE } from './config.js';
import { kaplanMeierGrouped, survivalAt, medianSurvival, wilson, clusterWilson } from './km.js';

const AGE_OBS_H = `((obs_ts - created_ts) / 3600.0)`;
export const CURVE_POINTS_H = [0, 1, 2, 3, 6, 12, 24, 36, 48, 72, 96, 120, 144, 168, 240, 336, 504, 720];
export const AGES_H = [1, 6, 24, 72, 168, 336, 720];

// SQL fragments: status at age N (hours) is known / token alive at age N, under threshold thr
export function knownAt(thr, hours) {
  return `(obs_ts IS NOT NULL AND (gap${thr}=1 OR ${AGE_OBS_H} - ${DEF.dormantHours} >= ${hours}))`;
}
export function aliveAt(thr, hours) {
  return `(obs_ts IS NOT NULL AND ((gap${thr}=1 AND life${thr}_h > ${hours}) OR (gap${thr}=0 AND ${AGE_OBS_H} - ${DEF.dormantHours} >= ${hours})))`;
}
const LIQ = (m, i) => `json_extract(liq, '$."${m}"[${i}]')`;
const liquidAt = m => `(${LIQ(m, 2)} >= ${DEF.liquidReserveUsd} AND ${LIQ(m, 3)} >= ${DEF.liquidVol24Usd})`;

// Per-day stability: do the per-day shares disagree beyond their own 95% intervals?
export function dayStability(byDay) {
  const ds = byDay.filter(d => d.n >= 20).map(d => ({ ...d, ...wilson(d.k, d.n) }));
  const K = byDay.reduce((a, d) => a + d.k, 0);
  const top = byDay.reduce((m, d) => (d.k > (m?.k ?? -1) ? d : m), null);
  const unstable = ds.length >= 2 && Math.max(...ds.map(d => d.lo)) > Math.min(...ds.map(d => d.hi));
  return { unstable, top_day: top && K ? top.day : null, top_day_share: K ? top.k / K : null };
}

export async function computeStats(db, nowTs = Math.floor(Date.now() / 1000)) {
  const out = { generated_ts: nowTs, definitions: { ...DEF }, curve_points_h: CURVE_POINTS_H, ages_h: AGES_H, legacy_windows_note: LEGACY_WINDOWS_NOTE, launchpads: [], cohorts: [], calls: {}, notes: [] };

  for (const r of await db.all('SELECT api, SUM(n) n FROM calls GROUP BY api', [])) { const k = r.api.replace(/-local$/, ''); out.calls[k] = (out.calls[k] || 0) + r.n; }

  // ---- scan 1: one row per launchpad x launch day x UTC launch hour (the cluster used for intervals)
  const cl = await db.all(`SELECT launchpad, day, CAST(created_ts / 3600 AS INTEGER) hr, COUNT(*) n, SUM(obs_ts IS NOT NULL) fetched,
      ${AGES_H.map(a => `SUM(${knownAt(100, a)}) k${a}, SUM(${aliveAt(100, a)}) a${a}`).join(', ')},
      SUM(grad IS NOT NULL) grad_known, SUM(grad=1) grad_n,
      SUM(grad=1 AND grad_ts - created_ts <= 86400) grad1, SUM(grad IS NOT NULL AND (snap_ts - created_ts >= 86400 OR (grad=1 AND grad_ts - created_ts <= 86400))) grad1_known,
      SUM(grad=1 AND grad_ts - created_ts <= 60) grad_instant, SUM(grad=1 AND grad_ts - created_ts <= 600) grad_10m,
      SUM(grad=1 AND snap_reserve < 100) grad_lowliq, SUM(grad=1 AND snap_reserve >= 10000) grad_liq10k,
      SUM(obs_ts IS NOT NULL AND life100_h = 0) never100, SUM(gap100 IS NOT NULL) n100, SUM(pools_used = 2) two_pools, SUM(fine > 0) fine_n,
      ${DEF.milestones.map(m => `SUM(${LIQ(m, 0)} IS NOT NULL) l${m}n, SUM(${liquidAt(m)}) l${m}k, MIN(${LIQ(m, 1)}) l${m}amin, MAX(${LIQ(m, 1)}) l${m}amax`).join(', ')},
      MIN(created_ts) c0, MAX(created_ts) c1, MIN(obs_ts) o0, MAX(obs_ts) o1, MIN(next_fetch_ts) nf, SUM(next_fetch_ts IS NOT NULL AND obs_ts IS NULL) unmeasured
    FROM tokens GROUP BY launchpad, day, hr`, []);
  const byCohort = {};
  for (const r of cl) (byCohort[r.launchpad + '|' + r.day] ||= []).push(r);
  const sum = (rows, k) => rows.reduce((a, r) => a + (r[k] || 0), 0);
  const mn = (rows, k) => { const v = rows.map(r => r[k]).filter(x => x != null); return v.length ? Math.min(...v) : null; };
  const mx = (rows, k) => { const v = rows.map(r => r[k]).filter(x => x != null); return v.length ? Math.max(...v) : null; };

  const cohorts = await db.all('SELECT * FROM cohorts ORDER BY day, launchpad', []);
  for (const c of cohorts) {
    if (c.status === 'skipped') continue;
    const rows = byCohort[c.launchpad + '|' + c.day] || [];
    const tracked = sum(rows, 'n');
    const est = c.mode === 'sample' && c.frame_seconds ? Math.round(c.pools_found * DAY / c.frame_seconds) : c.pools_found;
    const alive = {};
    for (const a of AGES_H) {
      const k = sum(rows, 'k' + a), al = sum(rows, 'a' + a);
      alive[a] = { known: k, alive: al, complete: tracked > 0 && k === tracked, ...(k ? wilson(al, k) : {}) };
    }
    const liquidity = {};
    for (const m of DEF.milestones) { const n = sum(rows, `l${m}n`); if (n) liquidity[m] = { n, k: sum(rows, `l${m}k`), p: sum(rows, `l${m}k`) / n, age_min_h: mn(rows, `l${m}amin`), age_max_h: mx(rows, `l${m}amax`) }; }
    out.cohorts.push({
      launchpad: c.launchpad, day: c.day, mode: c.mode, status: c.status, window_rule: c.window_rule,
      windows: c.windows_total, windows_done: c.windows_done, frame_seconds: c.frame_seconds,
      pools_found: c.pools_found, launches_est: est, launches_is_estimate: c.mode === 'sample',
      tracked, ohlcv_fetched: sum(rows, 'fetched'), first_obs: mn(rows, 'o0'), last_obs: mx(rows, 'o1'), next_measure_ts: mn(rows, 'nf'),
      fully_measured: tracked > 0 && sum(rows, 'fetched') === tracked,
      alive, liquidity, two_pools: sum(rows, 'two_pools'), fine_n: sum(rows, 'fine_n'),
      graduation: LP[c.launchpad]?.curve ? { known: sum(rows, 'grad_known'), graduated: sum(rows, 'grad_n'), by_day1: sum(rows, 'grad1'), by_day1_known: sum(rows, 'grad1_known'), instant: sum(rows, 'grad_instant') } : null,
    });
  }

  // ---- scans 2-4: Kaplan-Meier per launchpad and threshold (grouped counts)
  const kmRows = {};
  for (const thr of DEF.thresholds) {
    const rows = await db.all(`SELECT launchpad, gap${thr} ev,
        CASE WHEN gap${thr}=1 THEN CAST(life${thr}_h AS INTEGER) ELSE CAST(${AGE_OBS_H} - ${DEF.dormantHours} AS INTEGER) END t, COUNT(*) n
      FROM tokens WHERE obs_ts IS NOT NULL AND life${thr}_h IS NOT NULL GROUP BY launchpad, ev, t`, []);
    for (const r of rows) {
      const g = ((kmRows[thr] ||= {})[r.launchpad] ||= {});
      const e = (g[r.t] ||= { t: r.t, d: 0, c: 0 });
      if (r.ev) e.d += r.n; else e.c += r.n;
    }
  }

  for (const lp of LAUNCHPADS) {
    const lrows = cl.filter(r => r.launchpad === lp.id);
    const cs = out.cohorts.filter(c => c.launchpad === lp.id);
    const tracked = sum(lrows, 'n');
    const entry = { id: lp.id, name: lp.name, color: lp.color, mode: lp.mode, cohorts: cs.length, tracked, ohlcv_fetched: sum(lrows, 'fetched') };
    const sampledDays = cs.filter(c => c.windows_done >= c.windows && c.windows > 0);
    entry.launches_per_day = sampledDays.length ? Math.round(sampledDays.reduce((a, c) => a + c.launches_est, 0) / sampledDays.length) : null;
    entry.launches_is_estimate = lp.mode === 'sample';
    entry.first_created = mn(lrows, 'c0'); entry.last_created = mx(lrows, 'c1');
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
      // median life among tokens still alive at 1h: smallest t with S(t) <= S(1)/2
      const s1 = survivalAt(km, 1)?.s;
      const cond = s1 ? km.steps.find(x => x.t > 1 && x.s <= s1 / 2) : null;
      // 90th percentile of lifetime: smallest t with S(t) <= 0.1
      const p90 = km.steps.find(x => x.s <= 0.1);
      entry.km[thr] = { n: km.n, events: km.events, max_t: km.maxT, median_h: medianSurvival(km), median_h_given_1h: cond ? cond.t : null, alive_1h: s1 ?? null, p90_h: p90 ? p90.t : null, points: pts,
        steps: thr === DEF.activityUsdPerHour ? km.steps.filter(s => s.t <= 720).map(s => [s.t, round(s.s), round(s.lo), round(s.hi)]) : undefined };
    }
    // share alive at age A, pooled over cohorts whose status at A is fully known; cluster-aware 95% CI
    entry.ages = {};
    for (const a of AGES_H) {
      const full = cs.filter(c => c.alive[a]?.complete && c.windows_done >= c.windows);
      if (!full.length) { entry.ages[a] = null; continue; }
      const days = new Set(full.map(c => c.day));
      const clusters = lrows.filter(r => days.has(r.day)).map(r => ({ k: r['a' + a], n: r['k' + a] }));
      const byDay = full.map(c => ({ day: c.day, k: c.alive[a].alive, n: c.alive[a].known }));
      entry.ages[a] = { ...clusterWilson(clusters), cohorts: [...days].sort(), by_day: byDay, ...dayStability(byDay) };
    }
    entry.hour1 = entry.ages[1];
    entry.day = { 1: entry.ages[24], 3: entry.ages[72], 7: entry.ages[168], 14: entry.ages[336], 30: entry.ages[720] };
    const d1 = entry.ages[24];
    entry.rank = { ok: !!d1 && d1.n >= DEF.rankMinN && d1.cohorts.length >= DEF.rankMinCohorts, n: d1?.n || 0, cohorts: d1?.cohorts.length || 0, key: d1?.lo ?? null };
    const n100 = sum(lrows, 'n100');
    entry.never_traded_100 = n100 ? wilson(sum(lrows, 'never100'), n100) : null;
    const g = k => sum(lrows, k);
    entry.graduation = lp.curve && g('grad_known') ? {
      known: g('grad_known'), graduated: g('grad_n'), share: g('grad_n') / g('grad_known'),
      by_day1: g('grad1_known') ? clusterWilson(lrows.map(r => ({ k: r.grad1, n: r.grad1_known }))) : null,
      instant: g('grad_instant'), instant_share_of_grads: g('grad_n') ? g('grad_instant') / g('grad_n') : null,
      within10m: g('grad_10m'), low_liquidity_now: g('grad_lowliq'), liquid10k_now: g('grad_liq10k'),
      first_day: cs[0]?.day, last_day: cs.at(-1)?.day,
    } : null;
    entry.measure = { two_pools: g('two_pools'), fine: g('fine_n') };
    entry.liquidity = {};
    for (const m of DEF.milestones) { const n = g(`l${m}n`); if (n) entry.liquidity[m] = { ...wilson(g(`l${m}k`), n), age_min_h: mn(lrows, `l${m}amin`), age_max_h: mx(lrows, `l${m}amax`) }; }
    out.launchpads.push(entry);
  }

  // ---- scan 5: on-chain subsample (Solana RPC)
  const oc = await db.all(`SELECT launchpad, mint_auth, freeze_auth, top10_pct, pda_pct, holders_n, rpc_ts, created_ts,
      ${knownAt(100, 24)} k1, ${aliveAt(100, 24)} a1 FROM tokens WHERE rpc_ts IS NOT NULL AND rpc_err IS NULL`, []);
  const median = v => { if (!v.length) return null; const s = [...v].sort((a, b) => a - b); const i = (s.length - 1) / 2; return (s[Math.floor(i)] + s[Math.ceil(i)]) / 2; };
  // Supply location: share held by program-owned (off-curve) accounts such as the bonding curve and pool vaults.
  // Top-10 wallets as a share of the supply OUTSIDE those accounts, only where at least 1% of supply is outside.
  const CIRC_MIN = 1;
  const circ = r => 100 - r.pda_pct >= CIRC_MIN ? Math.min(100, r.top10_pct * 100 / (100 - r.pda_pct)) : null;
  const perLp = LAUNCHPADS.map(lp => {
    const rs = oc.filter(r => r.launchpad === lp.id);
    if (!rs.length) return null;
    const cv = rs.map(circ).filter(x => x != null);
    const back = rs.filter(r => 100 - r.pda_pct < CIRC_MIN).length;
    return { launchpad: lp.id, n: rs.length, mint_on: rs.filter(r => r.mint_auth).length, freeze_on: rs.filter(r => r.freeze_auth).length,
      in_programs: { ...wilson(back, rs.length) }, median_program_share: round(median(rs.map(r => r.pda_pct)), 2),
      median_top10_circ: round(median(cv), 2), n_circ: cv.length };
  }).filter(Boolean);
  const buckets = [[0, 50], [50, 80], [80, 95], [95, 100.01]];
  const bk = buckets.map(([a, b]) => {
    const rs = oc.filter(r => { const c = circ(r); return c != null && c >= a && c < b && r.k1; });
    return { range: [a, Math.min(100, b)], n: rs.length, day1: rs.length ? wilson(rs.filter(r => r.a1).length, rs.length) : null };
  });
  const backAll = oc.filter(r => r.k1 && 100 - r.pda_pct < CIRC_MIN), outAll = oc.filter(r => r.k1 && 100 - r.pda_pct >= CIRC_MIN);
  const supplyVsSurvival = { back: backAll.length ? wilson(backAll.filter(r => r.a1).length, backAll.length) : null, out: outAll.length ? wilson(outAll.filter(r => r.a1).length, outAll.length) : null };
  out.onchain = {
    per_launchpad: perLp,
    circ_buckets: bk, circ_min_pct: CIRC_MIN, supply_vs_survival: supplyVsSurvival,
    authority: { n: oc.length, mint_on: oc.filter(r => r.mint_auth).length, freeze_on: oc.filter(r => r.freeze_auth).length },
    measured: oc.length ? { t0: Math.min(...oc.map(r => r.rpc_ts)), t1: Math.max(...oc.map(r => r.rpc_ts)), amin: Math.min(...oc.map(r => (r.rpc_ts - r.created_ts) / 3600)), amax: Math.max(...oc.map(r => (r.rpc_ts - r.created_ts) / 3600)), n: oc.length } : null,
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
  return db.all(`SELECT address, pool, created_ts, name, quote, obs_ts, life100_h, gap100, first24_vol, pools_used, fine,
      grad, grad_ts, grad_pool, snap_ts, snap_reserve, snap_top_dex, mint_auth, freeze_auth, top10_pct, pda_pct, rpc_ts, next_fetch_ts
    FROM tokens WHERE launchpad=? AND day=? ORDER BY COALESCE(life100_h, -1) DESC, created_ts LIMIT 1000`, [launchpad, day]);
}
