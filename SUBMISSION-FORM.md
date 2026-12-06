# Submission form answers (draft, not submitted)

- Live: https://afterlaunch.zuhause-server.workers.dev
- Repo: https://github.com/31nokalos/afterlaunch (currently PRIVATE; make it public before submitting)
- Demo video: video/afterlaunch-demo.mp4 (1:47, 1920x1080, not uploaded yet)

## Project name and one-line pitch

**Afterlaunch:** what happens to Solana tokens after launch? Live survival rates by launchpad (pump.fun, Meteora DBC, Raydium LaunchLab, Bags, LetsBonk, Stonk.fun…) from random launch cohorts, with n, confidence intervals and a reproducible method behind every number.

## What role does Coingecko API play in your project?

CoinGecko's on-chain API is the data source for every survival number.

- `/onchain/networks/solana/dexes` tells us which launchpads exist as DEX ids.
- `/onchain/pools/megafilter`, filtered by DEX and pool age, is the sampling frame. pump.fun gets 24 random 1-minute windows per day; every other launchpad's pools are fully enumerated.
- Hourly token OHLCV (`/tokens/{mint}/ohlcv/hour`) gives each token's lifetime: the last hour with at least $100 of volume before a 72h dormant gap.
- `/tokens/multi` (50 per call) gives graduation status and time (`launchpad_details`), top-pool reserve and 24h volume for milestone liquidity snapshots.

A Cloudflare cron keeps sampling new days and re-measuring tokens at ages 4, 10, 17 and 33 days. That produces the Kaplan–Meier curves (with right-censoring), the leaderboard, cohort drill-downs, PNG share cards and an embeddable chart. All are attributed "On-chain data provided by GeckoTerminal · Powered by CoinGecko API". About 8.8k calls so far.

## How does your project use Solana?

- Every tracked asset is a Solana SPL or Token-2022 mint launched on a Solana launchpad program. Graduation is followed to the destination pool (PumpSwap, Meteora DAMM v2, Raydium).
- On a 1-in-4 random subsample (2,552 mints so far), we read Solana mainnet directly over JSON-RPC:
  - `getMultipleAccounts` (jsonParsed) gives mint and freeze authority.
  - `getProgramAccounts` on the token program, with a memcmp filter on the mint and an owner+amount `dataSlice`, gives holder count and the top-10 wallet share.
- A pure-BigInt ed25519 on-curve test separates real wallets from program-derived accounts (bonding curves, pool vaults), so curves don't count as "whales".
- Result: authority was revoked on all 2,552 mints, so classic rug checks don't separate survivors on these launchpads.
- Each token links to Solana Explorer.
- There is also a minimal Solana Action endpoint (`/api/actions/card/<launchpad>`, `actions.json`) that returns a launchpad's survival card as Action metadata. It isn't registered with a Blink registry yet.

## Any feedback on building with Coingecko API?

- Megafilter is excellent for this, but its population isn't documented. It returns every new pool (including zero-trade ones) until about 7 days of age, then silently drops inactive pools (pump.fun: about 1,400–1,800/h at 156–168h vs about 60–190/h at 174h+). That creates survivorship bias for anyone sampling older days. Please document it.
- `pool_created_hour_min/max` seems to be evaluated against a coarse server clock (a request for 06:30:43–06:31:34 returned 06:30:02–06:30:58). Small windows need generous padding. Pagination stops around page 49 with no total count. A `pool_created_at_asc` sort or absolute-timestamp filters would make exact enumeration much easier.
- `launchpad_details` (graduation status/time and migration pool) on `tokens/multi` is great, and batching 50 tokens per call kept us well within budget.
- Token OHLCV comes from the most liquid pool only. An "all pools" aggregate would help lifecycle analysis across graduation.
