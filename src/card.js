// Share cards as real PNGs, rendered inside the Worker without native deps:
// an indexed-colour canvas, a pre-rasterised bitmap font and a tiny PNG encoder (zlib via CompressionStream).
import FONT from './font-data.js';
import { LP } from './core/config.js';

const W = 1200, H = 630;
const BG = [17, 17, 16], INK = [240, 239, 236], INK2 = [176, 175, 168], MUTED = [120, 119, 112], GRID = [48, 48, 45];

const fmtPct = p => p == null ? 'n/a' : p === 0 ? '0%' : p < 0.001 ? '<0.1%' : p < 0.1 ? (p * 100).toFixed(1) + '%' : Math.round(p * 100) + '%';
const fmtN = n => n.toLocaleString('en-US');
const fmtDay = d => new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const hexRgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));

const METRICS = {
  hour1: { label: 'were still trading 1 hour after launch', get: lp => lp.hour1 },
  day1: { label: 'were still trading 24 hours after launch', get: lp => lp.day?.[1] },
  day3: { label: 'were still trading 3 days after launch', get: lp => lp.day?.[3] },
  day7: { label: 'were still trading 7 days after launch', get: lp => lp.day?.[7] },
  grad: { label: 'graduated from the bonding curve within 24h', get: lp => lp.graduation?.by_day1 },
};

export function cardModel(stats, lpId, metric) {
  const lp = stats.launchpads.find(l => l.id === lpId);
  if (!lp || !LP[lpId]) return null;
  let key = METRICS[metric] ? metric : null;
  if (!key) key = ['day7', 'day3', 'day1', 'hour1', 'grad'].find(k => METRICS[k].get(lp)?.n >= 100) || ['day1', 'hour1', 'grad'].find(k => METRICS[k].get(lp)?.n > 0) || 'day1';
  const v = METRICS[key].get(lp);
  if (!v || !v.n) return null;
  const days = v.cohorts || (lp.graduation ? [lp.graduation.first_day, lp.graduation.last_day] : []);
  const range = days.length ? (days.length > 1 ? `${fmtDay(days[0])}–${fmtDay(days.at(-1))}` : fmtDay(days[0])) + ' 2026' : '';
  const bars = [['1h', lp.hour1], ['24h', lp.day?.[1]], ['3d', lp.day?.[3]], ['7d', lp.day?.[7]]];
  const fragile = v.unstable ? ' · varies by day: ' + v.by_day.map(b => `${fmtDay(b.day)} ${b.k}/${b.n}`).join(', ') : '';
  return {
    lp: lp.name, color: lp.color, big: fmtPct(v.p),
    line1: `of ${lp.mode === 'sample' ? 'sampled ' : ''}${lp.name} tokens launched ${range}`,
    line2: METRICS[key].label + '.',
    def: key === 'grad'
      ? (lp.graduation?.graduated ? `CoinGecko launchpad_details.completed. Of all graduates: ${Math.round(100 * lp.graduation.within10m / lp.graduation.graduated)}% within 10 min, ${Math.round(100 * lp.graduation.low_liquidity_now / lp.graduation.graduated)}% now under $100 liquidity.` : 'CoinGecko launchpad_details.completed.')
      : `"Trading" = at least $${stats.definitions.activityUsdPerHour} of volume in an hour counted from launch (launch + graduation pool); life ends at a ${stats.definitions.dormantHours}h gap.`,
    foot: `n = ${fmtN(v.n)} launches · 95% CI ${fmtPct(v.lo)}–${fmtPct(v.hi)}${v.deff > 1.05 ? ' (cluster-adjusted)' : ''}${fragile}`,
    bars: bars.map(([l, b]) => ({ l, p: b?.p ?? null, n: b?.n ?? 0 })),
    metric: key,
  };
}

// ---------- raster
const GCACHE = new Map();
function glyphPoints(size, ch, g, h) {
  const k = size + ch; let pts = GCACHE.get(k);
  if (pts) return pts;
  const [gw, b64] = g, bin = atob(b64), out = [];
  for (let i = 0; i < gw * h; i++) { const a = (bin.charCodeAt(i >> 2) >> (6 - 2 * (i & 3))) & 3; if (a) out.push(i % gw, (i / gw) | 0, a); }
  pts = Int16Array.from(out); GCACHE.set(k, pts); return pts;
}
class Canvas {
  constructor(w, h, bg) { this.w = w; this.h = h; this.px = new Uint8Array(w * h); this.pal = []; this.idx = new Map(); this.bg = bg; this.color(bg); }
  color(rgb) { const k = rgb.join(','); let i = this.idx.get(k); if (i === undefined) { if (this.pal.length >= 256) return 0; i = this.pal.length; this.pal.push(rgb); this.idx.set(k, i); } return i; }
  rect(x, y, w, h, rgb) {
    const c = this.color(rgb);
    x = Math.max(0, Math.round(x)); y = Math.max(0, Math.round(y)); w = Math.round(w); h = Math.round(h);
    for (let r = y; r < Math.min(this.h, y + h); r++) this.px.fill(c, r * this.w + x, r * this.w + Math.min(this.w, x + w));
  }
  text(str, x, y, size, rgb, bg = this.bg) {
    const f = FONT[size];
    const shades = [null, 1, 2, 3].map(a => a && this.color(rgb.map((v, i) => Math.round(bg[i] + (v - bg[i]) * a / 3))));
    let cx = Math.round(x);
    for (const ch of str) {
      const g = f.glyphs[ch] || f.glyphs['?'] || f.glyphs[' '];
      if (!g) { cx += 10; continue; }
      const gw = g[0], pts = glyphPoints(size, ch, g, f.h);
      for (let j = 0; j < pts.length; j += 3) {
        const px = cx + pts[j], py = y + pts[j + 1];
        if (px >= 0 && px < this.w && py >= 0 && py < this.h) this.px[py * this.w + px] = shades[pts[j + 2]];
      }
      cx += gw;
    }
    return cx;
  }
  measure(str, size) { const f = FONT[size]; let w = 0; for (const ch of str) w += (f.glyphs[ch] || f.glyphs['?'] || [10])[0]; return w; }
}

let CRC;
function crc32(buf) {
  if (!CRC) { CRC = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; CRC[n] = c >>> 0; } }
  let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const out = new Uint8Array(12 + data.length), dv = new DataView(out.buffer);
  dv.setUint32(0, data.length); for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8); dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length))); return out;
}
async function zlib(data) {
  const cs = new CompressionStream('deflate');
  const stream = new Blob([data]).stream().pipeThrough(cs);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
export async function encodePng(cv) {
  const raw = new Uint8Array((cv.w + 1) * cv.h);
  for (let y = 0; y < cv.h; y++) { raw[y * (cv.w + 1)] = 0; raw.set(cv.px.subarray(y * cv.w, (y + 1) * cv.w), y * (cv.w + 1) + 1); }
  const ihdr = new Uint8Array(13), dv = new DataView(ihdr.buffer);
  dv.setUint32(0, cv.w); dv.setUint32(4, cv.h); ihdr[8] = 8; ihdr[9] = 3; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const plte = new Uint8Array(cv.pal.length * 3); cv.pal.forEach((c, i) => plte.set(c, i * 3));
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('PLTE', plte), chunk('IDAT', await zlib(raw)), chunk('IEND', new Uint8Array(0))];
  const total = parts.reduce((a, p) => a + p.length, 0), out = new Uint8Array(total);
  let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

export async function renderCardPng(m) {
  const cv = new Canvas(W, H, BG);
  const accent = hexRgb(m.color || '#3987e5');
  cv.rect(0, 0, W, 8, accent);
  cv.text('AFTERLAUNCH', 64, 44, 's', INK2);
  cv.text('What happens after launch?', 64 + cv.measure('AFTERLAUNCH', 's') + 18, 44, 's', MUTED);
  cv.text(m.big, 56, 86, 'big', INK);
  const lx = 64;
  cv.text(m.line1, lx, 290, 'h', INK);
  cv.text(m.line2, lx, 340, 'h', INK);
  // wrap the definition and the n / CI line to the card width
  const wrap = (txt, maxW) => {
    const out = []; let cur = '';
    for (const w of txt.split(' ')) { const t = cur ? cur + ' ' + w : w; if (cv.measure(t, 's') > maxW && cur) { out.push(cur); cur = w; } else cur = t; }
    if (cur) out.push(cur);
    return out;
  };
  const lines = [...wrap(m.def, W - 2 * lx).map(t => [t, INK2]), ...wrap(m.foot, W - 2 * lx).map(t => [t, INK])].slice(0, 4);
  lines.forEach(([t, c], i) => cv.text(t, lx, 392 + i * 31, 's', c));
  // mini bars: share still trading at 1h / 24h / 3d / 7d
  const bx = 760, by = 50, bw = 72, gap = 26, bh = 140;
  cv.text('still trading after', bx, by - 4, 's', MUTED);
  cv.rect(bx, by + 30 + bh, 4 * bw + 3 * gap, 2, GRID);
  m.bars.forEach((b, i) => {
    const x = bx + i * (bw + gap);
    if (b.p != null) {
      const h = Math.max(2, Math.round(bh * b.p));
      cv.rect(x, by + 30 + bh - h, bw, h, accent);
      const t = fmtPct(b.p); cv.text(t, x + (bw - cv.measure(t, 's')) / 2, by + 30 + bh - h - 30, 's', INK);
    } else {
      const t = 'pending'; cv.text(t, x + (bw - cv.measure(t, 's')) / 2, by + 30 + bh - 30, 's', MUTED);
    }
    cv.text(b.l, x + (bw - cv.measure(b.l, 's')) / 2, by + 40 + bh, 's', INK2);
  });
  cv.rect(0, H - 100, W, 1, GRID);
  cv.text('On-chain data provided by GeckoTerminal · Powered by CoinGecko API', 64, H - 76, 's', INK2);
  cv.text('afterlaunch.zuhause-server.workers.dev · method, n and caveats on the site', 64, H - 44, 's', MUTED);
  return encodePng(cv);
}
