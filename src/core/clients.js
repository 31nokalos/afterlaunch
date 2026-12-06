// Thin API clients shared by the Worker (cron) and the local Node backfill.
import { CG_BASE } from './config.js';

export function makeCg({ key, onCall, minGapMs = 310, fetchImpl = fetch }) {
  let last = 0, count = 0;
  const cg = async function (path) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const wait = last + minGapMs - Date.now();
      if (wait > 0) await new Promise(r => setTimeout(r, wait));
      last = Date.now();
      count++; if (onCall) onCall('coingecko');
      const r = await fetchImpl(CG_BASE + path, { headers: { 'x-cg-pro-api-key': key, accept: 'application/json' } });
      if (r.status === 429 || r.status >= 500) { await new Promise(res => setTimeout(res, 1500 * (attempt + 1))); continue; }
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(`CoinGecko HTTP ${r.status} on ${path.split('?')[0]}`);
      return r.json();
    }
    throw new Error('CoinGecko retries exhausted on ' + path.split('?')[0]);
  };
  cg.count = () => count;
  return cg;
}

export function makeRpc({ url = 'https://api.mainnet-beta.solana.com', onCall, minGapMs = 260, fetchImpl = fetch }) {
  let last = 0, count = 0, id = 0;
  const rpc = async function (method, params) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const wait = last + minGapMs - Date.now();
      if (wait > 0) await new Promise(r => setTimeout(r, wait));
      last = Date.now();
      count++; if (onCall) onCall('solana-rpc');
      const r = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) });
      if (r.status === 429 || r.status >= 500) { await new Promise(res => setTimeout(res, 2000 * (attempt + 1))); continue; }
      const j = await r.json();
      if (j.error) throw new Error(`RPC ${method}: ${j.error.message}`);
      return j.result;
    }
    throw new Error('RPC retries exhausted ' + method);
  };
  rpc.count = () => count;
  return rpc;
}
