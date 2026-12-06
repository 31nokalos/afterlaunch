// One-off: copy the locally backfilled SQLite tables into the remote Cloudflare D1 database.
// Usage: node scripts/push-d1.mjs  (writes .cache/d1-import-*.sql then runs wrangler d1 execute --remote)
import { DatabaseSync } from 'node:sqlite';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const sq = new DatabaseSync(path.join(ROOT, '.cache', 'afterlaunch.sqlite'), { readOnly: true });
const lit = v => v === null || v === undefined ? 'NULL' : typeof v === 'number' || typeof v === 'bigint' ? String(v) : `'${String(v).replace(/'/g, "''")}'`;
const tables = ['cohorts', 'windows', 'tokens', 'snapshots', 'calls']; // stats (meta) are recomputed by the Worker
let lines = [];
for (const t of tables) {
  lines.push(t === 'calls' ? `DELETE FROM calls WHERE api LIKE '%-local';` : `DELETE FROM ${t};`);
  const rows = sq.prepare(t === 'calls' ? `SELECT * FROM calls WHERE api LIKE '%-local'` : `SELECT * FROM ${t}`).all();
  if (!rows.length) continue;
  const cols = Object.keys(rows[0]);
  for (let i = 0; i < rows.length; i += 20) {
    const chunk = rows.slice(i, i + 20).map(r => `(${cols.map(c => lit(r[c])).join(',')})`).join(',\n');
    lines.push(`INSERT INTO ${t}(${cols.join(',')}) VALUES\n${chunk};`);
  }
  console.log(t, rows.length);
}
const file = path.join(ROOT, '.cache', 'd1-import.sql');
fs.writeFileSync(file, lines.join('\n'));
console.log('wrote', file, fs.statSync(file).size, 'bytes');
if (!process.argv.includes('--dry')) execSync(`npx -y wrangler@4 d1 execute afterlaunch --remote --yes --file ${file}`, { cwd: ROOT, stdio: 'inherit' });
