// Afterlaunch Cloudflare Worker: static site + JSON API + share cards + cron pipeline.
import { tick } from './core/pipeline.js';
import { makeCg, makeRpc } from './core/clients.js';
import { computeStats, cohortTokens } from './core/stats.js';
import { LP, CG_BUDGET } from './core/config.js';
import { renderCardPng, cardModel } from './card.js';

const SITE = 'https://afterlaunch.zuhause-server.workers.dev';
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET,POST,PUT,OPTIONS', 'access-control-allow-headers': 'Content-Type, Authorization, Content-Encoding, Accept-Encoding', 'access-control-expose-headers': 'X-Action-Version, X-Blockchain-Ids' };
const ACTION_HEADERS = { ...CORS, 'x-action-version': '2.4', 'x-blockchain-ids': 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp' };
// D1 free tier: 100,000 rows written per day (account-wide). The cron stops writing well before that.
const DAILY_ROWS_WRITTEN_LIMIT = 60000;
const CG_PER_TICK = 34;          // Workers Free: 50 external subrequests per invocation
const STATS_EVERY_S = 2 * 3600;  // recompute published stats at most every 2 hours

function d1(env, acc = { written: 0 }) {
  const bind = (sql, p = []) => env.DB.prepare(sql).bind(...p.map(v => (v === undefined ? null : v)));
  return {
    acc,
    all: async (sql, p) => (await bind(sql, p).all()).results,
    run: async (sql, p) => { const r = await bind(sql, p).run(); acc.written += r.meta?.rows_written || 0; return r; },
    batch: async list => { if (!list.length) return; const rs = await env.DB.batch(list.map(([s, p]) => bind(s, p))); for (const r of rs) acc.written += r.meta?.rows_written || 0; },
  };
}

const json = (obj, maxAge = 120, extra = {}) => new Response(JSON.stringify(obj), {
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': `public, max-age=${maxAge}`, ...CORS, ...extra },
});

// Published stats: D1 (written by the cron), falling back to the committed snapshot in public/data/ (also used by `npm run demo`)
let memo = null;
async function getStats(env, req) {
  if (memo && Date.now() - memo.at < 60000) return memo.s;
  let s = null;
  try { const r = await env.DB.prepare("SELECT v FROM meta WHERE k='stats'").first(); if (r) s = JSON.parse(r.v); } catch { /* not seeded yet / demo */ }
  if (!s) {
    const r = await env.ASSETS.fetch(new Request(new URL('/data/stats.json', req?.url || SITE)));
    if (r.ok) { s = await r.json(); s.source = 'snapshot'; }
  }
  if (s) memo = { s, at: Date.now() };
  return s;
}

async function meta(env, k) { try { return (await env.DB.prepare('SELECT v, updated_ts FROM meta WHERE k=?').bind(k).first()) || null; } catch { return undefined; } }

// ---- one-time seed: the backfilled data is shipped as SQL chunks in the static assets (public/seed/, not in git)
// and applied by the cron, a few chunks per run, once D1 accepts writes. Idempotent (INSERT OR IGNORE).
const SEED_NOT_BEFORE = Date.parse('2026-12-07T00:05:00Z'); // after the D1 free-tier daily write counter resets
async function seedStep(env, source) {
  const db = d1(env);
  const st = await meta(env, 'seed');
  if (st?.v === 'done') return null;
  if (Date.now() < SEED_NOT_BEFORE && source === 'cron') return { summary: 'waiting for the D1 daily write reset before seeding' };
  const man = await env.ASSETS.fetch(new Request(SITE + '/seed/manifest.json'));
  if (!man.ok) return { summary: 'seed manifest missing' };
  const { chunks, rows } = await man.json();
  let i = st ? +st.v : 0, done = 0, est = 0;
  try {
    while (i < chunks.length && done < 4) {
      const sql = await (await env.ASSETS.fetch(new Request(SITE + '/seed/' + chunks[i]))).text();
      await env.DB.exec(sql);
      est += rows?.[i] || 0;
      i++; done++;
      await env.DB.prepare("INSERT OR REPLACE INTO meta(k,v,updated_ts) VALUES('seed',?,?)").bind(String(i), Math.floor(Date.now() / 1000)).run();
    }
  } catch (e) {
    console.log('seed paused at chunk', i, String(e?.message || e).slice(0, 200));
    return { summary: `seed paused at chunk ${i}/${chunks.length}: ${String(e?.message || e).slice(0, 160)}` };
  }
  if (i >= chunks.length) {
    const stats = await computeStats(db);
    await env.DB.prepare("INSERT OR REPLACE INTO meta(k,v,updated_ts) VALUES('stats',?,?)").bind(JSON.stringify(stats), Math.floor(Date.now() / 1000)).run();
    await env.DB.prepare("INSERT OR REPLACE INTO meta(k,v,updated_ts) VALUES('seed','done',?)").bind(Math.floor(Date.now() / 1000)).run();
    memo = null;
  }
  const summary = `seed ${i}/${chunks.length}${i >= chunks.length ? ' done, stats computed' : ''}`;
  await env.DB.prepare('INSERT INTO runs(started_ts,ended_ts,source,cg_calls,rpc_calls,rows_written,summary) VALUES(?,?,?,?,?,?,?)').bind(Math.floor(Date.now() / 1000), Math.floor(Date.now() / 1000), 'seed', 0, 0, est, summary).run();
  return { summary };
}

async function runCron(env, source = 'cron') {
  const seeded = await seedStep(env, source);
  if (seeded) return seeded;
  const db = d1(env);
  const started = Math.floor(Date.now() / 1000);
  const today = new Date().toISOString().slice(0, 10);
  // Write probe first: if D1 refuses writes (e.g. free-tier daily write limit), stop before spending API calls.
  try {
    await env.DB.prepare("INSERT OR REPLACE INTO meta(k,v,updated_ts) VALUES('heartbeat',?,?)").bind(source, started).run();
  } catch (e) {
    console.log('D1 not writable, skipping tick:', String(e?.message || e).slice(0, 160));
    return { summary: 'skipped: D1 not writable', counts: {} };
  }
  const budget = await env.DB.prepare(`SELECT
      (SELECT COALESCE(SUM(n),0) FROM calls WHERE day=? AND api='coingecko') today,
      (SELECT COALESCE(SUM(n),0) FROM calls WHERE day>=? AND api LIKE 'coingecko%') total,
      (SELECT COALESCE(SUM(rows_written),0) FROM runs WHERE started_ts >= ?) written`).bind(today, CG_BUDGET.since, Math.floor(Date.parse(today) / 1000)).first();
  if (budget.written >= DAILY_ROWS_WRITTEN_LIMIT) return { summary: `skipped: ${budget.written} rows written today (limit ${DAILY_ROWS_WRITTEN_LIMIT})` };
  const counts = {};
  const onCall = api => { counts[api] = (counts[api] || 0) + 1; };
  const cg = makeCg({ key: env.CG_KEY, onCall, minGapMs: 320 });
  // The public mainnet-beta RPC blocks Cloudflare egress, so the Worker only runs on-chain checks when a
  // reachable endpoint is configured; otherwise scripts/onchain-batch.mjs runs them and uploads the results.
  const rpc = env.SOLANA_RPC ? makeRpc({ url: env.SOLANA_RPC, onCall, minGapMs: 1100 }) : null;
  const cgBudget = !env.CG_KEY || budget.today >= CG_BUDGET.perDay || budget.total >= CG_BUDGET.total ? 0 : Math.min(CG_PER_TICK, CG_BUDGET.total - budget.total);
  let ctx = { log: [], dirty: false };
  let err = null;
  try {
    ctx = await tick({ db, cg, rpc, cgBudget, rpcBudget: 5 });
  } catch (e) { err = String(e?.message || e); }
  await db.batch(Object.entries(counts).map(([api, n]) => ['INSERT INTO calls(day,api,n) VALUES(?,?,?) ON CONFLICT(day,api) DO UPDATE SET n=n+excluded.n', [today, api, n]]));
  // recompute the published stats at most every STATS_EVERY_S when something changed (or when forced)
  let recomputed = false;
  const last = await meta(env, 'stats');
  if ((ctx.dirty && (!last || started - last.updated_ts > STATS_EVERY_S)) || source !== 'cron') {
    const stats = await computeStats(db);
    await db.run("INSERT OR REPLACE INTO meta(k,v,updated_ts) VALUES('stats',?,?)", [JSON.stringify(stats), Math.floor(Date.now() / 1000)]);
    recomputed = true; memo = null;
  }
  const summary = (err ? 'ERROR ' + err + ' | ' : '') + (cgBudget ? '' : 'CoinGecko budget reached | ') + ctx.log.slice(0, 30).join(' | ') + (recomputed ? ' | stats recomputed' : '');
  if (ctx.log.length || err || recomputed) {
    await db.run('INSERT INTO runs(started_ts,ended_ts,source,cg_calls,rpc_calls,rows_written,summary) VALUES(?,?,?,?,?,?,?)',
      [started, Math.floor(Date.now() / 1000), source, counts['coingecko'] || 0, counts['solana-rpc'] || 0, db.acc.written + 4, summary.slice(0, 2000)]);
  } else {
    // idle tick: account for the heartbeat + calls rows without logging a run row each time
    await db.run("INSERT INTO runs(started_ts,ended_ts,source,cg_calls,rpc_calls,rows_written,summary) SELECT ?,?,'idle',0,0,0,'idle ticks' WHERE NOT EXISTS (SELECT 1 FROM runs WHERE source='idle' AND started_ts >= ?)", [started, started, Math.floor(Date.parse(today) / 1000)]);
    await db.run("UPDATE runs SET rows_written = rows_written + ?, ended_ts=? WHERE source='idle' AND started_ts >= ?", [db.acc.written + 2, started, Math.floor(Date.parse(today) / 1000)]);
  }
  if (Math.random() < 0.05) await db.run('DELETE FROM runs WHERE started_ts < ?', [started - 14 * 86400]);
  return { summary, counts, rows_written: db.acc.written };
}

function esc(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

async function cached(req, ctx, maxAge, make) {
  const cache = caches.default, key = new Request(new URL(req.url).toString(), { method: 'GET' });
  const hit = await cache.match(key);
  if (hit) return hit;
  const res = await make();
  if (res.ok) { const r2 = new Response(res.body, res); r2.headers.set('cache-control', `public, max-age=${maxAge}`); ctx.waitUntil(cache.put(key, r2.clone())); return r2; }
  return res;
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const p = url.pathname;
    if (req.method === 'OPTIONS' && (p.startsWith('/api/') || p === '/actions.json')) return new Response(null, { headers: ACTION_HEADERS });
    if (p === '/api/stats') {
      const s = await getStats(env, req);
      return s ? json(s, 300) : json({ error: 'no stats yet' }, 30);
    }
    if (p === '/api/cohort') {
      const lp = url.searchParams.get('lp'), day = url.searchParams.get('day');
      if (!LP[lp] || !/^\d{4}-\d{2}-\d{2}$/.test(day || '')) return json({ error: 'bad params' }, 60);
      return cached(req, ctx, 900, async () => {
        let rows = null;
        try { rows = await cohortTokens(d1(env), lp, day); } catch { /* not seeded / demo */ }
        if (!rows || !rows.length) {
          const r = await env.ASSETS.fetch(new Request(new URL(`/data/cohorts/${lp}_${day}.json`, req.url)));
          if (r.ok) return json({ ...(await r.json()), source: 'snapshot' }, 900);
        }
        return json({ launchpad: lp, day, tokens: rows || [] }, 900);
      });
    }
    if (p === '/api/health') {
      return cached(req, ctx, 60, async () => {
        try {
          const runs = (await env.DB.prepare('SELECT * FROM runs ORDER BY id DESC LIMIT 15').all()).results;
          const calls = (await env.DB.prepare('SELECT * FROM calls ORDER BY day DESC LIMIT 20').all()).results;
          const since = Math.floor(Date.parse(new Date().toISOString().slice(0, 10)) / 1000);
          const w = await env.DB.prepare('SELECT COALESCE(SUM(rows_written),0) w, COUNT(*) n FROM runs WHERE started_ts >= ?').bind(since).first();
          const pending = await env.DB.prepare("SELECT (SELECT COUNT(*) FROM windows WHERE status='pending') windows_pending, (SELECT COUNT(*) FROM tokens WHERE next_fetch_ts <= unixepoch()) ohlcv_due, (SELECT COUNT(*) FROM tokens WHERE next_snap_ts <= unixepoch()) snapshots_due").first();
          return json({ now: Math.floor(Date.now() / 1000), seed: (await meta(env, 'seed'))?.v ?? null, heartbeat: await meta(env, 'heartbeat'), d1_rows_written_today: w.w, d1_daily_write_guard: DAILY_ROWS_WRITTEN_LIMIT, cg_budget: CG_BUDGET, pending, runs, calls }, 60);
        } catch (e) {
          return json({ now: Math.floor(Date.now() / 1000), seed: null, note: 'database not initialised yet; the site serves the committed snapshot', error: String(e?.message || e).slice(0, 200) }, 60);
        }
      });
    }
    if (p === '/api/admin/run' && req.method === 'POST') {
      if (!env.ADMIN_TOKEN || req.headers.get('authorization') !== 'Bearer ' + env.ADMIN_TOKEN) return json({ error: 'unauthorized' }, 0);
      try { return json(await runCron(env, 'manual'), 0); } catch (e) { return json({ error: String(e?.message || e).slice(0, 300) }, 0); }
    }
    if (p.startsWith('/api/admin/onchain')) {
      if (!env.ADMIN_TOKEN || req.headers.get('authorization') !== 'Bearer ' + env.ADMIN_TOKEN) return json({ error: 'unauthorized' }, 0);
      if (req.method === 'GET') {
        const lim = Math.min(500, +url.searchParams.get('limit') || 100);
        const rows = (await env.DB.prepare('SELECT address, created_ts FROM tokens WHERE onchain_sample=1 AND rpc_ts IS NULL AND rpc_err IS NULL ORDER BY created_ts DESC LIMIT ?').bind(lim).all()).results;
        return json({ pending: rows }, 0);
      }
      if (req.method === 'POST') {
        const body = await req.json();
        const db = d1(env);
        const stmts = [];
        for (const r of (Array.isArray(body.results) ? body.results : []).slice(0, 500)) {
          if (typeof r.address !== 'string' || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(r.address)) continue;
          if (r.error) stmts.push(['UPDATE tokens SET rpc_err=?, rpc_ts=? WHERE address=? AND onchain_sample=1', [String(r.error).slice(0, 200), r.rpc_ts | 0, r.address]]);
          else stmts.push(['UPDATE tokens SET mint_auth=?, freeze_auth=?, top10_pct=?, holders_n=?, pda_pct=?, rpc_ts=?, rpc_err=NULL WHERE address=? AND onchain_sample=1', [r.mint_auth ? 1 : 0, r.freeze_auth ? 1 : 0, +r.top10_pct, r.holders_n | 0, +r.pda_pct, r.rpc_ts | 0, r.address]]);
        }
        await db.batch(stmts);
        if (body.calls) await db.run("INSERT INTO calls(day,api,n) VALUES(?,'solana-rpc',?) ON CONFLICT(day,api) DO UPDATE SET n=n+excluded.n", [new Date().toISOString().slice(0, 10), body.calls | 0]);
        await db.run("INSERT INTO runs(started_ts,ended_ts,source,cg_calls,rpc_calls,rows_written,summary) VALUES(?,?,'onchain-upload',0,?,?,?)", [Math.floor(Date.now() / 1000), Math.floor(Date.now() / 1000), body.calls | 0, db.acc.written + 1, `uploaded ${stmts.length}`]);
        return json({ updated: stmts.length }, 0);
      }
    }
    let m;
    if ((m = p.match(/^\/og\/([a-z0-9-]+)\.png$/))) {
      const cache = caches.default;
      const key = new Request(url.toString(), req);
      const hit = await cache.match(key);
      if (hit) return hit;
      const stats = await getStats(env, req);
      const model = stats && cardModel(stats, m[1], url.searchParams.get('metric'));
      if (!model) return new Response('not found', { status: 404 });
      const png = await renderCardPng(model);
      const res = new Response(png, { headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=3600', 'access-control-allow-origin': '*' } });
      ctx.waitUntil(cache.put(key, res.clone()));
      return res;
    }
    if ((m = p.match(/^\/card\/([a-z0-9-]+)$/))) {
      const stats = await getStats(env, req);
      const metric = url.searchParams.get('metric') || '';
      const model = stats && cardModel(stats, m[1], metric);
      if (!model) return new Response('not found', { status: 404 });
      const img = `${SITE}/og/${m[1]}.png?v=${stats.generated_ts}${metric ? '&metric=' + encodeURIComponent(metric) : ''}`;
      const title = `${model.big} ${model.line1} ${model.line2}`;
      const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(model.foot)}">
<meta property="og:image" content="${img}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="${img}">
<meta http-equiv="refresh" content="0;url=/?lp=${esc(m[1])}#card">
</head><body style="background:#111;color:#eee;font-family:system-ui"><p><a style="color:#9cf" href="/?lp=${esc(m[1])}#card">Open Afterlaunch</a></p><img src="${img}" width="600" alt="${esc(title)}"><p>On-chain data provided by GeckoTerminal · Powered by CoinGecko API</p></body></html>`;
      return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=600' } });
    }
    // Solana Action (Blink): a launchpad's survival card as an Action. Spec: GET -> ActionGetResponse,
    // POST -> ActionPostResponse (here type "external-link", which needs no transaction). Not registered anywhere.
    if (p === '/actions.json') return json({ rules: [{ pathPattern: '/card/*', apiPath: '/api/actions/card/*' }, { pathPattern: '/api/actions/**', apiPath: '/api/actions/**' }] }, 3600, ACTION_HEADERS);
    if ((m = p.match(/^\/api\/actions\/card\/([a-z0-9-]+)$/))) {
      const stats = await getStats(env, req);
      const model = stats && cardModel(stats, m[1], url.searchParams.get('metric'));
      if (!model) return new Response(JSON.stringify({ message: 'unknown launchpad' }), { status: 404, headers: { 'content-type': 'application/json', ...ACTION_HEADERS } });
      if (req.method === 'POST') {
        let body = {};
        try { body = await req.json(); } catch { /* empty body */ }
        if (body.account && !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(body.account)) return new Response(JSON.stringify({ message: 'invalid account' }), { status: 400, headers: { 'content-type': 'application/json', ...ACTION_HEADERS } });
        return json({ type: 'external-link', externalLink: `${SITE}/?lp=${m[1]}#leaderboard` }, 0, ACTION_HEADERS);
      }
      return json({
        type: 'action', icon: `${SITE}/og/${m[1]}.png?v=${stats.generated_ts}${model.metric ? '&metric=' + model.metric : ''}`,
        title: `${model.lp}: ${model.big} ${model.line2.replace(/\.$/, '')}`.slice(0, 120),
        description: `${model.line1} ${model.line2} ${model.foot}. ${model.def} On-chain data provided by GeckoTerminal · Powered by CoinGecko API.`,
        label: 'Open survival data',
        links: { actions: [{ type: 'external-link', label: 'Open survival data', href: `${SITE}/api/actions/card/${m[1]}${model.metric ? '?metric=' + model.metric : ''}` }] },
      }, 300, ACTION_HEADERS);
    }
    return env.ASSETS.fetch(req);
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runCron(env, 'cron').catch(e => console.log('cron failed:', String(e?.message || e).slice(0, 300))));
  },
};
