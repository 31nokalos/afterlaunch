# Verification log

Run: 2026-12-06 13:50:52 UTC · site stats computed 2026-12-06 13:31:41 UTC · seed 20261206 · CoinGecko calls used by this check: 16

Each row takes a number shown on the live site (from `/api/stats` or the `/api/cohort` drill-down) and recomputes it from a fresh raw API response with an independent Python implementation (`scripts/verify.py`).

**Result: 6 of 6 checks match.**

| # | What | Site | Raw / recomputed | Match |
|---|---|---|---|---|
| 1 | Lifetime of pump.fun token Nzuri (AvwXCeUoeBPDwu1xD9GjDRmRfnjZfrHirb9L69jRFXBn), cohort 2026-12-02 | 24.890 h (ended=True) | 24.890 h (ended=True) | yes |
| 2 | Lifetime of Meteora DBC token DEXDATA (5Bb7BBShgKGuDbsvz5XebAXiTLuZJG3ySESmK7AxFfZK), cohort 2026-12-02 | 0.651 h (ended=True) | 0.651 h (ended=True) | yes |
| 3 | Leaderboard 'LetsBonk.fun · 24 hours' cell | 2/91 = 2.20% | 2/91 = 2.20% | yes |
| 4 | Pools found for Bags on 2026-12-03 | 204 | 204 | yes |
| 5 | Graduation time of BARKSHIRE (Hcvb8vWoawrjQC7SUYpsrjfGWvKuNobjmKnXcDArc2Ea) | 2026-12-02 04:38:49 UTC | 2026-12-02 04:38:49 UTC | yes |
| 6 | Mint/freeze authority of Anthropic (83J91oCahU3TfjakAJvHw33kGNBBDjj2duJ9N7ompump) | mint=off, freeze=off | mint=off, freeze=off | yes |

## Details

1. **Lifetime of pump.fun token Nzuri (AvwXCeUoeBPDwu1xD9GjDRmRfnjZfrHirb9L69jRFXBn), cohort 2026-12-02**: Raw: GET /onchain/networks/solana/tokens/{mint}/ohlcv/hour, 3 hourly candles; candles with volume >= $100 at hour offsets [23.89, -0.11]. Python re-implementation of the lifetime definition.
2. **Lifetime of Meteora DBC token DEXDATA (5Bb7BBShgKGuDbsvz5XebAXiTLuZJG3ySESmK7AxFfZK), cohort 2026-12-02**: Same method as above.
3. **Leaderboard 'LetsBonk.fun · 24 hours' cell**: Recomputed in Python from /api/cohort token rows for cohorts 2026-11-30, 2026-12-01.
4. **Pools found for Bags on 2026-12-03**: Fresh megafilter enumeration in four 6-hour windows with 300 s padding. Cohort age now 3.6 days (megafilter drops inactive pools after ~7 days, so a lower raw count for older days is expected).
5. **Graduation time of BARKSHIRE (Hcvb8vWoawrjQC7SUYpsrjfGWvKuNobjmKnXcDArc2Ea)**: launchpad_details: {"graduation_percentage": 100.0, "completed": true, "completed_at": "2026-12-02T04:38:49.000Z", "migrated_destination_pool_address": "GzKDhwxyG1R6VN9dkCHycSkJ7pjVj5gzqDsmS7dAkaVt"}. Site snapshot of top-pool reserve: $6.757203626e-05 at 2026-12-06 12:13:18 UTC; raw reserve now: $0.00006757203626.
6. **Mint/freeze authority of Anthropic (83J91oCahU3TfjakAJvHw33kGNBBDjj2duJ9N7ompump)**: Raw: Solana getAccountInfo (jsonParsed) on api.mainnet-beta.solana.com.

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

