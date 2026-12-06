// Records the demo video of the live site with Playwright (1920x1080), with HTML caption overlays.
// Usage: node scripts/record-demo.mjs [--site URL]   -> video/raw/*.webm, then convert with ffmpeg (see README)
import fs from 'node:fs';
import path from 'node:path';
import { launch } from './pw.mjs';

const SITE = process.argv.includes('--site') ? process.argv[process.argv.indexOf('--site') + 1] : 'https://afterlaunch.zuhause-server.workers.dev';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const RAW = path.join(ROOT, 'video', 'raw');
fs.rmSync(RAW, { recursive: true, force: true });
fs.mkdirSync(RAW, { recursive: true });

const browser = await launch();
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1, recordVideo: { dir: RAW, size: { width: 1920, height: 1080 } } });
const page = await ctx.newPage();
const wait = ms => page.waitForTimeout(ms);

const OVERLAY_CSS = `
#demo-cap{position:fixed;left:50%;bottom:44px;transform:translateX(-50%);z-index:9999;background:rgba(10,10,10,.88);color:#f0efec;
 font:600 30px/1.3 Inter,system-ui,-apple-system,Helvetica,Arial,sans-serif;padding:16px 28px;border-radius:14px;border:1px solid #3a3a36;max-width:1500px;text-align:center;
 box-shadow:0 10px 40px rgba(0,0,0,.6);transition:opacity .3s}
#demo-cap small{display:block;font-weight:500;font-size:21px;color:#c3c2b7;margin-top:4px}
#demo-title{position:fixed;inset:0;z-index:10000;background:#111110;color:#f0efec;display:flex;flex-direction:column;align-items:center;justify-content:center;
 font-family:Inter,system-ui,-apple-system,Helvetica,Arial,sans-serif;text-align:center;transition:opacity .5s}
#demo-title h1{font-size:92px;margin:0 0 18px;letter-spacing:-2px} #demo-title p{font-size:34px;color:#c3c2b7;margin:6px 0;max-width:1400px}
#demo-title .k{color:#3987e5;font-weight:700;font-size:26px;letter-spacing:2px;text-transform:uppercase;margin-bottom:24px}
#demo-cursor{position:fixed;z-index:9998;width:22px;height:22px;border-radius:50%;background:rgba(57,135,229,.35);border:2px solid #3987e5;pointer-events:none;transform:translate(-50%,-50%);transition:left .35s ease,top .35s ease}
`;
async function ensureOverlay() {
  await page.evaluate(css => {
    if (!document.getElementById('demo-style')) { const s = document.createElement('style'); s.id = 'demo-style'; s.textContent = css; document.head.appendChild(s); }
    if (!document.getElementById('demo-cursor')) { const c = document.createElement('div'); c.id = 'demo-cursor'; c.style.left = '-50px'; document.body.appendChild(c);
      document.addEventListener('mousemove', e => { c.style.left = e.clientX + 'px'; c.style.top = e.clientY + 'px'; }); }
  }, OVERLAY_CSS);
}
async function cap(text, sub = '') {
  await ensureOverlay();
  await page.evaluate(([t, s]) => {
    let c = document.getElementById('demo-cap');
    if (!c) { c = document.createElement('div'); c.id = 'demo-cap'; document.body.appendChild(c); }
    c.style.opacity = t ? 1 : 0; c.innerHTML = t + (s ? `<small>${s}</small>` : '');
  }, [text, sub]);
}
async function title(lines, ms) {
  await ensureOverlay();
  await page.evaluate(lines => {
    const d = document.createElement('div'); d.id = 'demo-title';
    d.innerHTML = lines; document.body.appendChild(d);
  }, lines);
  await wait(ms);
  await page.evaluate(() => { const d = document.getElementById('demo-title'); d.style.opacity = 0; setTimeout(() => d.remove(), 600); });
  await wait(600);
}
async function scrollTo(sel, offset = -80) {
  await page.evaluate(([s, o]) => { const el = document.querySelector(s); window.scrollTo({ top: el.getBoundingClientRect().top + scrollY + o, behavior: 'smooth' }); }, [sel, offset]);
  await wait(1100);
}
async function hover(sel, idx = 0) {
  const el = page.locator(sel).nth(idx); const b = await el.boundingBox();
  if (b) { await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 }); }
}

await page.goto(SITE + '/', { waitUntil: 'networkidle' });
await wait(800);
await title(`<div class="k">Afterlaunch</div><h1>What happens after launch?</h1><p>Thousands of Solana tokens launch every hour.</p><p>How many are still trading a day later — and does the launchpad matter?</p>`, 4200);

await cap('Random cohorts of new tokens, followed from the minute they launch', 'pump.fun, Meteora DBC, Raydium LaunchLab, Stonk.fun, Bags, LetsBonk, Moonit, Moonshot · data: CoinGecko API');
await page.mouse.move(400, 500, { steps: 5 });
await wait(5200);
await hover('#headline .stat', 0); await wait(1500);
await hover('#headline .stat', 1); await wait(2000);

await scrollTo('#leaderboard');
await cap('Launchpad leaderboard: share still trading after 1 hour, 24 hours, 3 days', 'every cell has k of n and a 95% confidence interval — hover to see it');
await hover('#lb tbody tr:nth-child(1) td:nth-child(5) span'); await wait(2600);
await hover('#lb tbody tr:nth-child(2) td:nth-child(5) span'); await wait(2400);
await hover('#lb tbody tr:nth-child(4) td:nth-child(9)'); await wait(1200);
await cap('“Graduation” is not a quality signal everywhere', 'on Meteora DBC and Bags most tokens graduate within 10 minutes and keep < $100 of liquidity');
await hover('#lb th[data-k="grad"]'); await wait(900);
await hover('#lb tbody tr:nth-child(3) td:nth-child(9)'); await wait(4200);

await scrollTo('#curves', -70);
await cap('Kaplan–Meier survival curves per launchpad', 'young cohorts are right-censored, so curves stop where the data stops — nothing is extrapolated');
const km = await page.locator('#km svg').boundingBox();
for (const f of [0.12, 0.3, 0.45, 0.6, 0.7]) { await page.mouse.move(km.x + km.width * f, km.y + km.height * 0.5, { steps: 14 }); await wait(900); }
await wait(1200);
await cap('Is it just bots? Raise the bar to $1,000 of volume per hour', 'a sensitivity switch shows how much the definition matters');
await page.selectOption('#thrSel', '1000'); await wait(1200);
await page.mouse.move(km.x + km.width * 0.42, km.y + km.height * 0.5, { steps: 10 }); await wait(3200);
await page.selectOption('#thrSel', '100'); await wait(600);

await scrollTo('#cohorts', -70);
await cap('Drill into one launch day', 'every tracked token, its measured lifetime, first-day volume, graduation and liquidity — each links to its pool');
await page.selectOption('#cohortLp', 'pump-fun'); await wait(900);
await hover('#cohortTable tbody tr', 4); await wait(800);
await page.locator('#cohortTable tbody tr').nth(4).click();
await wait(2600);
await page.mouse.wheel(0, 420); await wait(2400);
await cap('On-chain check, live from your browser via Solana RPC', 'mint & freeze authority, holders, top-10 wallet share (PDAs like bonding curves excluded)');
const btns = page.locator('button.chk');
await hover('button.chk', 0); await wait(600);
await btns.nth(0).click(); await wait(4500);
const done = page.locator('#drill td span[data-tip]').first();
if (await done.count()) { await done.hover(); await wait(3000); }

await scrollTo('#onchain', -70);
await cap('Batch on-chain check on a 1-in-4 subsample', 'getMultipleAccounts + getProgramAccounts on SPL Token / Token-2022, ed25519 on-curve test for real wallets');
await wait(5500);

await scrollTo('#card', -70);
await cap('One-click share cards — live PNGs with n and the definition printed on them');
await page.selectOption('#cardMetric', 'day1'); await wait(2500);
await page.selectOption('#cardLp', 'meteora-dbc'); await wait(2500);
await page.selectOption('#cardLp', 'pump-fun'); await page.selectOption('#cardMetric', 'hour1'); await wait(2600);
await cap('…and an embeddable live chart for writers', 'paste the iframe; attribution travels with it');
await hover('#embedCode'); await wait(2600);

await page.goto(SITE + '/embed?lp=pump-fun', { waitUntil: 'networkidle' });
await cap('The embed (/embed?lp=pump-fun): live curve + headline + attribution');
await wait(4200);
await page.goto(SITE + '/#method', { waitUntil: 'networkidle' });
await wait(800);
await scrollTo('#method', -70);
await cap('Method, sample sizes, timestamps and caveats on the page', 'megafilter drops inactive pools after ~7 days, so only young cohorts are sampled — no survivorship bias');
await wait(4200);
await page.mouse.wheel(0, 700); await wait(3800);
await page.mouse.wheel(0, 700); await wait(3000);
await cap('');
await title(`<div class="k">Afterlaunch</div><h1>afterlaunch.zuhause-server.workers.dev</h1><p>Survival of Solana launches, by launchpad — every number with n, CI and method.</p><p style="font-size:26px;margin-top:30px">On-chain data provided by GeckoTerminal · Powered by CoinGecko API · Solana mainnet RPC</p>`, 4500);
await ctx.close();
await browser.close();
const files = fs.readdirSync(RAW).filter(f => f.endsWith('.webm')).map(f => ({ f, s: fs.statSync(path.join(RAW, f)).size })).sort((a, b) => b.s - a.s);
console.log('recorded', files.map(x => x.f + ' ' + x.s).join(', '));
