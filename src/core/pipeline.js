// The Afterlaunch data pipeline. One step function shared by the Cloudflare cron and the local runner.
// db: { all(sql, params) -> rows, run(sql, params), batch([[sql, params], ...]) }
// Write budget (D1 free tier: 100k rows written/day): only sampled tokens get a row; enumeration results are one
// row per window; each measurement or snapshot is a single UPDATE of the token row.
import { LAUNCHPADS, LP, DEF, DAY, dayStr, dayStart, fnv1a, windowOffsetSec } from './config.js';
import { launchHourVolumes, needsFine, lifetimeFromHours, summarizeHours, packHours, unpackHours } from './lifetime.js';
import { mintInfo, holderStats } from './solana.js';

const nowS = () => Math.floor(Date.now() / 1000);

// ---- 1. plan cohorts + sampling windows ------------------------------------------------------
export async function planCohorts(db, now = nowS()) {
  const out = [];
  const have = new Set((await db.all('SELECT launchpad, day FROM cohorts', [])).map(r => r.launchpad + '|' + r.day));
  const first = dayStart(DEF.firstDay), last = dayStart(DEF.lastDay);
  for (let d0 = first; d0 <= last && d0 + DAY + DEF.minSampleDelayH * 3600 <= now; d0 += DAY) {
    const day = dayStr(d0);
    if (now - d0 > DEF.maxSampleAgeDays * DAY) continue; // too old: megafilter no longer lists every pool
    for (const lp of LAUNCHPADS) {
      if (have.has(lp.id + '|' + day)) continue;
      const wins = [];
      if (lp.mode === 'sample') {
        for (let h = 0; h < 24; h++) { const s = d0 + h * 3600 + await windowOffsetSec(lp.id, day, h, lp.windowSec); wins.push([s, s + lp.windowSec]); }
      } else {
        for (let s = d0; s < d0 + DAY; s += lp.chunkH * 3600) wins.push([s, s + lp.chunkH * 3600]);
      }
      const frame = wins.reduce((a, w) => a + w[1] - w[0], 0);
      const rule = lp.mode === 'full' ? 'full' : day < DEF.sha256WindowsFrom ? 'fnv1a-legacy' : 'sha256';
      const stmts = [['INSERT INTO cohorts(launchpad,day,mode,windows_total,frame_seconds,window_rule,status,created_ts) VALUES(?,?,?,?,?,?,?,?)', [lp.id, day, lp.mode, wins.length, frame, rule, 'sampling', now]]];
      for (const [s, e] of wins) stmts.push(['INSERT OR IGNORE INTO windows(id,launchpad,day,start_ts,end_ts,status) VALUES(?,?,?,?,?,?)', [`${lp.id}|${s}`, lp.id, day, s, e, 'pending']]);
      await db.batch(stmts);
      out.push(`${lp.id} ${day}: ${wins.length} windows`);
    }
  }
  return out;
}

// ---- 2. enumerate one window via megafilter (pool age filter, newest first) -------------------
export async function enumerateWindow(cg, dex, startTs, endTs, maxPages = 45, pad = 150) {
  // pad = seconds of padding on both sides; results are filtered to [start, end) by pool_created_at.
  // Generous padding matters: the API evaluates the pool-age filter against a coarse server-side clock.
  const pools = new Map();
  for (let p = 1; p <= maxPages; p++) {
    const now = Date.now() / 1000;
    const hmin = Math.max(0, (now - (endTs + pad)) / 3600), hmax = (now - (startTs - pad)) / 3600;
    const q = `/onchain/pools/megafilter?networks=solana&dexes=${dex}&sort=pool_created_at_desc&pool_created_hour_min=${hmin.toFixed(5)}&pool_created_hour_max=${hmax.toFixed(5)}&page=${p}`;
    const d = await cg(q);
    const rows = d?.data || [];
    for (const x of rows) {
      const t = Date.parse(x.attributes.pool_created_at) / 1000;
      if (t >= startTs && t < endTs) pools.set(x.attributes.address, x);
    }
    const oldest = rows.length ? Date.parse(rows.at(-1).attributes.pool_created_at) / 1000 : 0;
    if (rows.length < 20 || oldest < startTs - pad / 2) return { pools: [...pools.values()], pages: p, capped: false };
  }
  return { pools: [...pools.values()], pages: maxPages, capped: true };
}

export function poolToCandidate(x) {
  const tok = x.relationships.base_token.data.id.replace(/^solana_/, '');
  const parts = x.attributes.name.split(' / ');
  return [tok, x.attributes.address, Date.parse(x.attributes.pool_created_at) / 1000, parts[0].slice(0, 60), parts.slice(1).join(' / ').slice(0, 30), Math.round((+x.attributes.reserve_in_usd || 0) * 100) / 100, fnv1a(tok)];
}

async function stepWindows(ctx) {
  const { db, cg } = ctx;
  const wins = await db.all("SELECT * FROM windows WHERE status='pending' ORDER BY start_ts LIMIT 4", []);
  if (!wins.length) return false;
  for (const w of wins) {
    if (ctx.budget.cg < 8) return true;
    const before = cg.count();
    try {
      const { pools, pages, capped } = await enumerateWindow(cg, w.launchpad, w.start_ts, w.end_ts, Math.min(45, ctx.budget.cg - 2));
      ctx.budget.cg -= cg.count() - before;
      if (capped) {
        // too many pools for one paginated query: split the window into 4 parts and retry later
        const len = Math.ceil((w.end_ts - w.start_ts) / 4), stmts = [];
        for (let i = 0; i < 4; i++) {
          const s0 = w.start_ts + i * len, e0 = Math.min(w.end_ts, s0 + len);
          stmts.push(['INSERT OR IGNORE INTO windows(id,launchpad,day,start_ts,end_ts,status) VALUES(?,?,?,?,?,?)', [`${w.launchpad}|${s0}|${e0}`, w.launchpad, w.day, s0, e0, 'pending']]);
        }
        stmts.push(["UPDATE windows SET status='split', pages=?, fetched_ts=? WHERE id=?", [pages, nowS(), w.id]]);
        stmts.push(['UPDATE cohorts SET windows_total=windows_total+3 WHERE launchpad=? AND day=?', [w.launchpad, w.day]]);
        await db.batch(stmts);
        ctx.log.push(`window ${w.launchpad} ${w.day} capped -> split in 4`);
        continue;
      }
      // keep only the lowest-hash candidates: no window can contribute more than `cap` tokens to the sample
      const cap = LP[w.launchpad]?.cap ?? 300;
      const cand = pools.map(poolToCandidate).sort((a, b) => a[6] - b[6]).slice(0, cap);
      await db.batch([
        ['UPDATE windows SET status=?, pages=?, pools_found=?, cand=?, fetched_ts=? WHERE id=?', ['done', pages, pools.length, JSON.stringify(cand), nowS(), w.id]],
        ['UPDATE cohorts SET windows_done=windows_done+1, pools_found=pools_found+? WHERE launchpad=? AND day=?', [pools.length, w.launchpad, w.day]],
      ]);
      ctx.log.push(`window ${w.launchpad} ${new Date(w.start_ts * 1000).toISOString().slice(0, 16)} pools=${pools.length} pages=${pages}`);
    } catch (e) {
      ctx.budget.cg -= cg.count() - before;
      await db.run('UPDATE windows SET err=? WHERE id=?', [String(e.message).slice(0, 200), w.id]);
      ctx.log.push('window error ' + e.message);
      return true;
    }
  }
  return true;
}

// ---- 3. finalize cohorts: choose tracked sample (lowest hash = reproducible random subsample) ----
async function stepFinalize(ctx) {
  const { db } = ctx;
  const ready = await db.all("SELECT * FROM cohorts WHERE status='sampling' AND windows_done>=windows_total", []);
  for (const c of ready) {
    const cap = LP[c.launchpad]?.cap ?? 300;
    const now = nowS();
    const byTok = new Map();
    for (const w of await db.all("SELECT cand FROM windows WHERE launchpad=? AND day=? AND status='done' AND cand IS NOT NULL", [c.launchpad, c.day])) {
      for (const x of JSON.parse(w.cand)) if (!byTok.has(x[0])) byTok.set(x[0], x);
    }
    const pick = [...byTok.values()].sort((a, b) => a[6] - b[6]).slice(0, cap);
    const stmts = pick.map(([tok, pool, created, name, quote, reserve, h]) => [
      'INSERT OR IGNORE INTO tokens(address,launchpad,day,pool,created_ts,name,quote,first_reserve,h,onchain_sample,next_fetch_ts,next_snap,next_snap_ts) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
      [tok, c.launchpad, c.day, pool, created, name, quote, reserve, h, h % DEF.onchainEvery === 0 ? 1 : 0, Math.max(created + DEF.fetchAgesDays[0] * DAY, now), DEF.milestones[0], created + DEF.milestones[0] * DAY]]);
    stmts.push(["UPDATE cohorts SET status='tracking', finalized_ts=?, sample_n=? WHERE launchpad=? AND day=?", [now, pick.length, c.launchpad, c.day]]);
    await db.batch(stmts);
    ctx.log.push(`finalized ${c.launchpad} ${c.day}: ${pick.length} of ${byTok.size}`);
    ctx.dirty = true;
  }
  return ready.length > 0;
}

// ---- 4. token snapshots via tokens/multi (graduation, reserve, 24h volume) --------------------
// milestone 0 = first look right after sampling; N = taken while the token is N..N+1 days old
export const nextMilestone = m => [0, ...DEF.milestones].find(x => x > m) ?? null;
async function stepSnapshots(ctx) {
  const { db, cg } = ctx;
  let did = false;
  while (ctx.budget.cg >= 2) {
    const now = nowS();
    const rows = await db.all('SELECT address, created_ts, next_snap FROM tokens WHERE next_snap_ts IS NOT NULL AND next_snap_ts <= ? ORDER BY next_snap_ts LIMIT 50', [now]);
    if (!rows.length) break;
    const stmts = [], live = [];
    for (const r of rows) {
      const ageD = (now - r.created_ts) / DAY;
      if (r.next_snap > 0 && ageD >= r.next_snap + 1) { // missed this milestone's 24h window: skip it, never backfill
        let m = nextMilestone(r.next_snap);
        while (m != null && ageD >= m + 1) m = nextMilestone(m);
        stmts.push(['UPDATE tokens SET next_snap=?, next_snap_ts=? WHERE address=?', [m, m == null ? null : r.created_ts + m * DAY, r.address]]);
      } else live.push(r);
    }
    if (live.length) {
      const before = cg.count();
      const d = await cg(`/onchain/networks/solana/tokens/multi/${live.map(r => r.address).join(',')}?include=top_pools`);
      ctx.budget.cg -= cg.count() - before;
      const pools = Object.fromEntries((d?.included || []).map(p => [p.id, p]));
      const byAddr = Object.fromEntries((d?.data || []).map(t => [t.attributes.address, t]));
      const taken = nowS();
      for (const r of live) {
        const t = byAddr[r.address];
        const tp = t?.relationships?.top_pools?.data?.[0]?.id;
        const pool = tp ? pools[tp] : null;
        const lpd = t?.attributes?.launchpad_details;
        const grad = lpd ? (lpd.completed ? 1 : 0) : null;
        const gradTs = lpd?.completed_at ? Date.parse(lpd.completed_at) / 1000 : null;
        const reserve = pool ? +pool.attributes.reserve_in_usd : null;
        const vol24 = t ? +(t.attributes.volume_usd?.h24 ?? 0) : null;
        const dex = pool?.relationships?.dex?.data?.id || null;
        const m = r.next_snap, nm = nextMilestone(m);
        const liq = m > 0 ? JSON.stringify([taken, Math.round((taken - r.created_ts) / 36) / 100, reserve, vol24]) : null;
        // a graduation discovered after the lifetime was measured: measure again, now including the graduation pool
        stmts.push([`UPDATE tokens SET grad=COALESCE(?,grad), grad_ts=COALESCE(?,grad_ts), grad_pool=COALESCE(?,grad_pool), grad_pct=COALESCE(?,grad_pct),
            snap_ts=?, snap_reserve=?, snap_vol24=?, snap_top_dex=?, liq=CASE WHEN ? IS NULL THEN liq ELSE json_set(COALESCE(liq,'{}'), '$."${m}"', json(?)) END,
            next_snap=?, next_snap_ts=?, next_fetch_ts=CASE WHEN ?=1 AND COALESCE(grad,0)=0 AND obs_ts IS NOT NULL THEN ? ELSE next_fetch_ts END WHERE address=?`,
          [grad, gradTs, lpd?.migrated_destination_pool_address || null, lpd?.graduation_percentage ?? null, taken, reserve, vol24, dex, liq, liq,
            nm, nm == null ? null : r.created_ts + nm * DAY, grad, taken, r.address]]);
      }
      ctx.log.push(`snapshot x${live.length}`);
    }
    await db.batch(stmts);
    did = true; ctx.dirty = true;
  }
  return did;
}

// ---- 5. lifetime from launch-pool + graduation-pool OHLCV, launch-relative --------------------
const ohlcvPath = (pool, mint, tf, q) => `/onchain/networks/solana/pools/${pool}/ohlcv/${tf}?${q}&currency=usd&token=${mint}`;

// Measures one token. prev: stored hv JSON (re-measurement reuses the first fineHours hours, which are final).
// Returns { vol, fine, poolsUsed, calls, err }
export async function measureToken(cg, t, obs, prevHv = null, prevObs = null) {
  const ageH = (obs - t.created_ts) / 3600;
  const pools = [t.pool];
  if (t.grad === 1 && t.grad_pool && t.grad_pool !== t.pool) pools.push(t.grad_pool);
  const limit = Math.min(1000, Math.ceil(ageH) + 2);
  const reuseEarly = prevHv && prevObs && (prevObs - t.created_ts) / 3600 >= DEF.fineHours;
  const specs = [];
  let calls = 0, err = null;
  for (const p of pools) {
    const d = await cg(ohlcvPath(p, t.address, 'hour', `aggregate=1&limit=${limit}`)); calls++;
    if (!d && p === t.pool) err = 'launch pool OHLCV not found';
    specs.push({ pool: p, hourly: d?.data?.attributes?.ohlcv_list || [], fine: null });
  }
  const fineTo = Math.min(t.created_ts + DEF.fineHours * 3600, obs);
  if (!reuseEarly) {
    for (const s of specs) {
      if (!needsFine(s.hourly, t.created_ts, DEF.fineHours, Math.min(...DEF.thresholds))) continue;
      const d = await cg(ohlcvPath(s.pool, t.address, 'minute', `aggregate=${DEF.fineSec / 60}&limit=${DEF.fineLimit}&before_timestamp=${t.created_ts + DEF.fineHours * 3600}`)); calls++;
      const list = d?.data?.attributes?.ohlcv_list || [];
      s.fine = list; s.fineTo = fineTo;
      s.fineFrom = list.length >= DEF.fineLimit ? Math.min(...list.map(c => +c[0])) : t.created_ts;
    }
  }
  let vol = launchHourVolumes(t.created_ts, specs);
  if (reuseEarly) {
    const early = unpackHours(prevHv);
    for (const k of [...vol.keys()]) if (k < DEF.fineHours) vol.delete(k);
    for (const [k, v] of early) if (k < DEF.fineHours) vol.set(k, v);
  }
  return { vol, fine: specs.filter(s => s.fine).length, poolsUsed: pools.length, calls, err };
}

export function lifetimes(vol, createdTs, obs) {
  const ageH = (obs - createdTs) / 3600, L = {};
  for (const thr of DEF.thresholds) L[thr] = lifetimeFromHours(vol, ageH, thr, DEF.dormantHours);
  return L;
}

async function stepOhlcv(ctx, maxTokens = 1e9) {
  const { db, cg } = ctx;
  const now = nowS();
  const rows = await db.all('SELECT address, pool, created_ts, grad, grad_pool, hv, obs_ts FROM tokens WHERE next_fetch_ts IS NOT NULL AND next_fetch_ts<=? ORDER BY next_fetch_ts LIMIT ?', [now, Math.min(maxTokens, Math.ceil(ctx.budget.cg / 1.5), 40)]);
  if (!rows.length) return false;
  const stmts = [];
  let n = 0;
  for (const r of rows) {
    if (ctx.budget.cg < 4) break; // a token needs up to 4 calls
    const before = cg.count();
    try {
      const obs = nowS();
      const m = await measureToken(cg, r, obs, r.hv, r.obs_ts);
      ctx.budget.cg -= cg.count() - before;
      const L = lifetimes(m.vol, r.created_ts, obs);
      const sm = summarizeHours(m.vol);
      const ageD = (obs - r.created_ts) / DAY;
      const nextAge = DEF.fetchAgesDays.find(a => a > ageD + 0.01);
      const next = (!L[100].ended && nextAge) ? r.created_ts + nextAge * DAY : null;
      stmts.push([`UPDATE tokens SET obs_ts=?, hv=?, fine=?, pools_used=?, first24_vol=?, peak_hour_vol=?, life10_h=?, life100_h=?, life1000_h=?, gap10=?, gap100=?, gap1000=?, next_fetch_ts=?, fetches=fetches+1, ohlcv_err=? WHERE address=?`,
        [obs, packHours(m.vol), m.fine, m.poolsUsed, Math.round(sm.first24 * 100) / 100, Math.round(sm.peak * 100) / 100, L[10].lifeH, L[100].lifeH, L[1000].lifeH, +L[10].ended, +L[100].ended, +L[1000].ended, next, m.err, r.address]]);
      n++;
    } catch (e) {
      ctx.budget.cg -= cg.count() - before;
      stmts.push(['UPDATE tokens SET ohlcv_err=?, next_fetch_ts=? WHERE address=?', [String(e.message).slice(0, 200), now + 3600, r.address]]);
      ctx.log.push('ohlcv error ' + e.message);
      if (/retries exhausted|429/.test(e.message)) break;
    }
  }
  await db.batch(stmts);
  ctx.log.push(`ohlcv x${n}`);
  ctx.dirty = true;
  return true;
}

// ---- 6. Solana RPC checks on the on-chain subsample ------------------------------------------
async function stepOnchain(ctx, maxTokens = 10) {
  const { db, rpc } = ctx;
  if (!rpc || ctx.budget.rpc < 3) return false;
  const rows = await db.all('SELECT address FROM tokens WHERE onchain_sample=1 AND rpc_ts IS NULL AND rpc_err IS NULL ORDER BY created_ts DESC LIMIT ?', [maxTokens]);
  if (!rows.length) return false;
  let infos;
  try { infos = await mintInfo(rpc, rows.map(r => r.address)); ctx.budget.rpc--; }
  catch (e) { ctx.log.push('rpc error ' + e.message); ctx.budget.rpc = 0; return false; }
  const stmts = [];
  for (const r of rows) {
    if (ctx.budget.rpc < 1) break;
    const mi = infos[r.address];
    if (!mi) { stmts.push(['UPDATE tokens SET rpc_err=?, rpc_ts=? WHERE address=?', ['mint account not found', nowS(), r.address]]); continue; }
    try {
      if (mi.supply === 0n) throw new Error('zero supply');
      const hs = await holderStats(rpc, r.address, mi.program, mi.supply);
      ctx.budget.rpc -= 1;
      stmts.push(['UPDATE tokens SET mint_auth=?, freeze_auth=?, top10_pct=?, holders_n=?, pda_pct=?, rpc_ts=? WHERE address=?', [mi.mintAuth, mi.freezeAuth, hs.top10, hs.holders, hs.pdaShare, nowS(), r.address]]);
    } catch (e) {
      ctx.budget.rpc -= 1;
      stmts.push(['UPDATE tokens SET rpc_err=? WHERE address=?', [String(e.message).slice(0, 200), r.address]]);
      if (/429|Too many/i.test(e.message)) { ctx.budget.rpc = 0; break; }
    }
  }
  await db.batch(stmts);
  ctx.log.push(`onchain x${stmts.length}`);
  ctx.dirty = true;
  return true;
}

// ---- run one tick -----------------------------------------------------------------------------
export async function tick({ db, cg, rpc, cgBudget = 40, rpcBudget = 12, ohlcvMax = 1e9 }) {
  const ctx = { db, cg, rpc, budget: { cg: cgBudget, rpc: rpcBudget }, log: [], dirty: false };
  const plan = await planCohorts(db);
  if (plan.length) ctx.log.push(...plan.map(p => 'planned ' + p));
  await stepWindows(ctx);
  await stepFinalize(ctx);
  await stepSnapshots(ctx);
  await stepOhlcv(ctx, ohlcvMax);
  await stepOnchain(ctx);
  return ctx;
}
