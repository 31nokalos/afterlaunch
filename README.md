# Afterlaunch: what happens to Solana tokens after launch?

**Live:** https://afterlaunch.zuhause-server.workers.dev

Thousands of tokens launch on Solana every hour. Afterlaunch picks random cohorts of them while they are brand new, then follows every token and measures how many are **still trading** after 1 hour, 1 day, 3 days and 7 days (14 and 30 days once cohorts are old enough). Results are broken down by launchpad: pump.fun, Meteora DBC, Raydium LaunchLab, Stonk.fun, Bags, LetsBonk.fun, Moonit and Moonshot.

It's for traders who want base rates before buying a fresh launch, for writers and researchers who need a number they can cite, and for launchpad teams comparing themselves with competitors. Every figure on the page shows its sample size, a 95% confidence interval, the data timestamp and the definition behind it. Nothing is interpolated: when a cohort isn't old enough yet, the page says *pending*.

Built for the Superteam × CoinGecko "Long Tail: Analytics, Data & Media" track.

![Leaderboard and headline numbers](docs/screenshots/home.png)

## What you can do on the site

- **Launchpad leaderboard:** survival at 1h / 24h / 3d / 7d, median lifetime, graduation rate. Hover any cell to see k of n and the 95% CI.
- **Survival curves:** a Kaplan–Meier curve per launchpad with right-censoring, a 95% band and a sensitivity switch for the activity threshold ($10 / $100 / $1,000 per hour).
- **Daily cohorts:** one row per launchpad and UTC launch day. Click a row to see every tracked token with its lifetime, first-day volume, graduation and current liquidity, plus a link to the pool on GeckoTerminal.
- **On-chain check:** mint and freeze authority, holder count and top-10 wallet concentration, read directly from Solana mainnet. The batch results cover a 1-in-4 subsample. Each token in the drill-down links to Solana Explorer.
- **Share cards:** live PNG cards rendered by the Worker, with n and the definition printed on them (`/og/<launchpad>.png`), plus a share page with OG tags (`/card/<launchpad>`).
- **Embed:** an iframe snippet for writers (`/embed?lp=pump-fun`) that carries the attribution.

## Headline findings (snapshot: stats computed 6 Dec 2026 13:31 UTC, launch days 30 Nov – 5 Dec 2026)

The live site always shows the current numbers. These are the first ones:

- **pump.fun (≈37,400 launches/day, estimated):** 92% of sampled launches (1,333 of 1,447; 95% CI 91–93%) never had another hour with ≥ $100 of volume after their launch hour. 29% never had a single such hour. **1.8% (22 of 1,200) were still trading 24 hours later.** 1.7% graduated to PumpSwap within 24h (54 of 3,233).
- **Stonk.fun has the best 24-hour survival: 18% (78 of 431)**, about 10× pump.fun. With a stricter $1,000/h bar it drops to about 3% (Kaplan–Meier), so much of that activity is small trades.
- **Meteora DBC: 88% "graduate" within 24h (1,567 of 1,780), yet only 0.5% (3 of 600) are still trading after 24h.** 1,108 of 1,572 graduations happened within 10 minutes of launch, and 1,523 graduated tokens had < $100 in their top pool when snapshotted. **Bags:** 52% graduated, 356 of 357 within 10 minutes, and 0 of 204 were still trading after 24h.
- **On-chain:** mint and freeze authority were revoked on **all 2,552 mints** checked via Solana RPC. On these launchpads the classic rug checks don't separate survivors from the dead.

| Survival curves | Cohort drill-down |
|---|---|
| ![Kaplan–Meier curves](docs/screenshots/curves.png) | ![Drill-down](docs/screenshots/drill.png) |
| **Share card + embed** | **Mobile** |
| ![Share](docs/screenshots/share.png) | ![Mobile](docs/screenshots/mobile.png) |

Demo video (1:47, 1080p): recorded with `scripts/record-demo.mjs` (Playwright) and linked in the submission.

## Method and definitions (short version; the full version is on the page)

| Term | Definition |
|---|---|
| Population | New pools that CoinGecko/GeckoTerminal indexes on Solana for each launchpad DEX id, found with `/onchain/pools/megafilter` filtered by pool age. |
| Why only young cohorts | We measured that megafilter lists **every** new pool, including pools with zero trades, until they are about 7 days old. After that it drops inactive pools (pump.fun: about 1,400–1,800 pools per hour of launch time at 156–168h of age, about 60–190 per hour at 174h+). Sampling older days would only see survivors, so Afterlaunch samples a day while it is younger than 6.85 days and then follows those tokens by address. |
| Sampling | pump.fun: 24 random 1-minute windows per UTC day, one per hour, with the minute fixed by a hash so the draw is reproducible. All pools created in those minutes are taken, and up to 600 per day are tracked. Other launchpads: every pool of the day is enumerated, and up to 300 per day are tracked, chosen by the lowest FNV-1a hash of the mint (a reproducible random subsample). |
| Trading hour | An hourly CoinGecko token OHLCV candle with at least **$100** of volume (sensitivity: $10, $1,000). |
| Lifetime | Time from pool creation to the end of the last trading hour before the first **72h** gap with none. |
| Alive at age N | Lifetime > N. A token's status is *known* once its life has ended or it is at least N + 72h old at measurement. The leaderboard pools only cohorts whose status is fully known (exact proportions). The curves use Kaplan–Meier with censoring at (age at measurement − 72h), which doesn't depend on the outcome. |
| Real liquidity | Most-liquid-pool `reserve_in_usd` ≥ $10k **and** token 24h volume ≥ $100, snapshotted by the cron while the token is N to N+1 days old (N = 1, 7, 14, 30). This is measured going forward only, because historical reserves are not available. |
| Graduation | `launchpad_details.completed` / `completed_at` from the CoinGecko token endpoint. |
| On-chain | Mint and freeze authority come from the mint account (`getMultipleAccounts`, jsonParsed). Holders come from `getProgramAccounts` on the token program with a memcmp filter on the mint. Top-10 share counts only owners whose key is on the ed25519 curve (wallets), so bonding curves and pool vaults (PDAs) are excluded. |

### Caveats
- Volume includes bots and wash trading. "Trading" does not mean "healthy". The $1,000/h sensitivity setting shows how much that matters.
- Token OHLCV comes from the token's most liquid pool at query time, so activity on minor secondary pools is not counted.
- pump.fun is a cluster sample of minutes, and the CIs treat tokens as independent, so they are slightly too narrow. pump.fun launch counts are estimates (pools in the sampled minutes × 1,440). Other launchpads use exact counts of the pools CoinGecko indexed.
- Graduation thresholds differ by launchpad and curve config. On Meteora DBC and Bags most graduations happen within 10 minutes and leave under $100 of liquidity, so a high graduation rate there is not a quality signal.
- A day-N share is shown only when every tracked token of the cohort has either ended its life (a 72h dormant gap was observed) or is at least N + 3 days old. For launchpads where every sampled token is already dead this happens early. For pump.fun, day 7 needs cohorts that are at least 10 days old, day 14 at least 17 days and day 30 at least 33 days. Tracking started on 6 Dec 2026 with cohorts from 30 Nov, so day-7 numbers arrive from about 10 Dec. The CoinGecko key used for the live deployment expires on 31 Dec 2026. After that the site keeps showing the last computed numbers with their timestamp.
- The on-chain concentration check is descriptive. It is read after launch, so it partly reflects the outcome.

## How the CoinGecko API is used

CoinGecko on-chain data is the core of the product. Every survival number comes from it.

| Endpoint | Used for |
|---|---|
| `GET /onchain/networks/solana/dexes` | Discover which launchpads exist as DEX ids (pump-fun, meteora-dbc, raydium-launchlab, stonkfun, bags-fm, letsbonk-fun, moonit, moonshot, boop-fun …) |
| `GET /onchain/pools/megafilter?networks=solana&dexes=…&sort=pool_created_at_desc&pool_created_hour_min/max=…` | Enumerate or sample every new pool in a time window (the sampling frame) |
| `GET /onchain/networks/solana/tokens/{mint}/ohlcv/hour?limit=…` | Hourly volume history, which gives each token's lifetime (re-measured at ages 4, 10, 17 and 33 days) |
| `GET /onchain/networks/solana/tokens/multi/{50 mints}?include=top_pools` | Graduation status and time (`launchpad_details`), most-liquid-pool reserve, 24h volume (milestone snapshots) |
| `GET /onchain/networks/solana/pools/multi`, `/tokens/{mint}/pools` | Used during exploration and verification (graduated pump.fun → PumpSwap pools) |

Calls are budgeted: the cron stops at 6,000 CoinGecko calls per UTC day, and the initial backfill (sampling, repair pass, lifetimes, snapshots) used about 8,000 calls; data exploration about 500 more. The live call counter is on the page (Method section) and at `/api/health`.

Attribution ("On-chain data provided by GeckoTerminal · Powered by CoinGecko API", with links) appears on every page, card and embed, as the [attribution guide](https://brand.coingecko.com/resources/attribution-guide) asks.

## How Solana is used

- **Solana mainnet RPC (JSON-RPC, no SDK):** `getMultipleAccounts` (jsonParsed mint accounts give mint and freeze authority and supply) and `getProgramAccounts` on SPL Token / Token-2022 with a memcmp filter on the mint and a `dataSlice` of owner and amount. Together they give holder counts, top-10 wallet share and the share held by program-derived accounts.
- An **ed25519 on-curve check** (pure BigInt, in `src/core/solana.js`) separates real wallets from PDAs such as bonding curves and pool vaults.
- Every token row in the drill-down links to Solana Explorer, so anyone can check the mint account themselves.
- The public mainnet-beta endpoint rejects Cloudflare Workers egress ("Your IP or provider is blocked") and browser-origin requests (403), and it rate-limits `getTokenLargestAccounts` (HTTP 429). So the batch subsample runs from `scripts/onchain-batch.mjs` on any machine that can reach a Solana RPC, and uploads the results to the Worker through an authenticated admin endpoint. If `SOLANA_RPC` is set to a reachable endpoint, the Worker cron runs the same checks itself.
- Every token in the dataset is a Solana SPL / Token-2022 mint launched on a Solana launchpad program, and graduation is tracked to the destination pool (PumpSwap, Meteora DAMM v2, Raydium).

## Architecture

```
Cloudflare Worker "afterlaunch" (free plan)
├─ static site (public/) — index.html, app.js, embed.html
├─ /api/stats, /api/cohort, /api/health        JSON from D1
├─ /og/<lp>.png, /card/<lp>                    PNG share cards (own PNG encoder + bitmap font, no native deps)
├─ /api/actions/card/<lp>, /actions.json       Solana Action (Blink) metadata for a survival card
├─ cron */10 * * * *                           src/core/pipeline.js tick: plan cohorts → enumerate windows →
│                                              finalize sample → milestone snapshots → OHLCV lifetimes → stats
└─ D1 "afterlaunch"                            cohorts, windows, tokens, snapshots, calls, runs, meta
```

The same `src/core/pipeline.js` runs locally against SQLite (`scripts/local-run.mjs`). That runner did the initial backfill, and the result was copied to D1 (`scripts/push-d1.mjs`).

## Run it locally

Requirements: Node 22+ (uses built-in `node:sqlite` and `node --test`), a CoinGecko API key with on-chain access (Analyst plan or above, for megafilter and token OHLCV).

```bash
git clone https://github.com/31nokalos/afterlaunch && cd afterlaunch
npm test                                   # survival math, lifetime definition, base58 / ed25519 helpers

# 1) Run the pipeline locally against SQLite (.cache/afterlaunch.sqlite)
export CG_KEY=...                          # never commit it; .env.example lists the variables
node scripts/local-run.mjs --ticks 20      # samples recent cohorts, snapshots, OHLCV, RPC checks
node scripts/stats-local.mjs               # prints the per-launchpad numbers, writes .cache/stats.json

# 2) Run the Worker locally (port 8795) with a local D1
cp .env.example .dev.vars                  # put your key in .dev.vars
npx wrangler d1 migrations apply afterlaunch --local
npx wrangler dev --port 8795 --test-scheduled
curl "http://localhost:8795/__scheduled?cron=*/10+*+*+*+*"   # run one pipeline tick
open http://localhost:8795

# 3) Deploy your own
npx wrangler d1 create afterlaunch         # put the id into wrangler.toml
npx wrangler d1 migrations apply afterlaunch --remote
printf '%s' "$CG_KEY" | npx wrangler secret put CG_KEY
npm run deploy
```

## Verification

`docs/VERIFICATION.md` records a spot check: five numbers on the live site recomputed from raw CoinGecko responses. `npm test` covers the Kaplan–Meier estimator (textbook example with censoring, ties, Greenwood CI), the lifetime definition, Wilson intervals, base58 and the on-curve check.

## Built during the hackathon, with AI assistance

All code, data and analysis were created from 6 Dec 2026 onwards, inside the hackathon window (the earliest tracked cohort is the 30 Nov launch day, sampled on 6 Dec). The project was built with heavy AI assistance: an AI coding agent wrote most of the code and ran the data exploration, under human direction and review. The data checks in `docs/VERIFICATION.md` were done against raw API responses.

## License

MIT. Data © CoinGecko / GeckoTerminal; see their terms.
