import { describe, expect, it } from "vitest";
import { label, step } from "@/stage/stage";
import { money, people } from "./format";
import { parse } from "./parse";
import { split } from "./share";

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
  });
  it("fits names on faces", () => {
    expect(label("Asha", 23.5).text).toBe("Asha");
    expect(label("Venkataraman", 23.5).text).toBe("Ve");
    expect(label("Venkataraman Iyer", 23.5).text).toBe("VI");
  });
  it("moves handles in steps people would choose", () => expect([90, 400, 2400, 9000, 50000].map((r) => step(r * 100) / 100)).toEqual([1, 5, 10, 50, 100]));
});
