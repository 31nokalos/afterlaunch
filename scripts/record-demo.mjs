// Records the demo video (1920x1080) with Playwright, caption overlays and a voice-over from the macOS `say` command,
// mixed with ffmpeg. Narration numbers are read from the site's /api/stats at recording time.
// Usage: FFMPEG=/path/to/ffmpeg node scripts/record-demo.mjs [--site URL] [--voice Daniel] [--out video/afterlaunch-demo-v2.mp4]
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { launch } from './pw.mjs';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const SITE = arg('--site', 'https://afterlaunch.zuhause-server.workers.dev');
const VOICE = arg('--voice', 'Daniel');
const RATE = +arg('--rate', 182);
const FFMPEG = process.env.FFMPEG || 'ffmpeg';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = path.resolve(ROOT, arg('--out', 'video/afterlaunch-demo-v2.mp4'));
const RAW = path.join(ROOT, 'video', 'raw2');
fs.rmSync(RAW, { recursive: true, force: true });
fs.mkdirSync(RAW, { recursive: true });

// ---------- narration from live numbers
const S = await (await fetch(SITE + '/api/stats')).json();
const L = Object.fromEntries(S.launchpads.map(l => [l.id, l]));
const pc = (p, d) => p == null ? 'n/a' : (p < 0.1 || d ? (p * 100).toFixed(1) : Math.round(p * 100)) + '%';
const say = (p, d) => p == null ? 'n/a' : (p < 0.1 || d ? (p * 100).toFixed(1) : Math.round(p * 100)) + ' percent';
const n = x => Number(x).toLocaleString('en-US');
const dm = d => new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });
const ds = d => new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const pf = L['pump-fun'], md = L['meteora-dbc'];
const ranked = S.launchpads.filter(l => l.rank?.ok).sort((a, b) => b.rank.key - a.rank.key);
const best = ranked[0];
const prov = best ? null : S.launchpads.filter(l => l.day?.[1]?.n >= 100).sort((a, b) => b.day[1].lo - a.day[1].lo)[0];
const pfIn = S.onchain.per_launchpad.find(r => r.launchpad === 'pump-fun');
const h1 = pf.hour1, d1 = pf.day[1];
const scenes = [
  { id: 'intro', text: `Thousands of tokens launch on Solana every hour. If you trade them, research them or write about them, the first question is the base rate: how many are still trading a day later, and does the launchpad matter? Afterlaunch answers that with CoinGecko's on-chain data.` },
  { id: 'headline', cap: `${pc(1 - h1.p, 1)} of sampled pump.fun launches never traded again after their first hour`, sub: `n = ${n(h1.n)} · launch days ${ds(h1.cohorts[0])}–${ds(h1.cohorts.at(-1))} · only ${pc(d1.p)} still trading after 24 h (${d1.k} of ${n(d1.n)})`,
    text: `Here is the base rate. ${say(1 - h1.p, 1)} of sampled pump.fun launches never had another hour with a hundred dollars of volume after their first hour. Only ${say(d1.p)}, ${d1.k} of ${n(d1.n)}, were still trading 24 hours after launch.` },
  { id: 'leaderboard', cap: 'Ranked by the lower end of the 95% interval, only with n ≥ 100 over ≥ 3 full launch days', sub: 'every cell: k of n, launch days, per-day breakdown and a cluster-adjusted interval',
    text: `The leaderboard compares launchpads. It ranks them by the lower end of the confidence interval, and only once a launchpad has at least a hundred tokens over three fully measured launch days, so a small, lucky sample cannot top the table. ${best ? `Right now ${best.name} ranks first at 24 hours, with ${say(best.day[1].p)}.` : ''}${best?.day[1].unstable ? ` But its per-day numbers disagree, so the site flags it as fragile instead of headlining it.` : ''}${prov ? ` Nobody qualifies yet. ${prov.name} has the highest 24-hour share so far, ${say(prov.day[1].p)}, but over only ${prov.day[1].cohorts.length} launch days, ${prov.day[1].by_day.map(b => say(b.k / b.n)).join(' and ')}, so it is shown as provisional, with its per-day numbers.` : ''}` },
  { id: 'grad', cap: `Graduation is not survival: ${pc(md.graduation.by_day1.p)} of Meteora DBC launches “graduate” within 24 h`, sub: `${n(md.graduation.within10m)} of ${n(md.graduation.graduated)} within 10 minutes · only ${pc(md.day[1]?.p)} still trading after 24 h`,
    text: `Graduation is not survival. On Meteora DBC, ${say(md.graduation.by_day1.p)} of launches graduate within a day, most of them within ten minutes, yet only ${say(md.day[1]?.p)} are still trading 24 hours later.` },
  { id: 'megafilter', cap: 'Discovery: megafilter lists every new pool until ~7 days old, then drops inactive ones', sub: 'sampling older days would only see survivors, so each launch day is sampled while it is young',
    text: `One discovery along the way. CoinGecko's megafilter lists every new pool, even ones with zero trades, until they are about seven days old. Then inactive pools silently disappear. Sampling older days would only see the survivors, so Afterlaunch samples each launch day while it is young, and follows its tokens by address.` },
  { id: 'method', cap: 'Measured from each token’s own launch, on its bonding curve and its graduation pool', sub: '5-minute candles for the first 25 hours · Kaplan–Meier with censoring · cluster-adjusted intervals',
    text: `Each token is measured from its own launch time, with five-minute candles for the first day, and on both its bonding curve and its graduation pool, so trading after migration counts. The curves are Kaplan-Meier with censoring, and nothing is extrapolated.` },
  { id: 'drill', cap: 'Drill into any launch day: every token, its lifetime, and links to check it', sub: 'GeckoTerminal pool and Solana Explorer mint for each token',
    text: `You can drill into any launch day: every token with its lifetime, the pools it was measured on, and links to check it yourself on GeckoTerminal and Solana Explorer.` },
  { id: 'onchain', cap: `On Solana mainnet: for ${pc(pfIn?.in_programs?.p)} of sampled pump.fun mints, the supply was back in the bonding curve`, sub: 'read with getProgramAccounts days after launch · nobody holds these tokens any more',
    text: `Reading Solana mainnet directly shows how complete the death is: for ${say(pfIn?.in_programs?.p)} of sampled pump.fun tokens, practically the entire supply was back in the bonding curve. Nobody holds them any more.` },
  { id: 'share', cap: 'Share a number as a card, with n, dates and the definition printed on it', sub: 'or embed the live chart in an article · attribution travels with it',
    text: `Every number can be shared as a card with its sample size, dates and definition printed on it, or embedded as a live chart in an article.` },
  { id: 'outro', text: `Afterlaunch: base rates for Solana launches, with every number's n, interval and method. Powered by the CoinGecko API.` },
];

// ---------- text to speech
const dur = f => { const m = execFileSync('afinfo', [f]).toString().match(/estimated duration: ([\d.]+)/); return m ? +m[1] : 0; };
for (const s of scenes) {
  s.audio = path.join(RAW, s.id + '.aiff');
  execFileSync('say', ['-v', VOICE, '-r', String(RATE), '-o', s.audio, s.text]);
  s.dur = dur(s.audio);
}
console.log('narration', scenes.map(s => `${s.id} ${s.dur.toFixed(1)}s`).join(', '), 'total', scenes.reduce((a, s) => a + s.dur, 0).toFixed(1));

// ---------- browser
const browser = await launch();
const ctx = await browser.newContext({ viewport: { width: 1536, height: 864 }, deviceScaleFactor: 1.25, recordVideo: { dir: RAW, size: { width: 1920, height: 1080 } } });
const page = await ctx.newPage();
const T0 = Date.now();
const wait = ms => page.waitForTimeout(ms);
const CSS = `
#demo-cap{position:fixed;left:50%;bottom:34px;transform:translateX(-50%);z-index:9999;background:rgba(10,10,10,.9);color:#f0efec;
 font:600 30px/1.3 Inter,system-ui,-apple-system,Helvetica,Arial,sans-serif;padding:14px 28px;border-radius:16px;border:1px solid #3a3a36;max-width:1600px;text-align:center;box-shadow:0 10px 40px rgba(0,0,0,.6)}
#demo-cap small{display:block;font-weight:500;font-size:21px;color:#c3c2b7;margin-top:4px}
#demo-title{position:fixed;inset:0;z-index:10000;background:#111110;color:#f0efec;display:flex;flex-direction:column;align-items:center;justify-content:center;font-family:Inter,system-ui,-apple-system,Helvetica,Arial,sans-serif;text-align:center;transition:opacity .5s}
#demo-title h1{font-size:84px;margin:0 0 18px;letter-spacing:-2px} #demo-title p{font-size:32px;color:#c3c2b7;margin:6px 0;max-width:1400px}
#demo-title .k{color:#3987e5;font-weight:700;font-size:24px;letter-spacing:3px;text-transform:uppercase;margin-bottom:20px}
#demo-cursor{position:fixed;z-index:9998;width:20px;height:20px;border-radius:50%;background:rgba(57,135,229,.35);border:2px solid #3987e5;pointer-events:none;transform:translate(-50%,-50%);transition:left .35s ease,top .35s ease}
`;
async function ensure() {
  await page.evaluate(css => {
    if (!document.getElementById('demo-style')) { const s = document.createElement('style'); s.id = 'demo-style'; s.textContent = css; document.head.appendChild(s); }
    if (!document.getElementById('demo-cursor')) { const c = document.createElement('div'); c.id = 'demo-cursor'; c.style.left = '-50px'; document.body.appendChild(c); document.addEventListener('mousemove', e => { c.style.left = e.clientX + "px"; c.style.top = e.clientY + "px"; }); }
  }, CSS);
}
async function cap(t, s = '') { await ensure(); await page.evaluate(([t, s]) => { let c = document.getElementById('demo-cap'); if (!c) { c = document.createElement('div'); c.id = 'demo-cap'; document.body.appendChild(c); } c.style.display = t ? 'block' : 'none'; c.innerHTML = t + (s ? `<small>${s}</small>` : ''); }, [t, s]); }
async function titleCard(html) { await ensure(); await page.evaluate(h => { const d = document.createElement('div'); d.id = 'demo-title'; d.innerHTML = h; document.body.appendChild(d); }, html); }
async function untitle() { await page.evaluate(() => { const d = document.getElementById('demo-title'); if (d) { d.style.opacity = 0; setTimeout(() => d.remove(), 600); } }); }
async function scrollTo(sel, off = -90) { await page.evaluate(([s, o]) => { const el = document.querySelector(s); window.scrollTo({ top: el.getBoundingClientRect().top * 1 + scrollY + o, behavior: 'smooth' }); }, [sel, off]); await wait(1500); }
async function hover(sel, i = 0) { const b = await page.locator(sel).nth(i).boundingBox(); if (b) await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 }); }
// run a scene: start its narration clock, perform actions, then hold until the narration is over (+ pause)
async function scene(id, actions) {
  const s = scenes.find(x => x.id === id);
  s.start = (Date.now() - T0) / 1000;
  if (s.cap) await cap(s.cap, s.sub);
  const t = Date.now();
  await actions();
  const left = s.dur * 1000 + 500 - (Date.now() - t);
  if (left > 0) await wait(left);
}

await page.goto(SITE + '/', { waitUntil: 'networkidle' });
await ensure();
await titleCard(`<div class="k">Afterlaunch</div><h1>What happens after launch?</h1><p>Thousands of Solana tokens launch every hour.</p><p>For traders, researchers and journalists deciding whether a launchpad is worth their attention.</p>`);
await wait(600);
await scene('intro', async () => { await wait(scenes[0].dur * 1000 - 1200); await untitle(); });
await scene('headline', async () => { await page.mouse.move(500, 700, { steps: 5 }); await hover('#headline .stat', 0); await wait(2500); await hover('#headline .stat', 1); });
await scene('leaderboard', async () => { await scrollTo('#leaderboard'); await hover('#lb tbody tr:not(.divider) td:nth-child(3) span', 0); await wait(3500); await hover('#lb tbody tr:not(.divider) td:nth-child(3) span', 1); });
await scene('grad', async () => { await hover('#lb th[data-k="grad"]'); await wait(800); const i = await page.locator('#lb tbody tr').evaluateAll(rs => rs.findIndex(r => r.textContent.includes('Meteora DBC'))); await hover(`#lb tbody tr:nth-child(${i + 1}) td:nth-child(7)`); });
await scene('megafilter', async () => { await scrollTo('#method', -70); await wait(1500); await page.mouse.wheel(0, 180); });
await scene('method', async () => { await scrollTo('#curves', -70); const km = await page.locator('#km svg').boundingBox(); for (const f of [0.1, 0.25, 0.4, 0.55]) { await page.mouse.move(km.x + km.width * f, km.y + km.height * 0.5, { steps: 14 }); await wait(1300); } });
await scene('drill', async () => { await scrollTo('#cohorts', -70); await wait(800); await scrollTo('#drill', -60); await hover('#drill tbody tr', 1); });
await scene('onchain', async () => { await scrollTo('#onchain', -70); await hover('#oc .panel .hbar .val', 0); });
await scene('share', async () => { await scrollTo('#card', -70); await page.selectOption('#cardMetric', 'day1'); await wait(2600); await page.selectOption('#cardLp', 'meteora-dbc'); await page.selectOption('#cardMetric', 'grad'); await wait(2600); await hover('#embedCode'); });
await cap('');
await titleCard(`<div class="k">Afterlaunch</div><h1>afterlaunch.zuhause-server.workers.dev</h1><p>Base rates for Solana launches: every number with n, interval and method.</p><p style="font-size:24px;margin-top:26px">On-chain data provided by GeckoTerminal · Powered by CoinGecko API · Solana mainnet RPC</p>`);
await scene('outro', async () => {});
await wait(800);
const totalS = (Date.now() - T0) / 1000;
await ctx.close();
await browser.close();

// ---------- mix
const webm = fs.readdirSync(RAW).filter(f => f.endsWith('.webm')).map(f => path.join(RAW, f)).sort((a, b) => fs.statSync(b).size - fs.statSync(a).size)[0];
const inputs = ['-i', webm]; const filters = [];
scenes.forEach((s, i) => { inputs.push('-i', s.audio); filters.push(`[${i + 1}:a]adelay=${Math.round(s.start * 1000)}|${Math.round(s.start * 1000)},aresample=48000[a${i}]`); });
filters.push(`${scenes.map((_, i) => `[a${i}]`).join('')}amix=inputs=${scenes.length}:normalize=0,volume=1.6[aout]`);
fs.mkdirSync(path.dirname(OUT), { recursive: true });
execFileSync(FFMPEG, ['-y', ...inputs, '-filter_complex', filters.join(';'), '-map', '0:v', '-map', '[aout]', '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p', '-r', '30', '-c:a', 'aac', '-b:a', '160k', '-t', totalS.toFixed(2), '-movflags', '+faststart', OUT], { stdio: 'inherit' });
console.log('wrote', OUT, totalS.toFixed(1) + 's');
fs.writeFileSync(path.join(RAW, 'narration.txt'), scenes.map(s => `[${s.start?.toFixed(1)}s] ${s.text}`).join('\n\n'));
