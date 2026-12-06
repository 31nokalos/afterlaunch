// Verification: re-enumerate stored sampling windows with a different split and compare the pool sets.
import { DatabaseSync } from 'node:sqlite';
import { execSync } from 'node:child_process';
import { enumerateWindow } from '../src/core/pipeline.js';
import { makeCg } from '../src/core/clients.js';
const sq = new DatabaseSync(new URL('../.cache/afterlaunch.sqlite', import.meta.url).pathname, { readOnly: true, timeout: 30000 });
const key = process.env.CG_KEY || execSync('security find-generic-password -a godmode-builds -s coingecko-analyst-key -w').toString().trim();
const cg = makeCg({ key });
const pick = [
  ...sq.prepare("SELECT * FROM windows WHERE status='done' AND launchpad='pump-fun' AND day='2026-12-05' ORDER BY start_ts LIMIT 8 OFFSET 4").all(),
  ...sq.prepare("SELECT * FROM windows WHERE status='done' AND launchpad='bags-fm' AND day='2026-12-05' LIMIT 1").all(),
];
for (const w of pick) {
  const a = await enumerateWindow(cg, w.launchpad, w.start_ts, w.end_ts, 45, 300);
  const now = new Set(a.pools.map(x => x.attributes.address));
  const stored = new Set(sq.prepare('SELECT pool FROM tokens WHERE launchpad=? AND created_ts>=? AND created_ts<?').all(w.launchpad, w.start_ts, w.end_ts).map(r => r.pool));
  const onlyNow = [...now].filter(x => !stored.has(x)), onlyStored = [...stored].filter(x => !now.has(x));
  console.log(`${w.launchpad} ${new Date(w.start_ts * 1000).toISOString().slice(0, 16)}+${(w.end_ts - w.start_ts) / 60}min stored=${stored.size} re-enumerated=${now.size} only_now=${onlyNow.length} only_stored=${onlyStored.length}`);
}
console.log('calls', cg.count());
