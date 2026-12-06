// Local runner: executes the same pipeline as the Cloudflare cron against a local SQLite file.
// Usage: node scripts/local-run.mjs [--ticks N] [--no-rpc] [--only-sampling]
// The CoinGecko key is read from env CG_KEY or (macOS) the Keychain; it is never printed or written.
import { DatabaseSync } from 'node:sqlite';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { tick } from '../src/core/pipeline.js';
import { makeCg, makeRpc } from '../src/core/clients.js';
import { computeStats } from '../src/core/stats.js';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const DBFILE = process.env.AL_DB || path.join(ROOT, '.cache', 'afterlaunch.sqlite');
fs.mkdirSync(path.dirname(DBFILE), { recursive: true });
const sq = new DatabaseSync(DBFILE, { timeout: 30000 });
sq.exec('PRAGMA journal_mode=WAL');
sq.exec(fs.readFileSync(path.join(ROOT, 'migrations', '0001_init.sql'), 'utf8'));
export const db = {
  async all(sql, params = []) { return sq.prepare(sql).all(...params); },
  async run(sql, params = []) { return sq.prepare(sql).run(...params); },
  async batch(list) { sq.exec('BEGIN'); try { for (const [s, p] of list) sq.prepare(s).run(...(p || [])); sq.exec('COMMIT'); } catch (e) { sq.exec('ROLLBACK'); throw e; } },
};
const args = process.argv.slice(2);
const ticks = +(args[args.indexOf('--ticks') + 1] || 0) || 100000;
const key = process.env.CG_KEY || execSync('security find-generic-password -a godmode-builds -s coingecko-analyst-key -w').toString().trim();
const day = () => new Date().toISOString().slice(0, 10);
const onCall = api => { sq.prepare('INSERT INTO calls(day,api,n) VALUES(?,?,1) ON CONFLICT(day,api) DO UPDATE SET n=n+1').run(day(), api + '-local'); };
const cg = makeCg({ key, onCall, minGapMs: 320 });
const rpc = args.includes('--no-rpc') ? null : makeRpc({ onCall, minGapMs: 400 });
const t0 = Date.now();
for (let i = 0; i < ticks; i++) {
  const ctx = await tick({ db, cg, rpc, cgBudget: 60, rpcBudget: 30, ohlcvMax: args.includes('--only-sampling') ? 0 : 1e9 });
  const worked = ctx.log.length > 0;
  if (worked) console.log(new Date().toISOString().slice(11, 19), `cg=${cg.count()} rpc=${rpc?.count() ?? 0}`, ctx.log.filter(l => !l.startsWith('window ')).join(' | ') || ctx.log.at(-1));
  if (!worked) break;
}
const stats = await computeStats(db);
sq.prepare('INSERT OR REPLACE INTO meta(k,v,updated_ts) VALUES(?,?,?)').run('stats', JSON.stringify(stats), Math.floor(Date.now() / 1000));
console.log('done in', Math.round((Date.now() - t0) / 1000), 's; cg calls this run', cg.count());
