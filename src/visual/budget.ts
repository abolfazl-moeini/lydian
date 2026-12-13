// Calls + money accounting. Reservation is synchronous (check-and-add with no
// await in between), so concurrent async callers cannot overrun the caps.

export interface MoneyRates {
  inputMicrousdPer1m?: number;
  outputMicrousdPer1m?: number;
}

export class VisionBudgetError extends Error {
  constructor(readonly code: string, message?: string) {
    super(message ?? code);
    this.name = 'VisionBudgetError';
  }
}

// Formula version v1: image tokens = ceil(w*h/1024), text tokens = ceil(chars/4).
export const COST_FORMULA_VERSION = 'cost-v1';
export const IMAGE_TOKENS_PER = 1024;

export function estimateRequestCostMicrousd(args: {
  imageWidth: number;
  imageHeight: number;
  promptChars: number;
  maxOutputTokens: number;
  reasoningTokens?: number;
  rates: MoneyRates;
}): number {
  const { inputMicrousdPer1m, outputMicrousdPer1m } = args.rates;
  if (inputMicrousdPer1m === undefined || outputMicrousdPer1m === undefined) {
    throw new VisionBudgetError('unknown_rate', 'price rates are unknown for this provider profile');
  }
  if (![args.imageWidth, args.imageHeight, args.promptChars, args.maxOutputTokens].every((v) => Number.isFinite(v) && v >= 0)) {
    throw new VisionBudgetError('invalid_estimate', 'cost estimate inputs must be finite and non-negative');
  }
  const imageTokens = Math.ceil((args.imageWidth * args.imageHeight) / IMAGE_TOKENS_PER);
  const textTokens = Math.ceil(args.promptChars / 4);
  const inputTokens = imageTokens + textTokens;
  const outputTokens = args.maxOutputTokens + (args.reasoningTokens ?? 0);
  return Math.ceil((inputTokens * inputMicrousdPer1m) / 1_000_000) + Math.ceil((outputTokens * outputMicrousdPer1m) / 1_000_000);
}

/** Actual cost from reported usage tokens at profile rates (microUSD, integer). */
export function estimateActualCostMicrousd(
  usage: { promptTokens?: number; completionTokens?: number; reasoningTokens?: number },
  rates: MoneyRates,
): number {
  const { inputMicrousdPer1m, outputMicrousdPer1m } = rates;
  if (inputMicrousdPer1m === undefined || outputMicrousdPer1m === undefined) {
    throw new VisionBudgetError('unknown_rate', 'price rates are unknown for this provider profile');
  }
  const prompt = usage.promptTokens ?? 0;
  const completion = usage.completionTokens ?? usage.reasoningTokens ?? 0;
  return Math.ceil((prompt * inputMicrousdPer1m) / 1_000_000) + Math.ceil((completion * outputMicrousdPer1m) / 1_000_000);
}

export interface Reservation { readonly id: number; readonly estimatedMicrousd: number; settled: boolean }

export interface BudgetSnapshot {
  callsReserved: number;
  callsSettled: number;
  costReservedMicrousd: number;
  costSettledMicrousd: number;
}

export class BudgetLedger {
  private readonly maxCalls: number;
  private readonly maxCostMicrousd: number;
  private callsReserved = 0;
  private callsSettled = 0;
  private costReservedMicrousd = 0;
  private costSettledMicrousd = 0;
  private nextId = 1;
  private readonly live = new Map<number, Reservation>();

  constructor(limits: { max_calls_per_run: number; max_cost_microusd: number }) {
    this.maxCalls = limits.max_calls_per_run;
    this.maxCostMicrousd = limits.max_cost_microusd;
  }

  /** Returns null when the call or cost cap would be exceeded. Never waits. */
  reserve(estimatedMicrousd: number): Reservation | null {
    if (!Number.isInteger(estimatedMicrousd) || estimatedMicrousd < 0) return null;
    if (this.callsReserved >= this.maxCalls) return null;
    if (this.costSettledMicrousd + this.costReservedMicrousd + estimatedMicrousd > this.maxCostMicrousd) return null;
    const reservation: Reservation = { id: this.nextId, estimatedMicrousd, settled: false };
    this.nextId += 1;
    this.live.set(reservation.id, reservation);
    this.callsReserved += 1;
    this.costReservedMicrousd += estimatedMicrousd;
    return reservation;
  }

  /** Settle with a valid, attributable actual cost; over-estimates are released. */
  settle(reservation: Reservation, actualMicrousd: number): void {
    if (!this.take(reservation)) return;
    const actual = Number.isInteger(actualMicrousd) && actualMicrousd >= 0 ? actualMicrousd : reservation.estimatedMicrousd;
    this.costReservedMicrousd -= reservation.estimatedMicrousd;
    this.costSettledMicrousd += actual;
    this.callsSettled += 1;
  }

  /** Unknown cost: the reservation stays held (counted once against the cap) until the run ends. */
  abandon(reservation: Reservation): void {
    if (!this.take(reservation)) return;
    this.callsSettled += 1;
  }

  snapshot(): BudgetSnapshot {
    return {
      callsReserved: this.callsReserved,
      callsSettled: this.callsSettled,
      costReservedMicrousd: this.costReservedMicrousd,
      costSettledMicrousd: this.costSettledMicrousd,
    };
  }

  private take(reservation: Reservation): boolean {
    if (reservation.settled || !this.live.has(reservation.id)) return false;
    reservation.settled = true;
    this.live.delete(reservation.id);
    return true;
  }
}
