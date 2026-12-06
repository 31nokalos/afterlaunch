// Writes the committed data snapshot used by `npm run demo` (and by the live site until its database is filled):
// public/data/stats.json (derived statistics) and, per launchpad, the token list of its newest fully measured launch day.
// Reads the local SQLite only; contains no keys. Usage: node scripts/build-snapshot.mjs
import fs from 'node:fs';
import path from 'node:path';
import { openDb } from './local-run.mjs';
import { computeStats, cohortTokens } from '../src/core/stats.js';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = path.join(ROOT, 'public', 'data');
const db = openDb(undefined, true);
const S = await computeStats(db);
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, 'cohorts'), { recursive: true });
fs.writeFileSync(path.join(OUT, 'stats.json'), JSON.stringify(S));
const strip = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v != null).map(([k, v]) => [k, typeof v === 'number' && !Number.isInteger(v) ? Math.round(v * 100) / 100 : v]));
let files = 0;
for (const lp of S.launchpads) {
  const c = S.cohorts.filter(x => x.launchpad === lp.id && x.fully_measured).at(-1);
  if (!c) continue;
  const tokens = (await cohortTokens(db, lp.id, c.day)).map(strip);
  fs.writeFileSync(path.join(OUT, 'cohorts', `${lp.id}_${c.day}.json`), JSON.stringify({ launchpad: lp.id, day: c.day, tokens }));
  files++;
}
console.log('snapshot:', Math.round(fs.statSync(path.join(OUT, 'stats.json')).size / 1024), 'KB stats,', files, 'cohort files');
