import { Copy, Share2 } from "lucide-react";
import { toast } from "sonner";
import { Row } from "@/components/page";
import type { Expense, Group } from "@/lib/api";
import { lower, money, people, upper } from "@/lib/format";
import type { Person } from "@/stage/stage";

export type Names = Map<number, string>;

/** Who sits at the table, with the person looking called You. Large groups show whoever has something open. */
export function crowd(g: Group, names: Names, also: number[] = [], most = 99): Person[] {
  const here = g.members.filter((m) => !m.left || also.includes(m.id));
  const shown = here.length <= most ? here : [...here].sort((a, b) => Number(b.id === g.me) - Number(a.id === g.me) || Math.abs(b.balance) - Math.abs(a.balance)).slice(0, most).sort((a, b) => a.position - b.position);
  return shown.map((m) => ({ id: m.id, name: names.get(m.id)!, seat: m.position, balance: m.balance }));
}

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

/** What one person is paying for, and why. */
export function why(e: Expense, id: number, names: Names, currency: string): string {
  const name = names.get(id)!, share = e.parts.find((p) => p.member === id)?.share ?? 0;
  if (!share) return `${name} had nothing on this one.`;
  if (!e.bill) return `${name}: ${money(share, currency)}.`;
  let own = 0;
  const parts = e.bill.items
    .filter((i) => i.who.includes(id))
    .map((i) => {
      own += i.amount / i.who.length;
      return { text: `${i.name.toLowerCase()} ${money(Math.round(i.amount / i.who.length / 100) * 100, currency)}`, v: i.amount / i.who.length };
    })
    .sort((a, b) => b.v - a.v);
  const shown = parts.slice(0, 6).map((p) => p.text), rest = Math.round((share - own) / 100) * 100;
  if (parts.length > 6) shown.push(`${parts.length - 6} more`);
  if (Math.abs(rest) >= 100) shown.push(rest > 0 ? `tax and charges ${money(rest, currency)}` : `discount ${money(-rest, currency)}`);
  return `${name}: ${shown.join(", ")}.`;
}

/** How the split came about, in a sentence or two. */
export function story(e: Expense, names: Names, all: string[]): string {
  if (!e.bill) {
    const shares = Object.values(sharesOf(e)), even = Math.max(...shares) - Math.min(...shares) <= 100;
    return `${even ? "Split evenly between" : "Split by hand between"} ${people(Object.keys(sharesOf(e)).map((m) => names.get(+m)!), all)}.`;
  }
  const own = e.bill.items.filter((i) => ["asked", "said", "learned", "named"].includes(i.how));
  const said = own.slice(0, 3).map((i) => `${i.name}: ${people(i.who.map((m) => names.get(m)!), all)}.`);
  if (own.length > 3) said.push(`${own.length - 3} more dishes are somebody's own.`);
  if (own.length < e.bill.items.length) said.push(own.length ? "The rest is shared." : "Shared by everyone.");
  return `${said.join(" ")} Tap a face to see why.`;
}

async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(what);
  } catch {
    toast.error("Copying isn't allowed here. Select the text instead.");
  }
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
