import { Copy, Share2 } from "lucide-react";
import { Row } from "@/components/page";
import type { Expense, Group } from "@/lib/api";
import { copy } from "@/lib/copy";
import { lower, money, people, upper } from "@/lib/format";
import type { Person } from "@/stage/stage";

export type Names = Map<number, string>;

/** Who sits at the table, with the person looking called You. Large groups show whoever has something open. */
export function crowd(g: Group, names: Names, also: number[] = [], most = 99): Person[] {
  const here = g.members.filter((m) => !m.left || also.includes(m.id));
  const shown = here.length <= most ? here : [...here].sort((a, b) => Number(b.id === g.me) - Number(a.id === g.me) || Math.abs(b.balance) - Math.abs(a.balance)).slice(0, most).sort((a, b) => a.position - b.position);
  return shown.map((m) => ({ id: m.id, name: names.get(m.id)!, seat: m.position, balance: m.balance }));
}

/** More people than faces can be told apart by: then their names are there to tap as well. */
export const MANY = 8;
export function Chips({ members, names, on, onTap, first = [] }: { members: Group["members"]; names: Names; on: number[]; onTap: (id: number) => void; first?: number[] }) {
  const order = [...members].sort((a, b) => Number(first.includes(b.id)) - Number(first.includes(a.id)));
  return (
    <ul className="flex flex-wrap gap-2 px-1.5">
      {order.map((m) => {
        const lit = on.includes(m.id), colour = `var(--p${m.position % 12})`;
        return <li key={m.id}><button type="button" aria-pressed={lit} onClick={() => onTap(m.id)} className={`flex min-h-10 items-center gap-2 rounded-full border-2 px-3.5 font-semibold ${lit ? "text-(--on-person)" : "text-soft-foreground"}`} style={{ borderColor: colour, background: lit ? colour : "transparent" }}>{names.get(m.id)}</button></li>;
      })}
    </ul>
  );
}

/** The sets of people who most often share something here, for one tap instead of many. */
export function circles(g: Group, here: number[]): number[][] {
  const count = new Map<string, number>();
  for (const e of g.expenses) {
    if (e.kind !== "spent") continue;
    const who = e.parts.filter((p) => p.share && here.includes(p.member)).map((p) => p.member).sort((a, b) => a - b);
    if (who.includes(g.me) && who.length > 1 && who.length < here.length) count.set(who.join(), (count.get(who.join()) ?? 0) + 1);
  }
  return [...count].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k]) => k.split(",").map(Number));
}

/** How many people everybody counts as, for these. Somebody who counts as none still counts as one once picked. */
export const counts = (g: Group, ids: number[]): Record<number, number> => Object.fromEntries(ids.map((id) => [id, g.members.find((m) => m.id === id)?.weight || 1]));
/** Who is in it when nobody says anything. */
export const byDefault = (g: Group): number[] => {
  const here = g.members.filter((m) => !m.left), some = here.filter((m) => m.weight > 0);
  return (g.usual.length ? g.usual : (some.length ? some : here).map((m) => m.id));
};
/** One person's part of a dish. */
export const portion = (g: Group, i: { amount: number; who: number[] }, id: number) => {
  const c = counts(g, i.who);
  return (i.amount * c[id]!) / Object.values(c).reduce((a, b) => a + b, 0);
};

export const payersOf = (e: Expense) => e.parts.filter((p) => p.paid).map((p) => p.member);
export const sharesOf = (e: Expense) => Object.fromEntries(e.parts.filter((p) => p.share).map((p) => [p.member, p.share])) as Record<number, number>;

export function ExpenseRow({ e, g, names, onClick }: { e: Expense; g: Group; names: Names; onClick: () => void }) {
  const payers = payersOf(e), mine = e.parts.find((p) => p.member === g.me)?.share ?? 0;
  const seat = g.members.find((m) => m.id === payers[0])?.position ?? 0;
  const who = people(payers.map((p) => names.get(p)!), [...names.values()]);
  if (e.kind === "payment") {
    const to = names.get(e.parts.find((p) => p.share)?.member ?? 0) ?? "somebody";
    return <Row onClick={onClick} dot={seat} title={`${upper(who)} paid ${lower(to)}`} detail="payment" value={money(e.amount, g.currency)} />;
  }
  return (
    <Row onClick={onClick} dot={seat} title={e.title} detail={`${upper(who)} ${e.amount < 0 ? "received" : "paid"}${e.bill ? ", split by dish" : ""}`} value={money(e.amount, g.currency)} note={mine ? `your share ${money(mine, g.currency)}` : "you're not in it"} />
  );
}

export function Invite({ g }: { g: Group }) {
  const text = `Join ${g.name} on Quits. Open the link and tap your name.`;
  return (
    <div className="flex gap-2">
      {"share" in navigator && <button type="button" className="big fill flex-1" onClick={() => void navigator.share({ text, url: g.link }).catch(() => {})}><Share2 className="size-5" /> Send the link</button>}
      <button type="button" className={"share" in navigator ? "big quiet" : "big fill flex-1"} onClick={() => void copy(g.link, "Link copied")}><Copy className="size-5" /> Copy{!("share" in navigator) && " the link"}</button>
    </div>
  );
}
