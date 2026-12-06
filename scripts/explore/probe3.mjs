import { cg } from './cg.mjs';
const q='networks=solana&dexes=pump-fun&sort=pool_created_at_desc&pool_created_hour_min=24&pool_created_hour_max=48';
let lo=1, hi=50;
while (hi-lo>1){ const m=(lo+hi)>>1; const d=await cg(`/onchain/pools/megafilter?${q}&page=${m}`); console.log(m,d.data.length); if(d.data.length>0) lo=m; else hi=m; }
console.log('last nonempty page', lo);
const d=await cg(`/onchain/pools/megafilter?${q}&page=${lo}`); console.log(d.data.length, d.data.at(-1)?.attributes.pool_created_at, d.meta, Object.keys(d));
