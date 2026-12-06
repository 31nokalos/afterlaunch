// Kaplan-Meier estimator with right-censoring and Greenwood 95% CI. Pure functions (unit tested).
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
      const se = s * Math.sqrt(gw);
      steps.push({ t, s, lo: Math.max(0, s - 1.96 * se), hi: Math.min(1, s + 1.96 * se), atRisk, events: d });
    }
  }
  const maxT = recs.length ? Math.max(...recs.map(r => r.t)) : 0;
  return { steps, n: recs.length, events: recs.filter(r => r.event).length, maxT };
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
  const z = 1.96, p = k / n, den = 1 + z * z / n;
  const c = (p + z * z / (2 * n)) / den, h = (z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))) / den;
  return { p, lo: Math.max(0, c - h), hi: Math.min(1, c + h), k, n };
}

// Grouped variant: rows [{t, d, c}] = at time t, d events and c censorings. Same conventions as kaplanMeier.
export function kaplanMeierGrouped(rows) {
  const recs = [];
  for (const r of rows) {
    for (let i = 0; i < (r.d || 0); i++) recs.push({ t: r.t, event: 1 });
    for (let i = 0; i < (r.c || 0); i++) recs.push({ t: r.t, event: 0 });
  }
  return kaplanMeier(recs);
}
