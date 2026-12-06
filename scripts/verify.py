#!/usr/bin/env python3
"""Independent spot check of published numbers against raw API responses (v2 method).

Standard library only, on purpose: it re-implements the definitions (launch-relative hours, launch pool +
graduation pool, 72h dormancy, cluster-adjusted interval, log-log Kaplan-Meier band) without reusing the
site's JavaScript. Published numbers come from the stats JSON (--stats, default public/data/stats.json, the
snapshot the site serves) and per-token rows from the local database (--db, default .cache/al2.sqlite).
Writes docs/VERIFICATION.md. The CoinGecko key is read from the CG_KEY environment variable only.

usage: CG_KEY=... python3 -I scripts/verify.py [--seed N]
"""
import json, math, os, random, sqlite3, sys, time, urllib.request, datetime as dt

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
arg = lambda k, d: sys.argv[sys.argv.index(k) + 1] if k in sys.argv else d
SEED = int(arg('--seed', 20261206))
STATS = arg('--stats', os.path.join(ROOT, 'public', 'data', 'stats.json'))
DB = arg('--db', os.path.join(ROOT, '.cache', 'al2.sqlite'))
KEY = os.environ.get('CG_KEY')
if not KEY:
    sys.exit('Set CG_KEY')
CG = 'https://pro-api.coingecko.com/api/v3'
UA = {'user-agent': 'afterlaunch-verify/2.0'}
calls = 0

def get(url, headers=None, data=None):
    req = urllib.request.Request(url, data=data, headers={**UA, **(headers or {})})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read())

def cg(path):
    global calls
    calls += 1
    time.sleep(0.4)
    return get(CG + path, {'x-cg-pro-api-key': KEY, 'accept': 'application/json'})

def rpc(method, params):
    return get('https://api.mainnet-beta.solana.com', {'content-type': 'application/json'}, json.dumps({'jsonrpc': '2.0', 'id': 1, 'method': method, 'params': params}).encode())['result']

def iso(ts):
    return dt.datetime.fromtimestamp(ts, dt.timezone.utc).strftime('%Y-%m-%d %H:%M UTC')

# ---------- independent re-implementation of the lifetime definition
def ohlcv(pool, mint, tf, q):
    d = cg(f"/onchain/networks/solana/pools/{pool}/ohlcv/{tf}?{q}&currency=usd&token={mint}")
    return (d.get('data') or {}).get('attributes', {}).get('ohlcv_list') or []

def hour_volumes(tok, obs):
    """Launch-hour volumes from raw pool candles; returns (volumes, pools used, pools with 5-minute data)."""
    created = tok['created_ts']
    pools = [tok['pool']] + ([tok['grad_pool']] if tok['grad'] == 1 and tok['grad_pool'] and tok['grad_pool'] != tok['pool'] else [])
    limit = min(1000, math.ceil((obs - created) / 3600) + 2)
    vol, nfine = {}, 0
    for p in pools:
        hourly = ohlcv(p, tok['address'], 'hour', f'aggregate=1&limit={limit}')
        covered = set()
        if any(created < c[0] < created + 25 * 3600 and c[5] >= 5 for c in hourly):
            fine = ohlcv(p, tok['address'], 'minute', f'aggregate=5&limit=300&before_timestamp={created + 25 * 3600}')
            nfine += 1
            frm = min(c[0] for c in fine) if len(fine) >= 300 else created
            to = min(created + 25 * 3600, obs)
            covered = {k for k in range(0, 26) if created + k * 3600 >= frm and created + (k + 1) * 3600 <= to}
            for c in fine:
                k = 0 if c[0] <= created else int((c[0] - created) // 3600)
                if k in covered and c[0] < to:
                    vol[k] = vol.get(k, 0) + c[5]
        for c in hourly:
            k = 0 if c[0] <= created else max(0, int((c[0] + 1800 - created) // 3600))
            if k not in covered:
                vol[k] = vol.get(k, 0) + c[5]
    return vol, len(pools), nfine

def life_from(vol, age_h, thr=100, gap=72):
    prev, ended = 0, False
    for k in sorted(k for k, v in vol.items() if v >= thr and k < age_h):
        if k - prev >= gap:
            ended = True
            break
        prev = k + 1
    life = min(prev, max(0, math.ceil(age_h)))
    return life, ended or age_h - life >= gap

def wilson(p, n, z=1.96):
    den = 1 + z * z / n
    c = (p + z * z / (2 * n)) / den
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / den
    return max(0, c - h), min(1, c + h)

rng = random.Random(SEED)
S = json.load(open(STATS))
L = {l['id']: l for l in S['launchpads']}
db = sqlite3.connect(f'file:{DB}?mode=ro', uri=True)
db.row_factory = sqlite3.Row
rows = lambda q, *a: [dict(r) for r in db.execute(q, a)]
out = []
def rec(title, site_val, raw_val, ok, detail):
    out.append((title, site_val, raw_val, ok, detail))
    print(('OK  ' if ok else 'DIFF'), title, '| site:', site_val, '| raw:', raw_val)

def check_life(title, tok):
    now = int(time.time())
    vol, npools, nfine = hour_volumes(tok, now)
    life, ended = life_from(vol, (now - tok['created_ts']) / 3600)
    trading = sorted(k for k, v in vol.items() if v >= 100)
    ok = life == tok['life100_h'] and ended == bool(tok['gap100'])
    rec(f"{title}: {tok['name']} ({tok['address']}), launched {iso(tok['created_ts'])}", f"{tok['life100_h']:.0f} h (ended={bool(tok['gap100'])})", f"{life} h (ended={ended})", ok,
        f"Raw pool OHLCV from {npools} pool(s) ({'launch + graduation pool' if npools == 2 else 'launch pool'}), 5-minute candles for {nfine} pool(s); launch hours with >= $100: {trading[:15]}{' ...' if len(trading) > 15 else ''}.")

# 1) lifetime of a random pump.fun token that traded past its first hour and has ended
t = rng.choice(rows("SELECT * FROM tokens WHERE launchpad='pump-fun' AND gap100=1 AND life100_h > 1 AND obs_ts IS NOT NULL"))
check_life('Lifetime of pump.fun token', t)
# 2) lifetime of a graduated token measured on launch + graduation pool (the union)
t2 = rng.choice(rows("SELECT * FROM tokens WHERE pools_used=2 AND life100_h > 1 AND obs_ts IS NOT NULL"))
check_life(f"Lifetime of graduated {L[t2['launchpad']]['name']} token (union of pools)", t2)

# 3) + 4) leaderboard cells recomputed from per-token rows, incl. the cluster-adjusted interval and a cluster bootstrap
def cell(lp, age, label):
    c = L[lp]['ages'][str(age)]
    toks = rows(f"SELECT * FROM tokens WHERE launchpad=? AND day IN ({','.join('?' * len(c['cohorts']))})", lp, *c['cohorts'])
    clusters = {}
    for x in toks:
        if not x['obs_ts']:
            continue
        a = (x['obs_ts'] - x['created_ts']) / 3600
        known = x['gap100'] == 1 or a - 72 >= age
        alive = (x['gap100'] == 1 and x['life100_h'] > age) or (x['gap100'] == 0 and a - 72 >= age)
        key = x['created_ts'] // 3600
        k, n = clusters.get(key, (0, 0))
        clusters[key] = (k + alive, n + known)
    cl = [v for v in clusters.values() if v[1]]
    K, N, C = sum(k for k, _ in cl), sum(n for _, n in cl), len(cl)
    p = K / N
    deff = max(1, (C / (C - 1) * sum((k - p * n) ** 2 for k, n in cl) / N ** 2) / (p * (1 - p) / N)) if 0 < p < 1 else 1
    lo, hi = wilson(p, N / deff)
    boot = []
    for _ in range(2000):
        s = [cl[rng.randrange(C)] for _ in range(C)]
        boot.append(sum(k for k, _ in s) / max(1, sum(n for _, n in s)))
    boot.sort()
    rec(f"Leaderboard '{L[lp]['name']} · {label}' (launch days {c['cohorts'][0]} to {c['cohorts'][-1]})",
        f"{c['k']}/{c['n']} = {c['p']*100:.2f}% [{c['lo']*100:.2f}–{c['hi']*100:.2f}]", f"{K}/{N} = {p*100:.2f}% [{lo*100:.2f}–{hi*100:.2f}]",
        K == c['k'] and N == c['n'] and abs(lo - c['lo']) < 1e-6 and abs(hi - c['hi']) < 1e-6,
        f"Recomputed in Python from the token rows; {C} launch-hour clusters, design effect {deff:.2f}. Cross-check, cluster bootstrap (2,000 resamples of launch-hour clusters) 95% percentile interval: {boot[50]*100:.2f}–{boot[1949]*100:.2f}%.")

cell('pump-fun', 1, '1 hour')
cell(rng.choice([k for k in ('meteora-dbc', 'raydium-launchlab', 'stonkfun', 'letsbonk-fun', 'bags-fm') if L[k]['ages'].get('24')]), 24, '24 hours')

# 5) Kaplan-Meier S(24h) and its log-log band for pump.fun from the token rows
km = {}
for x in rows("SELECT * FROM tokens WHERE launchpad='pump-fun' AND obs_ts IS NOT NULL"):
    if x['gap100'] == 1:
        t_, e = int(x['life100_h']), 1
    else:
        t_, e = int((x['obs_ts'] - x['created_ts']) / 3600 - 72), 0
        if t_ <= 0:
            continue
    d, c = km.get(t_, (0, 0))
    km[t_] = (d + e, c + 1 - e)
risk, s, gw = sum(d + c for d, c in km.values()), 1.0, 0.0
for t_ in sorted(km):
    if t_ > 24:
        break
    d, c = km[t_]
    if d:
        s *= 1 - d / risk
        gw += d / (risk * (risk - d))
    risk -= d + c
se = math.sqrt(gw) / abs(math.log(s))
klo, khi = s ** math.exp(1.96 * se), s ** math.exp(-1.96 * se)
sp = L['pump-fun']['km']['100']['points']['24']
rec("Kaplan–Meier S(24 h) for pump.fun with log-log 95% band", f"{sp['s']*100:.2f}% [{sp['lo']*100:.2f}–{sp['hi']*100:.2f}]", f"{s*100:.2f}% [{klo*100:.2f}–{khi*100:.2f}]",
    abs(s - sp['s']) < 1e-4 and abs(klo - sp['lo']) < 1e-4 and abs(khi - sp['hi']) < 1e-4, 'Product-limit estimator over all measured pump.fun tokens (censored at age at measurement minus 72 h), Greenwood variance on the log(-log S) scale.')

# 6) pool count for a fully enumerated small launchpad, from a fresh megafilter enumeration (cohort must be < 7 days old)
young = [c for c in S['cohorts'] if c['launchpad'] in ('moonshot', 'moonit', 'bags-fm') and c['pools_found'] > 0 and time.time() - dt.datetime.fromisoformat(c['day'] + 'T00:00:00+00:00').timestamp() < 6 * 86400]
c4 = rng.choice(young)
d0 = int(dt.datetime.fromisoformat(c4['day'] + 'T00:00:00+00:00').timestamp())
found = set()
for part in range(4):
    s0, e0 = d0 + part * 21600, d0 + (part + 1) * 21600
    for page in range(1, 40):
        now = time.time()
        hmin, hmax = max(0, (now - (e0 + 300)) / 3600), (now - (s0 - 300)) / 3600
        r = cg(f"/onchain/pools/megafilter?networks=solana&dexes={c4['launchpad']}&sort=pool_created_at_desc&pool_created_hour_min={hmin:.5f}&pool_created_hour_max={hmax:.5f}&page={page}")
        for x in r['data']:
            ts = dt.datetime.fromisoformat(x['attributes']['pool_created_at'].replace('Z', '+00:00')).timestamp()
            if s0 <= ts < e0:
                found.add(x['attributes']['address'])
        if len(r['data']) < 20:
            break
rec(f"Pools found for {L[c4['launchpad']]['name']} on {c4['day']}", c4['pools_found'], len(found), c4['pools_found'] == len(found),
    f"Fresh megafilter enumeration in four 6-hour windows with 300 s padding; cohort is {(time.time() - d0) / 86400:.1f} days old.")

# 7) graduation time of a graduated token
g = rng.choice(rows("SELECT * FROM tokens WHERE grad=1 AND grad_ts IS NOT NULL"))
tm = cg(f"/onchain/networks/solana/tokens/multi/{g['address']}?include=top_pools")
lpd = tm['data'][0]['attributes'].get('launchpad_details') or {}
raw_ts = int(dt.datetime.fromisoformat(lpd['completed_at'].replace('Z', '+00:00')).timestamp()) if lpd.get('completed_at') else None
rec(f"Graduation time of {g['name']} ({g['address']})", iso(g['grad_ts']), iso(raw_ts) if raw_ts else None, raw_ts == g['grad_ts'] and lpd.get('migrated_destination_pool_address') == g['grad_pool'],
    f"launchpad_details: {json.dumps(lpd)}")

# 8) sanity check: authorities straight from Solana RPC
h = rng.choice(rows("SELECT * FROM tokens WHERE rpc_ts IS NOT NULL AND rpc_err IS NULL"))
acc = rpc('getAccountInfo', [h['address'], {'encoding': 'jsonParsed'}])['value']['data']['parsed']['info']
raw = f"mint={'on' if acc['mintAuthority'] else 'off'}, freeze={'on' if acc['freezeAuthority'] else 'off'}"
site = f"mint={'on' if h['mint_auth'] else 'off'}, freeze={'on' if h['freeze_auth'] else 'off'}"
rec(f"Mint/freeze authority of {h['name']} ({h['address']})", site, raw, site == raw, 'Raw: Solana getAccountInfo (jsonParsed) on api.mainnet-beta.solana.com.')

ok = sum(1 for r in out if r[3])
md = ["# Verification log\n", f"Run: {iso(int(time.time()))} · stats computed {iso(S['generated_ts'])} · seed {SEED} · CoinGecko calls used by this check: {calls}\n",
      "Each row takes a published number (from the stats the site serves, or a token row behind the `/api/cohort` drill-down) and recomputes it from fresh raw API responses or from the token rows with an independent Python implementation (`scripts/verify.py`).\n",
      f"**Result: {ok} of {len(out)} checks match.**\n", "| # | What | Published | Raw / recomputed | Match |", "|---|---|---|---|---|"]
for i, (title, s, r, okk, _) in enumerate(out, 1):
    md.append(f"| {i} | {title} | {s} | {r} | {'yes' if okk else 'NO'} |")
md.append('\n## Details\n')
for i, (title, s, r, okk, detail) in enumerate(out, 1):
    md.append(f"{i}. **{title}**: {detail}")
extra = os.path.join(ROOT, 'docs', 'VERIFICATION-notes.md')
if os.path.exists(extra):
    md.append('\n' + open(extra).read())
open(os.path.join(ROOT, 'docs', 'VERIFICATION.md'), 'w').write('\n'.join(md) + '\n')
print(f'{ok}/{len(out)} ok; wrote docs/VERIFICATION.md; calls {calls}')
