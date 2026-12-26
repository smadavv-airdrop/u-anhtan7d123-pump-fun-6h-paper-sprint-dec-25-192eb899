# Pump.fun 6H Paper Sprint (Dec 25) — momentum entry with pyramiding

Bot entry for the make.fun bounty [Pump.fun 6H Paper Sprint (Dec 25): Free Entry, Top 10 Paid](https://make.fun/bounty/u-anhtan7d123-pump-fun-6h-paper-sprint-dec-25-192eb899).

[![make.fun · u-anhtan7d123-pump-fun-6h-paper-sprint-dec-25-192eb899](https://make.fun/badge/u-anhtan7d123-pump-fun-6h-paper-sprint-dec-25-192eb899.svg)](https://make.fun/bounty/u-anhtan7d123-pump-fun-6h-paper-sprint-dec-25-192eb899?utm_source=github&utm_medium=readme&utm_campaign=u-anhtan7d123-pump-fun-6h-paper-sprint-dec-25-192eb899)
[![rank](https://make.fun/badge/u-anhtan7d123-pump-fun-6h-paper-sprint-dec-25-192eb899/smadavv-airdrop/u-anhtan7d123-pump-fun-6h-paper-sprint-dec-25-192eb899/rank.svg)](https://make.fun/bounty/u-anhtan7d123-pump-fun-6h-paper-sprint-dec-25-192eb899/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-anhtan7d123-pump-fun-6h-paper-sprint-dec-25-192eb899)
[![reward](https://make.fun/badge/u-anhtan7d123-pump-fun-6h-paper-sprint-dec-25-192eb899/smadavv-airdrop/u-anhtan7d123-pump-fun-6h-paper-sprint-dec-25-192eb899/reward.svg)](https://make.fun/bounty/u-anhtan7d123-pump-fun-6h-paper-sprint-dec-25-192eb899?utm_source=github&utm_medium=readme&utm_campaign=u-anhtan7d123-pump-fun-6h-paper-sprint-dec-25-192eb899)

## Run

```
node main.ts
```

`main.ts` is the entry point the grader runs. It wires the vendored protocol shim
(`vendor/makefun-bot.ts`, an unchanged copy of the kit's TypeScript SDK) to the
strategy in `strategy.ts`. The strategy is a pure function of the batch stream:
no clock, no randomness, no network.

## Idea

A young curve that already holds a real SOL reserve, took net SOL in over the
last few slots and trades near its own high tends to keep climbing. The bot buys
at the crossing, pyramids into strength while the price makes new ground (each
add bounded by the harness cap of 1% of the curve's real SOL), banks a slice at
a first target, and lets the rest ride a trailing stop, a hard stop, a stall
timer or a time limit. A creator sell closes the position at once.

## Layout

- `main.ts` — entry point
- `strategy.ts` — parameters and trading logic
- `vendor/makefun-bot.ts` — kit SDK, vendored unchanged
- `LICENSE` — MIT
