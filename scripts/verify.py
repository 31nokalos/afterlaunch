#!/usr/bin/env python3
"""Independent spot check of numbers shown on the live site against raw API responses.

Written in Python (standard library only) on purpose: it re-implements the definitions without
reusing the site's JavaScript. Writes docs/VERIFICATION.md. The CoinGecko key is read from the
CG_KEY env var or the macOS Keychain and is never printed.

usage: python3 -I scripts/verify.py [--site URL] [--seed N]
"""
import json, os, random, subprocess, sys, time, urllib.request, datetime as dt

SITE = sys.argv[sys.argv.index('--site') + 1] if '--site' in sys.argv else 'https://afterlaunch.zuhause-server.workers.dev'
SEED = int(sys.argv[sys.argv.index('--seed') + 1]) if '--seed' in sys.argv else 20261206
KEY = os.environ.get('CG_KEY') or subprocess.check_output(['security', 'find-generic-password', '-a', 'godmode-builds', '-s', 'coingecko-analyst-key', '-w']).decode().strip()
CG = 'https://pro-api.coingecko.com/api/v3'
UA = {'user-agent': 'afterlaunch-verify/1.0'}
calls = 0

def get(url, headers=None):
    req = urllib.request.Request(url, headers={**UA, **(headers or {})})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read())

def cg(path):
    global calls
    calls += 1
    time.sleep(0.35)
    return get(CG + path, {'x-cg-pro-api-key': KEY, 'accept': 'application/json'})

def rpc(method, params):
    req = urllib.request.Request('https://api.mainnet-beta.solana.com', data=json.dumps({'jsonrpc': '2.0', 'id': 1, 'method': method, 'params': params}).encode(), headers={**UA, 'content-type': 'application/json'})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read())['result']

def iso(ts):
    return dt.datetime.fromtimestamp(ts, dt.timezone.utc).strftime('%Y-%m-%d %H:%M:%S UTC')

def lifetime(candles, created, obs, thr=100, gap_h=72):
    """Independent re-implementation of the site's definition."""
    act = sorted(c[0] for c in candles if float(c[5]) >= thr)
    gap = gap_h * 3600
    last_end, gap_seen = None, False
    for t in act:
        start = max(t, created)
        ref = last_end if last_end is not None else created
        if start - ref >= gap:
            gap_seen = True
            break
        last_end = max(t + 3600, last_end or 0)
    end = last_end if last_end is not None else created
    ended = gap_seen or obs - end >= gap
    return max(0.0, (min(end, obs) - created) / 3600), ended

rng = random.Random(SEED)
stats = get(SITE + '/api/stats')
L = {l['id']: l for l in stats['launchpads']}
out = []
def rec(title, site_val, raw_val, ok, detail):
    out.append((title, site_val, raw_val, ok, detail))
    print(('OK  ' if ok else 'DIFF'), title, '| site:', site_val, '| raw:', raw_val)

# 1) lifetime of a random pump.fun token whose life has ended
cohorts = [c for c in stats['cohorts'] if c['launchpad'] == 'pump-fun' and c['ohlcv_fetched'] > 0]
c = rng.choice(cohorts)
toks = get(f"{SITE}/api/cohort?lp=pump-fun&day={c['day']}")['tokens']
cand = [t for t in toks if t['obs_ts'] and t['gap100'] == 1 and t['life100_h'] > 1] or [t for t in toks if t['obs_ts'] and t['gap100'] == 1]
t = rng.choice(cand)
o = cg(f"/onchain/networks/solana/tokens/{t['address']}/ohlcv/hour?aggregate=1&limit=1000&currency=usd")
lst = o['data']['attributes']['ohlcv_list']
life, ended = lifetime(lst, t['created_ts'], int(time.time()))
rec(f"Lifetime of pump.fun token {t['name']} ({t['address']}), cohort {c['day']}",
    f"{t['life100_h']:.3f} h (ended={bool(t['gap100'])})", f"{life:.3f} h (ended={ended})",
    abs(life - t['life100_h']) < 1e-6 and ended,
    f"Raw: GET /onchain/networks/solana/tokens/{{mint}}/ohlcv/hour, {len(lst)} hourly candles; candles with volume >= $100 at hour offsets {[round((x[0]-t['created_ts'])/3600,2) for x in lst if float(x[5])>=100][:12]}. Python re-implementation of the lifetime definition.")

# 2) a second lifetime, from another launchpad
lp2 = rng.choice([k for k in ['bags-fm', 'raydium-launchlab', 'meteora-dbc', 'stonkfun', 'letsbonk-fun'] if L.get(k, {}).get('ohlcv_fetched')])
c2 = rng.choice([c for c in stats['cohorts'] if c['launchpad'] == lp2 and c['ohlcv_fetched'] > 0])
toks2 = get(f"{SITE}/api/cohort?lp={lp2}&day={c2['day']}")['tokens']
t2 = rng.choice([x for x in toks2 if x['obs_ts'] and x['gap100'] == 1 and x['life100_h'] > 0] or [x for x in toks2 if x['obs_ts']])
o2 = cg(f"/onchain/networks/solana/tokens/{t2['address']}/ohlcv/hour?aggregate=1&limit=1000&currency=usd")
life2, ended2 = lifetime(o2['data']['attributes']['ohlcv_list'], t2['created_ts'], int(time.time()))
rec(f"Lifetime of {L[lp2]['name']} token {t2['name']} ({t2['address']}), cohort {c2['day']}",
    f"{t2['life100_h']:.3f} h (ended={bool(t2['gap100'])})", f"{life2:.3f} h (ended={ended2})",
    abs(life2 - t2['life100_h']) < 1e-6 and (ended2 or not t2['gap100']),
    'Same method as above.')

# 3) leaderboard cell: 24h survival for a launchpad, recomputed from the per-token lists
lp3 = rng.choice([k for k, v in L.items() if v.get('day') and v['day'].get('1')])
cell = L[lp3]['day']['1']
k = n = 0
for d in cell['cohorts']:
    for x in get(f"{SITE}/api/cohort?lp={lp3}&day={d}")['tokens']:
        if not x['obs_ts']:
            continue
        age_h = (x['obs_ts'] - x['created_ts']) / 3600
        known = x['gap100'] == 1 or age_h - 72 >= 24
        alive = (x['gap100'] == 1 and x['life100_h'] > 24) or (x['gap100'] == 0 and age_h - 72 >= 24)
        n += known; k += alive
rec(f"Leaderboard '{L[lp3]['name']} · 24 hours' cell", f"{cell['k']}/{cell['n']} = {cell['p']*100:.2f}%", f"{k}/{n} = {k/n*100:.2f}%",
    k == cell['k'] and n == cell['n'], f"Recomputed in Python from /api/cohort token rows for cohorts {', '.join(cell['cohorts'])}.")

# 4) cohort pool count for a fully enumerated small launchpad, from a fresh megafilter enumeration
small = [c for c in stats['cohorts'] if c['launchpad'] in ('moonshot', 'moonit', 'letsbonk-fun', 'bags-fm') and c['mode'] == 'full' and c['pools_found'] > 0]
c4 = rng.choice(small)
d0 = int(dt.datetime.fromisoformat(c4['day'] + 'T00:00:00+00:00').timestamp())
found = {}
for part in range(4):
    s, e = d0 + part * 21600, d0 + (part + 1) * 21600
    for page in range(1, 40):
        now = time.time()
        hmin, hmax = max(0, (now - (e + 300)) / 3600), (now - (s - 300)) / 3600
        r = cg(f"/onchain/pools/megafilter?networks=solana&dexes={c4['launchpad']}&sort=pool_created_at_desc&pool_created_hour_min={hmin:.5f}&pool_created_hour_max={hmax:.5f}&page={page}")
        for x in r['data']:
            ts = dt.datetime.fromisoformat(x['attributes']['pool_created_at'].replace('Z', '+00:00')).timestamp()
            if s <= ts < e:
                found[x['attributes']['address']] = 1
        if len(r['data']) < 20:
            break
age_days = (time.time() - d0) / 86400
rec(f"Pools found for {L[c4['launchpad']]['name']} on {c4['day']}", c4['pools_found'], len(found), c4['pools_found'] == len(found),
    f"Fresh megafilter enumeration in four 6-hour windows with 300 s padding. Cohort age now {age_days:.1f} days (megafilter drops inactive pools after ~7 days, so a lower raw count for older days is expected).")

# 5) graduation time + liquidity snapshot of a graduated token
grads = [x for x in toks + toks2 if x['grad'] == 1 and x['grad_ts']]
if not grads:
    for d in [c['day'] for c in stats['cohorts'] if c['launchpad'] == 'meteora-dbc'][:2]:
        grads += [x for x in get(f"{SITE}/api/cohort?lp=meteora-dbc&day={d}")['tokens'] if x['grad'] == 1]
g = rng.choice(grads)
tm = cg(f"/onchain/networks/solana/tokens/multi/{g['address']}?include=top_pools")
lpd = tm['data'][0]['attributes'].get('launchpad_details') or {}
raw_ts = int(dt.datetime.fromisoformat(lpd['completed_at'].replace('Z', '+00:00')).timestamp()) if lpd.get('completed_at') else None
rec(f"Graduation time of {g['name']} ({g['address']})", iso(g['grad_ts']), iso(raw_ts) if raw_ts else None, raw_ts == g['grad_ts'],
    f"launchpad_details: {json.dumps(lpd)}. Site snapshot of top-pool reserve: ${g['snap_reserve']} at {iso(g['snap_ts'])}; raw reserve now: ${(tm.get('included') or [{}])[0].get('attributes', {}).get('reserve_in_usd')}.")

# 6) on-chain: mint/freeze authority straight from Solana RPC for a checked token
checked = [x for x in toks + toks2 if x['rpc_ts']]
if checked:
    h = rng.choice(checked)
    acc = rpc('getAccountInfo', [h['address'], {'encoding': 'jsonParsed'}])['value']['data']['parsed']['info']
    raw = f"mint={'on' if acc['mintAuthority'] else 'off'}, freeze={'on' if acc['freezeAuthority'] else 'off'}"
    site = f"mint={'on' if h['mint_auth'] else 'off'}, freeze={'on' if h['freeze_auth'] else 'off'}"
    rec(f"Mint/freeze authority of {h['name']} ({h['address']})", site, raw, site == raw, 'Raw: Solana getAccountInfo (jsonParsed) on api.mainnet-beta.solana.com.')

ok = sum(1 for r in out if r[3])
md = [f"# Verification log\n", f"Run: {iso(int(time.time()))} · site stats computed {iso(stats['generated_ts'])} · seed {SEED} · CoinGecko calls used by this check: {calls}\n",
      "Each row takes a number shown on the live site (from `/api/stats` or the `/api/cohort` drill-down) and recomputes it from a fresh raw API response with an independent Python implementation (`scripts/verify.py`).\n",
      f"**Result: {ok} of {len(out)} checks match.**\n", "| # | What | Site | Raw / recomputed | Match |", "|---|---|---|---|---|"]
for i, (title, s, r, okk, _) in enumerate(out, 1):
    md.append(f"| {i} | {title} | {s} | {r} | {'yes' if okk else 'NO'} |")
md.append('\n## Details\n')
for i, (title, s, r, okk, detail) in enumerate(out, 1):
    md.append(f"{i}. **{title}**: {detail}")
extra = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'docs', 'VERIFICATION-notes.md')
if os.path.exists(extra):
    md.append('\n' + open(extra).read())
open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'docs', 'VERIFICATION.md'), 'w').write('\n'.join(md) + '\n')
print(f'{ok}/{len(out)} ok; wrote docs/VERIFICATION.md; calls {calls}')
