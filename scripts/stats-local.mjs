// Compute the published stats JSON from the local SQLite (read-only) and print a summary.
import fs from 'node:fs';
import path from 'node:path';
import { openDb } from './local-run.mjs';
import { computeStats } from '../src/core/stats.js';
const db = openDb(undefined, true);
const t = performance.now();
const S = await computeStats(db);
console.log('computed in', Math.round(performance.now() - t), 'ms');
fs.writeFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), '..', '.cache', 'stats.json'), JSON.stringify(S, null, 1));
const f = x => x ? `${x.k}/${x.n}=${(x.p * 100).toFixed(1)}% [${(x.lo * 100).toFixed(1)}-${(x.hi * 100).toFixed(1)}]${x.deff ? ' deff ' + x.deff : ''}${x.unstable ? ' UNSTABLE' : ''} ${x.cohorts ? x.cohorts[0].slice(5) + '..' + x.cohorts.at(-1).slice(5) : ''}` : '-';
for (const l of S.launchpads) console.log(l.id.padEnd(18), 'tracked', l.tracked, 'meas', l.ohlcv_fetched, '\n   h1', f(l.hour1), '\n   d1', f(l.day[1]), '\n   d3', f(l.day[3]), '\n   grad1', f(l.graduation?.by_day1), '\n   med|1h', l.km[100]?.median_h_given_1h, 'S1', l.km[100]?.alive_1h?.toFixed(3), 'rank', JSON.stringify(l.rank), 'two_pools', l.measure.two_pools);
console.log('onchain', JSON.stringify(S.onchain).slice(0, 900));
