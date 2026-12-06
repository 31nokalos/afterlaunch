// Solana on-chain checks via plain JSON-RPC: mint/freeze authority and top-10 wallet concentration.
// "Wallet" = holder whose owner key is ON the ed25519 curve (a keypair). Program-derived addresses
// (bonding curves, pool vault authorities) are OFF the curve and are excluded from the top-10 share.
const ALPH = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
export function b58decode(s) {
  let n = 0n;
  for (const ch of s) { const v = ALPH.indexOf(ch); if (v < 0) throw new Error('bad b58'); n = n * 58n + BigInt(v); }
  const out = [];
  while (n > 0n) { out.push(Number(n & 0xffn)); n >>= 8n; }
  for (const ch of s) { if (ch === '1') out.push(0); else break; }
  return Uint8Array.from(out.reverse());
}
const P = 2n ** 255n - 19n;
const D = (-121665n * modInv(121666n)) % P;
function mod(a) { const r = a % P; return r >= 0n ? r : r + P; }
function pow(b, e) { let r = 1n; b = mod(b); while (e > 0n) { if (e & 1n) r = r * b % P; b = b * b % P; e >>= 1n; } return r; }
function modInv(a) { return pow(mod(a), P - 2n); }
// RFC 8032 point decompression feasibility: is there an x with x^2 = (y^2-1)/(d*y^2+1)?
export function isOnCurve(pubkeyB58) { return isOnCurveBytes(b58decode(pubkeyB58)); }
export function isOnCurveBytes(b) {
  if (b.length !== 32) return false;
  let y = 0n;
  for (let i = 31; i >= 0; i--) y = (y << 8n) | BigInt(i === 31 ? b[i] & 0x7f : b[i]);
  if (y >= P) return false;
  const y2 = y * y % P;
  const u = mod(y2 - 1n), v = mod(D * y2 + 1n);
  if (u === 0n) return true;
  // x^2 = u/v ; check Euler criterion on u*v^(p-2)
  const x2 = u * modInv(v) % P;
  return pow(x2, (P - 1n) / 2n) === 1n;
}

// mints: array of base58 mint addresses (<=100). Returns map mint -> {mintAuth, freezeAuth, supply, decimals}
export async function mintInfo(rpc, mints) {
  const res = await rpc('getMultipleAccounts', [mints, { encoding: 'jsonParsed', commitment: 'confirmed' }]);
  const out = {};
  res.value.forEach((acc, i) => {
    const info = acc?.data?.parsed?.info;
    if (!info) { out[mints[i]] = null; return; }
    out[mints[i]] = { mintAuth: info.mintAuthority ? 1 : 0, freezeAuth: info.freezeAuthority ? 1 : 0, supply: BigInt(info.supply), decimals: info.decimals, program: acc.owner };
  });
  return out;
}

export const TOKENKEG = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
function b64(str) { const bin = atob(str); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; }
function hex(u) { let h = ''; for (const x of u) h += x.toString(16).padStart(2, '0'); return h; }

// Holder distribution for one mint from getProgramAccounts (memcmp on the mint, dataSlice = owner + amount).
// Returns holders (owners with a non-zero balance), top-10 wallet share (on-curve owners only) and the share held
// by program-derived (off-curve) owners such as bonding curves and pool vaults.
export async function holderStats(rpc, mint, program, supply) {
  const filters = [{ memcmp: { offset: 0, bytes: mint } }];
  if (program === TOKENKEG) filters.unshift({ dataSize: 165 });
  const res = await rpc('getProgramAccounts', [program, { encoding: 'base64', dataSlice: { offset: 32, length: 40 }, filters, commitment: 'confirmed' }]);
  const byOwner = new Map();
  for (const a of res) {
    const u = b64(a.account.data[0]);
    if (u.length < 40) continue;
    let amt = 0n;
    for (let i = 39; i >= 32; i--) amt = (amt << 8n) | BigInt(u[i]);
    if (amt === 0n) continue;
    const k = hex(u.subarray(0, 32));
    const e = byOwner.get(k) || { owner: u.slice(0, 32), amount: 0n };
    e.amount += amt; byOwner.set(k, e);
  }
  if (!byOwner.size) throw new Error('no token accounts returned');
  let pdaAmt = 0n; const wallets = [];
  for (const e of byOwner.values()) { if (isOnCurveBytes(e.owner)) wallets.push(e.amount); else pdaAmt += e.amount; }
  wallets.sort((a, b) => (b > a ? 1 : b < a ? -1 : 0));
  const top = wallets.slice(0, 10).reduce((s, x) => s + x, 0n);
  const pct = x => Number((x * 1000000n) / supply) / 10000;
  return { holders: byOwner.size, walletHolders: wallets.length, top10: pct(top), pdaShare: pct(pdaAmt) };
}
