import { cg } from './cg.mjs';
const q='networks=solana&dexes=pump-fun&sort=pool_created_at_desc&pool_created_hour_min=24&pool_created_hour_max=25';
for (const p of [50, 100, 101, 200, 500]) {
  try { const d = await cg(`/onchain/pools/megafilter?${q}&page=${p}`); const t=d.data.map(x=>x.attributes.pool_created_at).sort(); console.log(p, d.data.length, t[0], t.at(-1)); } catch (e) { console.log(p, e.message.slice(0,200)); }
}
// stats on old cohort
const res=[];
for (let p=1;p<=13;p++){ const d=await cg(`/onchain/pools/megafilter?networks=solana&dexes=pump-fun&sort=pool_created_at_desc&pool_created_hour_min=600&pool_created_hour_max=624&page=${p}`); res.push(...d.data); if(d.data.length<20)break;}
const v=res.map(x=>+x.attributes.volume_usd.h24), r=res.map(x=>+x.attributes.reserve_in_usd), tx=res.map(x=>x.attributes.transactions.h24.buys+x.attributes.transactions.h24.sells);
const q2=(a,f)=>a.filter(f).length;
console.log('n',res.length,'vol24=0',q2(v,x=>x===0),'tx24=0',q2(tx,x=>x===0),'reserve<1k',q2(r,x=>x<1000),'reserve>=10k',q2(r,x=>x>=10000));
console.log(res.slice(0,5).map(x=>[x.attributes.name,x.attributes.reserve_in_usd,x.attributes.volume_usd.h24,x.attributes.transactions.h24]));
