export interface Said {
  title: string;
  amount: number;
  payer: number | null;
  /** Left out. Null when nothing was said about it. */
  out: number[] | null;
  /** False when there is more in it than these rules understand. Then Claude reads it. */
  sure: boolean;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** "Cab 640, Meera paid", understood on the phone while it is typed. */
export function parse(text: string, people: { id: number; name: string }[], me: number): Said {
  const ids = new Map<string, number>([["me", me], ["i", me], ["you", me]]);
  for (const p of people) {
    const first = p.name.split(" ")[0]!.toLowerCase();
    ids.set(p.name.toLowerCase(), p.id);
    if (people.filter((q) => q.name.toLowerCase().split(" ")[0] === first).length === 1) ids.set(first, p.id);
  }
  const one = `(?:${[...ids.keys()].sort((a, b) => b.length - a.length).map(escape).join("|")})`;
  const list = `${one}(?:\\s*(?:,|and|&)\\s*${one})*`;
  const all = (s: string) => [...new Set((s.match(new RegExp(`(?<![\\p{L}])${one}(?![\\p{L}])`, "giu")) ?? []).map((n) => ids.get(n.toLowerCase())!))];
  let rest = ` ${text} `;
  const take = (re: string) => {
    const m = new RegExp(re, "iu").exec(rest);
    if (m) rest = rest.replace(m[0], " ");
    return m?.[1];
  };
  const by = take(`(?<![\\p{L}])paid by (${one})(?![\\p{L}])`) ?? take(`(?<![\\p{L}])(${one}) paid(?![\\p{L}])`);
  const without = take(`(?<![\\p{L}])(?:without|except|not) (${list})(?![\\p{L}])`);
  const only = without ? undefined : take(`(?<![\\p{L}])only (${list})(?![\\p{L}])`);
  const inside = only && all(only);
  const out = without ? all(without) : inside ? people.map((p) => p.id).filter((id) => !inside.includes(id)) : null;

  // "2 coffees 180": the bill is the largest number, the other one belongs to the title.
  let amount = 0, at: RegExpExecArray | null = null;
  const numbers = /(?:₹|\brs\.?)?\s*(\d[\d,]*(?:\.\d{1,2})?)(k)?(?![\p{L}\d])/giu;
  for (let m = numbers.exec(rest); m; m = numbers.exec(rest)) {
    const v = Math.round(parseFloat(m[1]!.replace(/,/g, "")) * (m[2] ? 1000 : 1) * 100);
    if (v > amount) [amount, at] = [v, m];
  }
  if (at) rest = `${rest.slice(0, at.index)} ${rest.slice(at.index + at[0].length)}`;
  const title = rest.replace(/[,;]+/g, " ").replace(/\s+/g, " ").trim().replace(/^for /i, "");
  const more = /(?<!\p{L})(with|each|half|rest|split|shared?|between|among|plus|percent|owes?|had|my|our)(?!\p{L})|%|\bi\b|\bme\b/iu.test(title);
  return { title: title.charAt(0).toUpperCase() + title.slice(1), amount, payer: by ? ids.get(by.toLowerCase())! : null, out, sure: !more };
}
