// One-off (6 Dec 2026): copy the v1 local SQLite (.cache/afterlaunch.sqlite) into the v2 schema (.cache/al2.sqlite).
// Keeps cohorts, windows, the sampled tokens with their snapshots and on-chain results; drops v1 lifetimes, which were
// measured on clock hours from token-level OHLCV and are re-measured launch-relative from launch + graduation pools.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { DEF, DAY } from '../src/core/config.js';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const src = new DatabaseSync(path.join(ROOT, '.cache', 'afterlaunch.sqlite'), { readOnly: true });
const out = path.join(ROOT, '.cache', 'al2.sqlite');
if (fs.existsSync(out)) throw new Error(out + ' exists');
const dst = new DatabaseSync(out);
dst.exec(fs.readFileSync(path.join(ROOT, 'migrations', '0001_init.sql'), 'utf8'));
dst.exec('BEGIN');
for (const c of src.prepare('SELECT * FROM cohorts').all()) {
  dst.prepare('INSERT INTO cohorts(launchpad,day,mode,windows_total,windows_done,frame_seconds,pools_found,sample_n,window_rule,status,note,created_ts,finalized_ts) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(c.launchpad, c.day, c.mode, c.windows_total, c.windows_done, c.frame_seconds, c.pools_found, c.sample_n, c.mode === 'sample' ? 'fnv1a-legacy' : 'full', c.status, c.note, c.created_ts, c.finalized_ts);
}
for (const w of src.prepare('SELECT * FROM windows').all()) {
  dst.prepare('INSERT INTO windows(id,launchpad,day,start_ts,end_ts,status,pages,pools_found,fetched_ts,err) VALUES(?,?,?,?,?,?,?,?,?,?)')
    .run(w.id, w.launchpad, w.day, w.start_ts, w.end_ts, w.status, w.pages, w.pools_found, w.fetched_ts, w.err);
}
const snaps = {};
for (const s of src.prepare('SELECT * FROM snapshots WHERE milestone > 0').all()) (snaps[s.address] ||= {})[s.milestone] = [s.taken_ts, Math.round(s.age_h * 100) / 100, s.reserve_usd, s.vol24];
const now = Math.floor(Date.now() / 1000);
let n = 0;
for (const t of src.prepare('SELECT * FROM tokens WHERE in_sample=1').all()) {
  const liq = snaps[t.address] || null;
  const taken = liq ? Math.max(...Object.keys(liq).map(Number)) : 0;
  let m = [0, ...DEF.milestones].find(x => x > taken) ?? null;
  const ageD = (now - t.created_ts) / DAY;
  while (m != null && ageD >= m + 1) m = [0, ...DEF.milestones].find(x => x > m) ?? null;
  dst.prepare(`INSERT INTO tokens(address,launchpad,day,pool,created_ts,name,quote,first_reserve,h,onchain_sample,next_fetch_ts,
      grad,grad_ts,grad_pool,grad_pct,snap_ts,snap_reserve,snap_vol24,snap_top_dex,liq,next_snap,next_snap_ts,
      mint_auth,freeze_auth,top10_pct,holders_n,pda_pct,rpc_ts,rpc_err) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(t.address, t.launchpad, t.day, t.pool, t.created_ts, t.name, t.quote, t.first_reserve, t.h, t.onchain_sample, t.created_ts + DEF.fetchAgesDays[0] * DAY,
      t.grad, t.grad_ts, t.grad_pool, t.grad_pct, t.snap_ts, t.snap_reserve, t.snap_vol24, t.snap_top_dex, liq ? JSON.stringify(liq) : null, m, m == null ? null : t.created_ts + m * DAY,
      t.mint_auth, t.freeze_auth, t.top10_pct, t.holders_n, t.pda_pct, t.rpc_ts, t.rpc_err);
  n++;
}
for (const c of src.prepare('SELECT * FROM calls').all()) dst.prepare('INSERT INTO calls(day,api,n) VALUES(?,?,?)').run(c.day, c.api, c.n);
dst.exec('COMMIT');
console.log('tokens', n);
