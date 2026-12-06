# Submission form answers (draft for updating the entry; numbers as of stats computed 6 Dec 2026 15:16 UTC)

- Live: https://afterlaunch.zuhause-server.workers.dev
- Repo (public): https://github.com/31nokalos/afterlaunch
- Demo video: `video/afterlaunch-demo-v2.mp4` (2:30, 1920x1080, voice-over + captions; not in git, not uploaded yet)

## Project name and one-line pitch

**Afterlaunch:** base rates for Solana launches. How many new tokens are still trading 1 hour, 24 hours, 3 and 7 days after launch, per launchpad (pump.fun, Meteora DBC, Raydium LaunchLab, Stonk.fun, Bags, LetsBonk…), measured from each token's launch time, with n, launch days, cluster-aware confidence intervals and the method behind every number.

## What role does Coingecko API play in your project?

CoinGecko's on-chain API is the data source for every survival number.

- `/onchain/networks/solana/dexes` tells us which launchpads exist as DEX ids.
- `/onchain/pools/megafilter`, filtered by DEX and pool age, is the sampling frame: pump.fun gets 24 one-minute windows per day, every other launchpad's pools are fully enumerated. We found that megafilter lists every new pool (even zero-trade ones) only until about 7 days of age, so Afterlaunch samples each launch day while it is young and follows the tokens by address.
- Pool OHLCV (`/pools/{pool}/ohlcv/hour` and `/ohlcv/minute?aggregate=5`) for the launch pool and the graduation pool gives each token's lifetime in launch-relative hours (5-minute resolution for the first 25 hours).
- `/tokens/multi` (50 per call) gives graduation status, time and destination pool (`launchpad_details`), plus top-pool reserve and 24h volume.

A Cloudflare cron keeps sampling new days and measures tokens at ages 4, 10, 17 and 33 days. That produces the leaderboard, Kaplan–Meier curves, cohort drill-downs, PNG share cards and an embeddable chart, all attributed "On-chain data provided by GeckoTerminal · Powered by CoinGecko API". About 13.8k calls so far.

Headline (launch days 30 Nov–1 Dec 2026): 94.6% of sampled pump.fun launches (1,135 of 1,200) never had another hour with ≥ $100 of volume after their first hour; 1.9% (23 of 1,200) were still trading 24 hours after launch. 88% of Meteora DBC launches "graduate" within 24 h, mostly within 10 minutes, yet 0.8% (5 of 600) still trade at 24 h.

## How does your project use Solana?

- Every tracked asset is a Solana SPL or Token-2022 mint launched on a Solana launchpad program; graduation is followed to the destination pool (PumpSwap, Meteora DAMM v2, Raydium) and its trading counts toward the token's life.
- On a 1-in-4 random subsample (2,520 mints) we read Solana mainnet over JSON-RPC: `getMultipleAccounts` (jsonParsed) for supply and authorities, and `getProgramAccounts` on the token program (memcmp on the mint, owner+amount `dataSlice`) for every holder.
- A pure-BigInt ed25519 on-curve test separates wallets from program-derived accounts (bonding curves, pool vaults). Result: days after launch, 97% of sampled pump.fun mints had more than 99% of their supply back in the bonding curve, i.e. nobody held them. Concentration is measured on the supply outside program accounts. Mint/freeze authority (revoked on all mints, as designed) is reported as a sanity check.
- A Solana Action endpoint (`/api/actions/card/<launchpad>`, `actions.json`) returns a launchpad's survival card as a spec-shaped ActionGetResponse with an external-link action; not registered with a Blink registry.
- Each token links to Solana Explorer.

## Any feedback on building with Coingecko API?

- Megafilter is excellent for this, but its population isn't documented: it returns every new pool (including zero-trade ones) until about 7 days of age, then silently drops inactive pools (pump.fun: about 1,400–1,800/h at 156–168 h vs about 60–190/h at 174 h+). Anyone sampling older days gets survivorship bias. Please document it.
- Token-level OHLCV follows whichever pool is most liquid at query time, so after graduation it can lose the bonding-curve history (or the reverse). An "all pools of this token" aggregate would make lifecycle analysis much easier; we now read pool OHLCV for both pools.
- `pool_created_hour_min/max` seems to be evaluated against a coarse server clock (a request for 06:30:43–06:31:34 returned 06:30:02–06:30:58), so small windows need generous padding; pagination stops around page 49 with no total count. Absolute-timestamp filters or an ascending sort would help.
- `launchpad_details` (graduation status, time and migration pool) on `tokens/multi` is great, and 50 tokens per call kept us well within budget.
