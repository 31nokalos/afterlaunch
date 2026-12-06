import { cg } from './cg.mjs';
const dexes = ['pumpswap','letsbonk-fun','raydium-launchlab','meteora-dbc','bags-fm','moonshot','boop-fun','moonit','heaven','wavebreak','printr-v2','memefun','daos-fun','token-mill','zora','clanker-solana','stonkfun','easya-kickstart','virtuals-solana','metadao','believe'];
for (const dex of dexes) {
  const q = `networks=solana&dexes=${dex}&sort=pool_created_at_desc&pool_created_hour_min=48&pool_created_hour_max=72`;
  let res = [], p = 1;
  try {
    for (; p <= 49; p++) { const d = await cg(`/onchain/pools/megafilter?${q}&page=${p}`); res.push(...d.data); if (d.data.length < 20) break; }
  } catch (e) { console.log(dex, 'ERR', e.message.slice(0, 120)); continue; }
  const quotes = {}; for (const x of res) { const n = x.attributes.name.split(' / ')[1]; quotes[n] = (quotes[n] || 0) + 1; }
  const top = Object.entries(quotes).sort((a, b) => b[1] - a[1]).slice(0, 4);
  console.log(dex.padEnd(18), 'n(24h window 48-72h ago)=', res.length, p > 49 ? '(CAPPED)' : '', JSON.stringify(top));
}
