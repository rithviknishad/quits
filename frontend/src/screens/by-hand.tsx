/** An expense without any AI: how much, what for, who paid, who shares it. Every number can be typed. */
import { useMutation } from "@tanstack/react-query";
import { ReceiptText, X } from "lucide-react";
import { useCallback, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Oops } from "@/components/page";
import { api, type Expense, type Scan } from "@/lib/api";
import { digits, paise, plain } from "@/lib/amount";
import { lower, money, people, upper } from "@/lib/format";
import { parse } from "@/lib/parse";
import * as queue from "@/lib/queue";
import { fill, split } from "@/lib/share";
import { offer } from "@/lib/undo";
import type { Scene } from "@/stage/stage";
import { offerUndo } from "./expense";
import { Actions, Bar, Hint, Sum, When, Word, Zoom, type Ctx, type Show } from "./frame";
import { byDefault, Chips, circles, counts, crowd, MANY, payersOf, sharesOf } from "./group-parts";


export function ByHand({ g, me, names, all, cash, edit, scan, go, home, fresh, children }: Ctx & { edit?: Expense; scan?: Scan; children: Show }) {
  const old = useMemo(() => edit && sharesOf(edit), [edit]);
  const here = useMemo(() => g.members.filter((m) => !m.left || old?.[m.id]), [g, old]);
  // Evenly means by heads: a couple that counts as two has two shares.
  const equal = useCallback((ids: number[]) => counts(g, ids), [g]);
  const everyone = useMemo(() => here.filter((m) => !m.left).map((m) => m.id), [here]);
  const [sum, setSum] = useState(edit ? plain(edit.amount) : scan?.total ? plain(scan.total) : "");
  const [title, setTitle] = useState(edit?.title ?? scan?.title ?? "");
  const [payer, setPayer] = useState(edit ? payersOf(edit)[0]! : g.me);
  const [at, setAt] = useState(() => (edit ? new Date(edit.at) : new Date()));
  const [weights, setWeights] = useState<Record<number, number>>(() => {
    if (!old) return equal(byDefault(g));
    const ids = Object.keys(old).map(Number), heads = split(edit!.amount, equal(ids), payersOf(edit!)[0]);
    return ids.every((id) => Math.abs((heads[id] ?? 0) - old[id]!) <= 100) ? equal(ids) : old;
  });
  // What was typed next to a name. Everybody else shares the rest.
  const [typed, setTyped] = useState<Record<number, string>>({});
  const [open, setOpen] = useState(!!edit && !edit.bill);
  const [choosing, setChoosing] = useState(false);
  const [touched, setTouched] = useState(false);
  const [zoom, setZoom] = useState(false);

  const amount = paise(sum);
  const fixed = useMemo(() => Object.fromEntries(Object.entries(typed).map(([id, t]) => [id, paise(t)])) as Record<number, number>, [typed]);
  const { shares, left } = useMemo(() => fill(amount, weights, fixed, payer), [amount, weights, fixed, payer]);
  const inside = here.filter((m) => weights[m.id]! > 0), heads = equal(inside.map((m) => m.id)), rate = inside.length ? weights[inside[0]!.id]! / heads[inside[0]!.id]! : 1;
  const simple = !Object.keys(typed).length && inside.every((m) => Math.abs(weights[m.id]! / heads[m.id]! - rate) < 1e-9);
  // Without an amount the plate shows who is in, in equal slices.
  const plate = useMemo(() => (amount ? shares : inside.length ? split(100_00 * inside.length, weights, payer) : {}), [amount, shares, weights]); // eslint-disable-line
  const scene = useMemo<Scene>(
    () => ({ at: "plate", currency: g.currency, people: crowd(g, names, Object.keys(old ?? {}).map(Number)), amount, title: title.trim(), shares: plate, payers: [payer], choosing, handles: amount > 0 && !left }),
    [g, names, old, amount, title, plate, payer, choosing, left],
  );

  // The names this group uses most, so the usual things need no typing.
  const usual = useMemo(() => {
    const count = new Map<string, number>();
    for (const e of g.expenses) if (e.kind === "spent" && e.title.length < 18) count.set(e.title, (count.get(e.title) ?? 0) + 1);
    return [...count].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([t]) => t);
  }, [g.expenses]);
  // The people who are usually out together, and everybody: whole tables in one tap.
  const tables = useMemo(() => {
    const ids = here.filter((m) => !m.left).map((m) => m.id);
    return [...circles(g, ids), ids].map((who) => ({ who, key: who.join(), label: upper(people(who.map((id) => names.get(id)!), all)) }));
  }, [g, here, names, all]);
  // "Cab 640, Meera paid" in the title: offered, never done behind somebody's back.
  const said = useMemo(() => parse(title, here, g.me), [title, here, g.me]);
  const found = !edit && (said.amount > 0 || said.payer !== null || said.out !== null);
  const use = () => {
    if (said.amount) setSum(plain(said.amount));
    if (said.payer !== null) setPayer(said.payer);
    if (said.out) set(equal(everyone.filter((id) => !said.out!.includes(id))));
    setTitle(said.title);
  };

  const set = (w: Record<number, number>) => {
    setWeights(w);
    setTyped((t) => Object.fromEntries(Object.entries(t).filter(([id]) => w[+id])));
    setTouched(true);
  };
  const toggle = (id: number) => {
    const w = { ...weights };
    if (w[id]) delete w[id];
    else w[id] = inside.length ? rate * equal([id])[id]! : equal([id])[id]!;
    set(w);
  };
  const write = (next: Record<number, string>) => { setTyped(next); setTouched(true); };
  const release = (id: number) => write(Object.fromEntries(Object.entries(typed).filter(([k]) => +k !== id)));

  const saving = useRef(false);
  const change = useMutation({
    onError: () => void (saving.current = false),
    mutationFn: () => api<Expense>(`/expenses/${edit!.id}`, { method: "PATCH", body: { version: edit!.version, title: title.trim() || edit!.title, at: at.toISOString(), ...(amount !== edit!.amount && { amount }), ...(payer !== payersOf(edit!)[0] && { payer, amount }), ...((touched || (!edit!.bill && amount !== edit!.amount)) && { shares }) } }),
    onSuccess: async () => { await fresh(); offerUndo(edit!, fresh); go({ at: "expense", id: edit!.id }); },
  });
  const save = async () => {
    if (!amount || left || !inside.length || saving.current) return;
    saving.current = true; // a second Enter is not a second expense
    if (edit) return change.mutate();
    const name = title.trim() || "Something";
    const key = await queue.add({ group: g.id, kind: "expense", at: +at, body: { title: name, amount, payer, ...(simple ? { weights } : { shares }), ...(scan && { scan: scan.id }) } });
    home();
    offer(`${name}, ${cash(amount)}`, "Undo", () => void (async () => {
      const done = queue.peek().done[key];
      if (done && "expense" in done) await api(`/expenses/${done.expense.id}`, { method: "DELETE" });
      else await queue.remove(key);
      await fresh();
    })().catch((e: Error) => toast.error(e.message)));
  };
  const about = !inside.length ? "Nobody yet" : simple ? (inside.length === 1 ? `All for ${lower(names.get(inside[0]!.id)!)}` : `Evenly, ${people(inside.map((m) => names.get(m.id)!), all).replace(/^You\b/, "you")}`) + (inside.some((m) => heads[m.id] !== 1) && inside.length > 1 ? `. ${inside.filter((m) => heads[m.id] !== 1).map((m) => `${names.get(m.id)} ${m.id === g.me ? "count" : "counts"} as ${heads[m.id]}`).join(", ")}` : "") : "Not evenly";

  return (
    <>
      {children({
        bar: <Bar title={edit ? `Change ${edit.title}` : g.name} onClose={edit ? () => go({ at: "expense", id: edit.id }) : home}>{scan && !!scan.photos.length && <button type="button" onClick={() => setZoom(true)} aria-label="Show the photo" className="grid size-11 place-items-center rounded-full"><ReceiptText className="size-5.5" /></button>}</Bar>,
        top: (
          <>
            <Sum next="what-for" form="by-hand" focus={!edit} label="How much?" sign={money(0, g.currency).slice(0, -1)} value={sum} onChange={setSum} />
            <input id="what-for" form="by-hand" aria-label="What for?" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} placeholder="What for?" autoComplete="off" autoCapitalize="sentences" enterKeyHint="done" className="focus:border-foreground border-strong-border placeholder:text-placeholder-foreground h-11 w-full border-b-2 bg-transparent text-xl font-semibold outline-none" />
            {found ? (
              <span className="flex flex-wrap gap-2 text-[0.9375rem]">
                <Word onClick={use}>Use {[said.amount && cash(said.amount), said.payer !== null && `${names.get(said.payer)} paid`, said.out && `without ${people(said.out.map((id) => names.get(id)!), all)}`].filter(Boolean).join(", ")}</Word>
                {!said.sure && me.reads && !!said.amount && <Word onClick={() => void queue.add({ group: g.id, kind: "sentence", text: title.trim() }).then((key) => go({ at: "sent", key }))}>Let Claude read it</Word>}
              </span>
            ) : !title && !!usual.length && <span className="flex flex-wrap gap-2 text-[0.9375rem]">{usual.map((t) => <Word key={t} onClick={() => setTitle(t)}>{t}</Word>)}</span>}
          </>
        ),
        scene,
        onTap: (id) => { if (choosing) { setPayer(id); setChoosing(false); } else toggle(id); },
        onShare: (a, b, v) => write({ ...typed, [a]: plain(v), [b]: plain(shares[a]! + shares[b]! - v) }),
        bottom: (
          <form id="by-hand" className="flex flex-1 flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void save(); }}>
            <p className="flex flex-wrap items-center gap-2 px-1.5 text-lg"><Word on={choosing} label={`${names.get(payer)} paid. Change who paid`} onClick={() => setChoosing(!choosing)}>{names.get(payer)}</Word> paid, <When at={at} onChange={setAt} /></p>
            {choosing ? (
              <><Hint>Tap whoever paid.</Hint>{here.length > MANY && <Chips members={here} names={names} on={[payer]} onTap={(id) => { setPayer(id); setChoosing(false); }} first={g.usual} />}</>
            ) : (
              <>
                {tables.length > 1 && <p aria-label="Who shares it" role="group" className="flex flex-wrap gap-2 px-1.5">{tables.map((t) => <Word key={t.key} on={inside.map((m) => m.id).sort((a, b) => a - b).join() === t.key.split(",").map(Number).sort((a, b) => a - b).join()} onClick={() => set(equal(t.who))}>{t.label}</Word>)}</p>}
                <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-12 items-center justify-between gap-3 px-1.5 text-left text-lg"><span>{about}</span><span className="shrink-0 font-semibold underline underline-offset-4">{open ? "Close" : "Type amounts"}</span></button>
                {edit?.bill && open && <Hint>This one is split by dish. Amounts typed here replace that.</Hint>}
                {open ? (
                  <ul className="divide-border border-border divide-y border-y px-1.5">
                    {here.map((m) => {
                      const on = !!weights[m.id], name = names.get(m.id)!, set_ = typed[m.id] !== undefined;
                      return (
                        <li key={m.id} className="flex min-h-13 items-center gap-2">
                          <button type="button" role="checkbox" aria-checked={on} onClick={() => toggle(m.id)} className="flex min-h-13 min-w-0 flex-1 items-center gap-3 text-left">
                            <i aria-hidden className="size-6 shrink-0 rounded-full border-2" style={{ borderColor: `var(--p${m.position % 12})`, background: on ? `var(--p${m.position % 12})` : "transparent" }} />
                            <span className={`truncate font-semibold ${on ? "" : "text-soft-foreground"}`}>{name}</span>
                          </button>
                          {on ? (
                            <>
                              {set_ && <button type="button" aria-label={`Let ${name} share the rest`} onClick={() => release(m.id)} className="text-soft-foreground grid size-9 place-items-center"><X className="size-4" /></button>}
                              <input aria-label={`${name} pays`} inputMode="decimal" autoComplete="off" value={set_ ? typed[m.id] : plain(shares[m.id] ?? 0)} onFocus={(e) => e.target.select()} onChange={(e) => write({ ...typed, [m.id]: digits(e.target.value) })} className={`num h-10 w-28 rounded-xl border bg-transparent px-3 text-right ${set_ ? "border-foreground font-semibold" : "border-strong-border"}`} />
                            </>
                          ) : <span className="text-soft-foreground text-sm">not in it</span>}
                        </li>
                      );
                    })}
                  </ul>
                ) : here.length > MANY ? <Chips members={here} names={names} on={inside.map((m) => m.id)} onTap={toggle} first={g.usual} /> : <Hint>Tap a face to leave somebody out.</Hint>}
              </>
            )}
            {!!amount && !!left && (
              <p role="alert" className="flex flex-wrap items-center gap-2 px-1.5 text-(--bad)">{left > 0 ? `${cash(left)} isn't anybody's yet.` : `That's ${cash(-left)} more than the total.`} <span className="text-foreground"><Word onClick={() => { setTyped({}); setWeights(equal(inside.map((m) => m.id))); }}>Split evenly</Word></span></p>
            )}
            <Oops error={change.error} />
            <Actions><button className="big fill flex-1" disabled={!amount || !!left || !inside.length || change.isPending}>{amount ? `Save ${cash(amount)}` : "Save"}</button></Actions>
          </form>
        ),
      })}
      {zoom && <Zoom photos={scan!.photos} onClose={() => setZoom(false)} />}
    </>
  );
}
