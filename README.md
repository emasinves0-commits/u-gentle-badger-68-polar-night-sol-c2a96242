# Polar Night SOL Hourly Sprint

[![make.fun](https://make.fun/badge/u-gentle-badger-68-polar-night-sol-c2a96242.svg)](https://make.fun/bounty/u-gentle-badger-68-polar-night-sol-c2a96242?utm_source=github&utm_medium=readme&utm_campaign=u-gentle-badger-68-polar-night-sol-c2a96242)
[![rank](https://make.fun/badge/u-gentle-badger-68-polar-night-sol-c2a96242/emasinves0-commits/u-gentle-badger-68-polar-night-sol-c2a96242/rank.svg)](https://make.fun/bounty/u-gentle-badger-68-polar-night-sol-c2a96242)
[![reward](https://make.fun/badge/u-gentle-badger-68-polar-night-sol-c2a96242/emasinves0-commits/u-gentle-badger-68-polar-night-sol-c2a96242/reward.svg)](https://make.fun/bounty/u-gentle-badger-68-polar-night-sol-c2a96242)

Entry for the make.fun bounty "Polar Night SOL Hourly Sprint": a trading bot
on the house hourly Solana bars template (7 symbols, long only, 25% max
weight, ranked by paper Net PnL over 3 days of hourly bars recorded after
entries close; only bots beating buy-and-hold qualify for a prize).

## Strategy

Cold-start, regime-scaled momentum rotation — built for a 72-bar final
window with no warm-up history:

1. **Start like buy-and-hold.** Equal weight in every symbol on the first
   bar, so a rally is never missed while lookbacks are still filling.
2. **Rotate to leaders every 12 bars.** Symbols are scored by
   volatility-normalised momentum (6/12/24-bar returns, weights
   0.2/0.3/0.5, shorter windows substituted while history is short); the
   top 4 are held, tilted by score, capped at 25% each.
3. **Scale exposure by regime.** Total exposure follows the larger of a
   median-24h-return dial (45% base, +12x the median, 15% floor) and a
   breadth dial (20% + 80% x share of symbols up over 24h), with an 85%
   floor for the first 12 bars. Broad rally: ~100% in the leaders. Broad
   selloff: exposure collapses toward the floor and cash does the work of
   beating buy-and-hold.
4. **Hysteresis.** Positions adjust only when target and current value
   differ by more than 4% of equity, keeping turnover and fees low.

Parameters were chosen on the kit's dev window plus block-bootstrap Monte
Carlo over 72-bar cold-start paths at five drift regimes, preferring flat
regions of the parameter grid over dev-window peaks. Deterministic: no
clock, no randomness.

## Run

```sh
node main.ts
```

Speaks the `agent-fun/bars-replay/v1` line protocol on stdin/stdout via the
vendored `vendor/makefun-bars.ts` shim (Node 22.18+).
