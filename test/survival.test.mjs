import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { kaplanMeier, kaplanMeierGrouped, survivalAt, medianSurvival, wilson, clusterWilson, logLogCI } from '../src/core/km.js';
import { launchHourVolumes, lifetimeFromHours, needsFine, kmRecord, packHours, unpackHours } from '../src/core/lifetime.js';
import { dayStability } from '../src/core/stats.js';
import { windowOffsetSec } from '../src/core/config.js';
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

test('KM log-log CI contains the estimate and is within [0,1]', () => {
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

// ---------- lifetime definition (launch-relative hours, launch pool + graduation pool)
const H = 3600, C0 = 1_000_000 * H + 1800; // created at :30
const hr = Math.floor(C0 / H) * H;          // start of the launch clock hour
const candle = (hourOffset, vol) => [hr + hourOffset * H, 1, 1, 1, 1, vol];
const life = (pools, obsH, thr = 100) => lifetimeFromHours(launchHourVolumes(C0, pools), obsH, thr, 72);

test('token that only trades in its launch clock hour: life 1h (hour 0 only), ended after 72h', () => {
  const p = [{ hourly: [candle(0, 500)] }];
  assert.deepEqual(life(p, 100), { lifeH: 1, ended: true });
  assert.deepEqual(life(p, 50), { lifeH: 1, ended: false }, 'only 49h dormant so far: censored');
});

test('hourly candles map to the launch-relative hour containing their midpoint', () => {
  // created :30 -> clock candle at +1h (midpoint +1.5h clock = launch +1.0h) belongs to launch hour 1
  const v = launchHourVolumes(C0, [{ hourly: [candle(0, 10), candle(1, 20), candle(5, 30)] }]);
  assert.deepEqual([...v.entries()].sort((a, b) => a[0] - b[0]), [[0, 10], [1, 20], [5, 30]]);
});

test('clock-hour artefact removed: trading 20 min after a :50 launch is still hour 0', () => {
  const created = hr + 50 * 60;
  // hourly data alone is ambiguous; 5-minute candles say: trades at :55 and at +1h05 (= launch +15 min)
  const fine = [[hr + 55 * 60, 1, 1, 1, 1, 400], [hr + H + 5 * 60, 1, 1, 1, 1, 300]];
  const pools = [{ hourly: [candle(0, 400), candle(1, 300)], fine, fineFrom: created, fineTo: created + 25 * H }];
  const v = launchHourVolumes(created, pools);
  assert.deepEqual([...v.entries()], [[0, 700]]);
  assert.deepEqual(lifetimeFromHours(v, 100, 100, 72), { lifeH: 1, ended: true }, 'not alive at 1h');
  // with clock hours only, the next clock candle (midpoint launch +40 min) also lands in hour 0
  assert.deepEqual(lifetimeFromHours(launchHourVolumes(created, [{ hourly: pools[0].hourly }]), 100, 100, 72).lifeH, 1);
  // a trade 70 minutes after launch is hour 1
  const v2 = launchHourVolumes(created, [{ hourly: [], fine: [[created + 70 * 60, 1, 1, 1, 1, 150]], fineFrom: created, fineTo: created + 25 * H }]);
  assert.deepEqual([...v2.entries()], [[1, 150]]);
});

test('5-minute candle that started before launch belongs to hour 0', () => {
  const v = launchHourVolumes(C0, [{ hourly: [], fine: [[C0 - 120, 1, 1, 1, 1, 50]], fineFrom: C0, fineTo: C0 + 25 * H }]);
  assert.deepEqual([...v.entries()], [[0, 50]]);
});

test('fine-covered hours ignore hourly candles of the same pool, other hours use them', () => {
  const pools = [{ hourly: [candle(0, 999), candle(30, 500)], fine: [[C0 + 60, 1, 1, 1, 1, 200]], fineFrom: C0, fineTo: C0 + 25 * H }];
  const v = launchHourVolumes(C0, pools);
  assert.equal(v.get(0), 200);
  assert.equal(v.get(30), 500);
});

test('union of launch pool and graduation pool: post-migration trading extends life', () => {
  const launch = { hourly: [candle(0, 5000), candle(2, 800)] };       // bonding curve until graduation
  const grad = { hourly: [candle(3, 900), candle(40, 300), candle(90, 200)] }; // PumpSwap afterwards
  assert.deepEqual(life([launch], 200), { lifeH: 3, ended: true });
  assert.deepEqual(life([launch, grad], 150), { lifeH: 91, ended: false });
  // volumes of the two pools in the same hour add up
  const v = launchHourVolumes(C0, [{ hourly: [candle(5, 60)] }, { hourly: [candle(5, 60)] }]);
  assert.equal(v.get(5), 120);
  assert.equal(lifetimeFromHours(v, 200, 100).lifeH, 6);
});

test('volume below threshold does not count; threshold sensitivity', () => {
  const p = [{ hourly: [candle(0, 50), candle(5, 99)] }];
  assert.deepEqual(life(p, 200, 100), { lifeH: 0, ended: true });
  assert.equal(life(p, 200, 10).lifeH, 6);
});

test('life ends at the first 72h gap even if the token revives later', () => {
  const p = [{ hourly: [candle(0, 1000), candle(10, 1000), candle(10 + 1 + 73, 1000), candle(200, 1000)] }];
  assert.deepEqual(life(p, 300), { lifeH: 11, ended: true });
});

test('gap shorter than 72h keeps the token alive; censoring record', () => {
  const p = [{ hourly: [candle(0, 1000), candle(60, 1000), candle(130, 1000)] }];
  const r = life(p, 150);
  assert.deepEqual(r, { lifeH: 131, ended: false });
  assert.deepEqual(kmRecord(r.lifeH, r.ended, 150), { t: 78, event: 0 });
});

test('needsFine only for activity after the launch clock hour within the fine horizon', () => {
  assert.equal(needsFine([candle(0, 1e6)], C0, 25, 10), false);
  assert.equal(needsFine([candle(0, 1e6), candle(1, 4)], C0, 25, 10), false);
  assert.equal(needsFine([candle(0, 1e6), candle(1, 5)], C0, 25, 10), true);
  assert.equal(needsFine([candle(0, 1e6), candle(30, 500)], C0, 25, 10), false);
});

test('packHours round trip', () => {
  const v = new Map([[0, 12.4], [3, 1000.6], [9, 0.2]]);
  assert.deepEqual([...unpackHours(packHours(v)).entries()], [[0, 12], [3, 1001]]);
});

test('kmRecord: events at lifetime, censoring at age minus dormancy window', () => {
  assert.deepEqual(kmRecord(1, true, 100), { t: 1, event: 1 });
  assert.deepEqual(kmRecord(40, false, 50), { t: 0, event: 0 });
});

// ---------- intervals
test('log-log KM interval matches the textbook formula and stays in (0,1)', () => {
  // 10 at risk, 2 events at t=1: S = 0.8, Greenwood sum = 2/(10*8) = 0.025
  const km = kaplanMeier([...Array(2)].map(() => ({ t: 1, event: 1 })).concat([...Array(8)].map(() => ({ t: 5, event: 0 }))));
  const st = survivalAt(km, 1);
  const se = Math.sqrt(0.025) / Math.abs(Math.log(0.8));
  close(st.lo, Math.pow(0.8, Math.exp(1.96 * se)));
  close(st.hi, Math.pow(0.8, Math.exp(-1.96 * se)));
  assert.ok(st.lo > 0 && st.hi < 1);
  assert.deepEqual(logLogCI(1, 0), [1, 1]);
  assert.deepEqual(logLogCI(0, 0.1), [0, 0]);
});

test('cluster-aware interval equals Wilson for independent-looking clusters and widens for bursty ones', () => {
  // identical clusters: no between-cluster variance -> deff floored at 1 -> plain Wilson
  const even = Array.from({ length: 20 }, () => ({ k: 1, n: 10 }));
  const w = wilson(20, 200), c = clusterWilson(even);
  close(c.lo, w.lo); close(c.hi, w.hi); assert.equal(c.deff, 1);
  // same totals, but all successes in two clusters (a burst): much wider interval
  const burst = Array.from({ length: 20 }, (_, i) => ({ k: i < 2 ? 10 : 0, n: 10 }));
  const b = clusterWilson(burst);
  close(b.p, 0.1); assert.ok(b.deff > 5, String(b.deff)); assert.ok(b.hi - b.lo > 2 * (w.hi - w.lo));
  // ratio-estimator variance by hand
  const p = 0.1, N = 200, vClu = 20 / 19 * (2 * (10 - 1) ** 2 + 18 * 1) / N ** 2;
  close(b.deff, Math.round(vClu / (p * (1 - p) / N) * 100) / 100, 1e-9);
  assert.equal(clusterWilson([]).p, null);
});

test('day stability flag', () => {
  assert.equal(dayStability([{ day: 'a', k: 60, n: 250 }, { day: 'b', k: 2, n: 90 }, { day: 'c', k: 3, n: 90 }]).unstable, true);
  assert.equal(dayStability([{ day: 'a', k: 5, n: 300 }, { day: 'b', k: 7, n: 300 }]).unstable, false);
});

test('SHA-256 window minutes are spread over the hour (legacy FNV-1a days are not)', async () => {
  const mins = d => Promise.all(Array.from({ length: 24 }, (_, h) => windowOffsetSec('pump-fun', d, h, 60).then(s => Math.floor(s / 60))));
  const legacy = new Set(await mins('2026-12-01'));
  assert.ok(legacy.size <= 12, 'legacy FNV-1a repeats minutes: ' + legacy.size);
  let distinct = 0;
  for (const d of ['2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09']) distinct += new Set(await mins(d)).size;
  assert.ok(distinct / 4 >= 17, 'SHA-256 minutes should look uniform, got ' + distinct / 4 + ' distinct of 24');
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
