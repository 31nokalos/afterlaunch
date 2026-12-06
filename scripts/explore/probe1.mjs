import { cg } from './cg.mjs';
async function count(q) {
  const res = [];
  for (let p = 1; p <= 15; p++) {
    let d;
    try { d = await cg(`/onchain/pools/megafilter?${q}&page=${p}`); } catch (e) { console.log('  page', p, 'err', e.message.slice(0, 160)); break; }
    res.push(...d.data);
    if (d.data.length < 20) break;
  }
  const ts = res.map(x => x.attributes.pool_created_at).sort();
  console.log(q, '=>', res.length, 'oldest', ts[0], 'newest', ts.at(-1));
  return res;
}
await count('networks=solana&dexes=pump-fun&sort=pool_created_at_desc&pool_created_hour_min=600&pool_created_hour_max=624');
await count('networks=solana&dexes=pump-fun&sort=pool_created_at_desc&pool_created_hour_min=600&pool_created_hour_max=601');
await count('networks=solana&dexes=pump-fun&sort=pool_created_at_desc&pool_created_hour_min=24&pool_created_hour_max=25');
