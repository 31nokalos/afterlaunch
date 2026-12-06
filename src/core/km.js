// Kaplan-Meier estimator with right-censoring and a 95% CI from Greenwood's variance on the log(-log S) scale
// (Kalbfleisch-Prentice; stays inside [0, 1] without clipping). Pure functions (unit tested).
// records: [{t, event}] with t >= 0 (hours). Convention: events at time t happen before censorings at t.
// A record with event 0 and t = 0 carries no information and is ignored.
export function kaplanMeier(records) {
  const recs = records.filter(r => r.event === 1 || r.t > 0);
  const times = [...new Set(recs.filter(r => r.event).map(r => r.t))].sort((a, b) => a - b);
  let atRisk = recs.length, s = 1, gw = 0, i = 0;
  const sorted = [...recs].sort((a, b) => a.t - b.t || b.event - a.event);
  const steps = [{ t: 0, s: 1, lo: 1, hi: 1, atRisk, events: 0 }];
  for (const t of times) {
    // remove records with t' < t (events already counted, censorings before t)
    while (i < sorted.length && sorted[i].t < t) { atRisk--; i++; }
    let d = 0, j = i;
    while (j < sorted.length && sorted[j].t === t && sorted[j].event === 1) { d++; j++; }
    if (atRisk > 0 && d > 0) {
      s *= 1 - d / atRisk;
      if (atRisk - d > 0) gw += d / (atRisk * (atRisk - d));
      const [lo, hi] = logLogCI(s, gw);
      steps.push({ t, s, lo, hi, atRisk, events: d });
    }
  }
  const maxT = recs.length ? Math.max(...recs.map(r => r.t)) : 0;
  return { steps, n: recs.length, events: recs.filter(r => r.event).length, maxT };
}
// 95% CI for S given Greenwood sum gw = sum d/(n(n-d)): S^exp(+-1.96 * sqrt(gw)/|ln S|)
export function logLogCI(s, gw, z = 1.96) {
  if (s >= 1) return [1, 1];
  if (s <= 0) return [0, 0];
  const se = Math.sqrt(gw) / Math.abs(Math.log(s));
  return [Math.pow(s, Math.exp(z * se)), Math.pow(s, Math.exp(-z * se))];
}
// S(t) from steps (right-continuous). Returns null beyond the last observed time.
export function survivalAt(km, t) {
  if (t > km.maxT) return null;
  let cur = km.steps[0];
  for (const st of km.steps) { if (st.t <= t) cur = st; else break; }
  return cur;
}
// at-risk count at time t (records with t' >= t)
export function atRiskAt(records, t) { return records.filter(r => (r.event === 1 || r.t > 0) && r.t >= t).length; }
// median survival = smallest t with S(t) <= 0.5 (null if not reached)
export function medianSurvival(km) {
  const st = km.steps.find(x => x.s <= 0.5);
  return st ? st.t : null;
}
// Simple share with Wilson 95% interval
export function wilson(k, n) {
  if (!n) return { p: null, lo: null, hi: null, k, n };
  const [lo, hi] = wilsonP(k / n, n);
  return { p: k / n, lo, hi, k, n };
}
function wilsonP(p, n, z = 1.96) {
  const den = 1 + z * z / n;
  const c = (p + z * z / (2 * n)) / den, h = (z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))) / den;
  return [Math.max(0, c - h), Math.min(1, c + h)];
}
// Share with a cluster-aware 95% interval. clusters: [{k, n}] (here: one cluster per launchpad x UTC launch hour, which
// for pump.fun is exactly one sampled minute). Design effect deff = cluster-robust variance of the ratio estimator /
// binomial variance (floored at 1); the Wilson interval is computed with the effective sample size n / deff.
export function clusterWilson(clusters) {
  const cs = clusters.filter(c => c.n > 0);
  const K = cs.reduce((a, c) => a + c.k, 0), N = cs.reduce((a, c) => a + c.n, 0), C = cs.length;
  if (!N) return { p: null, lo: null, hi: null, k: 0, n: 0, clusters: 0, deff: null };
  const p = K / N;
  let deff = 1;
  if (C >= 2 && p > 0 && p < 1) {
    const vClu = C / (C - 1) * cs.reduce((a, c) => a + (c.k - p * c.n) ** 2, 0) / (N * N);
    deff = Math.max(1, vClu / (p * (1 - p) / N));
  }
  const [lo, hi] = wilsonP(p, N / deff);
  return { p, lo, hi, k: K, n: N, clusters: C, deff: Math.round(deff * 100) / 100 };
}

// Grouped variant: rows [{t, d, c}] = at time t, d events and c censorings. Same conventions as kaplanMeier,
// computed directly on the counts (O(distinct times), cheap enough for the Worker's CPU budget).
export function kaplanMeierGrouped(rows) {
  const m = new Map();
  for (const r of rows) {
    const e = m.get(r.t) || { t: r.t, d: 0, c: 0 };
    e.d += r.d || 0; e.c += r.t > 0 ? (r.c || 0) : 0; // censored at t=0 carries no information
    m.set(r.t, e);
  }
  const ts = [...m.values()].filter(e => e.d + e.c > 0).sort((a, b) => a.t - b.t);
  const n = ts.reduce((a, e) => a + e.d + e.c, 0);
  let atRisk = n, s = 1, gw = 0, events = 0;
  const steps = [{ t: 0, s: 1, lo: 1, hi: 1, atRisk, events: 0 }];
  for (const e of ts) {
    if (e.d > 0 && atRisk > 0) {
      s *= 1 - e.d / atRisk;
      if (atRisk - e.d > 0) gw += e.d / (atRisk * (atRisk - e.d));
      const [lo, hi] = logLogCI(s, gw);
      steps.push({ t: e.t, s, lo, hi, atRisk, events: e.d });
      events += e.d;
    }
    atRisk -= e.d + e.c;
  }
  return { steps, n, events, maxT: ts.length ? ts.at(-1).t : 0 };
}
