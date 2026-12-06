// Afterlaunch Cloudflare Worker: static site + JSON API + share cards + cron pipeline.
import { tick } from './core/pipeline.js';
import { makeCg, makeRpc } from './core/clients.js';
import { computeStats, cohortTokens } from './core/stats.js';
import { LP } from './core/config.js';
import { renderCardPng, cardModel } from './card.js';

const SITE = 'https://afterlaunch.zuhause-server.workers.dev';
const ACTION_HEADERS = { 'x-action-version': '2.4', 'x-blockchain-ids': 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp' };
const DAILY_CG_LIMIT = 6000; // hard stop per UTC day (the key is shared; total budget across the hackathon is ~150k)

function d1(env) {
  const bind = (sql, p = []) => env.DB.prepare(sql).bind(...p.map(v => (v === undefined ? null : v)));
  return {
    all: async (sql, p) => (await bind(sql, p).all()).results,
    run: async (sql, p) => bind(sql, p).run(),
    batch: async list => { if (list.length) await env.DB.batch(list.map(([s, p]) => bind(s, p))); },
  };
}

const json = (obj, maxAge = 120, extra = {}) => new Response(JSON.stringify(obj), {
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': `public, max-age=${maxAge}`, 'access-control-allow-origin': '*', ...extra },
});

async function getStats(env) {
  const r = await env.DB.prepare("SELECT v, updated_ts FROM meta WHERE k='stats'").first();
  return r ? JSON.parse(r.v) : null;
}

async function runCron(env, source = 'cron') {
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
  const used = (await env.DB.prepare("SELECT n FROM calls WHERE day=? AND api='coingecko'").bind(today).first())?.n || 0;
  const counts = {};
  const onCall = api => { counts[api] = (counts[api] || 0) + 1; };
  const cg = makeCg({ key: env.CG_KEY, onCall, minGapMs: 320 });
  // The public mainnet-beta RPC blocks Cloudflare egress, so the Worker only runs on-chain checks when a
  // reachable endpoint is configured; otherwise scripts/onchain-batch.mjs runs them and uploads the results.
  const rpc = env.SOLANA_RPC ? makeRpc({ url: env.SOLANA_RPC, onCall, minGapMs: 1100 }) : null;
  let ctx = { log: [], dirty: false };
  let err = null;
  try {
    ctx = await tick({ db, cg, rpc, cgBudget: used >= DAILY_CG_LIMIT || !env.CG_KEY ? 0 : 34, rpcBudget: 5 });
  } catch (e) { err = String(e?.message || e); }
  const stmts = Object.entries(counts).map(([api, n]) => ['INSERT INTO calls(day,api,n) VALUES(?,?,?) ON CONFLICT(day,api) DO UPDATE SET n=n+excluded.n', [today, api, n]]);
  await db.batch(stmts);
  // recompute the published stats at most every 30 minutes (or when forced)
  const last = await env.DB.prepare("SELECT updated_ts FROM meta WHERE k='stats'").first();
  let recomputed = false;
  if (ctx.dirty || source !== 'cron') {
    if (!last || started - last.updated_ts > 1800 || source !== 'cron') {
      const stats = await computeStats(db);
      await env.DB.prepare("INSERT OR REPLACE INTO meta(k,v,updated_ts) VALUES('stats',?,?)").bind(JSON.stringify(stats), Math.floor(Date.now() / 1000)).run();
      recomputed = true;
    }
  }
  const summary = (err ? 'ERROR ' + err + ' | ' : '') + ctx.log.slice(0, 30).join(' | ') + (recomputed ? ' | stats recomputed' : '');
  await env.DB.prepare('INSERT INTO runs(started_ts,ended_ts,source,cg_calls,rpc_calls,summary) VALUES(?,?,?,?,?,?)')
    .bind(started, Math.floor(Date.now() / 1000), source, counts['coingecko'] || 0, counts['solana-rpc'] || 0, summary.slice(0, 2000)).run();
  await env.DB.prepare('DELETE FROM runs WHERE id < (SELECT MAX(id) - 500 FROM runs)').run();
  return { summary, counts };
}

function esc(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const p = url.pathname;
    if (p === '/api/stats') {
      const s = await getStats(env);
      return s ? json(s, 300) : json({ error: 'no stats yet' }, 30);
    }
    if (p === '/api/cohort') {
      const lp = url.searchParams.get('lp'), day = url.searchParams.get('day');
      if (!LP[lp] || !/^\d{4}-\d{2}-\d{2}$/.test(day || '')) return json({ error: 'bad params' }, 60);
      const rows = await cohortTokens(d1(env), lp, day);
      return json({ launchpad: lp, day, tokens: rows }, 600);
    }
    if (p === '/api/health') {
      const runs = (await env.DB.prepare('SELECT * FROM runs ORDER BY id DESC LIMIT 12').all()).results;
      const calls = (await env.DB.prepare('SELECT * FROM calls ORDER BY day DESC LIMIT 40').all()).results;
      const pending = await env.DB.prepare("SELECT (SELECT COUNT(*) FROM windows WHERE status='pending') windows_pending, (SELECT COUNT(*) FROM tokens WHERE in_sample=1 AND next_fetch_ts <= unixepoch()) ohlcv_due, (SELECT COUNT(*) FROM tokens WHERE onchain_sample=1 AND rpc_ts IS NULL AND rpc_err IS NULL) onchain_pending").first();
      return json({ now: Math.floor(Date.now() / 1000), pending, runs, calls }, 0);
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
        if (body.calls) await env.DB.prepare("INSERT INTO calls(day,api,n) VALUES(?,'solana-rpc',?) ON CONFLICT(day,api) DO UPDATE SET n=n+excluded.n").bind(new Date().toISOString().slice(0, 10), body.calls | 0).run();
        return json({ updated: stmts.length }, 0);
      }
    }
    let m;
    if ((m = p.match(/^\/og\/([a-z0-9-]+)\.png$/))) {
      const cache = caches.default;
      const key = new Request(url.toString(), req);
      const hit = await cache.match(key);
      if (hit) return hit;
      const stats = await getStats(env);
      const model = stats && cardModel(stats, m[1], url.searchParams.get('metric'));
      if (!model) return new Response('not found', { status: 404 });
      const png = await renderCardPng(model);
      const res = new Response(png, { headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=3600' } });
      ctx.waitUntil(cache.put(key, res.clone()));
      return res;
    }
    if ((m = p.match(/^\/card\/([a-z0-9-]+)$/))) {
      const stats = await getStats(env);
      const metric = url.searchParams.get('metric') || '';
      const model = stats && cardModel(stats, m[1], metric);
      if (!model) return new Response('not found', { status: 404 });
      const img = `${SITE}/og/${m[1]}.png?v=${stats.generated_ts}${metric ? '&metric=' + encodeURIComponent(metric) : ''}`;
      const title = `${model.big} — ${model.line1} ${model.line2}`;
      const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(model.foot)}">
<meta property="og:image" content="${img}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="${img}">
<meta http-equiv="refresh" content="0;url=/?lp=${esc(m[1])}#card">
</head><body style="background:#111;color:#eee;font-family:system-ui"><p><a style="color:#9cf" href="/?lp=${esc(m[1])}#card">Open Afterlaunch</a></p><img src="${img}" width="600" alt="${esc(title)}"><p>On-chain data provided by GeckoTerminal · Powered by CoinGecko API</p></body></html>`;
      return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=600' } });
    }
    // Solana Action (Blink): a shareable survival card that unfurls in Blink-capable clients.
    if (p === '/actions.json') return json({ rules: [{ pathPattern: '/card/*', apiPath: '/api/actions/card/*' }, { pathPattern: '/api/actions/**', apiPath: '/api/actions/**' }] }, 3600, ACTION_HEADERS);
    if ((m = p.match(/^\/api\/actions\/card\/([a-z0-9-]+)$/))) {
      if (req.method === 'OPTIONS') return new Response(null, { headers: { ...ACTION_HEADERS, 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET,POST,OPTIONS', 'access-control-allow-headers': 'Content-Type, Authorization, Content-Encoding, Accept-Encoding' } });
      const stats = await getStats(env);
      const model = stats && cardModel(stats, m[1], url.searchParams.get('metric'));
      if (!model) return json({ message: 'unknown launchpad' }, 60, ACTION_HEADERS);
      if (req.method === 'POST') return json({ type: 'external-link', externalLink: `${SITE}/?lp=${m[1]}#leaderboard` }, 0, ACTION_HEADERS);
      return json({
        type: 'action', icon: `${SITE}/og/${m[1]}.png?v=${stats.generated_ts}`, title: `${model.big} ${model.line1} ${model.line2}`,
        description: `${model.foot}. ${model.def} On-chain data provided by GeckoTerminal · Powered by CoinGecko API.`,
        label: 'Open survival data',
        links: { actions: [{ type: 'external-link', label: 'Open survival data', href: `/api/actions/card/${m[1]}` }] },
      }, 300, ACTION_HEADERS);
    }
    return env.ASSETS.fetch(req);
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runCron(env, 'cron').catch(e => console.log('cron failed:', String(e?.message || e).slice(0, 300))));
  },
};
