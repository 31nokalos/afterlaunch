// Afterlaunch front-end. Everything is rendered from /api/stats (computed by the Worker cron from D1).
const $ = s => document.querySelector(s);
const SITE = location.origin;
const pct = (p, d) => p == null ? '–' : p === 0 ? '0%' : p < 0.001 ? '<0.1%' : (p < 0.1 ? (p * 100).toFixed(d ?? 1) : (p * 100).toFixed(d ?? 0)) + '%';
const num = n => n == null ? '–' : Number(n).toLocaleString('en-US');
const usd = v => v == null ? '–' : '$' + (v >= 1e6 ? (v / 1e6).toFixed(1) + 'M' : v >= 1e3 ? (v / 1e3).toFixed(1) + 'k' : Math.round(v));
const dayFmt = d => new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const tsFmt = t => t ? new Date(t * 1000).toISOString().replace('T', ' ').slice(0, 16) + ' UTC' : '–';
const hrs = h => h == null ? '–' : h < 1 ? '< 1 h' : h < 48 ? Math.round(h) + ' h' : (h / 24).toFixed(1) + ' d';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// "30 Nov–2 Dec 2026" for consecutive days, otherwise a list
function range(days) {
  if (!days?.length) return '–';
  const d = [...days].sort();
  const consecutive = d.every((x, i) => !i || (Date.parse(x) - Date.parse(d[i - 1])) === 86400000);
  if (d.length === 1) return dayFmt(d[0]) + ' 2026';
  return consecutive ? `${dayFmt(d[0])}–${dayFmt(d.at(-1))} 2026` : d.map(dayFmt).join(', ') + ' 2026';
}
const span = (a, b) => !a ? "–" : a === b ? range([a]) : `${dayFmt(a)}–${dayFmt(b)} 2026`;
const ciTxt = x => `95% CI ${pct(x.lo)}–${pct(x.hi)}${x.deff > 1.05 ? ` (cluster-adjusted, design effect ${x.deff.toFixed(1)})` : ''}`;
const tip = $('#tip');
function showTip(html, ev) { tip.innerHTML = html; tip.hidden = false; moveTip(ev); }
function moveTip(ev) { const x = ev.clientX + 14, y = ev.clientY + 14; tip.style.left = Math.max(4, Math.min(x, innerWidth - tip.offsetWidth - 8)) + 'px'; tip.style.top = Math.min(y, innerHeight - tip.offsetHeight - 8) + 'px'; }
function hideTip() { tip.hidden = true; }
function bindTips(root) {
  root.querySelectorAll('[data-tip]').forEach(el => {
    el.addEventListener('mouseenter', e => showTip(el.dataset.tip, e));
    el.addEventListener('mousemove', moveTip);
    el.addEventListener('mouseleave', hideTip);
    el.addEventListener('click', e => { if (matchMedia('(hover: none)').matches) { e.stopPropagation(); showTip(el.dataset.tip, e); setTimeout(hideTip, 4000); } });
  });
}

let S, LPS, active = new Set(), focus = null;
const params = new URLSearchParams(location.search);
const AGE = { h1: 1, d1: 24, d3: 72, d7: 168 };
const AGE_LABEL = { 1: '1 hour', 6: '6 hours', 24: '24 hours', 72: '3 days', 168: '7 days', 336: '14 days', 720: '30 days' };

async function main() {
  try { S = await (await fetch('/api/stats')).json(); } catch (e) { $('#headline').innerHTML = '<p class="note">Could not load data.</p>'; return; }
  if (!S.launchpads) { $('#headline').innerHTML = '<p class="note">No data yet — the pipeline is still sampling.</p>'; return; }
  LPS = S.launchpads.filter(l => l.tracked > 0);
  LPS.forEach(l => active.add(l.id));
  focus = params.get('lp') && LPS.find(l => l.id === params.get('lp')) ? params.get('lp') : 'pump-fun';
  document.querySelectorAll('.thr').forEach(e => e.textContent = S.definitions.activityUsdPerHour);
  $('#stamp').textContent = 'stats computed ' + tsFmt(S.generated_ts) + (S.source === 'snapshot' ? ' (committed snapshot)' : '');
  renderPopulation(); renderHeadline(); renderLeaderboard(); renderLegend(); renderKM(); renderCohortControls(); renderOnchain(); renderShare(); renderMethod();
  $('#thrSel').onchange = renderKM; $('#ciChk').onchange = renderKM;
  let rz; addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(renderKM, 200); });
  if (location.hash) document.querySelector(location.hash)?.scrollIntoView();
}

function renderPopulation() {
  const days = [...new Set(S.cohorts.filter(c => c.tracked).map(c => c.day))].sort();
  const measured = [...new Set(S.cohorts.filter(c => c.fully_measured).map(c => c.day))].sort();
  $('#population').innerHTML = `<b>Population:</b> new Solana pools that GeckoTerminal indexes for each launchpad DEX, launch days ${range(days)} (UTC). pump.fun: all pools created in 24 sampled one-minute windows per day; other launchpads: every pool of the day, up to 300 tracked per day (random subsample). ${num(S.totals.tracked)} tokens tracked; lifetimes measured so far for ${num(S.totals.ohlcv_fetched)} (launch days ${range(measured.length ? measured : days.slice(0, 1))} fully measured). Each token is first measured at age 4 days.`;
}

// ---------- headline tiles
function renderHeadline() {
  const pf = S.launchpads.find(l => l.id === 'pump-fun');
  const tiles = [];
  const thr = S.definitions.activityUsdPerHour;
  if (pf?.hour1) tiles.push({ big: pct(1 - pf.hour1.p, 1), lbl: `of sampled pump.fun launches never had another hour with ≥ $${thr} of volume after their first hour`, n: `n = ${num(pf.hour1.n)} · launch days ${range(pf.hour1.cohorts)} · 95% CI ${pct(1 - pf.hour1.hi, 1)}–${pct(1 - pf.hour1.lo, 1)}`, c: pf.color });
  if (pf?.day?.[1]) tiles.push({ big: pct(pf.day[1].p), lbl: `of sampled pump.fun launches were still trading 24 hours after launch`, n: `${pf.day[1].k} of ${num(pf.day[1].n)} · launch days ${range(pf.day[1].cohorts)} · ${ciTxt(pf.day[1])}`, c: pf.color });
  const md = S.launchpads.find(l => l.id === 'meteora-dbc');
  if (md?.graduation?.by_day1 && md.day?.[1]) tiles.push({ big: pct(md.graduation.by_day1.p), lbl: `of Meteora DBC launches “graduated” within 24 h — yet only ${pct(md.day[1].p)} were still trading at 24 h`, n: `graduation n = ${num(md.graduation.by_day1.n)} (launch days ${span(md.graduation.first_day, md.graduation.last_day)}); survival ${md.day[1].k} of ${num(md.day[1].n)} (${range(md.day[1].cohorts)}). ${num(md.graduation.within10m)} of ${num(md.graduation.graduated)} graduations happened within 10 min of launch.`, c: md.color });
  const ranked = rankedList();
  const best = ranked.find(l => l.rank.ok);
  if (best) {
    const d1 = best.day[1];
    const fr = d1.unstable ? ` · ⚠ fragile: varies by day (${d1.by_day.map(b => `${dayFmt(b.day)} ${b.k}/${b.n}`).join(', ')})` : '';
    tiles.push({ big: pct(d1.p), lbl: `${best.name}: highest 24-hour survival (ranked by the lower end of the 95% CI; n ≥ ${S.definitions.rankMinN}, ≥ ${S.definitions.rankMinCohorts} launch days)`, n: `${d1.k} of ${num(d1.n)} · ${range(d1.cohorts)} · ${ciTxt(d1)}${fr}`, c: best.color, warn: d1.unstable });
  } else {
    // nobody qualifies for ranking yet: show the provisional leader with its per-day numbers, clearly labelled
    const prov = LPS.filter(l => l.day?.[1]?.n >= S.definitions.rankMinN).sort((a, b) => b.day[1].lo - a.day[1].lo)[0];
    if (prov) {
      const d1 = prov.day[1];
      tiles.push({ big: pct(d1.p), lbl: `${prov.name}: highest 24-hour share so far, <b>not ranked yet</b> (only ${d1.cohorts.length} fully measured launch day${d1.cohorts.length === 1 ? '' : 's'}; ranking needs ${S.definitions.rankMinCohorts})`, n: `${d1.k} of ${num(d1.n)} · by launch day: ${d1.by_day.map(b => `${dayFmt(b.day)} ${b.k}/${b.n} (${pct(b.k / b.n)})`).join(', ')} · ${ciTxt(d1)}`, c: prov.color, warn: true });
    }
  }
  $('#headline').innerHTML = tiles.map(t => `<div class="stat${t.warn ? ' warn' : ''}"><div class="big">${t.big}</div><div class="lbl"><span class="sw" style="background:${t.c}"></span>${t.lbl}</div><div class="n">${t.n}</div></div>`).join('');
}

// ---------- leaderboard
// Default order: launchpads that qualify for ranking (24h n >= rankMinN over >= rankMinCohorts launch days), by the lower
// bound of their 24h CI; then the rest by sample size.
function rankedList() {
  return [...LPS].sort((a, b) => (b.rank.ok - a.rank.ok) || (a.rank.ok ? (b.rank.key ?? -1) - (a.rank.key ?? -1) : b.tracked - a.tracked));
}
const medCell = l => {
  const k = l.km?.[S.definitions.activityUsdPerHour];
  if (!k || !k.alive_1h) return '<span class="pending">–</span>';
  return k.median_h_given_1h != null ? hrs(k.median_h_given_1h) : `> ${hrs(k.max_t)}`;
};
const LB_COLS = [
  { k: 'name', l: 'Launchpad', v: l => l.name },
  { k: 'h1', l: '1 hour', v: l => l.hour1?.p, f: l => cellPct(l.hour1, l, 1) },
  { k: 'd1', l: '24 hours', v: l => l.day?.[1]?.p, f: l => cellPct(l.day?.[1], l, 24) },
  { k: 'd3', l: '3 days', v: l => l.day?.[3]?.p, f: l => cellPct(l.day?.[3], l, 72) },
  { k: 'd7', l: '7 days', v: l => l.day?.[7]?.p, f: l => cellPct(l.day?.[7], l, 168) },
  { k: 'med', l: 'Median life if alive at 1 h', v: l => l.km?.[S.definitions.activityUsdPerHour]?.median_h_given_1h, f: medCell, t: l => { const k = l.km?.[S.definitions.activityUsdPerHour]; return k ? `Kaplan–Meier, censoring-aware. ${pct(k.alive_1h)} of ${esc(l.name)} tokens were still trading after 1 hour; half of those had stopped by this age.${k.median_h_given_1h == null ? ' Not reached yet: more than half are still alive at the last observed age.' : ''} The overall median is under 1 hour on every launchpad.` : ''; } },
  { k: 'grad', l: 'Graduated ≤ 24 h', v: l => l.graduation?.by_day1?.p, f: l => l.graduation?.by_day1 ? cellPct(l.graduation.by_day1, l, null, false) : '<span class="pending">n/a</span>', t: l => l.graduation ? `${l.graduation.graduated} of ${l.graduation.known} tracked tokens have graduated so far. Of those: ${l.graduation.within10m} within 10 minutes of launch, ${l.graduation.low_liquidity_now} hold < $100 liquidity in their top pool now, ${l.graduation.liquid10k_now} hold ≥ $10k.` : '' },
  { k: 'n', l: 'Tracked', v: l => l.tracked, f: l => num(l.tracked) },
  { k: 'launches', l: 'Launches / day', v: l => l.launches_per_day, f: l => `${l.launches_is_estimate ? '≈ ' : ''}${num(l.launches_per_day)}`, t: l => l.launches_is_estimate ? 'Estimated: pools found in the 24 sampled minutes × 60' : 'Every pool indexed by GeckoTerminal that day (complete enumeration)' },
];
let lbSort = { k: 'rank', dir: -1 };
function cellPct(x, l, age, bar = true) {
  if (!x || !x.n) return '<span class="pending">pending</span>';
  const days = x.by_day ? '<br><span class=muted>by launch day: ' + x.by_day.map(b => `${dayFmt(b.day)} ${b.k}/${b.n}`).join(' · ') + '</span>' : '';
  const t = `<b>${esc(l.name)}${age ? ' · alive at ' + AGE_LABEL[age] : ''}</b><br>${x.k} of ${num(x.n)} tokens · launch days ${range(x.cohorts)}<br>${ciTxt(x)}${days}${x.unstable ? '<br>⚠ The per-day shares disagree beyond their own 95% intervals: treat the pooled number as fragile.' : ''}`;
  const flags = (x.unstable ? '<span class="flag" title="varies by day">⚠ varies by day</span>' : '') + (x.n < 100 ? '<span class="ci">small n</span>' : '');
  return `<span data-tip="${esc(t)}">${pct(x.p)}${bar ? `<span class="bar" style="width:${Math.max(1, x.p * 60)}px;background:${l.color}"></span>` : ''}</span>${flags}`;
}
function renderLeaderboard() {
  const rows = lbSort.k === 'rank' ? rankedList() : [...LPS].sort((a, b) => {
    const c = LB_COLS.find(c => c.k === lbSort.k); const va = c.v(a), vb = c.v(b);
    if (va == null) return 1; if (vb == null) return -1;
    return (va > vb ? 1 : va < vb ? -1 : 0) * lbSort.dir;
  });
  const t = $('#lb');
  let divider = false;
  t.innerHTML = `<thead><tr>${LB_COLS.map(c => `<th data-k="${c.k}" scope="col">${c.l}${lbSort.k === c.k ? (lbSort.dir < 0 ? ' ↓' : ' ↑') : ''}</th>`).join('')}</tr></thead>
  <tbody>${rows.map((l, i) => {
    let pre = '';
    if (lbSort.k === 'rank' && !l.rank.ok && !divider) { divider = true; pre = `<tr class="divider"><td colspan="${LB_COLS.length}">Not ranked yet: fewer than ${S.definitions.rankMinN} tokens or fewer than ${S.definitions.rankMinCohorts} fully measured launch days at 24 h</td></tr>`; }
    const badge = l.rank.ok ? (lbSort.k === 'rank' ? `<span class="rk">${i + 1}</span>` : '') : `<span class="lown" title="n = ${l.rank.n} over ${l.rank.cohorts} launch day(s) at 24 h">${l.rank.n < S.definitions.rankMinN ? 'low n' : l.rank.cohorts + ' day' + (l.rank.cohorts === 1 ? '' : 's')}</span>`;
    return pre + `<tr class="${l.rank.ok ? '' : 'unranked'}">${LB_COLS.map((c, j) => j === 0 ? `<td>${badge}<span class="sw" style="background:${l.color}"></span>${esc(l.name)}</td>` : `<td ${c.t ? `data-tip="${esc(c.t(l))}"` : ''}>${c.f(l)}</td>`).join('')}</tr>`;
  }).join('')}</tbody>`;
  t.querySelectorAll('th').forEach(th => th.onclick = () => { const k = th.dataset.k; lbSort = k === 'name' ? { k: 'rank', dir: -1 } : { k, dir: lbSort.k === k ? -lbSort.dir : -1 }; renderLeaderboard(); });
  bindTips(t);
  const zero = S.launchpads.filter(l => !l.tracked).map(l => l.name);
  const spans = Object.entries(AGE).map(([k, a]) => { const ds = [...new Set(LPS.flatMap(l => l.ages?.[a]?.cohorts || []))].sort(); const n = LPS.reduce((s, l) => s + (l.ages?.[a]?.n || 0), 0); return `<b>${AGE_LABEL[a]}</b>: ${ds.length ? `launch days ${range(ds)}, n = ${num(n)} across launchpads` : 'pending'}`; }).join(' · ');
  $('#lbnote').innerHTML = `${spans}.<br>Default order: launchpads with n ≥ ${S.definitions.rankMinN} over ≥ ${S.definitions.rankMinCohorts} fully measured launch days, by the lower end of their 24-hour 95% interval (so a small, lucky sample cannot top the table). Click a header to sort by it. ${zero.length ? esc(zero.join(', ')) + ': no new pools found in the sampled days. ' : ''}Graduation = CoinGecko launchpad_details.completed with completed_at ≤ 24 h after pool creation; on Meteora DBC and Bags most graduations happen within 10 minutes and leave under $100 of liquidity, so a high graduation rate there is not a quality signal.`;
}

// ---------- Kaplan-Meier chart
function renderLegend() {
  const el = $('#legend');
  el.innerHTML = LPS.map(l => `<button aria-pressed="${active.has(l.id)}" class="${focus === l.id ? 'focus' : ''}" data-id="${l.id}"><span class="sw" style="background:${l.color}"></span>${esc(l.name)}</button>`).join('');
  el.querySelectorAll('button').forEach(b => {
    b.onclick = ev => {
      const id = b.dataset.id;
      if (ev.shiftKey || ev.metaKey) { active.has(id) ? active.delete(id) : active.add(id); }
      else if (focus === id) { active.has(id) ? active.delete(id) : active.add(id); }
      else { focus = id; active.add(id); }
      renderLegend(); renderKM();
    };
  });
}
function stepsFor(l, thr) {
  const km = l.km?.[thr];
  if (!km) return null;
  if (km.steps) return { steps: km.steps, maxT: km.max_t, km };
  const pts = Object.entries(km.points).map(([t, p]) => [+t, p.s, p.lo, p.hi]).sort((a, b) => a[0] - b[0]);
  return { steps: pts, maxT: km.max_t, km, coarse: true };
}
function renderKM() {
  const thr = +$('#thrSel').value;
  const W = Math.max(300, Math.round($('#km').clientWidth || 1000)), narrow = W < 640, H = narrow ? 300 : 440, m = { l: narrow ? 40 : 52, r: narrow ? 10 : 20, t: 16, b: 40 };
  const tMax = 720, xs = t => m.l + (Math.log10(1 + Math.max(0, t)) / Math.log10(1 + tMax)) * (W - m.l - m.r);
  const ys = s => m.t + (1 - s) * (H - m.t - m.b);
  const ticks = narrow ? [[0, '0'], [1, '1h'], [24, '1d'], [168, '7d'], [720, '30d']] : [[0, 'launch'], [1, '1h'], [6, '6h'], [24, '1d'], [72, '3d'], [168, '7d'], [336, '14d'], [720, '30d']];
  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Kaplan-Meier survival curves by launchpad">`;
  for (const v of [0, .25, .5, .75, 1]) svg += `<line class="gridline" x1="${m.l}" x2="${W - m.r}" y1="${ys(v)}" y2="${ys(v)}"/><text x="${m.l - 8}" y="${ys(v) + 4}" text-anchor="end" class="axis">${v * 100}%</text>`;
  for (const [t, lab] of ticks) svg += `<line class="gridline" x1="${xs(t)}" x2="${xs(t)}" y1="${m.t}" y2="${H - m.b}" stroke-dasharray="2 4"/><text x="${xs(t)}" y="${H - m.b + 18}" text-anchor="middle" class="axis">${lab}</text>`;
  svg += `<text x="${(W + m.l) / 2}" y="${H - 4}" text-anchor="middle" class="axis">token age since launch (log scale)</text>`;
  const series = [];
  const order = [...LPS].sort((a, b) => (a.id === focus) - (b.id === focus));
  for (const l of order) {
    if (!active.has(l.id)) continue;
    const st = stepsFor(l, thr); if (!st) continue;
    const end = Math.min(st.maxT, tMax);
    const pts = st.steps.filter(x => x[0] <= end);
    let d = '';
    pts.forEach(([t, s], i) => { d += i ? `H${xs(t)}V${ys(s)}` : `M${xs(t)},${ys(s)}`; });
    d += `H${xs(end)}`;
    let band = '';
    pts.forEach(([t, , , hi], i) => { band += i ? `H${xs(t)}V${ys(hi)}` : `M${xs(t)},${ys(hi)}`; });
    band += `H${xs(end)}V${ys(pts.at(-1)[2])}`;
    for (let i = pts.length - 1; i >= 0; i--) { band += `H${xs(pts[i][0])}`; if (i > 0) band += `V${ys(pts[i - 1][2])}`; }
    const isF = l.id === focus;
    if (isF && $('#ciChk').checked) svg += `<path d="${band}Z" fill="${l.color}" opacity=".16"/>`;
    svg += `<path d="${d}" fill="none" stroke="${l.color}" stroke-width="${isF ? 2.6 : 1.6}" opacity="${isF ? 1 : .75}" stroke-linejoin="round"/>`;
    svg += `<circle cx="${xs(end)}" cy="${ys(pts.at(-1)[1])}" r="${isF ? 4 : 3}" fill="${l.color}" stroke="#1a1a19" stroke-width="2"/>`;
    series.push({ l, st, end });
  }
  svg += `<line id="xh" x1="0" x2="0" y1="${m.t}" y2="${H - m.b}" stroke="#c3c2b7" stroke-width="1" opacity="0"/>`;
  svg += `<rect x="${m.l}" y="${m.t}" width="${W - m.l - m.r}" height="${H - m.t - m.b}" fill="transparent" id="hit"/></svg>`;
  const el = $('#km'); el.innerHTML = svg;
  const svgEl = el.querySelector('svg'), hit = el.querySelector('#hit'), xh = el.querySelector('#xh');
  hit.addEventListener('mousemove', ev => {
    const pt = svgEl.createSVGPoint(); pt.x = ev.clientX; pt.y = ev.clientY;
    const p = pt.matrixTransform(svgEl.getScreenCTM().inverse());
    const frac = (p.x - m.l) / (W - m.l - m.r);
    const t = Math.pow(10, frac * Math.log10(1 + tMax)) - 1;
    xh.setAttribute('x1', p.x); xh.setAttribute('x2', p.x); xh.setAttribute('opacity', .5);
    const rows = series.map(({ l, st, end }) => {
      if (t > end) return { l, txt: '<span class="muted">no data yet</span>', v: -1 };
      let cur = st.steps[0]; for (const s of st.steps) { if (s[0] <= t) cur = s; else break; }
      return { l, txt: `${pct(cur[1])} <span class="muted">(${pct(cur[2])}–${pct(cur[3])})</span>`, v: cur[1] };
    }).sort((a, b) => b.v - a.v);
    showTip(`<div class="muted">age ${hrs(t)} · share still alive (95% CI)</div>` + rows.map(r => `<div class="row"><span><span class="sw" style="background:${r.l.color}"></span>${esc(r.l.name)}</span><span>${r.txt}</span></div>`).join(''), ev);
  });
  hit.addEventListener('mouseleave', () => { hideTip(); xh.setAttribute('opacity', 0); });
  const pts = [1, 6, 24, 72, 168, 336];
  $('#kmtable').innerHTML = `<table><thead><tr><th>Launchpad</th><th>n</th><th>deaths observed</th>${pts.map(p => `<th>S(${hrs(p)})</th>`).join('')}<th>median life if alive at 1 h</th><th>90% dead by</th></tr></thead><tbody>${LPS.map(l => {
    const km = l.km?.[thr]; if (!km) return '';
    return `<tr><td><span class="sw" style="background:${l.color}"></span>${esc(l.name)}</td><td>${num(km.n)}</td><td>${num(km.events)}</td>${pts.map(p => { const x = km.points[p]; return `<td>${x ? pct(x.s) + `<span class="ci">${pct(x.lo)}–${pct(x.hi)} · at risk ${num(x.at_risk)}</span>` : '<span class="pending">pending</span>'}</td>`; }).join('')}<td>${km.median_h_given_1h != null ? hrs(km.median_h_given_1h) : km.alive_1h ? '> ' + hrs(km.max_t) : '–'}</td><td>${km.p90_h != null ? (km.p90_h <= 1 ? '1 h' : hrs(km.p90_h)) : '> ' + hrs(km.max_t)}</td></tr>`;
  }).join('')}</tbody></table>`;
}

// ---------- cohorts + drill-down
function renderCohortControls() {
  const sel = $('#cohortLp');
  sel.innerHTML = `<option value="">All launchpads</option>` + LPS.map(l => `<option value="${l.id}" ${l.id === focus ? 'selected' : ''}>${esc(l.name)}</option>`).join('');
  sel.onchange = () => renderCohorts(true); renderCohorts(true);
}
function renderCohorts(autoDrill) {
  const lp = $('#cohortLp').value;
  const cs = S.cohorts.filter(c => (!lp || c.launchpad === lp) && c.tracked > 0).sort((a, b) => a.day < b.day ? 1 : a.day > b.day ? -1 : a.launchpad.localeCompare(b.launchpad));
  const L = Object.fromEntries(S.launchpads.map(l => [l.id, l]));
  const cell = (c, a) => {
    const x = c.alive[a];
    if (!x || !x.known) return `<td class="pending">pending</td>`;
    const t = `${x.alive} of ${x.known} known${x.complete ? '' : ` (${c.tracked - x.known} not yet known)`}<br>95% CI ${pct(x.lo)}–${pct(x.hi)}`;
    return `<td data-tip="${esc(t)}">${x.complete ? pct(x.p) : `<span class="pending">${x.known}/${c.tracked} known</span>`}</td>`;
  };
  const meas = c => c.fully_measured ? `<td data-tip="${esc(`All ${c.tracked} tokens measured ${tsFmt(c.first_obs)} – ${tsFmt(c.last_obs)}`)}">✓ ${dayFmt(new Date(c.last_obs * 1000).toISOString().slice(0, 10))}</td>`
    : c.ohlcv_fetched ? `<td class="pending">${c.ohlcv_fetched}/${c.tracked}</td>` : `<td class="pending" data-tip="${esc('First measurement when the tokens are 4 days old')}">from ${c.next_measure_ts ? dayFmt(new Date(c.next_measure_ts * 1000).toISOString().slice(0, 10)) + ' ' + tsFmt(c.next_measure_ts).slice(11, 16) : '–'}</td>`;
  const liq = c => { const x = c.liquidity?.[1]; return x ? `<td data-tip="${esc(`${x.k} of ${x.n} had ≥ $${num(S.definitions.liquidReserveUsd)} liquidity and ≥ $${S.definitions.liquidVol24Usd} 24h volume, measured at age ${hrs(x.age_min_h)}–${hrs(x.age_max_h)}`)}">${pct(x.p)}</td>` : '<td class="pending">–</td>'; };
  $('#cohortTable').innerHTML = `<thead><tr><th>Launch day (UTC)</th><th>Launchpad</th><th>Measured</th><th>Alive 1 h</th><th>Alive 1 d</th><th>Alive 3 d</th><th>Alive 7 d</th><th>Liquid at day 1</th><th>Graduated</th><th>Pools found / tracked</th></tr></thead><tbody>${cs.map(c => `
    <tr data-lp="${c.launchpad}" data-day="${c.day}"><td>${dayFmt(c.day)}</td><td><span class="sw" style="background:${L[c.launchpad].color}"></span>${esc(L[c.launchpad].name)}</td>${meas(c)}
    ${cell(c, 1)}${cell(c, 24)}${cell(c, 72)}${cell(c, 168)}${liq(c)}
    <td>${c.graduation && c.graduation.known ? pct(c.graduation.graduated / c.graduation.known) : '–'}</td>
    <td data-tip="${esc(c.mode === 'sample' ? `${c.pools_found} pools in ${c.windows} one-minute windows (${Math.round(c.frame_seconds / 60)} min of the day; minutes chosen by ${c.window_rule === 'sha256' ? 'SHA-256' : 'the legacy FNV-1a hash, see Method'}) → ≈ ${num(c.launches_est)} launches that day` : `${c.pools_found} pools: every pool of the day enumerated in ${c.windows} time windows`)}">${num(c.pools_found)} / ${num(c.tracked)}${c.mode === 'sample' ? ' <span class="ci">sampled minutes</span>' : ''}</td></tr>`).join('')}</tbody>`;
  const t = $('#cohortTable'); bindTips(t);
  const open = tr => { t.querySelectorAll('tr.sel').forEach(x => x.classList.remove('sel')); tr.classList.add('sel'); drill(tr.dataset.lp, tr.dataset.day, !autoDrill); };
  t.querySelectorAll('tbody tr').forEach(tr => tr.onclick = () => { autoDrill = false; open(tr); });
  if (autoDrill) {
    // default: the most recent fully measured cohort of the selected (or focused) launchpad
    const want = lp || focus;
    const c = cs.find(x => x.launchpad === want && x.fully_measured) || cs.find(x => x.fully_measured) || cs.find(x => x.ohlcv_fetched);
    const tr = c && t.querySelector(`tr[data-lp="${c.launchpad}"][data-day="${c.day}"]`);
    if (tr) open(tr);
  }
}
async function drill(lp, day, scroll = true) {
  const el = $('#drill'); el.hidden = false; el.innerHTML = '<p class="note">Loading tokens…</p>';
  const d = await (await fetch(`/api/cohort?lp=${lp}&day=${day}`)).json();
  const L = S.launchpads.find(l => l.id === lp); const c = S.cohorts.find(c => c.launchpad === lp && c.day === day);
  const toks = d.tokens || [];
  if (!toks.length) { el.innerHTML = `<p class="note">${esc(L.name)} · ${dayFmt(day)}: token list not available${S.source === 'snapshot' ? ' in the committed snapshot (it includes the newest fully measured launch day per launchpad)' : ''}.</p>`; return; }
  const fetched = toks.filter(t => t.obs_ts);
  const B = [['never ≥ $100/h', t => t.life100_h === 0], ['first hour only', t => t.life100_h === 1], ['1–6 h', t => t.life100_h > 1 && t.life100_h <= 6], ['6–24 h', t => t.life100_h > 6 && t.life100_h <= 24], ['1–3 d', t => t.life100_h > 24 && t.life100_h <= 72], ['> 3 d', t => t.life100_h > 72]];
  const hist = B.map(([lab, f]) => [lab, fetched.filter(f).length]);
  const mx = Math.max(1, ...hist.map(h => h[1]));
  const measTxt = fetched.length ? `lifetimes measured for ${num(fetched.length)} of ${num(toks.length)} (${tsFmt(c.first_obs)} – ${tsFmt(c.last_obs)}) · still open (censored) for ${num(fetched.filter(t => !t.gap100).length)} · ${num(fetched.filter(t => t.pools_used === 2).length)} measured on launch + graduation pool`
    : `not measured yet: first measurement when the tokens are 4 days old (from ${tsFmt(c.next_measure_ts)})`;
  el.innerHTML = `<h3><span class="sw" style="display:inline-block;width:10px;height:10px;border-radius:3px;background:${L.color}"></span> ${esc(L.name)} · launched ${dayFmt(day)} 2026</h3>
  <div class="meta">${num(c.pools_found)} pools found (${c.mode === 'sample' ? 'one-minute windows' : 'complete enumeration'}) · ${num(toks.length)} tracked · ${measTxt}</div>
  ${fetched.length ? `<div class="panel" style="margin-bottom:12px"><b>How long did they keep trading?</b> (lifetime from launch, ≥ $${S.definitions.activityUsdPerHour} per launch-relative hour)
  ${hist.map(([lab, n]) => `<div class="hbar"><span>${lab}</span><span class="track"><span class="fill" style="display:block;width:${n / mx * 100}%;background:${L.color}"></span></span><span class="val">${num(n)} · ${pct(fetched.length ? n / fetched.length : null)}</span></div>`).join('')}</div>` : ''}
  <div class="tablewrap"><table class="dt"><thead><tr><th>Token</th><th>Created (UTC)</th><th>Life</th><th>Vol. first 24 h</th><th>Graduated</th><th>Measured on</th><th>Top-pool liquidity</th><th>Top-10 wallets*</th><th>Links</th></tr></thead><tbody>
  ${toks.slice(0, 400).map(t => `<tr><td title="${esc(t.address)}">${esc(t.name)} <span class="ci">${esc(t.address.slice(0, 4))}…${esc(t.address.slice(-4))}</span></td><td>${tsFmt(t.created_ts).slice(11, 16)}</td>
    <td>${t.obs_ts ? (t.gap100 ? (t.life100_h === 0 ? 'never' : hrs(t.life100_h)) : `≥ ${hrs(t.life100_h)} <span class="ci">still alive</span>`) : '<span class="pending">not yet</span>'}</td>
    <td>${t.obs_ts ? usd(t.first24_vol) : '–'}</td><td>${t.grad == null ? '–' : t.grad ? 'yes' + (t.grad_ts ? ` <span class="ci">after ${hrs((t.grad_ts - t.created_ts) / 3600)}</span>` : '') : 'no'}</td>
    <td>${t.obs_ts ? (t.pools_used === 2 ? 'launch + grad. pool' : 'launch pool') + (t.fine ? ' <span class="ci">5-min candles</span>' : '') : '–'}</td>
    <td>${usd(t.snap_reserve)}${t.snap_top_dex ? ` <span class="ci">${esc(t.snap_top_dex)}</span>` : ''}</td><td>${t.top10_pct == null ? '–' : t.pda_pct <= 99 ? Math.min(100, t.top10_pct * 100 / (100 - t.pda_pct)).toFixed(0) + '%' : '<span class="ci">supply in curve</span>'}</td>
    <td class="links"><a href="https://www.geckoterminal.com/solana/pools/${esc(t.pool)}?utm_source=afterlaunch&utm_medium=referral" target="_blank" rel="noopener">GeckoTerminal&nbsp;↗</a> <a href="https://explorer.solana.com/address/${esc(t.address)}" target="_blank" rel="noopener">Explorer&nbsp;↗</a></td></tr>`).join('')}
  </tbody></table></div>
  <p class="note">Sorted by lifetime. “Graduated” and liquidity come from the latest CoinGecko token snapshot (${tsFmt(Math.max(...toks.map(t => t.snap_ts || 0)))}). *Top-10 wallets = share of the supply outside program-owned accounts (bonding curve, pool vaults) held by the ten largest wallets, for the 1-in-4 RPC subsample. The Explorer link lets you check the mint account yourself.${d.source === 'snapshot' ? ' Served from the committed data snapshot.' : ''}</p>`;
  if (scroll) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// ---------- on-chain
function renderOnchain() {
  const o = S.onchain; const L = Object.fromEntries(S.launchpads.map(l => [l.id, l]));
  if (!o || !o.per_launchpad?.length) { $('#oc').innerHTML = '<p class="note">On-chain checks are running; results appear here as they come in.</p>'; return; }
  const cm = o.circ_min_pct ?? 1;
  const where = `<div class="panel"><h3>Where is the supply days after launch?</h3>
    ${o.per_launchpad.map(r => `<div class="hbar"><span>${esc(L[r.launchpad]?.name || r.launchpad)}</span><span class="track"><span class="fill" style="display:block;width:${(r.in_programs?.p ?? 0) * 100}%;background:${L[r.launchpad]?.color}"></span></span><span class="val" data-tip="${esc(`${r.in_programs.k} of ${r.n} mints had more than ${100 - cm}% of their supply in program-owned accounts · 95% CI ${pct(r.in_programs.lo)}–${pct(r.in_programs.hi)} · median program share ${r.median_program_share}%`)}">${pct(r.in_programs?.p)} · n=${r.n}</span></div>`).join('')}
    <p class="note">Share of mints whose supply sat more than ${100 - cm}% in program-owned accounts (owners off the ed25519 curve: the bonding curve, pool vaults) when read: nobody holds these tokens any more; buyers sold back into the curve or never came. Read with <code>getProgramAccounts</code> when the tokens were ${hrs(o.measured?.amin)}–${hrs(o.measured?.amax)} old.</p></div>`;
  const conc = `<div class="panel"><h3>Who holds the supply outside the programs?</h3>
    ${o.per_launchpad.filter(r => r.n_circ >= 10).map(r => `<div class="hbar"><span>${esc(L[r.launchpad]?.name || r.launchpad)}</span><span class="track"><span class="fill" style="display:block;width:${Math.min(100, r.median_top10_circ ?? 0)}%;background:${L[r.launchpad]?.color}"></span></span><span class="val">${r.median_top10_circ?.toFixed(0)}% · n=${r.n_circ}</span></div>`).join('')}
    <p class="note">Median share of the supply <b>outside</b> program-owned accounts held by the ten largest wallets, for mints with at least ${cm}% of supply outside (launchpads with n ≥ 10). Measuring top-10 against total supply would mostly measure the bonding curve.</p></div>`;
  const bk = o.circ_buckets.filter(b => b.day1);
  const sv = o.supply_vs_survival;
  const corr = `<div class="panel"><h3>…and 24-hour survival</h3>
    ${sv?.back && sv?.out ? `<p>Alive at 24 h: <b>${pct(sv.out.p)}</b> of mints with real circulating supply (${sv.out.k}/${num(sv.out.n)}) vs <b>${pct(sv.back.p)}</b> of mints whose supply was back in the programs (${sv.back.k}/${num(sv.back.n)}).</p>` : ''}
    ${bk.length ? bk.map(b => `<div class="hbar"><span>top-10 ${b.range[0]}–${Math.round(b.range[1])}%</span><span class="track"><span class="fill" style="display:block;width:${b.day1.p * 100}%"></span></span><span class="val" data-tip="${esc(`${b.day1.k} of ${b.day1.n} alive at 24 h · 95% CI ${pct(b.day1.lo)}–${pct(b.day1.hi)}`)}">${pct(b.day1.p)} · n=${b.day1.n}</span></div>`).join('') : '<p class="note">Pending: needs tokens whose 24-hour status is final.</p>'}
    <p class="note">Descriptive, not predictive: holdings were read days after launch, so they partly reflect the outcome (a token nobody holds is dead by construction). Pooled across launchpads.</p></div>`;
  const a = o.authority;
  const sanity = `<div class="panel"><h3>Sanity check: mint and freeze authority</h3>
    <p>Mint authority enabled on <b>${num(a.mint_on)}</b>, freeze authority on <b>${num(a.freeze_on)}</b> of ${num(a.n)} mints. That is expected: these launchpads create tokens with both authorities revoked by design. We use it to check that the RPC reads are right, not as a finding.</p>
    <p class="note">${num(a.n)} mints read with <code>getMultipleAccounts</code> (jsonParsed), ${tsFmt(o.measured?.t0)} – ${tsFmt(o.measured?.t1)}.</p></div>`;
  $('#oc').innerHTML = where + conc + corr + sanity; bindTips($('#oc'));
}

// ---------- share
function shareValue(l, mt) {
  return mt === 'grad' ? l.graduation?.by_day1 : mt === 'hour1' ? l.hour1 : l.day?.[{ day1: 1, day3: 3, day7: 7 }[mt] || 1];
}
function renderShare() {
  const lpSel = $('#cardLp'), mSel = $('#cardMetric');
  lpSel.innerHTML = LPS.map(l => `<option value="${l.id}" ${l.id === focus ? 'selected' : ''}>${esc(l.name)}</option>`).join('');
  const upd = () => {
    const lp = lpSel.value, mt = mSel.value;
    const q = mt ? `?metric=${mt}` : '';
    const img = `/og/${lp}.png?v=${S.generated_ts}${mt ? '&metric=' + mt : ''}`;
    $('#cardImg').src = img;
    $('#dlBtn').href = img; $('#dlBtn').download = `afterlaunch-${lp}${mt ? '-' + mt : ''}.png`;
    const link = `${SITE}/card/${lp}${q}`;
    $('#copyLink').onclick = () => { navigator.clipboard.writeText(link); $('#copyLink').textContent = 'Copied!'; setTimeout(() => $('#copyLink').textContent = 'Copy share link', 1500); };
    const l = S.launchpads.find(x => x.id === lp);
    const v = shareValue(l, mt);
    const txt = v ? `${pct(v.p)} of ${l.name} tokens launched ${(v.cohorts ? range(v.cohorts) : span(l.graduation?.first_day, l.graduation?.last_day))} ${mt === 'grad' ? 'graduated within 24h' : 'were still trading ' + ({ hour1: '1 hour', day3: '3 days', day7: '7 days' }[mt] || '24 hours') + ' after launch'} (n=${num(v.n)}).` : `What happens after launch on ${l.name}?`;
    $('#shareTxt').textContent = txt;
    $('#xBtn').href = `https://twitter.com/intent/tweet?text=${encodeURIComponent(txt + ' Data: @coingecko API')}&url=${encodeURIComponent(link)}`;
    $('#embedCode').value = `<iframe src="${SITE}/embed?lp=${lp}" width="100%" height="420" style="border:0;border-radius:12px" title="Afterlaunch: ${l.name} token survival" loading="lazy"></iframe>`;
  };
  lpSel.onchange = upd; mSel.onchange = upd; upd();
  $('#copyEmbed').onclick = () => { navigator.clipboard.writeText($('#embedCode').value); $('#copyEmbed').textContent = 'Copied!'; setTimeout(() => $('#copyEmbed').textContent = 'Copy embed code', 1500); };
}

// ---------- method
function renderMethod() {
  const D = S.definitions;
  const cs = S.cohorts.filter(c => c.tracked);
  const days = [...new Set(cs.map(c => c.day))].sort();
  const legacyDays = [...new Set(cs.filter(c => c.window_rule === 'fnv1a-legacy').map(c => c.day))].sort();
  $('#methodBody').innerHTML = `
  <h3>What population is measured</h3>
  <p>New pools that CoinGecko / GeckoTerminal indexes on Solana for each launchpad DEX (<code>/onchain/pools/megafilter?networks=solana&dexes=&lt;launchpad&gt;</code>, filtered by pool age), launch days ${range(days)} (UTC). A token belongs to the launchpad of its first pool (its bonding curve). We checked that megafilter applies no activity filter to young pools (it returns pools with zero trades), but <b>it stops listing pools with no recent activity once they are about 7 days old</b> (pump.fun pools 156–168 h old: about 1,400–1,800 per hour of launch time; 174 h+: about 60–190). Sampling older days would only see survivors, so a launch day is sampled only while it is younger than ${D.maxSampleAgeDays} days, and its tokens are then followed by address. Launch days up to ${dayFmt(D.lastDay)} are sampled (API budget).</p>
  <h3>Sampling</h3>
  <ul><li><b>pump.fun</b> (tens of thousands of launches a day): every pool created in 24 one-minute windows per UTC day, one window per hour (a cluster sample); up to 600 tracked per day. ${legacyDays.length ? `<b>Honest note on ${range(legacyDays)}:</b> ${esc(S.legacy_windows_note)} Survival is now measured from each token's own launch time, so the minute inside the hour no longer biases the result, but those days are a sample of a few minutes of the hour, not of the whole hour.` : ''} From ${dayFmt(D.sha256WindowsFrom)}, each hour's minute is drawn from SHA-256 of launchpad, day and hour (uniform and independent per hour, reproducible).</li>
  <li><b>All other launchpads</b>: every pool of the day is enumerated in time windows (a window that hits the pagination limit is split and re-queried); up to 300 per day are tracked, the ones with the lowest FNV-1a hash of the mint address (mint addresses are random, so this is a reproducible random subsample).</li>
  <li>Query windows are padded by 150 s and filtered by exact <code>pool_created_at</code>, because the API evaluates the age filter against a coarse server clock (details in the verification log).</li></ul>
  <h3>Measuring a token's life</h3>
  <ul><li><b>Launch-relative hours.</b> Hour <i>k</i> of a token is [launch + k h, launch + (k+1) h). A <b>trading hour</b> is one with ≥ $${D.activityUsdPerHour} of volume (sensitivity $10 and $1,000 in the chart). The first ${D.fineHours} hours are measured from 5-minute candles (aligned to launch within ±2.5 min; fetched only when the hourly data shows trading after the launch clock hour), later hours from hourly candles (±30 min). Earlier versions used clock hours, which made tokens launched at :45–:59 look alive at “1 hour” far more often than tokens launched at :00–:15 (21.6% vs 7.1%); that artefact is gone.</li>
  <li><b>All of the token's pools.</b> Volume is the sum of the launch pool (bonding curve) and, after graduation, the graduation pool (<code>launchpad_details.migrated_destination_pool_address</code>), read with pool OHLCV (<code>/onchain/networks/solana/pools/{pool}/ohlcv/hour</code> and <code>/minute?aggregate=5</code>). Token-level OHLCV follows whichever pool is most liquid at query time, so it can drop the bonding-curve history or the post-graduation history.</li>
  <li><b>Lifetime</b>: end of the last trading hour before the first gap of ≥ ${D.dormantHours} hours without one. <b>Alive at age N</b>: lifetime &gt; N. Status at N is <i>known</i> once the life has ended or the token is at least N + ${D.dormantHours} h old when measured. Tokens are measured at ages ${D.fetchAgesDays.join(', ')} days (later ones only if still alive).</li>
  <li><b>Real liquidity</b> (milestone snapshots): most liquid pool <code>reserve_in_usd</code> ≥ $${num(D.liquidReserveUsd)} and token 24h volume ≥ $${D.liquidVol24Usd}, read from <code>/tokens/multi</code> while the token is N to N+1 days old (N = ${D.milestones.join(', ')}). <b>Graduation</b>: <code>launchpad_details.completed</code> / <code>completed_at</code>.</li></ul>
  <h3>Numbers and intervals</h3>
  <ul><li>Leaderboard shares pool only launch days in which <i>every</i> tracked token's status at that age is known (no estimation). Each cell states its launch days and n.</li>
  <li>95% intervals are <b>cluster-aware</b>: tokens launched in the same launchpad-hour (for pump.fun: the same sampled minute) are treated as one cluster; the design effect from the cluster-robust variance widens the Wilson interval (effective n = n / design effect). A burst of similar tokens therefore cannot masquerade as a precise number.</li>
  <li>A cell is flagged <b>⚠ varies by day</b> when the per-day shares disagree beyond their own 95% intervals. Ranking requires n ≥ ${D.rankMinN} over ≥ ${D.rankMinCohorts} fully measured launch days and uses the lower end of the 24-hour interval.</li>
  <li>Curves: Kaplan–Meier with right-censoring at (age at measurement − ${D.dormantHours} h), which does not depend on the outcome; 95% band from Greenwood's variance on the log(−log) scale. The curves ignore clustering, so their bands are somewhat too narrow.</li></ul>
  <h3>Sample sizes and freshness</h3>
  <div class="tablewrap"><table><thead><tr><th>Launchpad</th><th>Launch days</th><th>Pools found</th><th>Tracked</th><th>Lifetimes measured</th><th>On launch + grad. pool</th><th>First / last launch</th></tr></thead><tbody>
  ${S.launchpads.map(l => { const c = cs.filter(x => x.launchpad === l.id); return `<tr><td>${esc(l.name)}</td><td>${c.length}</td><td>${num(c.reduce((a, x) => a + x.pools_found, 0))}</td><td>${num(l.tracked)}</td><td>${num(l.ohlcv_fetched)}</td><td>${num(l.measure?.two_pools)}</td><td>${tsFmt(l.first_created)} / ${tsFmt(l.last_created)}</td></tr>`; }).join('')}
  </tbody></table></div>
  <p>Stats computed ${tsFmt(S.generated_ts)}. API calls so far: CoinGecko ${num(S.calls.coingecko)}, Solana RPC ${num(S.calls['solana-rpc'])}. A Cloudflare cron advances the pipeline: it samples each new UTC day an hour after it ends, takes the milestone snapshots and measures lifetimes at the checkpoint ages; published stats are recomputed at most every 2 hours.</p>
  <h3>Caveats</h3>
  <ul><li>Volume includes bot and wash trading; “trading” is not the same as healthy. The $1,000/h sensitivity shows how much this matters.</li>
  <li>Only the launch pool and the graduation pool are counted; trading on other pools of the same token is not.</li>
  <li>pump.fun launch counts are estimates (pools in the sampled minutes × 60); other launchpads are counts of the pools GeckoTerminal indexed.</li>
  <li>A day-N share appears only when every tracked token of a launch day is known at N; otherwise it says <i>pending</i>. Day-7 numbers need launch days at least 10 days old.</li>
  <li>The on-chain concentration check is descriptive and read after launch.</li></ul>
  <h3>Reproduce any number</h3>
  <p><code>/api/cohort?lp=pump-fun&day=2026-12-01</code> lists the tracked tokens with their pools and measured lifetime. Re-running the pool OHLCV calls and applying the definition returns the same lifetime; <code>docs/VERIFICATION.md</code> in the repository does this for sample numbers.</p>`;
}

main();
