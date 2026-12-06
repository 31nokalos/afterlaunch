// Afterlaunch front-end. Everything is rendered from /api/stats (computed by the Worker cron from D1).
const $ = s => document.querySelector(s);
const SITE = location.origin;
const pct = (p, d) => p == null ? '–' : p === 0 ? '0%' : p < 0.001 ? '<0.1%' : (p < 0.1 ? (p * 100).toFixed(d ?? 1) : (p * 100).toFixed(d ?? 0)) + '%';
const num = n => n == null ? '–' : Number(n).toLocaleString('en-US');
const usd = v => v == null ? '–' : '$' + (v >= 1e6 ? (v / 1e6).toFixed(1) + 'M' : v >= 1e3 ? (v / 1e3).toFixed(1) + 'k' : Math.round(v));
const dayFmt = d => new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const tsFmt = t => t ? new Date(t * 1000).toISOString().replace('T', ' ').slice(0, 16) + ' UTC' : '–';
const hrs = h => h == null ? '–' : h < 1 ? '< 1 h' : h < 48 ? Math.round(h) + ' h' : (h / 24).toFixed(1) + ' d';
const medFmt = h => h == null ? '–' : h === 0 ? '0 h' : h <= 1 ? '≤ 1 h' : '≤ ' + hrs(h);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const tip = $('#tip');
function showTip(html, ev) { tip.innerHTML = html; tip.hidden = false; moveTip(ev); }
function moveTip(ev) { const x = ev.clientX + 14, y = ev.clientY + 14; tip.style.left = Math.min(x, innerWidth - tip.offsetWidth - 8) + 'px'; tip.style.top = Math.min(y, innerHeight - tip.offsetHeight - 8) + 'px'; }
function hideTip() { tip.hidden = true; }
function bindTips(root) {
  root.querySelectorAll('[data-tip]').forEach(el => {
    el.addEventListener('mouseenter', e => showTip(el.dataset.tip, e));
    el.addEventListener('mousemove', moveTip);
    el.addEventListener('mouseleave', hideTip);
  });
}

let S, LPS, active = new Set(), focus = null;
const params = new URLSearchParams(location.search);

async function main() {
  try { S = await (await fetch('/api/stats')).json(); } catch (e) { $('#headline').innerHTML = '<p class="note">Could not load data.</p>'; return; }
  if (!S.launchpads) { $('#headline').innerHTML = '<p class="note">No data yet — the pipeline is still sampling.</p>'; return; }
  LPS = S.launchpads.filter(l => l.tracked > 0);
  LPS.forEach(l => active.add(l.id));
  focus = params.get('lp') && LPS.find(l => l.id === params.get('lp')) ? params.get('lp') : 'pump-fun';
  document.querySelectorAll('.thr').forEach(e => e.textContent = S.definitions.activityUsdPerHour);
  $('#stamp').textContent = 'stats computed ' + tsFmt(S.generated_ts);
  renderHeadline(); renderLeaderboard(); renderLegend(); renderKM(); renderCohortControls(); renderOnchain(); renderShare(); renderMethod();
  $('#thrSel').onchange = renderKM; $('#ciChk').onchange = renderKM;
  let rz; addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(renderKM, 200); });
  if (location.hash) document.querySelector(location.hash)?.scrollIntoView();
}

// ---------- headline tiles
function renderHeadline() {
  const pf = S.launchpads.find(l => l.id === 'pump-fun');
  const tiles = [];
  if (pf?.hour1) tiles.push({ big: pct(1 - pf.hour1.p), lbl: `of pump.fun launches never had another hour with ≥ $${S.definitions.activityUsdPerHour} volume after their launch hour`, n: `n = ${num(pf.hour1.n)} sampled launches · 95% CI ${pct(1 - pf.hour1.hi)}–${pct(1 - pf.hour1.lo)}`, c: pf.color });
  if (pf?.day?.[1]) tiles.push({ big: pct(pf.day[1].p), lbl: `of pump.fun launches were still trading 24 hours later`, n: `n = ${num(pf.day[1].n)} · cohorts ${pf.day[1].cohorts.map(dayFmt).join(', ')}`, c: pf.color });
  const withDay1 = S.launchpads.filter(l => l.day?.[1]?.n >= 50).sort((a, b) => b.day[1].p - a.day[1].p);
  if (withDay1.length > 1) {
    const best = withDay1[0];
    tiles.push({ big: pct(best.day[1].p), lbl: `${best.name}: highest 24-hour survival among launchpads with n ≥ 50`, n: `n = ${num(best.day[1].n)} · vs ${pct(withDay1.at(-1).day[1].p)} for ${withDay1.at(-1).name}`, c: best.color });
  }
  if (pf?.graduation?.by_day1) tiles.push({ big: pct(pf.graduation.by_day1.p), lbl: 'of pump.fun launches graduated to PumpSwap within 24 hours', n: `n = ${num(pf.graduation.by_day1.n)} · ${pct(pf.graduation.instant_share_of_grads)} of graduations happened within 60 s of launch`, c: pf.color });
  $('#headline').innerHTML = tiles.map(t => `<div class="stat"><div class="big">${t.big}</div><div class="lbl"><span class="sw" style="background:${t.c}"></span>${t.lbl}</div><div class="n">${t.n}</div></div>`).join('');
}

// ---------- leaderboard
const LB_COLS = [
  { k: 'name', l: 'Launchpad', v: l => l.name },
  { k: 'launches', l: 'Launches / day', v: l => l.launches_per_day, f: l => `${l.launches_is_estimate ? '≈ ' : ''}${num(l.launches_per_day)}`, t: l => l.launches_is_estimate ? 'Estimated from random 1-minute windows (24 per day)' : 'Every pool counted (complete enumeration)' },
  { k: 'n', l: 'Tracked', v: l => l.tracked, f: l => num(l.tracked) },
  { k: 'h1', l: '1 hour', v: l => l.hour1?.p, f: l => cellPct(l.hour1, l) },
  { k: 'd1', l: '24 hours', v: l => l.day?.[1]?.p, f: l => cellPct(l.day?.[1], l) },
  { k: 'd3', l: '3 days', v: l => l.day?.[3]?.p, f: l => cellPct(l.day?.[3], l) },
  { k: 'd7', l: '7 days', v: l => l.day?.[7]?.p, f: l => cellPct(l.day?.[7], l) },
  { k: 'med', l: 'Median life', v: l => l.km?.[S.definitions.activityUsdPerHour]?.median_h, f: l => medFmt(l.km?.[S.definitions.activityUsdPerHour]?.median_h), t: () => 'Median lifetime from the Kaplan–Meier curve. Hour resolution: “≤ 1 h” = half of the tokens never had a trading hour after their launch hour; “0 h” = half never had a single hour with ≥ $' + S.definitions.activityUsdPerHour + ' volume.' },
  { k: 'grad', l: 'Graduated ≤ 24h', v: l => l.graduation?.by_day1?.p, f: l => l.graduation?.by_day1 ? cellPct(l.graduation.by_day1, l, false) : '<span class="pending">n/a</span>', t: l => l.graduation ? `${l.graduation.graduated} of ${l.graduation.known} tracked tokens have graduated so far. Of those: ${l.graduation.within10m} within 10 minutes of launch, ${l.graduation.low_liquidity_now} hold < $100 liquidity in their top pool now, ${l.graduation.liquid10k_now} hold ≥ $10k.` : '' },
];
let lbSort = { k: 'd1', dir: -1 };
function cellPct(x, l, bar = true) {
  if (!x || !x.n) return '<span class="pending">pending</span>';
  const t = `<b>${esc(l.name)}</b><br>${x.k} of ${num(x.n)} tokens<br>95% CI ${pct(x.lo)} – ${pct(x.hi)}${x.cohorts ? '<br><span class=muted>cohorts: ' + x.cohorts.map(dayFmt).join(', ') + '</span>' : ''}`;
  return `<span data-tip="${esc(t)}">${pct(x.p)}${bar ? `<span class="bar" style="width:${Math.max(1, x.p * 60)}px;background:${l.color}"></span>` : ''}</span>${x.n < 30 ? '<span class="ci">small n</span>' : ''}`;
}
function renderLeaderboard() {
  const rows = [...LPS].sort((a, b) => {
    const c = LB_COLS.find(c => c.k === lbSort.k); const va = c.v(a), vb = c.v(b);
    if (va == null) return 1; if (vb == null) return -1;
    return (va > vb ? 1 : va < vb ? -1 : 0) * lbSort.dir;
  });
  const t = $('#lb');
  t.innerHTML = `<thead><tr>${LB_COLS.map(c => `<th data-k="${c.k}" scope="col">${c.l}${lbSort.k === c.k ? (lbSort.dir < 0 ? ' ↓' : ' ↑') : ''}</th>`).join('')}</tr></thead>
  <tbody>${rows.map(l => `<tr>${LB_COLS.map((c, i) => i === 0 ? `<td><span class="sw" style="background:${l.color}"></span>${esc(l.name)}</td>` : `<td ${c.t ? `data-tip="${esc(c.t(l))}"` : ''}>${c.f(l)}</td>`).join('')}</tr>`).join('')}</tbody>`;
  t.querySelectorAll('th').forEach(th => th.onclick = () => { const k = th.dataset.k; lbSort = { k, dir: lbSort.k === k ? -lbSort.dir : -1 }; renderLeaderboard(); });
  bindTips(t);
  const zero = S.launchpads.filter(l => !l.tracked).map(l => l.name);
  $('#lbnote').textContent = (zero.length ? `${zero.join(', ')}: no new pools found in the sampled days, so not ranked. ` : '') + 'Graduation = CoinGecko launchpad_details.completed with completed_at ≤ 24h after pool creation. Graduation thresholds differ by launchpad and by curve config: on Meteora DBC and Bags most graduations happen within 10 minutes of launch and the graduated pool holds under $100 of liquidity when we snapshot it, so a high graduation rate there is not a quality signal.';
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
  // thresholds other than the primary only ship sampled points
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
  svg += `<text x="${(W + m.l) / 2}" y="${H - 4}" text-anchor="middle" class="axis">token age (log scale)</text>`;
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
    // CI band: upper step line forward, lower step line backward
    let band = '';
    pts.forEach(([t, , , hi], i) => { band += i ? `H${xs(t)}V${ys(hi)}` : `M${xs(t)},${ys(hi)}`; });
    band += `H${xs(end)}V${ys(pts.at(-1)[2])}`;
    for (let i = pts.length - 1; i >= 0; i--) { band += `H${xs(pts[i][0])}`; if (i > 0) band += `V${ys(pts[i - 1][2])}`; }
    const lower = '';
    const isF = l.id === focus;
    if (isF && $('#ciChk').checked) svg += `<path d="${band}${lower}Z" fill="${l.color}" opacity=".16"/>`;
    svg += `<path d="${d}" fill="none" stroke="${l.color}" stroke-width="${isF ? 2.6 : 1.6}" opacity="${isF ? 1 : .75}" stroke-linejoin="round"/>`;
    svg += `<circle cx="${xs(end)}" cy="${ys(st.steps.filter(s => s[0] <= end).at(-1)[1])}" r="${isF ? 4 : 3}" fill="${l.color}" stroke="#1a1a19" stroke-width="2"/>`;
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
    showTip(`<div class="muted">age ${hrs(t)}${t < 1 ? '' : ''} · alive share (95% CI)</div>` + rows.map(r => `<div class="row"><span><span class="sw" style="background:${r.l.color}"></span>${esc(r.l.name)}</span><span>${r.txt}</span></div>`).join(''), ev);
  });
  hit.addEventListener('mouseleave', () => { hideTip(); xh.setAttribute('opacity', 0); });
  // table view
  const pts = [1, 24, 72, 168, 336, 720];
  $('#kmtable').innerHTML = `<table><thead><tr><th>Launchpad</th><th>n</th><th>deaths observed</th>${pts.map(p => `<th>S(${hrs(p)})</th>`).join('')}<th>median life</th></tr></thead><tbody>${LPS.map(l => {
    const km = l.km?.[thr]; if (!km) return '';
    return `<tr><td><span class="sw" style="background:${l.color}"></span>${esc(l.name)}</td><td>${num(km.n)}</td><td>${num(km.events)}</td>${pts.map(p => { const x = km.points[p]; return `<td>${x ? pct(x.s) + `<span class="ci">${pct(x.lo)}–${pct(x.hi)} · at risk ${num(x.at_risk)}</span>` : '<span class="pending">pending</span>'}</td>`; }).join('')}<td>${medFmt(km.median_h)}</td></tr>`;
  }).join('')}</tbody></table>`;
}

// ---------- cohorts + drill-down
function renderCohortControls() {
  const sel = $('#cohortLp');
  sel.innerHTML = `<option value="">All launchpads</option>` + LPS.map(l => `<option value="${l.id}" ${l.id === focus ? 'selected' : ''}>${esc(l.name)}</option>`).join('');
  sel.onchange = renderCohorts; renderCohorts();
}
function renderCohorts() {
  const lp = $('#cohortLp').value;
  const cs = S.cohorts.filter(c => (!lp || c.launchpad === lp) && c.tracked > 0).sort((a, b) => a.day < b.day ? 1 : a.day > b.day ? -1 : a.launchpad.localeCompare(b.launchpad));
  const L = Object.fromEntries(S.launchpads.map(l => [l.id, l]));
  const cell = (c, n) => {
    const a = c.alive[n];
    if (!a || !a.known) return `<td class="pending">pending</td>`;
    const t = `${a.alive} of ${a.known} known${a.complete ? '' : ` (${c.tracked - a.known} not yet known)`}<br>95% CI ${pct(a.lo)}–${pct(a.hi)}`;
    return `<td data-tip="${esc(t)}">${a.complete ? pct(a.p) : `<span class="pending">${a.known}/${c.tracked} known</span>`}</td>`;
  };
  const liq = c => { const x = c.liquidity?.[1]; return x ? `<td data-tip="${esc(`${x.k} of ${x.n} had ≥ $${num(S.definitions.liquidReserveUsd)} liquidity and ≥ $${S.definitions.liquidVol24Usd} 24h volume, measured at age ${hrs(x.age_min_h)}–${hrs(x.age_max_h)}`)}">${pct(x.p)}</td>` : '<td class="pending">–</td>'; };
  $('#cohortTable').innerHTML = `<thead><tr><th>Launch day (UTC)</th><th>Launchpad</th><th>Pools found</th><th>Tracked</th><th>Alive 1d</th><th>Alive 3d</th><th>Alive 7d</th><th>Liquid at day 1</th><th>Graduated</th></tr></thead><tbody>${cs.map(c => `
    <tr data-lp="${c.launchpad}" data-day="${c.day}"><td>${dayFmt(c.day)}</td><td><span class="sw" style="background:${L[c.launchpad].color}"></span>${esc(L[c.launchpad].name)}</td>
    <td data-tip="${esc(c.mode === 'sample' ? `${c.pools_found} pools in ${c.windows} random 1-minute windows (${Math.round(c.frame_seconds / 60)} min of the day) → ≈ ${num(c.launches_est)} launches that day` : `${c.pools_found} pools: every pool of the day enumerated in ${c.windows} time windows`)}">${num(c.pools_found)}${c.mode === 'sample' ? ' <span class="ci">sampled</span>' : ''}</td>
    <td>${num(c.tracked)}</td>${cell(c, 1)}${cell(c, 3)}${cell(c, 7)}${liq(c)}
    <td>${c.graduation && c.graduation.known ? pct(c.graduation.graduated / c.graduation.known) : '–'}</td></tr>`).join('')}</tbody>`;
  const t = $('#cohortTable'); bindTips(t);
  t.querySelectorAll('tbody tr').forEach(tr => tr.onclick = () => { t.querySelectorAll('tr.sel').forEach(x => x.classList.remove('sel')); tr.classList.add('sel'); drill(tr.dataset.lp, tr.dataset.day); });
}
async function drill(lp, day) {
  const el = $('#drill'); el.hidden = false; el.innerHTML = '<p class="note">Loading tokens…</p>';
  const d = await (await fetch(`/api/cohort?lp=${lp}&day=${day}`)).json();
  const L = S.launchpads.find(l => l.id === lp); const c = S.cohorts.find(c => c.launchpad === lp && c.day === day);
  const toks = d.tokens;
  const fetched = toks.filter(t => t.obs_ts);
  // lifetime histogram buckets
  const B = [['never ≥$100/h', t => t.life100_h === 0], ['≤ 1 h', t => t.life100_h > 0 && t.life100_h <= 1], ['1–6 h', t => t.life100_h > 1 && t.life100_h <= 6], ['6–24 h', t => t.life100_h > 6 && t.life100_h <= 24], ['1–3 d', t => t.life100_h > 24 && t.life100_h <= 72], ['> 3 d', t => t.life100_h > 72]];
  const hist = B.map(([lab, f]) => [lab, fetched.filter(f).length]);
  const mx = Math.max(1, ...hist.map(h => h[1]));
  el.innerHTML = `<h3><span class="sw" style="display:inline-block;width:10px;height:10px;border-radius:3px;background:${L.color}"></span> ${esc(L.name)} · launched ${dayFmt(day)} 2026</h3>
  <div class="meta">${num(c.pools_found)} pools found (${c.mode === 'sample' ? 'random 1-minute windows' : 'complete enumeration'}) · ${num(toks.length)} tracked · lifetimes measured for ${num(fetched.length)} (OHLCV fetched ${tsFmt(c.first_obs)} – ${tsFmt(c.last_obs)}) · status still open (censored) for ${num(fetched.filter(t => !t.gap100).length)}</div>
  <div class="panel" style="margin-bottom:12px"><b>How long did they keep trading?</b> (lifetime at ≥ $${S.definitions.activityUsdPerHour}/hour)
  ${hist.map(([lab, n]) => `<div class="hbar"><span>${lab}</span><span class="track"><span class="fill" style="display:block;width:${n / mx * 100}%;background:${L.color}"></span></span><span class="val">${num(n)} · ${pct(fetched.length ? n / fetched.length : null)}</span></div>`).join('')}</div>
  <div class="tablewrap"><table><thead><tr><th>Token</th><th>Created (UTC)</th><th>Life (≥$100/h)</th><th>Vol. first 24h</th><th>Graduated</th><th>Top-pool liquidity (snapshot)</th><th>Top-10 wallets</th><th>Mint / freeze auth.</th><th>Links</th></tr></thead><tbody>
  ${toks.slice(0, 400).map(t => `<tr><td title="${esc(t.address)}">${esc(t.name)} <span class="ci">${esc(t.address.slice(0, 4))}…${esc(t.address.slice(-4))}</span></td><td>${tsFmt(t.created_ts).slice(11, 16)}</td>
    <td>${t.obs_ts ? (t.gap100 ? hrs(t.life100_h) : `≥ ${hrs(t.life100_h)} <span class="ci">still alive</span>`) : '<span class="pending">not measured yet</span>'}</td>
    <td>${usd(t.first24_vol)}</td><td>${t.grad == null ? '–' : t.grad ? 'yes' + (t.grad_ts ? ` <span class="ci">after ${hrs((t.grad_ts - t.created_ts) / 3600)}</span>` : '') : 'no'}</td>
    <td>${usd(t.snap_reserve)}${t.snap_top_dex ? ` <span class="ci">${esc(t.snap_top_dex)}</span>` : ''}</td><td>${t.top10_pct == null ? '–' : t.top10_pct.toFixed(1) + '%'}</td>
    <td>${t.rpc_ts ? (t.mint_auth || t.freeze_auth ? '⚠ enabled' : 'revoked') : '–'}</td>
    <td><a href="https://www.geckoterminal.com/solana/pools/${esc(t.pool)}?utm_source=afterlaunch&utm_medium=referral" target="_blank" rel="noopener">GeckoTerminal ↗</a> · <a href="https://explorer.solana.com/address/${esc(t.address)}" target="_blank" rel="noopener">Explorer ↗</a></td></tr>`).join('')}
  </tbody></table></div>
  <p class="note">Sorted by lifetime. "Graduated" and liquidity come from the latest CoinGecko token snapshot (${tsFmt(Math.max(...toks.map(t => t.snap_ts || 0)))}). On-chain columns are filled for the 1-in-4 RPC subsample; the Explorer link lets you check the mint account yourself.</p>`;
  el.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// ---------- on-chain
function renderOnchain() {
  const o = S.onchain; const L = Object.fromEntries(S.launchpads.map(l => [l.id, l]));
  if (!o || !o.per_launchpad.length) { $('#oc').innerHTML = '<p class="note">On-chain checks are running; results appear here as they come in.</p>'; return; }
  const total = o.per_launchpad.reduce((a, r) => a + r.n, 0);
  const auth = `<div class="panel"><h3>Mint / freeze authority still enabled</h3>
    ${o.per_launchpad.map(r => `<div class="hbar"><span>${esc(L[r.launchpad]?.name || r.launchpad)}</span><span class="track"><span class="fill" style="display:block;width:${(r.mint_on + r.freeze_on) / r.n / 2 * 100}%;background:${L[r.launchpad]?.color}"></span></span><span class="val">mint ${r.mint_on}/${r.n} · freeze ${r.freeze_on}/${r.n}</span></div>`).join('')}
    <p><b>Mint authority enabled on ${num(o.per_launchpad.reduce((a, r) => a + r.mint_on, 0))} and freeze authority on ${num(o.per_launchpad.reduce((a, r) => a + r.freeze_on, 0))} of ${num(total)} mints.</b> Launchpads revoke both at creation, so these classic rug checks do not tell survivors apart here.</p>
    <p class="note">${num(total)} mints read with <code>getMultipleAccounts</code> (jsonParsed). Checked ${tsFmt(o.measured?.t0)} – ${tsFmt(o.measured?.t1)}.</p></div>`;
  const conc = `<div class="panel"><h3>Average top-10 wallet share</h3>
    ${o.per_launchpad.map(r => `<div class="hbar"><span>${esc(L[r.launchpad]?.name || r.launchpad)}</span><span class="track"><span class="fill" style="display:block;width:${Math.min(100, r.avg_top10)}%;background:${L[r.launchpad]?.color}"></span></span><span class="val">${r.avg_top10?.toFixed(1)}% · n=${r.n}</span></div>`).join('')}
    <p class="note">Share of total supply held by the ten largest on-curve wallets, from <code>getProgramAccounts</code> on the token program (all token accounts of the mint). Measured when the token was ${hrs(o.measured?.amin)}–${hrs(o.measured?.amax)} old.</p></div>`;
  const bk = o.top10_buckets.filter(b => b.day1);
  const corr = `<div class="panel"><h3>Concentration vs 24-hour survival</h3>
    ${bk.length ? bk.map(b => `<div class="hbar"><span>top-10 ${b.range[0]}–${Math.min(100, b.range[1])}%</span><span class="track"><span class="fill" style="display:block;width:${b.day1.p * 100}%"></span></span><span class="val" data-tip="${esc(`${b.day1.k} of ${b.day1.n} alive at 24h · 95% CI ${pct(b.day1.lo)}–${pct(b.day1.hi)}`)}">${pct(b.day1.p)} · n=${b.day1.n}</span></div>`).join('') : '<p class="note">Pending: needs tokens whose 24-hour status is final.</p>'}
    <p class="note">Descriptive, not causal: holdings are read after launch (age above), and dead tokens shed holders, so concentration partly reflects the outcome. Pooled across launchpads.</p></div>`;
  $('#oc').innerHTML = auth + conc + corr; bindTips($('#oc'));
}

// ---------- share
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
    const v = mt === 'grad' ? l.graduation?.by_day1 : mt === 'hour1' ? l.hour1 : l.day?.[{ day1: 1, day3: 3, day7: 7 }[mt] || 1];
    const txt = v ? `${pct(v.p)} of ${l.name} tokens ${mt === 'grad' ? 'graduated within 24h' : 'were still trading ' + ({ hour1: '1 hour', day3: '3 days', day7: '7 days' }[mt] || '24 hours') + ' after launch'} (n=${num(v.n)}).` : `What happens after launch on ${l.name}?`;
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
  const days = [...new Set(cs.map(c => c.day))];
  $('#methodBody').innerHTML = `
  <h3>What population is measured</h3>
  <p>New pools that CoinGecko / GeckoTerminal indexes on Solana for each launchpad DEX (<code>/onchain/pools/megafilter?networks=solana&dexes=&lt;launchpad&gt;</code>, filtered by pool age). We checked that megafilter applies no activity filter to young pools (it returns pools with zero trades), but <b>it stops listing pools with no recent activity once they are ~7 days old</b> (measured: pump.fun pools 156–168h old ≈ 1,400–1,800 per hour; 174h+ old ≈ 60–190 per hour). Sampling old cohorts would therefore only see survivors. Afterlaunch only samples a launch day while it is younger than ${D.maxSampleAgeDays} days, and keeps following those tokens afterwards by address. Cohorts: ${days.map(dayFmt).join(', ')} (UTC).</p>
  <h3>Sampling</h3>
  <ul><li><b>pump.fun</b> (~tens of thousands of launches a day): 24 random 1-minute windows per day (one per UTC hour, minute chosen by a fixed hash of launchpad+day+hour so it is reproducible). Every pool created in those minutes is taken (a cluster sample); up to 600 per day are tracked.</li>
  <li><b>All other launchpads</b>: every pool of the day is enumerated in time windows (a window that hits the pagination limit is split and re-queried).</li><li>Each query window is padded by 150 s and results are filtered by exact <code>pool_created_at</code>, because the API evaluates the age filter against a coarse server clock. A repair pass re-enumerated the first windows, which had used too little padding (details in the verification log). Up to 300 tokens per launchpad-day are tracked, picked by the lowest FNV-1a hash of the mint address (a reproducible random subsample).</li>
  <li>The launchpad is the DEX of the token's first pool (bonding curve). Graduated tokens keep being followed on their new pool.</li></ul>
  <h3>Definitions</h3>
  <ul><li><b>Trading hour</b>: an hour in which the token's CoinGecko hourly OHLCV candle (<code>/onchain/networks/solana/tokens/{mint}/ohlcv/hour</code>, the token's most liquid pool) has ≥ $${D.activityUsdPerHour} volume. Sensitivity at $10 and $1,000 is in the survival chart.</li>
  <li><b>Lifetime</b>: time from pool creation to the end of the last trading hour before the first gap of ≥ ${D.dormantHours} hours without one. Hour resolution: candles are clock hours, so "&lt; 1 h" means the only trading hour was the launch hour, and "still trading after 1 hour" means there was a trading hour after the launch hour.</li>
  <li><b>Alive at age N</b>: lifetime &gt; N. A token's status at age N is <i>known</i> once its life ended or it is at least N + ${D.dormantHours}h old at measurement. Leaderboard numbers pool only cohorts in which every tracked token's status is known (no estimation); the curves use Kaplan–Meier with right-censoring at (age at measurement − ${D.dormantHours}h), which is independent of the outcome.</li>
  <li><b>Real liquidity</b> (milestone snapshots): most liquid pool <code>reserve_in_usd</code> ≥ $${num(D.liquidReserveUsd)} and token 24h volume ≥ $${D.liquidVol24Usd}, read from <code>/onchain/networks/solana/tokens/multi</code> while the token is N to N+1 days old (N = ${D.milestones.join(', ')}). Reserves cannot be reconstructed historically, so these are only measured live, going forward.</li>
  <li><b>Graduation</b>: <code>launchpad_details.completed</code> and <code>completed_at</code> from the same endpoint.</li></ul>
  <h3>Sample sizes and freshness</h3>
  <div class="tablewrap"><table><thead><tr><th>Launchpad</th><th>Cohorts</th><th>Pools found</th><th>Tracked</th><th>Lifetimes measured</th><th>First / last launch</th></tr></thead><tbody>
  ${S.launchpads.map(l => { const c = cs.filter(x => x.launchpad === l.id); return `<tr><td>${esc(l.name)}</td><td>${c.length}</td><td>${num(c.reduce((a, x) => a + x.pools_found, 0))}</td><td>${num(l.tracked)}</td><td>${num(l.ohlcv_fetched)}</td><td>${tsFmt(l.first_created)} / ${tsFmt(l.last_created)}</td></tr>`; }).join('')}
  </tbody></table></div>
  <p>Stats computed ${tsFmt(S.generated_ts)}. API calls so far: CoinGecko ${num(S.calls.coingecko)}, Solana RPC ${num(S.calls['solana-rpc'])}. A Cloudflare cron advances the pipeline every 10 minutes: it samples each new UTC day an hour after it ends, takes the milestone snapshots and re-measures lifetimes at ages 4, 10, 17 and 33 days.</p>
  <h3>Caveats</h3>
  <ul><li>Volume includes bot and wash trading; a token "trading" is not the same as a token being healthy. The $1,000/h sensitivity shows how much this matters.</li>
  <li>Token OHLCV comes from the token's most liquid pool at query time; activity on minor secondary pools is not counted.</li>
  <li>pump.fun numbers are from a random sample (cluster sample of minutes); confidence intervals treat tokens as independent and are slightly too narrow for clustered draws.</li>
  <li>Launch counts for pump.fun are estimates (pools in sampled minutes × 1,440); other launchpads are counts of pools CoinGecko indexed.</li>
  <li>A day-N share is shown only when every tracked token of the cohort has either ended its life (a 72h dormant gap was observed) or is at least N + 3 days old at measurement. Otherwise it shows <i>pending</i>; nothing is interpolated. For pump.fun this means day 7 from about 10 Dec, day 14 from 17 Dec and day 30 from 3 Jan.</li>
  <li>The on-chain concentration check is descriptive. It is read after launch, so it partly reflects the outcome.</li></ul>
  <h3>Reproduce any number</h3>
  <p>Every token row in the drill-down links to its pool. <code>/api/cohort?lp=pump-fun&day=2026-12-01</code> lists the tracked tokens with their measured lifetime; re-running the OHLCV call for a mint and applying the definition above returns the same lifetime. Source code and a verification log are in the repository.</p>`;
}

main();
