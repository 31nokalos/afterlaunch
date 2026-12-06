// Screenshot helper: node scripts/shot.mjs <url> <out.png> [width] [fullPage]
import { launch } from './pw.mjs';
const [url, out, width = '1280', full = '1'] = process.argv.slice(2);
const b = await launch();
const p = await b.newPage({ viewport: { width: +width, height: 900 }, deviceScaleFactor: +width < 600 ? 2 : 1 });
const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
await p.goto(url, { waitUntil: 'networkidle' });
await p.waitForTimeout(1200);
await p.screenshot({ path: out, fullPage: full === '1' });
console.log('errors:', errs);
await b.close();
