import { DatabaseSync } from 'node:sqlite';
import { makeRpc } from '../src/core/clients.js';
import { mintInfo, holderStats } from '../src/core/solana.js';
const sq = new DatabaseSync('.cache/afterlaunch.sqlite', { readOnly: true });
const rows = sq.prepare("SELECT address, launchpad FROM tokens WHERE onchain_sample=1 GROUP BY launchpad LIMIT 8").all();
const rpc = makeRpc({ minGapMs: 1200 });
const t0 = Date.now();
const mi = await mintInfo(rpc, rows.map(r => r.address));
for (const r of rows) {
  const m = mi[r.address];
  try { const hs = m ? await holderStats(rpc, r.address, m.program, m.supply) : null;
  console.log(r.launchpad.padEnd(18), r.address.slice(0, 10), m && { mintAuth: m.mintAuth, freezeAuth: m.freezeAuth, program: m.program.slice(0, 6) }, hs); } catch (e) { console.log(r.launchpad, 'ERR', e.message); }
}
console.log('rpc calls', rpc.count(), 'ms', Date.now() - t0);
