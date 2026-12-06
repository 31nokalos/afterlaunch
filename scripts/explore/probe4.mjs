import { cg } from './cg.mjs';
const dex = process.argv[2] || 'pump-fun';
const W = Number(process.argv[3] || 0.25);
const ages = (process.argv[4] || '1,6,12,24,36,48,72,96,120,168,240,336,480,720').split(',').map(Number);
for (const a of ages) {
  const q = `networks=solana&dexes=${dex}&sort=pool_created_at_desc&pool_created_hour_min=${a}&pool_created_hour_max=${a + W}`;
  let n = 0, p = 1, res = [];
  for (; p <= 49; p++) { const d = await cg(`/onchain/pools/megafilter?${q}&page=${p}`, { ttl: 0 }); res.push(...d.data); if (d.data.length < 20) break; }
  const ts = res.map(x => x.attributes.pool_created_at).sort();
  const zeroTx = res.filter(x => x.attributes.transactions.h24.buys + x.attributes.transactions.h24.sells === 0).length;
  console.log(dex, 'age', a, 'h  n=', res.length, 'per hour≈', Math.round(res.length / W), 'span', ts[0], ts.at(-1), 'zeroTx24', zeroTx);
}
