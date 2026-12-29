import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Camera, ChevronLeft, CloudOff, Image as ImageIcon, Pencil, Plus, ReceiptText } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Link, useLocation, useSearchParams } from "wouter";
import { Busy, Oops, Trouble } from "@/components/page";
import { PayBy } from "@/components/pay-by";
import { paise, plain } from "@/lib/amount";
import { api, ApiError, photoUrl, type Expense, type Me, type Scan } from "@/lib/api";
import { giving, lower, money, people, upper } from "@/lib/format";
import { remember } from "@/lib/last";
import { addPasskey } from "@/lib/passkey";
import { fromFile, type Shot } from "@/lib/photos";
import * as queue from "@/lib/queue";
import { forget, offer } from "@/lib/undo";
import { useGroup } from "@/lib/use-group";
import type { Scene } from "@/stage/stage";
import { useTable, type TableHandle } from "@/stage/table";
import { ByHand } from "./by-hand";
import { DishView, Split } from "./expense";
import { Actions, Bar, Hint, Say, Screen, Sum, useUrl, Word, Zoom, type Ctx, type Frame, type Show, type View } from "./frame";
import { Chips, counts, crowd, ExpenseRow, Invite, MANY } from "./group-parts";

export function Group({ id, me }: { id: string; me: Me }) {
  const qc = useQueryClient();
  const { data: g, error, refetch, names } = useGroup(id);
  const [view, setView] = useState<View>({ at: "line" });
  const [query, setQuery] = useSearchParams();
  const table = useTable();

  useEffect(() => remember(id), [id]);
  // The phone's own back gesture leads from anything back to the line.
  const depth = useRef(0);
  useEffect(() => {
    const back = () => {
      if (!depth.current) return;
      depth.current = 0;
      setView({ at: "line" });
    };
    addEventListener("popstate", back);
    return () => removeEventListener("popstate", back);
  }, []);
  const go = useCallback((next: View) => {
    // An Undo belongs to what was just done, not to the next thing.
    if (next.at !== "line" && next.at !== "expense") forget();
    if (next.at !== "line" && !depth.current) {
      depth.current = 1;
      history.pushState(history.state, "");
    }
    setView(next);
    scrollTo({ top: 0 });
  }, []);
  const home = useCallback(() => {
    if (depth.current) history.back();
    else setView({ at: "line" });
  }, []);
  const wanted = query.get("e"), settling = query.get("settle");
  useEffect(() => {
    if (!wanted && !settling) return;
    setQuery({}, { replace: true });
    go(wanted ? { at: "expense", id: wanted } : { at: "settle" });
  }, [wanted, settling]); // eslint-disable-line

  const fresh = useCallback(async () => {
    void qc.invalidateQueries({ queryKey: ["groups"] });
    await refetch();
  }, [qc, refetch]);
  const all = useMemo(() => g?.members.filter((m) => !m.left).map((m) => names.get(m.id)!) ?? [], [g, names]);

  if (error && !g) return <Trouble error={error} retry={() => void refetch()} />;
  if (!g) return <Busy />;
  const ctx: Ctx = { g, me, names, all, cash: (v) => money(v, g.currency), go, home, fresh };
  const show = (f: Frame) => <Screen frame={f} table={table} />;
  switch (view.at) {
    case "line": return <Line {...ctx}>{show}</Line>;
    case "hand": return <ByHand {...ctx} edit={view.edit} scan={view.scan} key={view.edit?.id}>{show}</ByHand>;
    case "parts": return <Parts {...ctx} shots={view.shots}>{show}</Parts>;
    case "sent": return <Sent {...ctx} id={view.key} key={view.key}>{show}</Sent>;
    case "scan": return <Asking {...ctx} scan={view.scan} lines={view.lines} table={table} key={view.scan.id}>{show}</Asking>;
    case "expense": return <Split {...ctx} id={view.id} fresh_={view.fresh} key={view.id}>{show}</Split>;
    case "dish": return <DishView {...ctx} id={view.id} n={view.n} charge={view.charge}>{show}</DishView>;
    case "settle": return <Settle {...ctx} table={table}>{show}</Settle>;
    case "pay": return <Pay {...ctx}>{show}</Pay>;
  }
}

// ---- the line: who gets back, who owes ---------------------------------------------------------------------

function Line({ g, me, names, all, cash, go, fresh, children }: Ctx & { children: Show }) {
  const [focus, setFocus] = useState<number>();
  const [, nav] = useLocation();
  const q = queue.useQueue();
  const waiting = q.waiting.filter((j) => j.group === g.id);
  const who = g.members.find((m) => m.id === (focus ?? g.me))!, name = names.get(who.id)!, mine = who.id === g.me;
  const scene = useMemo<Scene>(() => ({ at: "line", currency: g.currency, focus, people: crowd(g, names, [], 10) }), [g, names, focus]);
  const knock = useMutation({ mutationFn: ({ id, ok }: { id: string; ok: boolean }) => api(`/knocks/${id}/answer`, { body: { ok } }), onSuccess: fresh, onError: (e) => toast.error(e.message) });
  const alone = g.members.filter((m) => !m.left).length < 2, unknown = !g.members.some((m) => m.joined && m.id !== g.me);
  const empty = !g.expenses.length && !waiting.length && !g.scans.length;
  const snap = (files: FileList | null) => {
    if (!files?.length) return;
    void Promise.all([...files].slice(0, 4).map(fromFile)).then(async (shots) => {
      if (shots.length > 1) return go({ at: "parts", shots });
      go({ at: "sent", key: await queue.add({ group: g.id, kind: "photos", at: shots[0]!.at, blobs: [shots[0]!.blob] }) });
    });
  };
  return children({
    bar: (
      <>
        <Link href="/" aria-label="All groups" className="-ml-3 grid size-11 shrink-0 place-items-center rounded-full"><ChevronLeft className="size-6" /></Link>
        <Link href={`/g/${g.id}/about`} aria-label={`${g.name}: people, link and settings`} className="flex min-h-11 min-w-0 flex-1 flex-col justify-center leading-tight"><span className="truncate font-semibold">{g.name}</span><span className="text-soft-foreground truncate text-sm">{all.length === 1 ? "Only you" : `${all.length} people`}</span></Link>
        <button type="button" disabled={!g.payments.length} onClick={() => go({ at: "settle" })} className="bg-muted-background disabled:text-soft-foreground h-10 shrink-0 rounded-full px-4 text-[0.9375rem] font-semibold disabled:bg-transparent">Settle up</button>
      </>
    ),
    small: who.balance ? (who.balance > 0 ? (mine ? "You get back" : `${name} gets back`) : mine ? "You owe" : `${name} owes`) : mine ? "You're" : `${name} is`,
    sum: who.balance ? cash(Math.abs(who.balance)) : "Quits",
    scene,
    onTap: (id) => setFocus(focus === id || id === g.me ? undefined : id),
    bottom: (
      <>
        {g.knocks.map((k) => {
          const name = names.get(k.member)!, mine = k.member === g.me;
          const [ask, hint] = k.elsewhere ? [`Let ${name} in here too?`, `${name} has joined another group and is only a name in this one. They'd see all its expenses.`]
            : mine ? [`Is this you, on ${article(k.device)}?`, "It will see all your groups."] : [`Is this ${name}, on ${article(k.device)}?`, `Ask them first. Only this group opens there, and ${name}'s old phone loses it.`];
          return (
            <div key={k.id} role="alert" className="border-foreground flex flex-col gap-3 rounded-3xl border-2 p-4">
              <p className="font-semibold">{ask}<span className="text-soft-foreground block text-sm font-normal">{hint}</span></p>
              <div className="flex gap-2"><button type="button" className="big fill min-h-12 flex-1" disabled={knock.isPending} onClick={() => knock.mutate({ id: k.id, ok: true })}>Yes, let in</button><button type="button" className="big quiet min-h-12" disabled={knock.isPending} onClick={() => knock.mutate({ id: k.id, ok: false })}>No</button></div>
            </div>
          );
        })}
        {!g.knocks.length && g.expenses.length > 0 && !me.passkeys && <KeepIn />}
        {(!!waiting.length || !!g.scans.length) && (
          <ul className="flex flex-col gap-2">
            {waiting.map((j) => (
              <li key={j.key}><button type="button" onClick={() => go({ at: "sent", key: j.key })} className="bg-soft-background flex min-h-14 w-full items-center gap-3 rounded-2xl px-4 text-left"><CloudOff className="size-5 shrink-0" /><span className="min-w-0 flex-1 truncate font-semibold">{j.body?.title || j.text || "A bill"}</span><span className="text-soft-foreground text-sm">{j.error ? "needs a look" : q.sending === j.key ? "sending" : "waiting"}</span></button></li>
            ))}
            {g.scans.map((s) => (
              <li key={s.id}><button type="button" onClick={() => go({ at: "scan", scan: s })} className="bg-soft-background flex min-h-14 w-full items-center gap-3 rounded-2xl px-4 text-left"><ReceiptText className="size-5 shrink-0" /><span className="min-w-0 flex-1 truncate font-semibold">{s.title || s.text || "A bill"}{!!s.total && ` ${cash(s.total)}`}</span><span className="text-soft-foreground text-sm">{s.state === "question" ? "has a question" : s.state === "reading" ? "reading" : "not read yet"}</span></button></li>
            ))}
          </ul>
        )}
        {empty ? (
          <div className="flex flex-col gap-3">
            {alone ? <Say>First, who's at the table?</Say> : <Say>{unknown ? "Send them the link" : "Snap your first bill"}</Say>}
            <p className="text-soft-foreground -mt-1 px-1.5">{alone ? "Add their names, or send the link and let them add themselves." : unknown ? "They tap their name and they're in. You can start without them." : "Claude reads it and works out who had what."}</p>
            {alone && <Link href={`/g/${g.id}/about`} className="big quiet">Add names</Link>}
            {(alone || unknown) && <Invite g={g} />}
          </div>
        ) : (
          <div className="px-1.5">
            <ul className="divide-border border-border divide-y border-y">{g.expenses.slice(0, 6).map((e) => <ExpenseRow key={e.id} e={e} g={g} names={names} onClick={() => go({ at: "expense", id: e.id })} />)}</ul>
            {(g.expenses.length > 6 || g.more) && <button type="button" onClick={() => nav(`/g/${g.id}/all`)} className="min-h-12 w-full text-left font-semibold">Everything</button>}
          </div>
        )}
        <Actions>
          {me.reads ? (
            <>
              <Pick className="big fill flex-1" onFiles={snap} camera><Camera className="size-5.5" /> Snap a bill</Pick>
              <Pick className="big quiet small w-19" onFiles={snap} label="Photos"><ImageIcon className="size-5" /> Photos</Pick>
              <button type="button" className="big quiet small w-19" onClick={() => go({ at: "hand" })}><Pencil className="size-5" /> By hand</button>
            </>
          ) : <button type="button" className="big fill flex-1" onClick={() => go({ at: "hand" })}><Plus className="size-5.5" /> Add an expense</button>}
        </Actions>
      </>
    ),
  });
}

/** Without a passkey, a cleared browser is a lost seat. Asked once, on this phone. */
function KeepIn() {
  const qc = useQueryClient();
  const [shown, setShown] = useState(() => { try { return !localStorage.getItem("keep-in"); } catch { return false; } });
  const later = () => { setShown(false); try { localStorage.setItem("keep-in", "asked"); } catch { /* a private window: nothing to keep */ } };
  const add = useMutation({ mutationFn: addPasskey, onSuccess: (m) => { qc.setQueryData(["me"], m); later(); toast.success("Done. You can always get back in."); } });
  if (!shown || !window.PublicKeyCredential) return null;
  return (
    <div className="bg-soft-background flex flex-col gap-3 rounded-3xl p-4">
      <p className="font-semibold">Keep your seat<span className="text-soft-foreground block text-sm font-normal">Add a passkey, and you get back in with your face or finger, also on a new phone.</span></p>
      <Oops error={add.error} />
      <div className="flex gap-2"><button type="button" className="big fill min-h-12 flex-1" disabled={add.isPending} onClick={() => add.mutate()}>Add a passkey</button><button type="button" className="big quiet min-h-12" onClick={later}>Not now</button></div>
    </div>
  );
}

const article = (d: string) => (/^(a|e|i|o)/i.test(d) ? `an ${d}` : d === "another phone" || d === "phone" ? "another phone" : `a ${d}`);

/** A button that is really a file field, so the phone opens its own camera or gallery. */
function Pick({ onFiles, camera, label, className, children }: { onFiles: (f: FileList | null) => void; camera?: boolean; label?: string; className: string; children: ReactNode }) {
  return (
    <label className={`${className} focus-within:outline-ring relative cursor-pointer focus-within:outline-3 focus-within:outline-offset-3`}>
      {children}
      <input type="file" accept="image/*" {...(camera ? { capture: "environment" as const } : { multiple: true })} aria-label={label ?? "Snap a bill"} className="absolute inset-0 w-full cursor-pointer opacity-0" onChange={(e) => { onFiles(e.target.files); e.target.value = ""; }} />
    </label>
  );
}

// ---- from a photo to a split -------------------------------------------------------------------------------

function Parts({ g, names, shots, go, home, children }: Ctx & { shots: Shot[]; children: Show }) {
  const photo = useUrl(shots[0]?.blob);
  const scene = useMemo<Scene>(() => ({ at: "bill", currency: g.currency, people: crowd(g, names), photo }), [g, names, photo]);
  const one = async () => go({ at: "sent", key: await queue.add({ group: g.id, kind: "photos", at: Math.min(...shots.map((s) => s.at)), blobs: shots.map((s) => s.blob) }) });
  const each = async () => {
    for (const s of shots) await queue.add({ group: g.id, kind: "photos", at: s.at, blobs: [s.blob] });
    home();
    toast.success(`${shots.length} bills are being read. Questions will wait here.`);
  };
  return children({
    bar: <Bar title={g.name} onClose={home} />, small: "I have one question", sum: `${shots.length} photos`, scene,
    bottom: <><Say>One bill, or {shots.length} different ones?</Say><Hint>A long bill can be photographed in parts.</Hint><Actions><button type="button" className="big quiet flex-1" onClick={() => void one()}>One long bill</button><button type="button" className="big quiet flex-1" onClick={() => void each()}>{shots.length} bills</button></Actions></>,
  });
}

/** On its way to the server, or waiting on the phone until there is a connection. */
function Sent({ g, names, id, go, home, fresh, children }: Ctx & { id: string; children: Show }) {
  const q = queue.useQueue(), found = q.waiting.find((j) => j.key === id), done = q.done[id];
  const [job] = useState(found);
  const photo = useUrl(job?.blobs[0]);
  const reading = q.sending === id;
  const scene = useMemo<Scene>(() => ({ at: "bill", currency: g.currency, people: crowd(g, names), photo, words: job?.text || job?.body?.title, reading }), [g, names, photo, job, reading]);
  useEffect(() => {
    if (!done) return;
    if ("scan" in done) go({ at: "scan", scan: done.scan, lines: true });
    else void fresh().then(() => go({ at: "expense", id: done.expense.id, fresh: true }));
  }, [done]); // eslint-disable-line
  const stuck = found && !reading;
  return children({
    bar: <Bar title={g.name} onClose={home} />,
    small: stuck ? "It's safe on this phone" : job?.kind === "photos" ? "Claude is looking" : "Claude is thinking", sum: stuck ? "Waiting" : "Reading", scene,
    bottom: stuck ? (
      <>
        <Say>{found.error ?? "There's no connection right now."}</Say>
        <Hint>{found.error ? "Throw it away and try again, or do it by hand." : "It goes out by itself the next time Quits is open with a connection."}</Hint>
        <Actions><button type="button" className="big quiet" onClick={() => void queue.remove(id).then(home)}>Throw away</button><button type="button" className="big fill flex-1" onClick={() => (found.error ? go({ at: "hand" }) : home())}>{found.error ? "Do it by hand" : "OK"}</button></Actions>
      </>
    ) : (
      <><Hint>You can put the phone away. If there's a question, it waits here.</Hint><Actions><button type="button" className="big quiet flex-1" onClick={home}>Back to the group</button></Actions></>
    ),
  });
}

function Asking({ g, names, all, cash, scan: first, lines, table, go, home, fresh, children }: Ctx & { scan: Scan; lines?: boolean; table: TableHandle; children: Show }) {
  const [scan, setScan] = useState(first);
  // What was read runs over the screen once, line by line, before the first question or the split.
  const [reveal, setReveal] = useState(!!lines && first.lines.length > 0);
  const q = !reveal && scan.state === "question" ? scan.question : null;
  const [pick, setPick] = useState<number[]>(scan.question?.pick ?? []);
  const [text, setText] = useState("");
  const [zoom, setZoom] = useState(false);
  const photo = scan.photos[0] && photoUrl(scan.photos[0]);
  const scene = useMemo<Scene>(
    () => ({
      at: "bill", currency: g.currency, people: crowd(g, names), photo, words: scan.text, reading: reveal || scan.state === "reading",
      ...((q?.kind === "who" || q?.kind === "there") && { lit: pick }),
      ...(q?.kind === "who" && { ticket: { name: q.name, amount: q.amount } }),
    }),
    [g, names, photo, scan, q, pick, reveal],
  );
  const land = async (s: Scan, dishes: number[][]) => {
    await table.stage.fly(dishes);
    await fresh();
    if (s.expense) go({ at: "expense", id: s.expense, fresh: true });
    else if (s.state === "discarded") home();
  };
  useEffect(() => {
    if (!reveal) return;
    const t = setTimeout(() => {
      setReveal(false);
      if (scan.state === "saved") void land(scan, scan.lines.slice(0, 12).map(() => g.members.filter((m) => !m.left).map((m) => m.id)));
    }, matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : Math.min(2200, 500 + scan.lines.length * 130));
    return () => clearTimeout(t);
  }, [reveal]); // eslint-disable-line
  useEffect(() => {
    if (!reveal && first.state === "saved") void land(first, []);
  }, []); // eslint-disable-line
  const say = useMutation({
    mutationFn: (body: { value?: string; who?: number[]; text?: string }) => api<Scan>(`/scans/${scan.id}/answer`, { body: { question: q!.id, ...body } }),
    onSuccess: (s, { who }) => {
      setScan(s);
      setPick(s.question?.pick ?? []);
      setText("");
      if (s.state !== "question") void land(s, who ? [who] : []);
      else if (who) void table.stage.fly([who]);
    },
    onError: async (e) => {
      if (!(e instanceof ApiError) || e.status !== 409) return;
      const now = await api<Scan>(`/scans/${scan.id}`).catch(() => null);
      if (now?.question?.id !== q?.id && now) setScan(now);
    },
  });
  const again = useMutation({ mutationFn: () => api<Scan>(`/scans/${scan.id}/retry`, { method: "POST" }), onSuccess: (s) => { setScan(s); setPick(s.question?.pick ?? []); if (s.state === "saved") void land(s, []); } });
  const drop = useMutation({ mutationFn: () => api(`/scans/${scan.id}`, { method: "DELETE" }), onSuccess: () => { void fresh(); home(); } });
  const tap = (id: number) => void ((q?.kind === "who" || q?.kind === "there") && !say.isPending && setPick((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id])));
  const sum = scan.lines.reduce((t, l) => t + Number(l.amount), 0);

  let small: ReactNode = scan.title || "New expense", bottom: ReactNode;
  if (reveal || scan.state === "saved" || scan.state === "reading") {
    bottom = (
      <ul className="num flex flex-col gap-1.5 px-1.5">
        {scan.lines.slice(0, 9).map((l, i) => <li key={i} className="arrive flex justify-between gap-3" style={{ animationDelay: `${i * 130}ms`, animationFillMode: "backwards" }}><span className="truncate">{Number(l.qty) > 0 ? `${l.qty} × ` : ""}{l.name}</span><span>{cash(Number(l.amount))}</span></li>)}
        {scan.lines.length > 9 && <li className="text-soft-foreground">and {scan.lines.length - 9} more</li>}
      </ul>
    );
  } else if (!q) {
    bottom = (
      <>
        <Say>{scan.error || "I couldn't read that."}</Say>
        {!!scan.photos.length && <Hint>By hand, the photo stays with the expense.</Hint>}
        <Oops error={again.error ?? drop.error} />
        <Actions><button type="button" className="big quiet" disabled={drop.isPending} onClick={() => drop.mutate()}>Throw away</button><button type="button" className="big quiet" disabled={again.isPending} onClick={() => again.mutate()}>{again.isPending ? "Reading…" : "Try again"}</button><button type="button" className="big fill flex-1" onClick={() => go({ at: "hand", scan })}>Do it by hand</button></Actions>
      </>
    );
  } else {
    const faces = q.kind === "who" || q.kind === "there";
    small = q.left > 1 ? `I have ${q.left} questions` : "I have one question";
    const chosen = all.filter((n) => pick.some((p) => names.get(p) === n));
    bottom = (
      <>
        <Say>{q.title}</Say>
        <Hint>{q.detail}</Hint>
        <p className="flex flex-wrap gap-2 px-1.5">
          {faces && <Word on={pick.length === all.length} onClick={() => setPick(pick.length === all.length ? [] : g.members.filter((m) => !m.left).map((m) => m.id))}>Everyone</Word>}
          <Word onClick={() => say.mutate({ value: "mine" })}>I'll do it myself</Word>
        </p>
        {faces && all.length > MANY && <Chips members={g.members.filter((m) => !m.left)} names={names} on={pick} onTap={tap} first={[...(q.pick ?? []), ...g.usual]} />}
        {q.kind === "tell" && <textarea aria-label="Who had what?" rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder={`I had the dosa, ${all.find((n) => n !== "You") ?? "Asha"} the pongal, the rest is shared`} className="border-input placeholder:text-placeholder-foreground rounded-2xl border bg-transparent px-4 py-3" />}
        <Oops error={say.error} />
        <Actions>
          {q.kind === "there" && <button type="button" className="big fill flex-1" disabled={!pick.length || say.isPending} onClick={() => say.mutate({ who: pick })}>{pick.length ? upper(people(chosen, all)) : "Tap at least one face"}</button>}
          {q.kind === "who" && <button type="button" className="big fill flex-1" disabled={!pick.length || say.isPending} onClick={() => say.mutate({ who: pick })}>{pick.length ? giving(chosen, all, Object.values(counts(g, pick)).every((c) => c === 1) ? cash(Math.round(q.amount / pick.length / 100) * 100) : "") : "Tap at least one face"}</button>}
          {q.kind === "tell" && <><button type="button" className="big quiet" disabled={say.isPending} onClick={() => say.mutate({})}>One by one</button><button type="button" className="big fill flex-1" disabled={!text.trim() || say.isPending} onClick={() => say.mutate({ text })}>{say.isPending ? "Thinking…" : "Split it"}</button></>}
          {q.options.map((o) => <button key={o.value} type="button" className="big quiet flex-1" disabled={say.isPending} onClick={() => say.mutate({ value: o.value })}>{o.label}</button>)}
        </Actions>
      </>
    );
  }
  return (
    <>
      {children({
        bar: <Bar title={g.name} onClose={home}>{q && <button type="button" onClick={() => drop.mutate()} disabled={drop.isPending} className="text-soft-foreground h-11 px-3 text-sm font-semibold">Throw away</button>}</Bar>,
        small, sum: cash(scan.total || sum), scene, bottom, onPaper: photo ? () => setZoom(true) : undefined,
        onTap: tap,
      })}
      {zoom && <Zoom photos={scan.photos} onClose={() => setZoom(false)} />}
    </>
  );
}

// ---- becoming quits ----------------------------------------------------------------------------------------

function Settle({ g, me, names, cash, go, home, fresh, table, children }: Ctx & { table: TableHandle; children: Show }) {
  const mine = [...g.payments].sort((a, b) => Number(b.payer === g.me || b.to === g.me) - Number(a.payer === g.me || a.to === g.me) || b.amount - a.amount);
  const [chosen, setChosen] = useState<string>();
  const [other, setOther] = useState<string>();
  const [last, setLast] = useState<Expense>();
  const id = (p: { payer: number; to: number }) => `${p.payer}-${p.to}`;
  const now = mine.find((p) => id(p) === chosen) ?? mine[0];
  const amount = other === undefined ? (now?.amount ?? 0) : Math.round(parseFloat(other.replace(/,/g, "") || "0") * 100) || 0;
  const pay = useMutation({
    mutationFn: () => api<Expense>(`/groups/${g.id}/payments`, { body: { payer: now!.payer, to: now!.to, amount, key: crypto.randomUUID() } }),
    onSuccess: async (e) => {
      setLast(e);
      setChosen(undefined);
      setOther(undefined);
      const left = g.payments.length;
      await fresh();
      if (left === 1 && amount === now!.amount) table.stage.hop();
    },
  });
  const undo = useMutation({ mutationFn: () => api(`/expenses/${last!.id}`, { method: "DELETE" }), onSuccess: async () => { setLast(undefined); await fresh(); } });
  const scene = useMemo<Scene>(() => ({ at: "line", currency: g.currency, people: crowd(g, names, [], 10), quits: !now, ...(now && { pay: { payer: now.payer, to: now.to } }) }), [g, names, now?.payer, now?.to]); // eslint-disable-line
  const back = last && <button type="button" className="h-11 px-3 font-semibold underline underline-offset-4" disabled={undo.isPending} onClick={() => undo.mutate()}>Undo</button>;
  const line = (p: { payer: number; to: number }) => `${names.get(p.payer)} ${p.payer === g.me ? "pay" : "pays"} ${lower(names.get(p.to)!)}`;
  return children({
    bar: <Bar title={g.name} onClose={home}>{back}</Bar>,
    small: !now ? "Nobody owes anybody" : line(now), sum: now ? cash(amount) : "Quits.", scene,
    bottom: !now ? (
      <><Say>All square.</Say><Hint>The group stays open for the next expense.</Hint><Actions><button type="button" className="big fill flex-1" onClick={home}>Done</button></Actions></>
    ) : (
      <>
        <Hint>{mine.length === 1 ? "One payment and everybody is quits." : `The fewest payments that settle everything: ${mine.length}. Pay the way you always do, then mark it here.`}</Hint>
        <ul className="flex flex-col gap-2 pb-4">
          {mine.map((p) => (
            <li key={id(p)} className={`flex flex-col rounded-3xl border-2 ${p === now ? "border-foreground" : "bg-soft-background border-transparent"}`}>
              <button type="button" aria-pressed={p === now} onClick={() => { setChosen(id(p)); setOther(undefined); }} className="flex min-h-13 w-full items-center justify-between gap-3 px-4 text-left"><span className="truncate font-semibold">{line(p)}</span><span className="num font-semibold">{cash(p.amount)}</span></button>
              {p === now && (
                <div className="flex flex-col gap-3 px-2 pb-2">
                  {other !== undefined && <input autoFocus aria-label="How much was paid?" inputMode="decimal" value={other} onChange={(e) => setOther(e.target.value)} className="border-input h-12 rounded-2xl border bg-transparent px-4 font-semibold" />}
                  <PayBy g={g} me={me} payee={g.members.find((m) => m.id === p.to)!} amount={amount} />
                  <Oops error={pay.error ?? undo.error} />
                  <div className="flex gap-2"><button type="button" className="big fill min-h-12 flex-1" disabled={pay.isPending || amount <= 0} onClick={() => pay.mutate()}>Mark as paid</button><button type="button" className="big quiet min-h-12" aria-pressed={other !== undefined} onClick={() => setOther(other === undefined ? String(now.amount / 100) : undefined)}>Other amount</button></div>
                </div>
              )}
            </li>
          ))}
        </ul>
        <button type="button" onClick={() => go({ at: "pay" })} className="flex min-h-13 items-center gap-2 px-1.5 font-semibold"><Plus className="size-5" /> Another payment</button>
      </>
    ),
  });
}

/** Any payment between two people, whether or not it settles something. */
function Pay({ g, names, cash, go, home, fresh, children }: Ctx & { children: Show }) {
  const [two, setTwo] = useState<number[]>([]);
  const [sum, setSum] = useState("");
  const [payer, to] = two, amount = paise(sum);
  const save = useMutation({
    mutationFn: () => api<Expense>(`/groups/${g.id}/payments`, { body: { payer, to, amount, key: crypto.randomUUID() } }),
    onSuccess: async (e) => {
      await fresh();
      home();
      offer(`${names.get(payer!)} paid ${lower(names.get(to!)!)} ${cash(amount)}`, "Undo", () => void api(`/expenses/${e.id}`, { method: "DELETE" }).then(fresh));
    },
  });
  const scene = useMemo<Scene>(
    () => ({ at: "bill", currency: g.currency, people: crowd(g, names), lit: two.length ? two : undefined, words: "Payment", ...(to !== undefined && { ticket: { name: `${names.get(payer!)} to ${lower(names.get(to)!)}`, amount } }) }),
    [g, names, two, payer, to, amount],
  );
  const tap = (id: number) => {
    if (two.length !== 1 || two[0] === id) return setTwo(two[0] === id && two.length === 1 ? [] : [id]);
    const owed = g.payments.find((p) => p.payer === two[0] && p.to === id);
    if (owed && !sum) setSum(plain(owed.amount));
    setTwo([two[0]!, id]);
  };
  return children({
    bar: <Bar title={g.name} onClose={() => go({ at: "settle" })} />,
    top: <><p className="text-soft-foreground text-lg font-medium" aria-live="polite">{payer === undefined ? "Who paid?" : to === undefined ? `Who did ${lower(names.get(payer)!)} pay?` : `${names.get(payer)} paid ${lower(names.get(to)!)}`}</p><Sum form="pay" label="How much was paid?" sign={cash(0).slice(0, -1)} value={sum} onChange={setSum} /></>,
    scene, onTap: tap,
    bottom: (
      <form id="pay" className="flex flex-1 flex-col gap-3" onSubmit={(e) => { e.preventDefault(); if (to !== undefined && amount) save.mutate(); }}>
        <Hint>{to === undefined ? "Tap the face of whoever paid, then whoever got it." : "Wrong way round? Tap the faces again."}</Hint>
        {g.members.length > MANY && <Chips members={g.members.filter((m) => !m.left)} names={names} on={two} onTap={tap} first={[g.me, ...g.payments.flatMap((p) => [p.payer, p.to])]} />}
        <Oops error={save.error} />
        <Actions><button className="big fill flex-1" disabled={to === undefined || !amount || save.isPending}>{amount ? `Save ${cash(amount)}` : "Save"}</button></Actions>
      </form>
    ),
  });
}
