// Repair pass (6 Dec 2026): the first enumeration used 25 s of padding, but the API evaluates the
// pool-age filter against a coarse server clock, so pools near window edges could be missed
// (measured: 15 of 190 pools in 8 pump.fun windows). Re-enumerate every stored window with 150 s
// padding, add missing pools, then redo the reproducible hash subsample for capped cohorts.
import { DatabaseSync } from 'node:sqlite';
import { execSync } from 'node:child_process';
import { enumerateWindow } from '../src/core/pipeline.js';
import { makeCg } from '../src/core/clients.js';
import { LP, DEF, fnv1a } from '../src/core/config.js';
const sq = new DatabaseSync(new URL('../.cache/afterlaunch.sqlite', import.meta.url).pathname, { timeout: 60000 });
const key = process.env.CG_KEY || execSync('security find-generic-password -a godmode-builds -s coingecko-analyst-key -w').toString().trim();
const onCall = api => sq.prepare("INSERT INTO calls(day,api,n) VALUES(?,?,1) ON CONFLICT(day,api) DO UPDATE SET n=n+1").run(new Date().toISOString().slice(0, 10), 'coingecko-local');
const cg = makeCg({ key, onCall, minGapMs: 900 }); // runs alongside the backfill: keep the total under ~200 req/min
const wins = sq.prepare("SELECT * FROM windows WHERE status='done' AND (err IS NULL OR err NOT LIKE 'repaired%') ORDER BY start_ts").all();
let added = 0;
for (const w of wins) {
  const { pools, capped } = await enumerateWindow(cg, w.launchpad, w.start_ts, w.end_ts, 45, 150);
  if (capped) { console.log('capped', w.id); continue; }
  let n = 0;
  sq.exec('BEGIN');
  for (const x of pools) {
    const tok = x.relationships.base_token.data.id.replace(/^solana_/, '');
    const r = sq.prepare('INSERT OR IGNORE INTO tokens(address,launchpad,day,pool,created_ts,name,quote,first_reserve,h) VALUES(?,?,?,?,?,?,?,?,?)').run(
      tok, w.launchpad, w.day, x.attributes.address, Date.parse(x.attributes.pool_created_at) / 1000, x.attributes.name.split(' / ')[0].slice(0, 60), x.attributes.name.split(' / ').slice(1).join(' / ').slice(0, 30), +x.attributes.reserve_in_usd || 0, fnv1a(tok));
    n += Number(r.changes);
  }
  const total = sq.prepare('SELECT COUNT(*) c FROM tokens WHERE launchpad=? AND created_ts>=? AND created_ts<?').get(w.launchpad, w.start_ts, w.end_ts).c;
  sq.prepare("UPDATE windows SET pools_found=?, err=? WHERE id=?").run(total, `repaired: +${n} (re-enumerated with 150s padding)`, w.id);
  sq.exec('COMMIT');
  added += n;
  if (n) console.log(w.launchpad, new Date(w.start_ts * 1000).toISOString().slice(0, 16), '+', n);
}
// recount cohorts and redo the subsample
const now = Math.floor(Date.now() / 1000);
for (const c of sq.prepare("SELECT * FROM cohorts WHERE status='tracking'").all()) {
  const cap = LP[c.launchpad]?.cap ?? 300;
  sq.exec('BEGIN');
  sq.prepare('UPDATE cohorts SET pools_found=(SELECT COALESCE(SUM(pools_found),0) FROM windows WHERE launchpad=? AND day=? AND status=\'done\'), tokens_found=(SELECT COUNT(*) FROM tokens WHERE launchpad=? AND day=?) WHERE launchpad=? AND day=?').run(c.launchpad, c.day, c.launchpad, c.day, c.launchpad, c.day);
  const keep = new Set(sq.prepare('SELECT address FROM tokens WHERE launchpad=? AND day=? ORDER BY h LIMIT ?').all(c.launchpad, c.day, cap).map(r => r.address));
  for (const t of sq.prepare('SELECT address, in_sample, h FROM tokens WHERE launchpad=? AND day=?').all(c.launchpad, c.day)) {
    const want = keep.has(t.address) ? 1 : 0;
    if (want && !t.in_sample) sq.prepare(`UPDATE tokens SET in_sample=1, onchain_sample=CASE WHEN (h % ${DEF.onchainEvery})=0 THEN 1 ELSE 0 END, next_fetch_ts=MAX(created_ts + ${DEF.fetchAgesDays[0] * 86400}, ?) WHERE address=?`).run(now, t.address);
    if (!want && t.in_sample) sq.prepare('UPDATE tokens SET in_sample=0, onchain_sample=0 WHERE address=?').run(t.address);
  }
  sq.prepare('UPDATE cohorts SET sample_n=(SELECT COUNT(*) FROM tokens WHERE launchpad=? AND day=? AND in_sample=1) WHERE launchpad=? AND day=?').run(c.launchpad, c.day, c.launchpad, c.day);
  sq.exec('COMMIT');
}
console.log('added', added, 'calls', cg.count());
