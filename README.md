# Afterlaunch: what happens to Solana tokens after launch?

**Live:** https://afterlaunch.zuhause-server.workers.dev

Thousands of tokens launch on Solana every hour. If you trade them, research them or write about them, the first question is the base rate: how many are still trading a day later, and does the launchpad matter? Afterlaunch samples launch days while they are new, follows every sampled token from its own launch time and measures how many are **still trading** 1 hour, 24 hours, 3 days and 7 days after launch, per launchpad (pump.fun, Meteora DBC, Raydium LaunchLab, Stonk.fun, Bags, LetsBonk.fun, Moonit, Moonshot).

Every figure on the page states its population, launch days, sample size and a cluster-aware 95% interval. Nothing is interpolated: when no launch day is old enough, the page says *pending*.

Built for the Superteam × CoinGecko "Long Tail: Analytics, Data & Media" track.

![Leaderboard and headline numbers](docs/screenshots/home.png)

## Headline findings

Snapshot: stats computed 6 Dec 2026 15:16 UTC. Population: new pools GeckoTerminal indexed for each launchpad (pump.fun: 24 sampled one-minute windows per day; others: every pool of the day, ≤ 300 tracked). Survival numbers pool the launch days whose status is fully known at that age; at this snapshot that is **30 Nov–1 Dec 2026** (2 days; more launch days are added by the cron as they reach age 4 days). The live site always shows the current numbers with their launch days.

- **pump.fun:** 94.6% of sampled launches (1,135 of 1,200; 95% CI 93.2–95.7%) never had another hour with ≥ $100 of volume after their first hour. **1.9% (23 of 1,200; CI 1.2–2.9%) were still trading 24 hours after launch.** Those that did survive hour 1 had a median life of 14 h.
- **Graduation is not survival:** 88% of Meteora DBC launches "graduated" within 24 h (1,567 of 1,781, launch days 30 Nov–5 Dec; 1,108 of 1,572 graduations within 10 minutes of launch, 1,523 with < $100 in their top pool when snapshotted), yet only 0.8% (5 of 600, 30 Nov–1 Dec) were still trading at 24 h. Bags: 52% graduated, 0 of 204 still trading at 24 h.
- **Stonk.fun has the highest 24-hour share so far, 18.8% (81 of 431; CI 15.1–23.2%)**, but it is **not ranked yet** (2 fully measured launch days; ranking needs 3) and its days differ: 30 Nov 14.5% (19/131), 1 Dec 20.7% (62/300). Its 1-hour share is flagged as varying by day (19% vs 35%).
- **On-chain:** days after launch, 97% of sampled pump.fun mints (833 of 859) and 97% of Raydium LaunchLab mints had more than 99% of their supply back in program-owned accounts (the bonding curve): nobody held them any more. Mint and freeze authority were revoked on all 2,520 checked mints, as designed (a sanity check, not a finding).
- **Method finding:** measuring "1 hour" on clock hours (as v1 did) makes tokens launched at :45–:59 look alive 3× as often as those launched at :00–:14 (21.6% vs 7.1%); token-level OHLCV silently drops a token's bonding-curve or post-graduation history. v2 measures from launch time on both pools.

## What you can do on the site

- **Leaderboard:** share still trading at 1 h / 24 h / 3 d / 7 d, the median life of tokens that survived their first hour, graduation within 24 h. Hover or tap a cell for k of n, launch days, the per-day breakdown and the interval. Ranking needs n ≥ 100 over ≥ 3 fully measured launch days and uses the lower end of the 24-hour interval; low-n rows are marked and listed separately.
- **Survival curves:** Kaplan–Meier per launchpad with right-censoring, a log(−log) 95% band and a sensitivity switch for the activity threshold ($10 / $100 / $1,000 per hour).
- **Daily cohorts:** one row per launchpad and UTC launch day; the newest fully measured day opens below with every tracked token, its lifetime, which pools it was measured on, graduation, liquidity and links to GeckoTerminal and Solana Explorer.
- **On-chain (Solana RPC):** where the supply sits days after launch (program-owned accounts vs wallets), top-10 concentration of the supply outside program accounts, and mint/freeze authority as a sanity check.
- **Share cards** (`/og/<launchpad>.png`, `/card/<launchpad>`) with n, launch days and the definition printed on them, and an **embed** (`/embed?lp=pump-fun`) that carries the attribution.

## Method (short version; the full version is on the page)

| Term | Definition |
|---|---|
| Population | New pools that CoinGecko/GeckoTerminal indexes on Solana for each launchpad DEX id, found with `/onchain/pools/megafilter` filtered by pool age. A token belongs to the launchpad of its first pool (its bonding curve). |
| Why only young launch days | Megafilter lists **every** new pool, including pools with zero trades, until they are about 7 days old, then drops inactive pools (pump.fun: about 1,400–1,800 pools per hour of launch time at 156–168 h of age, about 60–190 at 174 h+). Sampling older days would only see survivors, so a day is sampled while it is younger than 6.85 days and its tokens are then followed by address. |
| Sampling | pump.fun: all pools created in 24 one-minute windows per UTC day (one per hour), up to 600 tracked. For launch days 30 Nov–5 Dec the minute came from an FNV-1a hash that repeated nearly the same minute in blocks of hours (documented on the page); from 6 Dec it is SHA-256 based. Other launchpads: every pool of the day is enumerated, up to 300 per day tracked (lowest FNV-1a hash of the random mint address = reproducible random subsample). |
| Trading hour | Launch-relative hour [launch + k h, launch + (k+1) h) with ≥ **$100** of volume, summed over the token's launch pool and graduation pool. First 25 hours from 5-minute candles (±2.5 min), later hours from hourly candles (±30 min). Sensitivity: $10, $1,000. |
| Lifetime | End of the last trading hour before the first **72 h** gap without one. |
| Alive at age N | Lifetime > N. Status is *known* once the life has ended or the token is at least N + 72 h old when measured (tokens are measured at ages 4, 10, 17, 33 days). The leaderboard pools only launch days where every token's status is known. |
| Intervals | Wilson interval with a cluster-robust design effect (cluster = launchpad × UTC launch hour; for pump.fun one sampled minute), cross-checked with a cluster bootstrap in `scripts/verify.py`. Curves: Kaplan–Meier, Greenwood variance on the log(−log) scale. |
| Graduation | `launchpad_details.completed` / `completed_at` / `migrated_destination_pool_address` from `/tokens/multi`. |
| On-chain | `getMultipleAccounts` (jsonParsed) for authorities and supply; `getProgramAccounts` on SPL Token / Token-2022 with a memcmp on the mint and an owner+amount `dataSlice` for holders. Owners off the ed25519 curve (bonding curves, pool vaults) are program-owned. |

### Caveats
- Volume includes bots and wash trading; "trading" does not mean healthy. The $1,000/h setting shows how much that matters.
- Only the launch pool and the graduation pool are counted, not other pools of the same token.
- pump.fun launch counts are estimates (pools in the sampled minutes × 60); other launchpads are exact counts of the pools GeckoTerminal indexed.
- Day-N shares need launch days at least N + 3 days old; day 7 arrives from about 10 Dec. New launch days are sampled up to 12 Dec (API budget); the key used for the live deployment expires 31 Dec 2026, after which the site keeps the last numbers with their timestamp.
- The on-chain readings are descriptive and were taken days after launch, so they partly reflect the outcome.

## How the CoinGecko API is used

| Endpoint | Used for |
|---|---|
| `GET /onchain/networks/solana/dexes` | Discover which launchpads exist as DEX ids |
| `GET /onchain/pools/megafilter?networks=solana&dexes=…&sort=pool_created_at_desc&pool_created_hour_min/max=…` | Enumerate or sample every new pool in a time window (the sampling frame) |
| `GET /onchain/networks/solana/pools/{pool}/ohlcv/hour` and `/ohlcv/minute?aggregate=5` | Launch-pool and graduation-pool volume, the basis of every lifetime |
| `GET /onchain/networks/solana/tokens/multi/{≤50 mints}?include=top_pools` | Graduation status, time and destination pool; top-pool reserve and 24 h volume (day-1 snapshot) |

Calls are budgeted in code: the Worker stops at 4,500 CoinGecko calls per UTC day and at 63,000 calls in total from 6 Dec (all sources), and the live counter is on the page (Method) and at `/api/health`. Attribution ("On-chain data provided by GeckoTerminal · Powered by CoinGecko API") appears on every page, card and embed.

## How Solana is used

- **Solana mainnet RPC (JSON-RPC, no SDK):** `getMultipleAccounts` (mint accounts) and `getProgramAccounts` on SPL Token / Token-2022 with a memcmp filter on the mint and a `dataSlice` of owner and amount.
- An **ed25519 on-curve check** (pure BigInt, `src/core/solana.js`) separates wallets from program-derived accounts.
- Every token links to Solana Explorer; graduation is followed to the destination pool (PumpSwap, Meteora DAMM v2, Raydium).
- The public mainnet-beta endpoint rejects Cloudflare Workers egress and browser-origin requests, so the 1-in-4 subsample is read by `scripts/onchain-batch.mjs` from any machine and uploaded through an authenticated admin endpoint. With `SOLANA_RPC` set to a reachable endpoint, the cron does it itself.
- **Solana Action:** `/api/actions/card/<launchpad>` returns a spec-shaped `ActionGetResponse` (icon, title, description, label, `links.actions`) and answers POST with an `external-link` `ActionPostResponse`; `/actions.json` maps `/card/*` to it. CORS and `X-Action-Version` / `X-Blockchain-Ids` headers are set on every response. It is not registered with any Blink registry.

## Architecture

```
Cloudflare Worker "afterlaunch" (free plan)
├─ static site (public/) — index.html, app.js, embed.html, data/ (committed snapshot)
├─ /api/stats, /api/cohort, /api/health        JSON from D1 (falls back to public/data/ before the DB is filled)
├─ /og/<lp>.png, /card/<lp>                    PNG share cards (own PNG encoder + bitmap font, no native deps)
├─ /api/actions/card/<lp>, /actions.json       Solana Action metadata for a survival card
├─ cron */10 * * * *                           src/core/pipeline.js: plan → enumerate windows → pick sample →
│                                              day-1 snapshot → lifetimes (pool OHLCV) → stats (≤ every 2 h)
└─ D1 "afterlaunch-v2"                         cohorts, windows, tokens, calls, runs, meta
```

**D1 free tier (100,000 rows written per day, shared by the whole account).** v1 wrote every enumerated pool as a row, kept a snapshot table and recomputed stats every 30 minutes; a bulk re-import then used up a day's write quota and the cron stalled. v2: only sampled tokens get a row (enumeration results are one row per window), snapshots are columns on the token row, few secondary indexes, stats at most every 2 hours, idle cron runs write 2 rows. A launch day costs about 9 rows written per tracked token over its life (≈ 19k/day at full sample sizes). The Worker logs `rows_written` per run, sums it per UTC day at `/api/health` (`d1_rows_written_today`) and stops writing at 60,000. The backfill is shipped as SQL chunks in the static assets (`npm run seed`, not committed) and applied by the cron a few chunks per run (~30k rows, once).

## Run it locally

Requirements: Node 22+ (built-in `node:sqlite` and `node --test`).

**Without an API key (judges):** the repo contains a derived-data snapshot (`public/data/`: the published stats and the token list of the newest fully measured launch day per launchpad; no keys).

```bash
git clone https://github.com/31nokalos/afterlaunch && cd afterlaunch
npm test        # survival math, launch-relative lifetimes, pool union, cluster CI, log-log KM, base58 / ed25519
npm run demo    # wrangler dev on http://localhost:8795, serving the site from the committed snapshot
```

**With a CoinGecko key** (on-chain endpoints, Analyst plan or above):

```bash
export CG_KEY=...                               # environment only; never commit it (.env.example lists variables)
node scripts/local-run.mjs --ticks 20           # pipeline against .cache/al2.sqlite
node scripts/stats-local.mjs                    # per-launchpad numbers, writes .cache/stats.json
npm run snapshot                                # refresh public/data/ from your database
CG_KEY=... python3 -I scripts/verify.py         # independent re-check, writes docs/VERIFICATION.md

# deploy your own
npx wrangler d1 create afterlaunch-v2           # put the id into wrangler.toml
npm run seed                                    # optional: ship your local data as public/seed/ for the cron to apply
printf '%s' "$CG_KEY" | npx wrangler secret put CG_KEY
npm run deploy
```

## Verification

`docs/VERIFICATION.md`: published numbers recomputed from fresh raw API responses and from the token rows by an independent Python implementation (lifetimes on launch + graduation pool, leaderboard cells with their cluster-adjusted interval plus a cluster bootstrap, a Kaplan–Meier point with its band, a megafilter pool count, a graduation time, authorities via RPC), followed by the investigations behind the method and the v2 review fixes.

## Built during the hackathon, with AI assistance

All code, data and analysis were created from 6 Dec 2026 onwards (the earliest tracked launch day is 30 Nov, sampled on 6 Dec). An AI coding agent wrote most of the code and ran the data work under human direction; an independent review found method problems in v1, which v2 fixes (see `docs/VERIFICATION-notes.md`).

## License

MIT. Data © CoinGecko / GeckoTerminal; see their terms.
