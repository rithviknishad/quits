/** One expense: who pays what and why, and every part of it a tap away from being changed. */
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowUp, Plus, ReceiptText } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Busy, Oops, Trouble } from "@/components/page";
import { api, type Expense } from "@/lib/api";
import { paise, plain } from "@/lib/amount";
import { dropDish, putCharge, putDish, type Dish } from "@/lib/dishes";
import { offer } from "@/lib/undo";
import { day, giving, lower, money, people, upper } from "@/lib/format";
import type { Scene } from "@/stage/stage";
import { Actions, Bar, Hint, Say, Sum, When, Word, Zoom, type Ctx, type Show } from "./frame";
import { Chips, counts, crowd, MANY, payersOf, portion, sharesOf } from "./group-parts";

/** The version each expense was last seen or saved with, shared by the views that change it. */
const versions = new Map<string, number>();
async function send(id: string, body: object) {
  const n = await api<Expense>(`/expenses/${id}`, { method: "PATCH", body: { version: versions.get(id), ...body } });
  versions.set(id, n.version);
  return n;
}
export function offerUndo(was: Expense, fresh: () => Promise<unknown>) {
  const payers = payersOf(was);
  const back = { title: was.title, at: was.at, amount: was.amount, shares: sharesOf(was), ...(payers.length === 1 && { payer: payers[0] }), ...(was.bill && { bill: was.bill }) };
  offer("Changed", "Undo", () => void send(was.id, back).catch((e: Error) => toast.error(e.message)).then(fresh));
}

/** An expense and the way to change it. Everything that changes can be undone. */
function useExpense({ g, fresh }: Pick<Ctx, "g" | "fresh">, id: string) {
  const known = g.expenses.find((e) => e.id === id);
  const query = useQuery({ queryKey: ["group", g.id, "expense", id, g.version], queryFn: () => api<Expense>(`/expenses/${id}`), initialData: known });
  const e = query.data;
  // Somebody's own changes wait for each other: each goes out with the version the one before came back with.
  // Otherwise a second drag, faster than the server, would clash with the first.
  const line = { id: `expense-${id}` }, going = useRef(0), rested = useRef<() => void>(undefined);
  if (e) versions.set(id, Math.max(versions.get(id) ?? 0, e.version));
  const change = useMutation({
    scope: line,
    mutationFn: (body: object) => send(id, body),
    onMutate: () => { going.current++; return e; },
    onSuccess: (_, __, was) => was && offerUndo(was, fresh),
    onError: (err) => toast.error(err.message),
    onSettled: async () => {
      going.current--;
      await fresh();
      if (!going.current) rested.current?.();
    },
  });
  return { e, error: query.error, change, line, rested };
}

const Dots = ({ who, g }: { who: number[]; g: Ctx["g"] }) => (
  <span aria-hidden className="grid w-9 shrink-0 grid-cols-3 gap-0.5">{g.members.filter((m) => who.includes(m.id)).slice(0, 9).map((m) => <i key={m.id} className="size-2.5 rounded-full" style={{ background: `var(--p${m.position % 12})` }} />)}</span>
);

export function Split({ g, me, names, all, cash, id, fresh_, go, home, fresh, children }: Ctx & { id: string; fresh_?: boolean; children: Show }) {
  const { e, error, change, line, rested } = useExpense({ g, fresh }, id);
  const [look, setLook] = useState<number>();
  const [choosing, setChoosing] = useState(false);
  const [hand, setHand] = useState<Record<number, number>>();
  const [text, setText] = useState("");
  const [said, setSaid] = useState("");
  const [zoom, setZoom] = useState(false);
  const [sure, setSure] = useState(false);
  const moved = useRef<Record<number, number>>(undefined);
  rested.current = () => { moved.current = undefined; setHand(undefined); };
  const tell = useMutation({ scope: line, mutationFn: () => api<{ say: string; expense: Expense }>(`/expenses/${id}/tell`, { body: { text } }), onSuccess: async (r) => { versions.set(id, r.expense.version); setSaid(r.say); setText(""); setLook(undefined); await fresh(); } });
  const drop = useMutation({
    mutationFn: () => api(`/expenses/${id}`, { method: "DELETE" }),
    onSuccess: async () => {
      home();
      await fresh();
      offer(`${e!.title} is removed`, "Bring back", () => void api(`/expenses/${id}/restore`, { method: "POST" }).then(fresh));
    },
    onError: (err) => { toast.error(err.message); void fresh(); },
  });
  const shares = useMemo(() => hand ?? (e ? sharesOf(e) : {}), [hand, e]);
  const payers = useMemo(() => (e ? payersOf(e) : []), [e]);
  const single = payers.length === 1, paid = e?.kind === "payment", mine = !!e && single && e.amount > 0;
  const scene = useMemo<Scene>(() => {
    const folk = crowd(g, names, e?.parts.map((p) => p.member) ?? []);
    if (paid) return { at: "line", currency: g.currency, people: folk, pay: { payer: payers[0]!, to: +Object.keys(shares)[0]! } };
    // By dish, the shares follow from who had what, so there is nothing to drag.
    return { at: "plate", currency: g.currency, people: folk, amount: e?.amount ?? 0, title: e?.title ?? "", shares, payers, marked: look, choosing, handles: mine && !e?.bill };
  }, [g, names, e, shares, payers, look, choosing, paid, mine]);
  if (error && !e) return <Trouble error={error} />;
  if (!e) return <Busy />;
  const watched = look ?? g.me, theirs = shares[watched] ?? 0, who = people(payers.map((p) => names.get(p)!), all);
  const row = "flex min-h-13 w-full items-center gap-3 py-1.5 text-left";
  const own = e.bill && look !== undefined ? e.bill.items.map((i, n) => ({ i, n })).filter(({ i }) => i.who.includes(look)) : null;
  const extra = own ? theirs - own.reduce((t, { i }) => t + portion(g, i, look!), 0) : 0;
  const people_ = (ids: number[]) => upper(people(g.members.filter((m) => ids.includes(m.id)).map((m) => names.get(m.id)!), all));

  return (
    <>
      {children({
        bar: (
          <Bar title={fresh_ ? g.name : e.title} onClose={home}>
            {!!e.photos.length && <button type="button" aria-label="Show the bill" onClick={() => setZoom(true)} className="grid size-11 place-items-center rounded-full"><ReceiptText className="size-5.5" /></button>}
          </Bar>
        ),
        small: paid ? `${upper(who)} paid ${lower(names.get(+Object.keys(shares)[0]!) ?? "")}` : watched === g.me ? "Your share" : `${names.get(watched)}'s share`,
        sum: cash(paid ? e.amount : theirs),
        scene,
        onTap: paid ? undefined : (m) => {
          if (choosing) { setChoosing(false); change.mutate({ payer: m }); return; }
          setLook(look === m ? undefined : m);
        },
        onShare: (a, b, v, done) => {
          const now = moved.current ?? sharesOf(e), next = { ...now, [a]: v, [b]: now[a]! + now[b]! - v };
          if (done) {
            if (moved.current) change.mutate({ shares: next });
            return;
          }
          moved.current = next;
          setHand(next);
        },
        bottom: paid ? (
          <><Hint>{day(e.at)}{e.by && `, added by ${e.by}`}</Hint><Actions><button type="button" className="big quiet" disabled={drop.isPending} onClick={() => drop.mutate()}>{fresh_ ? "Undo" : "Didn't happen"}</button><button type="button" className="big fill flex-1" onClick={home}>Done</button></Actions></>
        ) : (
          <>
            <p className="flex flex-wrap items-center gap-2 px-1.5 text-lg">
              {fresh_ && <b className="font-semibold">Saved.</b>}
              {single ? <Word on={choosing} label={`${upper(who)} paid. Change who paid`} onClick={() => setChoosing(!choosing)}>{upper(who)}</Word> : <span>{upper(who)}</span>} {e.amount < 0 ? "received it," : "paid,"} <When at={new Date(e.at)} onChange={(d) => change.mutate({ at: d.toISOString() })} />
            </p>
            {choosing && <><Hint>Tap whoever paid.</Hint>{g.members.length > MANY && <Chips members={g.members.filter((m) => !m.left)} names={names} on={payers} onTap={(m) => { setChoosing(false); change.mutate({ payer: m }); }} first={Object.keys(shares).map(Number)} />}</>}
            <div className="px-1.5">
              {own ? (
                <ul aria-label={`What ${names.get(look!)} had`} className="divide-border border-border num divide-y border-y">
                  {!own.length && <li className={row}>Nothing on this one.</li>}
                  {own.map(({ i, n }) => <li key={n} className={row}><span className="min-w-0 flex-1 truncate font-semibold">{i.name}</span><span className="text-soft-foreground text-sm">{i.who.length > 1 ? `${money(i.amount, g.currency)} ÷ ${i.who.length}` : ""}</span><span className="font-semibold">{cash(Math.round(portion(g, i, look!) / 100) * 100)}</span></li>)}
                  {Math.abs(extra) >= 100 && <li className={row}><span className="flex-1">{extra > 0 ? "Tax and charges" : "Discount"}</span><span className="font-semibold">{cash(Math.round(extra / 100) * 100)}</span></li>}
                </ul>
              ) : e.bill ? (
                <ul aria-label="What was on it" className="divide-border border-border num divide-y border-y">
                  {e.bill.items.map((i, n) => (
                    <li key={n}><button type="button" disabled={!mine} onClick={() => go({ at: "dish", id, n })} className={row}><Dots who={i.who} g={g} /><span className="min-w-0 flex-1 leading-tight"><span className="block truncate font-semibold">{i.qty > 1 ? `${i.qty} × ` : ""}{i.name}</span><span className="text-soft-foreground block truncate text-sm">{people_(i.who)}{i.how === "learned" ? ", as usual" : i.how === "small" ? ", too small to ask" : ""}</span></span><span className="font-semibold">{cash(i.amount)}</span></button></li>
                  ))}
                  {e.bill.charges.map((c, n) => <li key={`c${n}`}><button type="button" disabled={!mine} onClick={() => go({ at: "dish", id, n, charge: true })} className={row}><span className="min-w-0 flex-1 leading-tight"><span className="block truncate">{c.name}</span>{!!c.on.length && <span className="text-soft-foreground block truncate text-sm">only on {c.on.join(", ").toLowerCase()}</span>}</span><span>{cash(c.amount)}</span></button></li>)}
                </ul>
              ) : (
                <ul aria-label="Who pays what" className="divide-border border-border num divide-y border-y">
                  {g.members.filter((m) => shares[m.id]).map((m) => <li key={m.id}><button type="button" disabled={!mine} onClick={() => go({ at: "hand", edit: e })} className={row}><i aria-hidden className="size-3 shrink-0 rounded-full" style={{ background: `var(--p${m.position % 12})` }} /><span className="min-w-0 flex-1 truncate font-semibold">{names.get(m.id)}</span><span className="font-semibold">{cash(shares[m.id]!)}</span></button></li>)}
                </ul>
              )}
              {mine && !own && <button type="button" onClick={() => go({ at: "dish", id, n: null })} className="flex min-h-13 w-full items-center gap-2 font-semibold"><Plus className="size-5" /> Something only some of you had</button>}
              {own && <button type="button" onClick={() => setLook(undefined)} className="min-h-12 w-full text-left font-semibold underline underline-offset-4">Show everything</button>}
            </div>
            <div aria-live="polite">{(tell.isPending || said) && <Hint>{tell.isPending ? "Thinking…" : said}</Hint>}</div>
            {me.reads && (
              <form className="flex gap-2" onSubmit={(ev) => { ev.preventDefault(); if (text.trim()) tell.mutate(); }}>
                <input aria-label="Or say what's wrong" value={text} maxLength={500} onChange={(ev) => setText(ev.target.value)} placeholder="Or say what's wrong" enterKeyHint="send" className="border-input placeholder:text-placeholder-foreground h-12 min-w-0 flex-1 rounded-2xl border bg-transparent px-4" />
                <button aria-label="Send" disabled={!text.trim() || tell.isPending} className="big quiet size-12 min-h-0 px-0"><ArrowUp className="size-5" /></button>
              </form>
            )}
            <Oops error={tell.error} />
            <Actions>
              <button type="button" className="big quiet" disabled={drop.isPending} onClick={() => (fresh_ || sure ? drop.mutate() : setSure(true))}>{fresh_ ? "Undo" : sure ? "Really remove" : "Remove"}</button>
              {mine && !sure && <button type="button" className="big quiet" disabled={change.isPending || tell.isPending} onClick={() => go({ at: "hand", edit: e })}>Edit</button>}
              <button type="button" className="big fill flex-1" onClick={home}>Done</button>
            </Actions>
          </>
        ),
      })}
      {zoom && <Zoom photos={e.photos} onClose={() => setZoom(false)} />}
    </>
  );
}

/** One line of a bill, by hand: tap whoever had it, type what it cost. */
export function DishView({ g, names, all, cash, id, n, charge, go, fresh, children }: Ctx & { id: string; n: number | null; charge?: boolean; children: Show }) {
  const { e, error, change } = useExpense({ g, fresh }, id);
  const line = n === null ? null : charge ? e?.bill?.charges[n] : e?.bill?.items[n], dish = !charge && line ? (line as Dish) : null;
  const [name, setName] = useState(line?.name ?? "");
  const [sum, setSum] = useState(line ? plain(Math.abs(line.amount)) : "");
  const [who, setWho] = useState<number[]>(dish?.who ?? []);
  const here = useMemo(() => g.members.filter((m) => !m.left || e?.parts.some((p) => p.member === m.id)), [g, e]);
  const amount = paise(sum) * (line && line.amount < 0 ? -1 : 1), title = name.trim() || (charge ? "Charge" : "Something extra");
  const scene = useMemo<Scene>(
    () => ({ at: "bill", currency: g.currency, people: crowd(g, names, here.map((m) => m.id)), photo: e?.photos[0] && `/api/v1/photos/${e.photos[0]}`, words: e?.title, ...(charge ? {} : { lit: who }), ticket: { name: title, amount } }),
    [g, names, here, e, who, title, amount, charge],
  );
  if (error && !e) return <Trouble error={error} />;
  if (!e) return <Busy />;
  const back = () => go({ at: "expense", id });
  const now = { amount: e.amount, bill: e.bill, sharers: Object.keys(sharesOf(e)).map(Number) };
  const next = charge ? putCharge(now, n!, { ...e.bill!.charges[n!]!, name: title, amount }) : putDish(now, n, { name: title, qty: dish?.qty ?? 1, amount, who, how: dish && dish.name === title && String(dish.who) === String(who) ? dish.how : dish?.how === "rest" ? "rest" : "hand" }, g.currency);
  const without = n === null ? null : charge ? putCharge(now, n, null) : dropDish(now, n, g.currency);
  const problem = amount && "problem" in next ? next.problem : "", total = "amount" in next && next.amount !== e.amount ? next.amount : 0;
  const ready = !!amount && !problem && (charge || who.length > 0);
  const save = (to: typeof next | null) => {
    if (!to || "problem" in to) return;
    void change.mutateAsync({ bill: to.bill, amount: to.amount }).then(back, () => {});
  };
  const chosen = here.filter((m) => who.includes(m.id)).map((m) => names.get(m.id)!);
  return children({
    bar: <Bar title={n === null ? e.title : `${e.title}, one line`} onClose={back} />,
    top: (
      <>
        <Sum next="dish-name" form="dish" focus={n === null} label="How much was it?" sign={money(0, g.currency).slice(0, -1)} value={sum} onChange={setSum} />
        <input id="dish-name" form="dish" aria-label="What was it?" value={name} maxLength={60} onChange={(ev) => setName(ev.target.value)} placeholder="Beer" autoComplete="off" autoCapitalize="sentences" enterKeyHint="done" className="focus:border-foreground border-strong-border placeholder:text-placeholder-foreground h-11 w-full border-b-2 bg-transparent text-xl font-semibold outline-none" />
      </>
    ),
    scene,
    onTap: charge ? undefined : (m) => setWho((w) => (w.includes(m) ? w.filter((x) => x !== m) : [...w, m])),
    bottom: (
      <form id="dish" className="flex flex-1 flex-col gap-3" onSubmit={(ev) => { ev.preventDefault(); if (ready) save(next); }}>
        {charge ? <Hint>It goes along with what everybody had.</Hint> : (
          <>
            <Say>Who had it?</Say>
            <p className="flex flex-wrap items-center gap-2 px-1.5"><span className="text-soft-foreground">Tap their faces.</span><Word on={who.length === now.sharers.length} onClick={() => setWho(who.length === now.sharers.length ? [] : now.sharers)}>{now.sharers.length === here.length ? "Everyone" : "All of them"}</Word></p>
            {here.length > MANY && <Chips members={here} names={names} on={who} onTap={(m) => setWho((w) => (w.includes(m) ? w.filter((x) => x !== m) : [...w, m]))} first={now.sharers} />}
          </>
        )}
        {!!problem && <p role="alert" className="px-1.5 text-(--bad)">{problem}</p>}
        {ready && !!total && <Hint>The total becomes {cash(total)}.</Hint>}
        <Actions>
          {without && !("problem" in without) && <button type="button" className="big quiet" disabled={change.isPending} onClick={() => save(without)}>Take it off</button>}
          <button className="big fill flex-1" disabled={!ready || change.isPending}>{!amount ? "How much was it?" : charge ? "Save" : chosen.length ? giving(chosen, all, Object.values(counts(g, who)).every((c) => c === 1) ? cash(Math.round(amount / chosen.length / 100) * 100) : "") : "Tap at least one face"}</button>
        </Actions>
      </form>
    ),
  });
}
