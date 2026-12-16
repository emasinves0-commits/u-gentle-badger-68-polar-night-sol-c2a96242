// Polar Night SOL Hourly Sprint — a cold-start, regime-scaled momentum rotator.
//
// The final window is 72 hourly bars recorded AFTER entries close, with no
// warm-up history handed to the bot. That shapes everything here:
//
//   1. Probe, don't plunge: 15% total exposure, equal weight in every
//      symbol, on the first bar. Full buy-and-hold exposure from bar 0 was
//      tested and lost heavily whenever the window opened falling, while
//      waiting 24 bars for a momentum lookback sits in cash for a third of
//      the final and can never catch a rally. A small probe keeps a foot in
//      the market until the regime dials below have data to read.
//   2. Every 12 bars, re-score each symbol by volatility-normalised momentum
//      over the lookbacks the window has actually produced so far
//      (6/12/24 bars, weights 0.2/0.3/0.5, shorter windows substituted while
//      history is short). Hold the top 4, tilted by score, capped at the
//      25% max weight.
//   3. Scale total exposure by regime, two ways, taking the larger:
//      the median symbol's trailing-24h return (45% base exposure, +16x the
//      median return, floored at 15%, capped at 100%), and breadth — the
//      share of symbols up over 24h (15% + 85% x breadth). In a broad rally
//      breadth pushes exposure to ~100% in the leaders; in a broad selloff
//      both dials collapse toward the floor and the bot mostly holds cash,
//      which is how it beats buy-and-hold on the way down.
//   4. Hysteresis: an existing position is only adjusted when its target
//      differs from its current value by more than 4% of equity (full exits
//      and brand-new positions always trade — without that exemption the
//      band silently blocks every small opening position). Rebalancing
//      every 12 bars with this band keeps turnover —
//      and the 10bp fee + 5bp slippage per side — low; in simulation,
//      4- and 8-bar rebalancing churned away more than the extra
//      responsiveness earned.
//
// Parameters were chosen on the kit's dev window plus block-bootstrap
// Monte Carlo over 72-bar cold-start paths at five drift regimes
// (-0.2%/h to +0.2%/h), optimising mean PnL and the rate of beating
// buy-and-hold jointly, preferring flat regions of the parameter grid over
// dev-window peaks. Deterministic: no clock, no randomness, float64 only.

import { runBars, type OrderInput } from './vendor/makefun-bars.ts';

const REBALANCE_BARS = 12;
const TOP_K = 4;
const MAX_WEIGHT = 0.25;
const HYSTERESIS = 0.04;
const MAX_SLIPPAGE_BPS = 2000;
const LOOKBACKS: Array<[number, number]> = [
  [6, 0.2],
  [12, 0.3],
  [24, 0.5],
];

// Close history per symbol, normalised to its first close (price scale cancels).
const closes = new Map<string, number[]>();
const firstClose = new Map<string, number>();

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function pstdev(xs: number[]): number {
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  return Math.sqrt(xs.reduce((a, b) => a + (b - mean) * (b - mean), 0) / xs.length);
}

await runBars({
  onBatch(state, batch) {
    const symbols = state.hello.symbols.map((s) => s.symbol);
    for (const bar of batch.bars) {
      if (!firstClose.has(bar.symbol)) firstClose.set(bar.symbol, Number(BigInt(bar.c)));
      const arr = closes.get(bar.symbol) ?? [];
      arr.push(Number(BigInt(bar.c)) / (firstClose.get(bar.symbol) as number));
      closes.set(bar.symbol, arr);
    }
    if (state.warmingUp) return [];
    const t = state.seq - state.warmupBars;
    if (t % REBALANCE_BARS !== 0) return [];

    const equity = Number(state.equity);
    if (!(equity > 0)) return [];
    const minNotional = Number(BigInt(state.hello.fees.min_notional_quote_units));

    // Target weights.
    let targets: Map<string, number>;
    if (t < 1) {
      targets = new Map(symbols.map((s) => [s, 0.15 / symbols.length]));
    } else {
      const scores = new Map<string, number>();
      for (const s of symbols) {
        const c = closes.get(s) ?? [];
        const n = c.length - 1;
        let sc = 0;
        let wsum = 0;
        for (const [lb, w] of LOOKBACKS) {
          const l = Math.min(lb, n);
          if (l >= 2) {
            sc += w * (c[n] / c[n - l] - 1);
            wsum += w;
          }
        }
        sc /= Math.max(wsum, 1e-9);
        if (n >= 8) {
          const rs: number[] = [];
          for (let i = Math.max(1, n - 23); i <= n; i++) rs.push(Math.log(c[i] / c[i - 1]));
          const v = pstdev(rs) || 1e-9;
          sc /= v * Math.sqrt(24);
        }
        scores.set(s, sc);
      }
      const ranked = [...scores.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));

      const lb24 = Math.min(24, t);
      const rets24 = symbols.map((s) => {
        const c = closes.get(s) ?? [1];
        const n = c.length - 1;
        return c[n] / c[Math.max(0, n - lb24)] - 1;
      });
      const med24 = median(rets24) * Math.min(24 / Math.max(lb24, 1), 2);
      const breadth = rets24.filter((r) => r > 0).length / symbols.length;
      let exposure = Math.max(0.15, Math.min(1, 0.45 + 16 * med24));
      exposure = Math.max(exposure, Math.min(1, 0.15 + 0.85 * breadth));
      if (t < 12) exposure = Math.max(exposure, 0.7);

      const chosen = t < 12 ? ranked : ranked.slice(0, TOP_K);
      const base = Math.min(...chosen.map(([, sc]) => sc));
      const raw = new Map<string, number>();
      for (const [s, sc] of chosen) {
        raw.set(s, (t < 12 ? 1 : 0.25) + Math.max(sc - base, 0));
      }
      const tot = [...raw.values()].reduce((a, b) => a + b, 0);
      targets = new Map([...raw.entries()].map(([s, w]) => [s, Math.min(MAX_WEIGHT, (exposure * w) / tot)]));
      for (let iter = 0; iter < 6; iter++) {
        const excess = exposure - [...targets.values()].reduce((a, b) => a + b, 0);
        if (excess <= 1e-6) break;
        const uncapped = [...targets.entries()].filter(([, w]) => w < MAX_WEIGHT - 0.001).map(([s]) => s);
        if (!uncapped.length) break;
        for (const s of uncapped) {
          targets.set(s, Math.min(MAX_WEIGHT, (targets.get(s) as number) + excess / uncapped.length));
        }
      }
    }

    // Orders: sells first, then buys funded only by cash already held
    // (a sell's proceeds land at the next open and cannot fund this reply).
    const orders: OrderInput[] = [];
    let cashLeft = Number(state.cash);
    for (const s of symbols) {
      const pos = state.positions.get(s);
      if (!pos || pos.qty === 0n) continue;
      const cur = Number(state.value(s, pos.qty));
      const tgt = (targets.get(s) ?? 0) * equity;
      if (cur - tgt > Math.max(minNotional, HYSTERESIS * equity) || (tgt === 0 && cur > minNotional)) {
        const sellValue = cur - tgt;
        const qty = sellValue >= cur ? pos.qty : (pos.qty * BigInt(Math.floor(sellValue))) / BigInt(Math.max(1, Math.floor(cur)));
        if (qty > 0n) orders.push({ side: 'sell', symbol: s, qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
      }
    }
    for (const s of symbols) {
      const pos = state.positions.get(s);
      const cur = pos ? Number(state.value(s, pos.qty)) : 0;
      const tgt = (targets.get(s) ?? 0) * equity;
      if (tgt - cur > (cur === 0 ? minNotional : Math.max(minNotional, HYSTERESIS * equity))) {
        const room = Number(state.weightRoom(s));
        const amount = Math.min(tgt - cur, room, cashLeft);
        if (amount > minNotional) {
          orders.push({
            side: 'buy',
            symbol: s,
            notional_quote_units: BigInt(Math.floor(amount)),
            max_slippage_bps: MAX_SLIPPAGE_BPS,
          });
          cashLeft -= amount;
        }
      }
    }
    return orders.slice(0, state.hello.caps.max_orders_per_bar);
  },
});
