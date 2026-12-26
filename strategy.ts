// Inflow-breakout bot for the pump.fun bonding-curve paper replay.
//
// Read of the tape: a fresh curve that already carries a real SOL reserve, has
// taken net SOL in over the last few slots and is still trading near its own
// high tends to keep climbing; slow or faded ones do not. The bot buys those,
// presses winners while price keeps rising (each add capped by the harness at
// 1% of the curve's real SOL reserve), banks half at a first target, and
// otherwise leaves on a trailing stop, a hard stop, a stall, or a time limit.
//
// Pure function of the batch stream: no clock, no randomness, no I/O, so a
// repeated graded run produces the same order log.

export interface Knobs {
  minAge: number;
  maxAge: number;
  minRqSol: number;
  maxRqSol: number;
  maxBuyers: number;
  flowSlots: number;
  flowMinSol: number;
  maxDipFromPeak: number;
  minRise: number;
  stakeSol: number;
  pressGain: number;
  maxAdds: number;
  coinCapSol: number;
  tp1Gain: number;
  tp1Frac: number;
  trailArm: number;
  trailPct: number;
  stopPct: number;
  earlyStopPct: number;
  maxHold: number;
  maxPositions: number;
  cooldown: number;
  exitOnDevSell: boolean;
  slippageBps: number;
  sellSlippageBps: number;
  minSpendSol: number;
  retryGap: number;
  stallSlots: number;
}

export const KNOBS: Knobs = {
  minAge: 0,
  maxAge: 60,
  minRqSol: 30,
  maxRqSol: 45,
  maxBuyers: 0,
  flowSlots: 10,
  flowMinSol: 18,
  maxDipFromPeak: 0.02,
  minRise: 0,
  stakeSol: 0.75,
  pressGain: 0.02,
  maxAdds: 15,
  coinCapSol: 6,
  tp1Gain: 0.4,
  tp1Frac: 0.5,
  trailArm: 0.2,
  trailPct: 0.35,
  stopPct: 0.3,
  earlyStopPct: 0.12,
  maxHold: 400,
  maxPositions: 5,
  cooldown: 200,
  exitOnDevSell: false,
  slippageBps: 800,
  sellSlippageBps: 4000,
  minSpendSol: 0.02,
  retryGap: 10,
  stallSlots: 40,
};

const LAMP_PER_SOL = 1_000_000_000;
const FRAC_ONE = 10_000n;

const toLamps = (sol: number): bigint => BigInt(Math.round(sol * LAMP_PER_SOL));

const spotPrice = (curve: any): number =>
  Number(curve.virtual_quote_reserves) / Number(curve.virtual_token_reserves);

interface Fill {
  slot: number;
  signedSol: number;
  buy: boolean;
}

interface ReserveTick {
  slot: number;
  rq: number;
}

interface Note {
  born: number;
  peakPrice: number;
  buyers: Set<string>;
  devSoldSlot: number;
  fills: Fill[];
  inflowSol: number;
  reserveTrail: ReserveTick[];
  benchedUntil: number;
  lastEntryTry: number;
  openSlot: number;
  lastPressPrice: number;
  pressCount: number;
  committed: bigint;
  tookProfit: boolean;
  bestGain: number;
  bestGainSlot: number;
}

function blankNote(slot: number): Note {
  return {
    born: slot,
    peakPrice: 0,
    buyers: new Set<string>(),
    devSoldSlot: -1,
    fills: [],
    inflowSol: 0,
    reserveTrail: [{ slot, rq: 0 }],
    benchedUntil: 0,
    lastEntryTry: -1,
    openSlot: -1,
    lastPressPrice: 0,
    pressCount: 0,
    committed: 0n,
    tookProfit: false,
    bestGain: -1,
    bestGainSlot: slot,
  };
}

export function buildBot(k: Knobs) {
  const notes = new Map<string, Note>();

  const noteFor = (mint: string, slot: number): Note => {
    let n = notes.get(mint);
    if (n === undefined) {
      n = blankNote(slot);
      notes.set(mint, n);
    }
    return n;
  };

  const record = (e: any): void => {
    if (e.event === 'CreateEvent') {
      const n = noteFor(e.mint, e.slot);
      n.born = e.slot;
      n.peakPrice = spotPrice(e);
      n.reserveTrail = [{ slot: e.slot, rq: 0 }];
      return;
    }
    if (e.event !== 'TradeEvent') return;
    const n = noteFor(e.mint, e.slot);
    const px = spotPrice(e);
    const size = Number(e.sol_amount) / LAMP_PER_SOL;
    if (px > n.peakPrice) n.peakPrice = px;
    if (e.is_buy) n.buyers.add(e.user);
    else if (e.user === e.creator) n.devSoldSlot = e.slot;
    n.fills.push({ slot: e.slot, signedSol: e.is_buy ? size : -size, buy: e.is_buy });
    n.inflowSol += e.is_buy ? size : -size;
    n.reserveTrail.push({ slot: e.slot, rq: Number(e.real_quote_reserves) / LAMP_PER_SOL });
  };

  const trim = (slot: number): void => {
    const flowFrom = slot - k.flowSlots;
    const trailFrom = slot - 2 * k.flowSlots;
    for (const n of notes.values()) {
      let cut = 0;
      while (cut < n.fills.length && n.fills[cut]!.slot < flowFrom) {
        n.inflowSol -= n.fills[cut]!.signedSol;
        cut += 1;
      }
      if (cut > 0) n.fills.splice(0, cut);
      let stale = 0;
      while (stale < n.reserveTrail.length && n.reserveTrail[stale]!.slot < trailFrom) stale += 1;
      if (stale > 1) n.reserveTrail.splice(0, stale - 1);
    }
  };

  const buyable = (n: Note, curve: any, slot: number): boolean => {
    if (curve === undefined || curve.complete) return false;
    if (slot < n.benchedUntil) return false;
    if (slot - n.lastEntryTry < k.retryGap) return false;
    const age = slot - n.born;
    if (age < k.minAge || age > k.maxAge) return false;
    const rq = Number(curve.real_quote_reserves) / LAMP_PER_SOL;
    if (rq < k.minRqSol || rq > k.maxRqSol) return false;
    if (k.maxBuyers > 0 && n.buyers.size > k.maxBuyers) return false;
    if (n.inflowSol < k.flowMinSol) return false;
    if (n.peakPrice <= 0) return false;
    const px = spotPrice(curve);
    if (px < n.peakPrice * (1 - k.maxDipFromPeak)) return false;
    if (k.minRise > 0 && n.reserveTrail.length > 1) {
      const ref = n.reserveTrail.find((r) => r.slot >= slot - k.flowSlots) ?? n.reserveTrail[0]!;
      if (ref.rq > 0 && rq < ref.rq * (1 + k.minRise)) return false;
    }
    return true;
  };

  return {
    onBatch(state: any, batch: any): any[] {
      const slot: number = batch.slot;
      for (const e of batch.events) record(e);
      trim(slot);

      const orders: any[] = [];
      const fee: bigint = state.txFeeLamports();
      let cash: bigint = state.freeCashLamports();

      const busySide = new Map<string, string>();
      for (const [, pendingOrder] of state.pending) {
        busySide.set(pendingOrder.order.mint, pendingOrder.order.side);
      }

      const touched = new Set<string>();
      for (const e of batch.events) touched.add(e.mint);

      // --- manage open positions: exits first, then adds ---
      for (const [mint, pos] of state.positions as Map<string, { token_amount: bigint; cost_lamports: bigint }>) {
        touched.add(mint);
        const curve = state.curves.get(mint);
        const n = notes.get(mint);
        if (curve === undefined || curve.complete || n === undefined) continue;
        const tokens = pos.token_amount;
        const cost = Number(pos.cost_lamports);
        if (tokens <= 0n || cost <= 0) continue;
        const px = spotPrice(curve);
        const gain = (Number(tokens) * px) / cost - 1;
        if (gain > n.bestGain) {
          n.bestGain = gain;
          n.bestGainSlot = slot;
        }
        if (n.openSlot < 0) n.openSlot = slot;
        if (busySide.get(mint) === 'sell') continue;

        const armed = n.bestGain >= k.trailArm;
        const stopHit = gain <= -(armed ? k.stopPct : k.earlyStopPct);
        const devHit = k.exitOnDevSell && n.devSoldSlot >= slot - 3;
        const stalled = k.stallSlots > 0 && slot - n.bestGainSlot >= k.stallSlots;
        const gaveBack = armed && gain <= n.bestGain - k.trailPct;
        const heldTooLong = slot - n.openSlot >= k.maxHold;
        let sellAmount = 0n;
        if (devHit || stopHit || heldTooLong || gaveBack || stalled) {
          sellAmount = tokens;
        } else if (!n.tookProfit && gain >= k.tp1Gain) {
          sellAmount = (tokens * BigInt(Math.round(k.tp1Frac * 10_000))) / FRAC_ONE;
        }
        if (sellAmount > 0n) {
          orders.push({ side: 'sell', mint, token_amount: sellAmount, max_slippage_bps: k.sellSlippageBps });
          if (sellAmount === tokens) {
            n.benchedUntil = slot + k.cooldown;
            n.openSlot = -1;
            n.pressCount = 0;
            n.committed = 0n;
            n.tookProfit = false;
            n.bestGain = -1;
            n.bestGainSlot = slot;
          } else {
            n.tookProfit = true;
          }
          continue;
        }

        // Press the winner: price is above the last buy, so add inside the caps.
        const aboveLast = n.lastPressPrice > 0 && px >= n.lastPressPrice * (1 + k.pressGain);
        if (busySide.get(mint) === undefined && aboveLast && n.pressCount < k.maxAdds) {
          let spend: bigint = state.maxBuyLamports(mint);
          const headroom = toLamps(k.coinCapSol) - n.committed;
          const stakeCap = toLamps(k.stakeSol);
          if (spend > stakeCap) spend = stakeCap;
          if (spend > headroom) spend = headroom;
          const wallet = cash - fee;
          if (spend > wallet) spend = wallet;
          if (spend >= toLamps(k.minSpendSol)) {
            orders.push({ side: 'buy', mint, quote_lamports: spend, max_slippage_bps: k.slippageBps });
            cash -= spend + fee;
            n.pressCount += 1;
            n.committed += spend;
            n.lastPressPrice = px;
          }
        }
      }

      // --- open new positions, biggest inflow first ---
      const ranked: { mint: string; note: Note }[] = [];
      for (const mint of touched) {
        if (state.positions.has(mint) || busySide.has(mint)) continue;
        const n = notes.get(mint);
        const curve = state.curves.get(mint);
        if (n === undefined || curve === undefined) continue;
        if (buyable(n, curve, slot)) ranked.push({ mint, note: n });
      }
      ranked.sort((a, b) => b.note.inflowSol - a.note.inflowSol);

      let openCount: number = state.committedPositionCount();
      for (const item of ranked) {
        if (openCount >= k.maxPositions) break;
        const mint = item.mint;
        const n = item.note;
        const curve = state.curves.get(mint);
        let spend: bigint = state.maxBuyLamports(mint);
        const stakeCap = toLamps(k.stakeSol);
        if (spend > stakeCap) spend = stakeCap;
        const wallet = cash - fee;
        if (spend > wallet) spend = wallet;
        if (spend < toLamps(k.minSpendSol)) continue;
        orders.push({ side: 'buy', mint, quote_lamports: spend, max_slippage_bps: k.slippageBps });
        cash -= spend + fee;
        n.lastEntryTry = slot;
        n.openSlot = slot;
        n.lastPressPrice = spotPrice(curve);
        n.pressCount = 0;
        n.committed = spend;
        n.tookProfit = false;
        n.bestGain = -1;
        n.bestGainSlot = slot;
        openCount += 1;
      }

      return orders;
    },
  };
}
