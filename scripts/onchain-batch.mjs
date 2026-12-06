// On-chain checks for the RPC subsample, run from any machine that can reach a Solana RPC
// (the free public mainnet-beta endpoint blocks Cloudflare Workers). Pulls pending mints from the
// Worker, reads mint + token accounts from Solana, uploads the results.
// Usage: ADMIN_TOKEN=... node scripts/onchain-batch.mjs [--site https://afterlaunch.zuhause-server.workers.dev] [--max 300]
import fs from 'node:fs';
import { makeRpc } from '../src/core/clients.js';
import { mintInfo, holderStats } from '../src/core/solana.js';
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const SITE = arg('--site', 'https://afterlaunch.zuhause-server.workers.dev');
const MAX = +arg('--max', 300);
const TOKEN = process.env.ADMIN_TOKEN || fs.readFileSync(new URL('../.cache/admin-token', import.meta.url), 'utf8').trim();
const H = { authorization: 'Bearer ' + TOKEN, 'content-type': 'application/json' };
const rpc = makeRpc({ url: process.env.SOLANA_RPC || 'https://api.mainnet-beta.solana.com', minGapMs: 1200 });
let done = 0, reported = 0;
while (done < MAX) {
  const { pending } = await (await fetch(`${SITE}/api/admin/onchain?limit=${Math.min(50, MAX - done)}`, { headers: H })).json();
  if (!pending?.length) break;
  const results = [];
  for (let i = 0; i < pending.length; i += 50) {
    const batch = pending.slice(i, i + 50);
    const mi = await mintInfo(rpc, batch.map(r => r.address));
    for (const r of batch) {
      const m = mi[r.address], ts = Math.floor(Date.now() / 1000);
      if (!m) { results.push({ address: r.address, error: 'mint account not found', rpc_ts: ts }); continue; }
      try {
        if (m.supply === 0n) throw new Error('zero supply');
        const hs = await holderStats(rpc, r.address, m.program, m.supply);
        results.push({ address: r.address, mint_auth: m.mintAuth, freeze_auth: m.freezeAuth, top10_pct: hs.top10, holders_n: hs.holders, pda_pct: hs.pdaShare, rpc_ts: Math.floor(Date.now() / 1000) });
      } catch (e) {
        if (/429|Too many/i.test(e.message)) { console.log('rate limited, pausing 30s'); await new Promise(r => setTimeout(r, 30000)); continue; }
        results.push({ address: r.address, error: e.message, rpc_ts: ts });
      }
    }
  }
  const up = await (await fetch(`${SITE}/api/admin/onchain`, { method: 'POST', headers: H, body: JSON.stringify({ results, calls: rpc.count() - reported }) })).json();
  reported = rpc.count();
  done += pending.length;
  console.log(new Date().toISOString().slice(11, 19), 'uploaded', up.updated, 'total', done, 'rpc calls', rpc.count());
}
