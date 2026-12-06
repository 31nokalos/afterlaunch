// Compute the published stats JSON from the local SQLite (read-only) and print a summary.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import { computeStats } from '../src/core/stats.js';
const sq = new DatabaseSync(new URL('../.cache/afterlaunch.sqlite', import.meta.url).pathname, { readOnly: true });
const db = { all: async (s, p = []) => sq.prepare(s).all(...p) };
const t = performance.now();
const S = await computeStats(db);
console.log('computed in', Math.round(performance.now() - t), 'ms');
fs.writeFileSync(new URL('../.cache/stats.json', import.meta.url), JSON.stringify(S, null, 1));
for (const l of S.launchpads) console.log(l.id.padEnd(18), 'tracked', l.tracked, 'fetched', l.ohlcv_fetched, 'h1', l.hour1 && `${l.hour1.k}/${l.hour1.n}`, 'd1', l.day[1] && `${l.day[1].k}/${l.day[1].n}`, 'd3', l.day[3] && `${l.day[3].k}/${l.day[3].n}`, 'med', l.km[100]?.median_h, 'grad1', l.graduation?.by_day1 && `${l.graduation.by_day1.k}/${l.graduation.by_day1.n}`, 'lpd', l.launches_per_day);
console.log('onchain', JSON.stringify(S.onchain).slice(0, 600));
