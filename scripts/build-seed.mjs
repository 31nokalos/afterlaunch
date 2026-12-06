// Builds public/seed/ (not committed): the local v2 SQLite as SQL chunks that the Worker cron applies to an empty D1
// database, a few chunks per run, once D1 accepts writes. Usage: node scripts/build-seed.mjs [--extra-calls 90]
import fs from 'node:fs';
import path from 'node:path';
import { openDb } from './local-run.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = path.join(ROOT, 'public', 'seed');
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const db = openDb(undefined, true);
const clean = s => String(s).replace(/[\u0000-\u001f\u2028\u2029]/g, " ");
const lit = v => v === null || v === undefined ? 'NULL' : typeof v === 'number' || typeof v === 'bigint' ? String(v) : `'${clean(v).replace(/'/g, "''")}'`;

function inserts(table, rows, maxBytes = 60000) {
  if (!rows.length) return [];
  const cols = Object.keys(rows[0]);
  const lines = [];
  let cur = [];
  let size = 0;
  const flush = () => { if (cur.length) lines.push(`INSERT OR IGNORE INTO ${table}(${cols.join(',')}) VALUES ${cur.join(',')};`); cur = []; size = 0; };
  for (const r of rows) {
    const v = `(${cols.map(c => lit(r[c])).join(',')})`;
    if (size + v.length > maxBytes) flush();
    cur.push(v); size += v.length;
  }
  flush();
  return lines;
}

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const chunks = [], rows = [];
const write = (name, lines, est) => { fs.writeFileSync(path.join(OUT, name), lines.join('\n') + '\n'); chunks.push(name); rows.push(est); };

// 0: schema, one statement per line (D1 exec splits on newlines)
const schema = fs.readFileSync(path.join(ROOT, 'migrations', '0001_init.sql'), 'utf8').split('\n').map(l => l.replace(/--.*$/, '')).join(' ')
  .split(';').map(s => s.replace(/\s+/g, ' ').trim()).filter(Boolean).map(s => s + ';');
write('00-schema.sql', schema, 20);

// 1: cohorts, windows (without candidate lists), API call counters
const cohorts = await db.all('SELECT * FROM cohorts');
const windows = await db.all('SELECT id,launchpad,day,start_ts,end_ts,status,pages,pools_found,fetched_ts,err FROM windows');
const calls = await db.all('SELECT * FROM calls');
const extra = +arg('--extra-calls', 0); // calls made outside this database (old Worker DB, verification scripts)
if (extra) calls.push({ day: '2026-12-06', api: 'coingecko', n: extra });
write('01-frame.sql', [...inserts('cohorts', cohorts), ...inserts('windows', windows), ...inserts('calls', calls)], cohorts.length + windows.length + calls.length);

// 2+: tokens, 300 per chunk
const toks = await db.all('SELECT * FROM tokens ORDER BY day, launchpad, address');
for (let i = 0; i < toks.length; i += 300) {
  const part = toks.slice(i, i + 300);
  const est = part.reduce((a, t) => a + 2 + (t.next_fetch_ts != null) + (t.next_snap_ts != null), 0);
  write(`${String(chunks.length).padStart(2, '0')}-tokens.sql`, inserts('tokens', part), est);
}
fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify({ built_ts: Math.floor(Date.now() / 1000), tokens: toks.length, chunks, rows }, null, 1));
const total = rows.reduce((a, b) => a + b, 0);
console.log(`seed: ${chunks.length} chunks, ${toks.length} tokens, ~${total} rows written when applied, ${Math.round(chunks.reduce((a, c) => a + fs.statSync(path.join(OUT, c)).size, 0) / 1024)} KB`);
