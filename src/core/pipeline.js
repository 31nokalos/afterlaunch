// The Afterlaunch data pipeline. One step function shared by the Cloudflare cron and the local runner.
// db: { all(sql, params) -> rows, run(sql, params), batch([[sql, params], ...]) }
import { LAUNCHPADS, LP, DEF, DAY, dayStr, dayStart, fnv1a, windowOffsetSec } from './config.js';
import { lifetime, summarizeCandles } from './lifetime.js';
import { mintInfo, holderStats } from './solana.js';

const nowS = () => Math.floor(Date.now() / 1000);

// ---- 1. plan cohorts + sampling windows ------------------------------------------------------
export async function planCohorts(db, now = nowS()) {
  const out = [];
  const first = dayStart(DEF.firstDay);
  for (let d0 = first; d0 + DAY + DEF.minSampleDelayH * 3600 <= now; d0 += DAY) {
    const day = dayStr(d0);
    const tooOld = now - d0 > DEF.maxSampleAgeDays * DAY;
    for (const lp of LAUNCHPADS) {
      const ex = await db.all('SELECT status FROM cohorts WHERE launchpad=? AND day=?', [lp.id, day]);
      if (ex.length) continue;
      if (tooOld) {
        await db.run('INSERT INTO cohorts(launchpad,day,mode,windows_total,frame_seconds,status,note,created_ts) VALUES(?,?,?,?,?,?,?,?)',
          [lp.id, day, lp.mode, 0, 0, 'skipped', 'cohort older than the window in which CoinGecko megafilter lists every pool', now]);
        continue;
      }
      const wins = [];
      if (lp.mode === 'sample') {
        for (let h = 0; h < 24; h++) { const s = d0 + h * 3600 + windowOffsetSec(lp.id, day, h, lp.windowSec); wins.push([s, s + lp.windowSec]); }
      } else {
        for (let s = d0; s < d0 + DAY; s += lp.chunkH * 3600) wins.push([s, s + lp.chunkH * 3600]);
      }
      const frame = wins.reduce((a, w) => a + w[1] - w[0], 0);
      const stmts = [['INSERT INTO cohorts(launchpad,day,mode,windows_total,frame_seconds,status,created_ts) VALUES(?,?,?,?,?,?,?)', [lp.id, day, lp.mode, wins.length, frame, 'sampling', now]]];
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

async function stepWindows(ctx) {
  const { db, cg } = ctx;
  const wins = await db.all("SELECT * FROM windows WHERE status='pending' ORDER BY start_ts LIMIT 3", []);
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
      const stmts = [];
      for (const x of pools) {
        const tok = x.relationships.base_token.data.id.replace(/^solana_/, '');
        const quote = x.attributes.name.split(' / ').slice(1).join(' / ');
        stmts.push(['INSERT OR IGNORE INTO tokens(address,launchpad,day,pool,created_ts,name,quote,first_reserve,h) VALUES(?,?,?,?,?,?,?,?,?)',
          [tok, w.launchpad, w.day, x.attributes.address, Date.parse(x.attributes.pool_created_at) / 1000, x.attributes.name.split(' / ')[0].slice(0, 60), quote.slice(0, 30), +x.attributes.reserve_in_usd || 0, fnv1a(tok)]]);
      }
      stmts.push(['UPDATE windows SET status=?, pages=?, pools_found=?, fetched_ts=? WHERE id=?', ['done', pages, pools.length, nowS(), w.id]]);
      stmts.push(['UPDATE cohorts SET windows_done=windows_done+1, pools_found=pools_found+? WHERE launchpad=? AND day=?', [pools.length, w.launchpad, w.day]]);
      await db.batch(stmts);
      ctx.log.push(`window ${w.launchpad} ${new Date(w.start_ts * 1000).toISOString().slice(0, 16)} pools=${pools.length} pages=${pages}${capped ? ' CAPPED' : ''}`);
    } catch (e) {
      ctx.budget.cg -= cg.count() - before;
      await db.run("UPDATE windows SET err=? WHERE id=?", [String(e.message).slice(0, 200), w.id]);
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
    // first OHLCV fetch once the token is 4 days old: by then any token that died on day 1 has a 72h dormant gap
    await db.batch([
      [`UPDATE tokens SET in_sample=1, next_fetch_ts=MAX(created_ts + ${DEF.fetchAgesDays[0] * DAY}, ?) WHERE address IN (SELECT address FROM tokens WHERE launchpad=? AND day=? ORDER BY h LIMIT ?)`, [now, c.launchpad, c.day, cap]],
      [`UPDATE tokens SET onchain_sample=1 WHERE launchpad=? AND day=? AND in_sample=1 AND (h % ${DEF.onchainEvery})=0`, [c.launchpad, c.day]],
      ["UPDATE cohorts SET status='tracking', finalized_ts=?, tokens_found=(SELECT COUNT(*) FROM tokens WHERE launchpad=? AND day=?), sample_n=(SELECT COUNT(*) FROM tokens WHERE launchpad=? AND day=? AND in_sample=1) WHERE launchpad=? AND day=?", [now, c.launchpad, c.day, c.launchpad, c.day, c.launchpad, c.day]],
    ]);
    ctx.log.push(`finalized ${c.launchpad} ${c.day}`);
    ctx.dirty = true;
  }
  return ready.length > 0;
}

// ---- 4. token snapshots via tokens/multi (graduation, reserve, 24h volume) --------------------
// milestone 0 = first look right after sampling; N = taken while the token is N..N+1 days old
async function stepSnapshots(ctx) {
  const { db, cg } = ctx;
  const now = nowS();
  let did = false;
  const plans = [[0, `SELECT t.address, t.created_ts FROM tokens t LEFT JOIN snapshots s ON s.address=t.address AND s.milestone=0 WHERE t.in_sample=1 AND s.address IS NULL LIMIT 50`]];
  for (const m of DEF.milestones) {
    plans.push([m, `SELECT t.address, t.created_ts FROM tokens t LEFT JOIN snapshots s ON s.address=t.address AND s.milestone=${m}
      WHERE t.in_sample=1 AND s.address IS NULL AND t.created_ts + ${m * DAY} <= ${now} AND t.created_ts + ${(m + 1) * DAY} > ${now} ORDER BY t.created_ts LIMIT 50`]);
  }
  for (const [m, sql] of plans) {
    while (ctx.budget.cg >= 2) {
      const rows = await db.all(sql, []);
      if (!rows.length) break;
      const before = cg.count();
      const d = await cg(`/onchain/networks/solana/tokens/multi/${rows.map(r => r.address).join(',')}?include=top_pools`);
      ctx.budget.cg -= cg.count() - before;
      const pools = Object.fromEntries((d?.included || []).map(p => [p.id, p]));
      const byAddr = Object.fromEntries((d?.data || []).map(t => [t.attributes.address, t]));
      const taken = nowS();
      const stmts = [];
      for (const r of rows) {
        const t = byAddr[r.address];
        const tp = t?.relationships?.top_pools?.data?.[0]?.id;
        const pool = tp ? pools[tp] : null;
        const lpd = t?.attributes?.launchpad_details;
        const grad = lpd ? (lpd.completed ? 1 : 0) : null;
        const gradTs = lpd?.completed_at ? Date.parse(lpd.completed_at) / 1000 : null;
        const reserve = pool ? +pool.attributes.reserve_in_usd : null;
        const vol24 = t ? +(t.attributes.volume_usd?.h24 ?? 0) : null;
        const dex = pool?.relationships?.dex?.data?.id || null;
        stmts.push(['INSERT OR REPLACE INTO snapshots(address,milestone,taken_ts,age_h,reserve_usd,vol24,top_pool,top_dex,grad) VALUES(?,?,?,?,?,?,?,?,?)',
          [r.address, m, taken, (taken - r.created_ts) / 3600, reserve, vol24, pool?.attributes?.address || null, dex, grad]]);
        stmts.push(['UPDATE tokens SET grad=COALESCE(?,grad), grad_ts=COALESCE(?,grad_ts), grad_pool=COALESCE(?,grad_pool), grad_pct=COALESCE(?,grad_pct), snap_ts=?, snap_reserve=?, snap_vol24=?, snap_top_dex=? WHERE address=?',
          [grad, gradTs, lpd?.migrated_destination_pool_address || null, lpd?.graduation_percentage ?? null, taken, reserve, vol24, dex, r.address]]);
      }
      await db.batch(stmts);
      ctx.log.push(`snapshot m${m} x${rows.length}`);
      did = true; ctx.dirty = true;
    }
  }
  return did;
}

// ---- 5. lifetime from hourly token OHLCV -------------------------------------------------------
async function stepOhlcv(ctx, maxTokens = 1e9) {
  const { db, cg } = ctx;
  const now = nowS();
  const rows = await db.all('SELECT address, created_ts, fetches FROM tokens WHERE in_sample=1 AND next_fetch_ts IS NOT NULL AND next_fetch_ts<=? ORDER BY next_fetch_ts LIMIT ?', [now, Math.min(ctx.budget.cg, maxTokens, 40)]);
  if (!rows.length) return false;
  for (const r of rows) {
    if (ctx.budget.cg < 1) break;
    const before = cg.count();
    try {
      const ageH = (now - r.created_ts) / 3600;
      const limit = Math.min(1000, Math.ceil(ageH) + 2);
      const d = await cg(`/onchain/networks/solana/tokens/${r.address}/ohlcv/hour?aggregate=1&limit=${limit}&currency=usd`);
      ctx.budget.cg -= cg.count() - before;
      const obs = nowS();
      const candles = d?.data?.attributes?.ohlcv_list || [];
      const L = {};
      for (const thr of DEF.thresholds) L[thr] = lifetime(candles, r.created_ts, obs, thr, DEF.dormantHours);
      const sm = summarizeCandles(candles, r.created_ts);
      // next fetch: next checkpoint age, only if still alive (censored) under the primary definition
      const ageD = (obs - r.created_ts) / DAY;
      const nextAge = DEF.fetchAgesDays.find(a => a > ageD + 0.01);
      const next = (!L[100].ended && nextAge) ? r.created_ts + nextAge * DAY : null;
      await db.run(`UPDATE tokens SET obs_ts=?, candles=?, first24_vol=?, peak_hour_vol=?, life10_h=?, life100_h=?, life1000_h=?, gap10=?, gap100=?, gap1000=?, next_fetch_ts=?, fetches=fetches+1, ohlcv_err=? WHERE address=?`,
        [obs, candles.length, sm.first24, sm.peak, L[10].lifeH, L[100].lifeH, L[1000].lifeH, +L[10].ended, +L[100].ended, +L[1000].ended, next, d ? null : 'not found', r.address]);
    } catch (e) {
      ctx.budget.cg -= cg.count() - before;
      await db.run('UPDATE tokens SET ohlcv_err=?, next_fetch_ts=? WHERE address=?', [String(e.message).slice(0, 200), now + 3600, r.address]);
      ctx.log.push('ohlcv error ' + e.message);
    }
  }
  ctx.log.push(`ohlcv x${rows.length}`);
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
  for (const r of rows) {
    if (ctx.budget.rpc < 1) break;
    const mi = infos[r.address];
    if (!mi) { await db.run('UPDATE tokens SET rpc_err=?, rpc_ts=? WHERE address=?', ['mint account not found', nowS(), r.address]); continue; }
    try {
      if (mi.supply === 0n) throw new Error('zero supply');
      const hs = await holderStats(rpc, r.address, mi.program, mi.supply);
      ctx.budget.rpc -= 1;
      await db.run('UPDATE tokens SET mint_auth=?, freeze_auth=?, top10_pct=?, holders_n=?, pda_pct=?, rpc_ts=? WHERE address=?', [mi.mintAuth, mi.freezeAuth, hs.top10, hs.holders, hs.pdaShare, nowS(), r.address]);
    } catch (e) {
      ctx.budget.rpc -= 1;
      await db.run('UPDATE tokens SET rpc_err=? WHERE address=?', [String(e.message).slice(0, 200), r.address]);
      ctx.log.push('rpc error ' + e.message);
      if (/429|Too many/i.test(e.message)) { ctx.budget.rpc = 0; break; }
    }
  }
  ctx.log.push(`onchain x${rows.length}`);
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
