// Local CoinGecko helper: disk cache + rate limit + call counter. Key from env CG_KEY or macOS Keychain.
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const CACHE = path.join(ROOT, '.cache', 'cg');
fs.mkdirSync(CACHE, { recursive: true });
let KEY = process.env.CG_KEY;
if (!KEY) KEY = execSync('security find-generic-password -a godmode-builds -s coingecko-analyst-key -w').toString().trim();
const BASE = 'https://pro-api.coingecko.com/api/v3';
const COUNTER = path.join(ROOT, '.cache', 'calls.txt');
let last = 0;
export async function cg(p, { ttl = Infinity, minGap = 320 } = {}) {
  const h = crypto.createHash('sha1').update(p).digest('hex');
  const f = path.join(CACHE, h + '.json');
  if (fs.existsSync(f)) {
    const st = fs.statSync(f);
    if (Date.now() - st.mtimeMs < ttl) return JSON.parse(fs.readFileSync(f, 'utf8')).body;
  }
  for (let attempt = 0; attempt < 5; attempt++) {
    const wait = last + minGap - Date.now();
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
    last = Date.now();
    const r = await fetch(BASE + p, { headers: { 'x-cg-pro-api-key': KEY, accept: 'application/json' } });
    fs.appendFileSync(COUNTER, '1\n');
    if (r.status === 429 || r.status >= 500) { await new Promise(r => setTimeout(r, 2000 * (attempt + 1))); continue; }
    const body = await r.json().catch(() => null);
    if (!r.ok) { const e = new Error(`HTTP ${r.status} ${p} ${JSON.stringify(body).slice(0, 300)}`); e.status = r.status; e.body = body; throw e; }
    fs.writeFileSync(f, JSON.stringify({ p, at: new Date().toISOString(), body }));
    return body;
  }
  throw new Error('retries exhausted ' + p);
}
export function calls() { try { return fs.readFileSync(COUNTER, 'utf8').split('\n').filter(Boolean).length; } catch { return 0; } }
if (process.argv[1] === new URL(import.meta.url).pathname) {
  const out = await cg(process.argv[2], { ttl: Number(process.argv[3] || Infinity) });
  console.log(JSON.stringify(out, null, 1));
}
