import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { kaplanMeier, kaplanMeierGrouped, survivalAt, medianSurvival, wilson } from '../src/core/km.js';
import { lifetime, kmRecord } from '../src/core/lifetime.js';
import { isOnCurve, b58decode } from '../src/core/solana.js';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

test('KM without censoring equals the empirical survival function', () => {
  const recs = [1, 2, 2, 3, 5].map(t => ({ t, event: 1 }));
  const km = kaplanMeier(recs);
  close(survivalAt(km, 0.5).s, 1);
  close(survivalAt(km, 1).s, 0.8);
  close(survivalAt(km, 2).s, 0.4);
  close(survivalAt(km, 4).s, 0.2);
  close(survivalAt(km, 5).s, 0);
  assert.equal(medianSurvival(km), 2);
});

test('KM textbook example with censoring (Kleinbaum-style)', () => {
  // times: 6,6,6,6+,7,9+,10,10+,11+,13,16  (+ = censored)
  const recs = [[6, 1], [6, 1], [6, 1], [6, 0], [7, 1], [9, 0], [10, 1], [10, 0], [11, 0], [13, 1], [16, 1]].map(([t, e]) => ({ t, event: e }));
  const km = kaplanMeier(recs);
  // S(6) = 1 - 3/11
  close(survivalAt(km, 6).s, 8 / 11);
  // at t=7 at risk = 7 (11 - 3 events - 1 censored at 6)
  close(survivalAt(km, 7).s, (8 / 11) * (6 / 7));
  // at t=10 at risk = 5 (removed: 7's event, 9 censored)
  close(survivalAt(km, 10).s, (8 / 11) * (6 / 7) * (4 / 5));
  // at t=13 at risk = 2
  close(survivalAt(km, 13).s, (8 / 11) * (6 / 7) * (4 / 5) * (1 / 2));
  close(survivalAt(km, 16).s, 0);
  assert.equal(survivalAt(km, 17), null, 'no estimate beyond the last observation');
});

test('events at the same time as censorings are counted first', () => {
  const km = kaplanMeier([{ t: 2, event: 1 }, { t: 2, event: 0 }]);
  close(survivalAt(km, 2).s, 0.5);
});

test('censored at t=0 carries no information', () => {
  const a = kaplanMeier([{ t: 1, event: 1 }, { t: 3, event: 1 }]);
  const b = kaplanMeier([{ t: 1, event: 1 }, { t: 3, event: 1 }, { t: 0, event: 0 }]);
  assert.deepEqual(a.steps, b.steps);
});

test('grouped KM equals record KM', () => {
  const recs = [[1, 1], [1, 1], [2, 0], [3, 1], [4, 0], [4, 1]].map(([t, e]) => ({ t, event: e }));
  const g = [{ t: 1, d: 2, c: 0 }, { t: 2, d: 0, c: 1 }, { t: 3, d: 1, c: 0 }, { t: 4, d: 1, c: 1 }];
  assert.deepEqual(kaplanMeier(recs).steps, kaplanMeierGrouped(g).steps);
});

test('Greenwood CI contains the estimate and is within [0,1]', () => {
  const recs = Array.from({ length: 50 }, (_, i) => ({ t: i % 10, event: i % 3 ? 1 : 0 }));
  const km = kaplanMeier(recs);
  for (const st of km.steps) { assert.ok(st.lo <= st.s && st.s <= st.hi); assert.ok(st.lo >= 0 && st.hi <= 1); }
});

test('Wilson interval', () => {
  const w = wilson(3, 100);
  close(w.p, 0.03);
  assert.ok(w.lo > 0.009 && w.lo < 0.011 && w.hi > 0.084 && w.hi < 0.086, JSON.stringify(w));
  assert.equal(wilson(0, 0).p, null);
});

// ---------- lifetime definition
const H = 3600, C0 = 1_000_000 * H + 1800; // created mid-hour
const candle = (hourOffset, vol) => [Math.floor(C0 / H) * H + hourOffset * H, 1, 1, 1, 1, vol];

test('token that only trades in its launch hour: life <= 1h, ended after 72h', () => {
  const c = [candle(0, 500)];
  const r = lifetime(c, C0, C0 + 100 * H, 100);
  close(r.lifeH, 0.5); // candle ends 30 min after creation
  assert.equal(r.ended, true);
  const r2 = lifetime(c, C0, C0 + 50 * H, 100);
  assert.equal(r2.ended, false, 'only 49.5h dormant so far: censored');
});

test('volume below threshold does not count as trading', () => {
  const r = lifetime([candle(0, 50), candle(5, 99)], C0, C0 + 200 * H, 100);
  close(r.lifeH, 0); assert.equal(r.ended, true);
  const r10 = lifetime([candle(0, 50), candle(5, 99)], C0, C0 + 200 * H, 10);
  close(r10.lifeH, 5.5);
});

test('life ends at the first 72h gap even if the token revives later', () => {
  const c = [candle(0, 1000), candle(10, 1000), candle(10 + 1 + 72, 1000), candle(200, 1000)];
  const r = lifetime(c, C0, C0 + 300 * H, 100);
  close(r.lifeH, 10.5); assert.equal(r.ended, true);
});

test('gap shorter than 72h keeps the token alive', () => {
  const c = [candle(0, 1000), candle(60, 1000), candle(130, 1000)];
  const r = lifetime(c, C0, C0 + 150 * H, 100);
  close(r.lifeH, 130.5); assert.equal(r.ended, false);
  assert.deepEqual(kmRecord(r.lifeH, r.ended, 150), { t: 78, event: 0 });
});

test('kmRecord: events at lifetime, censoring at age minus dormancy window', () => {
  assert.deepEqual(kmRecord(0.5, true, 100), { t: 0.5, event: 1 });
  assert.deepEqual(kmRecord(40, false, 50), { t: 0, event: 0 });
});

// ---------- Solana helpers
const ALPH = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function b58encode(bytes) {
  let n = BigInt('0x' + Buffer.from(bytes).toString('hex') || '0'); let s = '';
  while (n > 0n) { s = ALPH[Number(n % 58n)] + s; n /= 58n; }
  for (const b of bytes) { if (b === 0) s = '1' + s; else break; }
  return s;
}
test('base58 round trip', () => {
  for (let i = 0; i < 20; i++) { const b = crypto.randomBytes(32); assert.deepEqual(Buffer.from(b58decode(b58encode(b))), b); }
});
test('ed25519 public keys are on the curve (wallets)', () => {
  for (let i = 0; i < 25; i++) {
    const { publicKey } = crypto.generateKeyPairSync('ed25519');
    const raw = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
    assert.equal(isOnCurve(b58encode(raw)), true);
  }
});
test('known program-derived addresses are off the curve', () => {
  // pump.fun bonding curve PDA and Raydium authority PDA (both off-curve by construction)
  assert.equal(isOnCurve('4G5X6zcefqLyZmu6uh95EALc4rtexfzmDQz4TSa4nd2Z'), false);
  assert.equal(isOnCurve('5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1'), false);
});
