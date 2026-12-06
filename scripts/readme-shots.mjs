// Screenshots for the README: node scripts/readme-shots.mjs [site]
import fs from 'node:fs';
import { launch } from './pw.mjs';
const SITE = process.argv[2] || 'https://afterlaunch.zuhause-server.workers.dev';
const OUT = new URL('../docs/screenshots/', import.meta.url).pathname;
fs.mkdirSync(OUT, { recursive: true });
const b = await launch();
const p = await b.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1.5 });
await p.goto(SITE + '/', { waitUntil: 'networkidle' }); await p.waitForTimeout(1200);
const clip = async (sel, file, pad = 16) => {
  const el = await p.locator(sel).boundingBox();
  el.y += await p.evaluate(() => scrollY);
  await p.screenshot({ path: OUT + file, clip: { x: 0, y: Math.max(0, el.y - pad), width: 1440, height: el.height + 2 * pad }, fullPage: true });
};
await p.screenshot({ path: OUT + 'home.png' });
await clip('#curves', 'curves.png');
await p.locator('#cohortTable tbody tr').nth(4).click(); await p.waitForTimeout(2000);
await clip('#drill', 'drill.png');
await clip('#card', 'share.png');
const m = await b.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
await m.goto(SITE + '/', { waitUntil: 'networkidle' }); await m.waitForTimeout(1000);
await m.screenshot({ path: OUT + 'mobile.png' });
await b.close();
console.log(fs.readdirSync(OUT));
