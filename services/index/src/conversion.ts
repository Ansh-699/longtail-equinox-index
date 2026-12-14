// Scheduled conversion between two baskets: a claim on locked shares that
// becomes the listed share 1:1 when the lockup ends.

export type Schedule = { from: string; to: string; start: string; end: string };
export type ConfidenceBasis = "max deviation" | "single-source floor";
export type Part = { price: number | null; spread: number; confidence: number; confidenceBasis: ConfidenceBasis; sources: number; asOf: number | null; degraded: boolean; reasons: string[] };

/** Weight of the `to` basket at `nowS`: 0 before `start`, rising linearly to 1 at `end`. */
export function conversionWeight(schedule: Schedule, nowS: number): number {
  const start = Date.parse(schedule.start) / 1000;
  const end = Date.parse(schedule.end) / 1000;
  if (!(end > start)) throw new Error(`conversion ends before it starts: ${schedule.start} .. ${schedule.end}`);
  return Math.min(1, Math.max(0, (nowS - start) / (end - start)));
}

/**
 * `(1 - w) * from + w * to`; a basket with no weight neither prices nor degrades the result.
 * Spread and confidence are the weighted sums of the parts', uncapped. The
 * confidence is a floor only when every part that counts is one.
 */
export function blend(from: Part, to: Part, w: number): Part {
  const parts = ([[from, 1 - w], [to, w]] as const).filter(([, weight]) => weight > 0);
  const missing = parts.some(([part]) => part.price == null);
  const price = missing ? null : parts.reduce((sum, [part, weight]) => sum + part.price! * weight, 0);
  const spread = parts.reduce((sum, [part, weight]) => sum + part.spread * weight, 0);
  const asOfs = parts.map(([part]) => part.asOf).filter((t): t is number => t != null);
  return {
    price,
    spread,
    confidence: price == null ? 0 : parts.reduce((sum, [part, weight]) => sum + part.confidence * weight, 0),
    confidenceBasis: parts.every(([part]) => part.confidenceBasis === "single-source floor") ? "single-source floor" : "max deviation",
    sources: parts.reduce((sum, [part]) => sum + part.sources, 0),
    asOf: asOfs.length ? Math.min(...asOfs) : null,
    degraded: missing || parts.some(([part]) => part.degraded),
    reasons: parts.flatMap(([part]) => part.reasons),
  };
}
