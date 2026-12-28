import { money } from "./format";

export interface Dish { name: string; qty: number; amount: number; who: number[]; how: string }
export interface Charge { name: string; amount: number; on: string[] }
export interface Bill { items: Dish[]; charges: Charge[] }
interface Split { amount: number; bill: Bill | null; sharers: number[] }
export type Changed = { bill: Bill; amount: number } | { problem: string };

/** What is left of a total that was never listed dish by dish. New dishes come out of it. */
export const REST = "rest";
const copy = (b: Bill): Bill => ({ items: b.items.map((i) => ({ ...i })), charges: b.charges.map((c) => ({ ...c })) });

/** Put a dish in, or change the nth. The total only changes when there is nothing left to take it from. */
export function putDish(e: Split, n: number | null, dish: Dish, currency = "INR"): Changed {
  if (!e.bill) {
    if (dish.amount >= e.amount) return { problem: `It has to be less than the ${money(e.amount, currency)} in total.` };
    const rest: Dish = { name: "Everything else", qty: 1, amount: e.amount - dish.amount, who: e.sharers, how: REST };
    return { amount: e.amount, bill: { items: [dish, rest], charges: [] } };
  }
  const bill = copy(e.bill), more = dish.amount - (n === null ? 0 : bill.items[n]!.amount);
  if (n === null) bill.items.unshift(dish);
  else bill.items[n] = dish;
  return take(bill, e.amount, more, bill.items.indexOf(dish), currency);
}

export function dropDish(e: Split, n: number, currency = "INR"): Changed {
  if (!e.bill || e.bill.items.length < 2) return { problem: "It's the only thing on the bill. Remove the whole expense instead." };
  const bill = copy(e.bill), [gone] = bill.items.splice(n, 1);
  const back = bill.items.some((i) => i.how === REST);
  return take(bill, e.amount, -gone!.amount, back ? -1 : -2, currency);
}

/** `more` rupees went into line `self`. They come out of what is left, or else the total grows. */
function take(bill: Bill, amount: number, more: number, self: number, currency: string): Changed {
  const rest = bill.items.findIndex((i, n) => i.how === REST && n !== self);
  if (rest < 0 || !more) {
    if (amount + more <= 0) return { problem: "Then there would be nothing left to split." };
    return { bill, amount: amount + more };
  }
  const left = bill.items[rest]!.amount - more;
  if (left < 0) return { problem: `Only ${money(bill.items[rest]!.amount, currency)} is left to take it from.` };
  if (left) bill.items[rest]!.amount = left;
  else bill.items.splice(rest, 1);
  return { bill, amount };
}

export function putCharge(e: Split, n: number, charge: Charge | null): Changed {
  if (!e.bill) return { problem: "There's no bill to change." };
  const bill = copy(e.bill), old = bill.charges[n]!.amount;
  if (charge) bill.charges[n] = charge;
  else bill.charges.splice(n, 1);
  const amount = e.amount - old + (charge?.amount ?? 0);
  return amount > 0 ? { bill, amount } : { problem: "Then there would be nothing left to split." };
}
