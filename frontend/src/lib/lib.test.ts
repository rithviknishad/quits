import { describe, expect, it } from "vitest";
import { label, step } from "@/stage/stage";
import { money, people } from "./format";
import { parse } from "./parse";
import { digits, paise, plain } from "./amount";
import { dropDish, putCharge, putDish, type Bill, type Dish } from "./dishes";
import { fill, split } from "./share";
import { qr, upiLink } from "./upi";

const folk = [[1, "Rithvik"], [2, "Asha"], [3, "Dev"], [4, "Meera K"], [5, "Kiran"]].map(([id, name]) => ({ id: id as number, name: name as string }));
const said = (t: string) => {
  const r = parse(t, folk, 1);
  return [r.title, r.amount / 100, r.payer, r.out?.join("+") ?? null, r.sure];
};

describe("typing an expense", () => {
  it.each([
    ["Dinner 2400", ["Dinner", 2400, null, null, true]],
    ["Cab 640, Meera paid", ["Cab", 640, 4, null, true]],
    ["Tickets 1500 without Dev", ["Tickets", 1500, null, "3", true]],
    ["i paid 1,250.50 for petrol", ["Petrol", 1250.5, 1, null, true]],
    ["rent 24k paid by asha", ["Rent", 24000, 2, null, true]],
    ["2 coffees 180 only me and Kiran", ["2 coffees", 180, null, "2+3+4", true]],
    ["Gift for Asha 900", ["Gift for Asha", 900, null, null, true]],
    ["snacks", ["Snacks", 0, null, null, true]],
    ["Deviled eggs 300", ["Deviled eggs", 300, null, null, true]],
    ["Asha and I shared a cab 640", ["Asha and I shared a cab", 640, null, null, false]],
    ["dinner with Dev 900", ["Dinner with Dev", 900, null, null, false]],
    ["", ["", 0, null, null, true]],
  ])("%s", (text, wanted) => expect(said(text)).toEqual(wanted));
});

describe("splitting", () => {
  it("gives the extra rupee to whoever paid, like the server", () => {
    expect(split(1000_00, { 1: 1, 2: 1, 3: 1 }, 3)).toEqual({ 1: 333_00, 2: 333_00, 3: 334_00 });
    expect(split(100_01, { 1: 1, 2: 1, 3: 1 }, 1)).toEqual({ 1: 33_34, 2: 33_34, 3: 33_33 });
  });
  it("always adds up", () => {
    for (let i = 1; i < 3000; i++) {
      const parts = split(i * 37, { 1: (i % 7) + 0.3, 2: i % 3, 3: 1.7 }, 2);
      expect(Object.values(parts).reduce((a, b) => a + b, 0)).toBe(i * 37);
    }
  });
});

describe("words", () => {
  it("writes money the Indian way", () => {
    expect(money(12_34_567_00)).toBe("₹12,34,567");
    expect(money(-5_50)).toBe("−₹5.50");
    expect(money(1234_00, "EUR")).toBe("€1,234");
  });
  it("names people", () => {
    const all = ["You", "Asha", "Dev", "Kiran"];
    expect(people(all, all)).toBe("everyone");
    expect(people(["You", "Asha", "Dev"], all)).toBe("everyone but Kiran");
    expect(people(["Asha", "Dev", "Kiran"], all)).toBe("everyone but you");
    expect(people(["You", "Dev"], all)).toBe("You and Dev");
    const crowd = ["You", "A", "B", "C", "D", "E", "F", "G"];
    expect([people(crowd.slice(0, 6), crowd), people(crowd.slice(1, 6), crowd)]).toEqual(["you and 5 others", "5 people"]);
  });
  it("fits names on faces", () => {
    expect(label("Asha", 23.5).text).toBe("Asha");
    expect(label("Venkataraman", 23.5).text).toBe("Ve");
    expect(label("Venkataraman Iyer", 23.5).text).toBe("VI");
  });
  it("moves handles in steps people would choose", () => expect([90, 400, 2400, 9000, 50000].map((r) => step(r * 100) / 100)).toEqual([1, 5, 10, 50, 100]));
});

describe("typing what people pay", () => {
  const four = { 1: 1, 2: 1, 3: 1, 4: 1 };
  it("shares the rest between the others", () => {
    expect(fill(1000_00, four, { 2: 400_00 }, 1)).toEqual({ shares: { 1: 200_00, 2: 400_00, 3: 200_00, 4: 200_00 }, left: 0 });
    expect(fill(1000_00, four, { 2: 1000_00 }).shares[3]).toBeFalsy();
  });
  it("says what doesn't fit", () => {
    expect(fill(1000_00, { 1: 1, 2: 1 }, { 1: 300_00, 2: 600_00 }).left).toBe(100_00);
    expect(fill(1000_00, four, { 2: 1100_00 }).left).toBe(-100_00);
    expect(fill(1000_00, { 1: 1 }, { 2: 400_00 }).left).toBe(0); // typed for somebody who was then left out
  });
  it("reads amounts", () => {
    expect(["1,250.5", "₹ 99", "", ".", "0", "abc"].map(paise)).toEqual([125050, 9900, 0, 0, 0, 0]);
    expect([plain(125050), plain(9900)]).toEqual(["1250.50", "99"]);
    expect(["12a3", "1.2.345", "₹1,000"].map(digits)).toEqual(["123", "1.23", "1000"]);
  });
});

describe("dishes by hand", () => {
  const dish = (name: string, amount: number, who = [1, 2], how = "hand"): Dish => ({ name, qty: 1, amount, who, how });
  const total = (b: Bill) => b.items.reduce((t, i) => t + i.amount, 0) + b.charges.reduce((t, c) => t + c.amount, 0);
  const typed = { amount: 2000_00, bill: null, sharers: [1, 2, 3] };
  it("comes out of what was typed, and goes back into it", () => {
    const one = putDish(typed, null, dish("Beer", 600_00)) as { bill: Bill; amount: number };
    expect(one.amount).toBe(2000_00);
    expect(one.bill.items.map((i) => [i.name, i.amount, i.who.length])).toEqual([["Beer", 600_00, 2], ["Everything else", 1400_00, 3]]);
    const two = putDish({ ...typed, bill: one.bill }, 0, dish("Beer", 800_00)) as { bill: Bill; amount: number };
    expect([two.amount, two.bill.items[1]!.amount]).toEqual([2000_00, 1200_00]);
    const none = dropDish({ ...typed, bill: two.bill }, 0) as { bill: Bill; amount: number };
    expect([none.amount, none.bill.items.length, none.bill.items[0]!.amount]).toEqual([2000_00, 1, 2000_00]);
    expect(one.bill.items[1]!.amount).toBe(1400_00); // the original is left alone
  });
  it("can't take more than there is", () => {
    expect(putDish(typed, null, dish("Beer", 2000_00))).toHaveProperty("problem");
    const one = putDish(typed, null, dish("Beer", 600_00)) as { bill: Bill; amount: number };
    expect(putDish({ ...typed, bill: one.bill }, null, dish("Cake", 1500_00))).toEqual({ problem: "Only ₹1,400 is left to take it from." });
  });
  it("changes the total of a bill that was read", () => {
    const bill: Bill = { items: [dish("Rice", 500_00), dish("Tea", 40_00)], charges: [{ name: "GST", amount: 27_00, on: [] }] }, e = { amount: 567_00, bill, sharers: [1, 2] };
    for (const r of [putDish(e, 1, dish("Tea", 60_00)), putDish(e, null, dish("Cake", 100_00)), dropDish(e, 1), putCharge(e, 0, { name: "GST", amount: 30_00, on: [] }), putCharge(e, 0, null)]) {
      expect("amount" in r && r.amount).toBe("bill" in r && total(r.bill));
    }
    expect(dropDish({ amount: 40_00, bill: { items: [dish("Tea", 40_00)], charges: [] }, sharers: [1] }, 0)).toHaveProperty("problem");
  });
});

describe("paying by UPI", () => {
  it("says who, how much and what for, without anything an app could trip over", () => {
    expect(upiLink("abhi@okaxis", "Abhimanyu K 😀", 1234_50, "Quits Goa & Gokarna 🏖")).toBe("upi://pay?pa=abhi@okaxis&pn=Abhimanyu%20K&am=1234.50&cu=INR&tn=Quits%20Goa%20Gokarna");
    expect(upiLink("a@b", "अभि", 100_00, "x")).toContain("pn=Friend&am=100.00");
  });
  it("draws a code", () => {
    const { path, size } = qr(upiLink("abhi@okaxis", "Abhimanyu", 100_00, "Quits Goa"));
    expect(size).toBeGreaterThan(24);
    expect(path.startsWith("M0 0h1v1h-1z")).toBe(true);
  });
});
