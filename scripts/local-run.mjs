// Local runner: executes the same pipeline as the Cloudflare cron against a local SQLite file.
// Usage: CG_KEY=... node scripts/local-run.mjs [--ticks N] [--no-rpc] [--only-sampling] [--gap-ms 200]
// The CoinGecko key is read from the CG_KEY environment variable only; it is never printed or written.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { tick } from '../src/core/pipeline.js';
import { makeCg, makeRpc } from '../src/core/clients.js';
import { computeStats } from '../src/core/stats.js';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
export const DBFILE = process.env.AL_DB || path.join(ROOT, '.cache', 'al2.sqlite');
export function openDb(file = DBFILE, readOnly = false) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const sq = new DatabaseSync(file, { timeout: 30000, readOnly });
  if (!readOnly) { sq.exec('PRAGMA journal_mode=WAL'); sq.exec(fs.readFileSync(path.join(ROOT, 'migrations', '0001_init.sql'), 'utf8')); }
  return {
    sq,
    async all(sql, params = []) { return sq.prepare(sql).all(...params); },
    async run(sql, params = []) { return sq.prepare(sql).run(...params); },
    async batch(list) { sq.exec('BEGIN'); try { for (const [s, p] of list) sq.prepare(s).run(...(p || [])); sq.exec('COMMIT'); } catch (e) { sq.exec('ROLLBACK'); throw e; } },
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const key = process.env.CG_KEY;
  if (!key) { console.error('Set CG_KEY (a CoinGecko API key with on-chain access). See .env.example.'); process.exit(1); }
  const db = openDb();
  const args = process.argv.slice(2);
  const arg = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
  const ticks = +arg('--ticks', 100000);
  const day = () => new Date().toISOString().slice(0, 10);
  const onCall = api => { db.sq.prepare('INSERT INTO calls(day,api,n) VALUES(?,?,1) ON CONFLICT(day,api) DO UPDATE SET n=n+1').run(day(), api + '-local'); };
  const cg = makeCg({ key, onCall, minGapMs: +arg('--gap-ms', 200) });
  const rpc = args.includes('--no-rpc') ? null : makeRpc({ url: process.env.SOLANA_RPC, onCall, minGapMs: 400 });
  const t0 = Date.now();
  for (let i = 0; i < ticks; i++) {
    const ctx = await tick({ db, cg, rpc, cgBudget: 60, rpcBudget: 30, ohlcvMax: args.includes('--only-sampling') ? 0 : 1e9 });
    if (!ctx.log.length) break;
    console.log(new Date().toISOString().slice(11, 19), `cg=${cg.count()} rpc=${rpc?.count() ?? 0}`, ctx.log.filter(l => !l.startsWith('window ')).join(' | ') || ctx.log.at(-1));
  }
  const stats = await computeStats(db);
  db.sq.prepare('INSERT OR REPLACE INTO meta(k,v,updated_ts) VALUES(?,?,?)').run('stats', JSON.stringify(stats), Math.floor(Date.now() / 1000));
  console.log('done in', Math.round((Date.now() - t0) / 1000), 's; cg calls this run', cg.count());
}
