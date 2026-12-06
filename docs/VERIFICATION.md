# Verification log

Run: 2026-12-06 15:17 UTC · stats computed 2026-12-06 15:16 UTC · seed 20261206 · CoinGecko calls used by this check: 11

Each row takes a published number (from the stats the site serves, or a token row behind the `/api/cohort` drill-down) and recomputes it from fresh raw API responses or from the token rows with an independent Python implementation (`scripts/verify.py`).

**Result: 8 of 8 checks match.**

| # | What | Published | Raw / recomputed | Match |
|---|---|---|---|---|
| 1 | Lifetime of pump.fun token: csp (8kDTwtDhVkky9F6A4prvNrENDhqAbTm3U5dQasuhpump), launched 2026-11-30 18:26 UTC | 2 h (ended=True) | 2 h (ended=True) | yes |
| 2 | Lifetime of graduated Stonk.fun token (union of pools): OPTIMIST (Az52gxY1jjethHRhwB7AnUZ8g3v7iqMrW5KkJ9nvsBfg), launched 2026-12-01 20:58 UTC | 111 h (ended=False) | 111 h (ended=False) | yes |
| 3 | Leaderboard 'pump.fun · 1 hour' (launch days 2026-11-30 to 2026-12-01) | 65/1200 = 5.42% [4.27–6.85] | 65/1200 = 5.42% [4.27–6.85] | yes |
| 4 | Leaderboard 'LetsBonk.fun · 24 hours' (launch days 2026-11-30 to 2026-12-01) | 1/91 = 1.10% [0.19–5.97] | 1/91 = 1.10% [0.19–5.97] | yes |
| 5 | Kaplan–Meier S(24 h) for pump.fun with log-log 95% band | 1.93% [1.32–2.73] | 1.93% [1.32–2.73] | yes |
| 6 | Pools found for Moonshot on 2026-12-01 | 5 | 5 | yes |
| 7 | Graduation time of HIRE (4FQEyYm1eVH881bdxtcyy2FnMVaSXFoqJYuvEKRz3QHH) | 2026-12-05 17:02 UTC | 2026-12-05 17:02 UTC | yes |
| 8 | Mint/freeze authority of BULLPOSTS (5t7M6TyrB645BFuqBfaW8AZyVYMmu78jeskgukWJNyAH) | mint=off, freeze=off | mint=off, freeze=off | yes |

## Details

1. **Lifetime of pump.fun token: csp (8kDTwtDhVkky9F6A4prvNrENDhqAbTm3U5dQasuhpump), launched 2026-11-30 18:26 UTC**: Raw pool OHLCV from 1 pool(s) (launch pool), 5-minute candles for 1 pool(s); launch hours with >= $100: [0, 1].
2. **Lifetime of graduated Stonk.fun token (union of pools): OPTIMIST (Az52gxY1jjethHRhwB7AnUZ8g3v7iqMrW5KkJ9nvsBfg), launched 2026-12-01 20:58 UTC**: Raw pool OHLCV from 2 pool(s) (launch + graduation pool), 5-minute candles for 2 pool(s); launch hours with >= $100: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 14, 15, 16] ....
3. **Leaderboard 'pump.fun · 1 hour' (launch days 2026-11-30 to 2026-12-01)**: Recomputed in Python from the token rows; 48 launch-hour clusters, design effect 1.00. Cross-check, cluster bootstrap (2,000 resamples of launch-hour clusters) 95% percentile interval: 4.26–6.60%.
4. **Leaderboard 'LetsBonk.fun · 24 hours' (launch days 2026-11-30 to 2026-12-01)**: Recomputed in Python from the token rows; 23 launch-hour clusters, design effect 1.00. Cross-check, cluster bootstrap (2,000 resamples of launch-hour clusters) 95% percentile interval: 0.00–2.97%.
5. **Kaplan–Meier S(24 h) for pump.fun with log-log 95% band**: Product-limit estimator over all measured pump.fun tokens (censored at age at measurement minus 72 h), Greenwood variance on the log(-log S) scale.
6. **Pools found for Moonshot on 2026-12-01**: Fresh megafilter enumeration in four 6-hour windows with 300 s padding; cohort is 5.6 days old.
7. **Graduation time of HIRE (4FQEyYm1eVH881bdxtcyy2FnMVaSXFoqJYuvEKRz3QHH)**: launchpad_details: {"graduation_percentage": 100.0, "completed": true, "completed_at": "2026-12-05T17:02:01.000Z", "migrated_destination_pool_address": "Aopyka8Temfe3Rqkw92p6gqRZ1onKCXotnQbYTf1aPUK"}
8. **Mint/freeze authority of BULLPOSTS (5t7M6TyrB645BFuqBfaW8AZyVYMmu78jeskgukWJNyAH)**: Raw: Solana getAccountInfo (jsonParsed) on api.mainnet-beta.solana.com.

## Investigations behind the method (6 Dec 2026)

**1. Which population does megafilter return?** We counted pump.fun pools per 15-minute slice of launch time at different pool ages (`pool_created_hour_min/max`, all pages), queried at 11:40–11:58 UTC on 6 Dec 2026:

| pool age (h) | 1 | 6 | 12 | 24 | 36 | 48 | 72 | 96 | 120 | 156 | 168 | 174 | 180 | 192 | 240 | 336 | 720 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| pools per hour (≈) | 972 | 1168 | 1360 | 1060 | 2020 | 1652 | 1068 | 1052 | 1368 | 1832 | 1368 | 152 | 192 | 68 | 72 | 16 | 8 |

Up to 168h the rate is flat: it varies with time of day, and pools with zero trades are included (at 48h, 394 of 413 had no trade in 24h). From about 174h the count collapses, and what remains are survivors. Conclusion: megafilter is a complete frame only for pools younger than about 7 days. Afterlaunch samples a launch day only while it is younger than 6.85 days.

**2. Pagination limit.** One query returns at most about 49 pages (around 980 pools). Windows that hit the limit are split into four and re-queried (this happened once: LetsBonk.fun, 2 Dec, 00:00–12:00).

**3. Window-edge effect, found and fixed.** Re-enumerating stored 1-minute pump.fun windows showed that the first pass (25 s padding) missed pools near window edges. The API evaluates the age filter against a coarse server-side clock: a request for 06:30:43–06:31:34 returned pools created 06:30:02–06:30:58. With 300 s padding, 8 stored windows held 175 of 190 pools (15 missed). The repair pass then added 566 pools across all windows (563 of them pump.fun, about 15% of the final pump.fun count). Whether a pool is missed depends on its creation time relative to the window and the server clock, not on its fate, so the missing pools did not bias survival rates, but they did lower the pump.fun launch-count estimate. Fix: windows now use 150 s padding, and `scripts/repair-windows.mjs` re-enumerated every stored window with 150 s padding, added the missed pools and redid the hash subsample.

**4. Graduation semantics.** CoinGecko's `launchpad_details` gives graduation status and time even after migration (for example, a pump.fun token that graduated 14 min after launch to PumpSwap pool `HipTZr…`). On Meteora DBC and Bags, most "graduations" happen within 10 minutes of launch, and the destination pool held under $100 at snapshot time (Meteora DBC: 1,523 of 1,572 graduated tokens in the first sample). The site reports graduation with this caveat.

**5. Public RPC.** `getTokenLargestAccounts` returns HTTP 429 on api.mainnet-beta.solana.com ("Too many requests for a specific RPC call"), so holders are read with `getProgramAccounts` (memcmp on the mint, `dataSlice` owner+amount) instead. The endpoint also rejects Cloudflare Workers egress ("Your IP or provider is blocked"), so batch checks run from `scripts/onchain-batch.mjs` and live checks from the visitor's browser.

## Review fixes (6 Dec 2026, v2 method)

An independent review of v1 found problems with the measurement itself. Each was checked against the data before fixing:

**6. Clock hours inflated "1 hour" survival.** v1 counted a token as alive at 1 hour if its hourly (clock-hour) candle after the launch hour had ≥ $100. A token launched at :50 then only needed a trade ten minutes later. Measured on the v1 data (all launchpads, tokens with a lifetime): alive-at-1h was 7.1% for tokens launched at :00–:14, 7.4% at :15–:29, 10.3% at :30–:44 and 21.6% at :45–:59 (pump.fun alone: 6.2% vs 28.3%). v2 measures launch-relative hours: 5-minute candles for the first 25 hours (fetched when the hourly data shows any trading after the launch clock hour), hourly candles afterwards, assigned by candle midpoint.

**7. Token OHLCV follows the current top pool.** `/tokens/{mint}/ohlcv/hour` returns the candles of whichever pool is most liquid at query time. Example: pump.fun token DOOMINU (`AFkr74…wzpump`) graduated to PumpSwap on 4 Dec; its token OHLCV now starts on 4 Dec, so v1 saw no trading in the first 72 hours and recorded a lifetime of 0. Its bonding-curve pool OHLCV shows trading from 30 Nov. v2 reads pool OHLCV for the launch pool and the graduation pool (`launchpad_details.migrated_destination_pool_address`) and sums them per launch hour; DOOMINU's lifetime is now 145 h and still running.

**8. Sampling minutes were not random.** The pump.fun window minute came from FNV-1a of "launchpad|day|hour"; consecutive hours differ only in the last characters, so the minute repeated in blocks (1 Dec: minutes 30–34 in 20 of 24 hours, 58 in the last four). Launch days 30 Nov–5 Dec keep these windows (re-sampling them is impossible: megafilter no longer lists their inactive pools) and the site says so. From 6 Dec the minute is SHA-256 based; a unit test checks the spread.

**9. Intervals.** Tokens launched in the same minute (pump.fun) or in the same burst are not independent. Shares now use a cluster-robust design effect (cluster = launchpad × UTC launch hour) to widen the Wilson interval, and `scripts/verify.py` cross-checks it against a cluster bootstrap. Kaplan–Meier bands use the log(−log) transform instead of a clipped plain Greenwood interval.

**10. On-chain.** Mint/freeze authority are revoked by design on these launchpads, so v2 reports them as a sanity check. Top-10 share of total supply mostly measured the bonding curve; v2 reports where the supply sits (program-owned accounts vs wallets) and top-10 concentration of the supply outside program accounts.

