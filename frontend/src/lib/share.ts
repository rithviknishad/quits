/** The same split as the server's money.py, so the plate is right before anything is sent. */
export function split(amount: number, weights: Record<number, number>, first?: number): Record<number, number> {
  const who = Object.keys(weights).map(Number).filter((k) => weights[k]! > 0);
  if (!who.length || !amount) return {};
  const unit = amount % 100 ? 1 : 100, units = amount / unit, total = who.reduce((s, k) => s + weights[k]!, 0);
  const parts = who.map((k, i) => {
    const exact = (units * weights[k]!) / total, whole = Math.floor(exact + 1e-9);
    return { k, i, whole, rest: exact - whole };
  });
  const left = units - parts.reduce((s, p) => s + p.whole, 0);
  parts.sort((a, b) => (Math.abs(b.rest - a.rest) > 1e-6 ? b.rest - a.rest : Number(b.k === first) - Number(a.k === first) || a.i - b.i));
  parts.slice(0, left).forEach((p) => p.whole++);
  return Object.fromEntries(parts.map((p) => [p.k, p.whole * unit]));
}

/**
 * Some people's amounts are typed in, and the others share what is left. `left` is what doesn't fit: above
 * zero it isn't anybody's yet, below zero the typed amounts are more than the total.
 */
export function fill(amount: number, weights: Record<number, number>, typed: Record<number, number>, first?: number): { shares: Record<number, number>; left: number } {
  const inside = Object.keys(weights).map(Number).filter((id) => weights[id]! > 0);
  const set = Object.fromEntries(inside.filter((id) => typed[id] !== undefined).map((id) => [id, typed[id]!]));
  const free = Object.fromEntries(inside.filter((id) => typed[id] === undefined).map((id) => [id, weights[id]!]));
  const left = amount - Object.values(set).reduce((a, b) => a + b, 0);
  if (Object.keys(free).length && left >= 0) return { shares: { ...set, ...split(left, free, first) }, left: 0 };
  return { shares: set, left };
}
