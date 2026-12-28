import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUp, Camera, ChevronDown, CloudOff, Image as ImageIcon, Pencil, ReceiptText, Users, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Link, useLocation, useSearchParams } from "wouter";
import { Busy, Oops, Trouble } from "@/components/page";
import { api, ApiError, photoUrl, type Expense, type Group as GroupT, type Me, type Scan } from "@/lib/api";
import { day, lower, money, people, upper } from "@/lib/format";
import { remember } from "@/lib/last";
import { parse } from "@/lib/parse";
import { fromFile, type Shot } from "@/lib/photos";
import * as queue from "@/lib/queue";
import { split } from "@/lib/share";
import { useGroup } from "@/lib/use-group";
import { stretch, type Scene } from "@/stage/stage";
import { Place, useTable, type TableHandle } from "@/stage/table";
import { crowd, ExpenseRow, Invite, payersOf, sharesOf, story, why, type Names } from "./group-parts";

type View =
  | { at: "line" }
  | { at: "type"; edit?: Expense }
  | { at: "parts"; shots: Shot[] }
  | { at: "sent"; key: string }
  | { at: "scan"; scan: Scan; lines?: boolean }
  | { at: "expense"; id: string; fresh?: boolean }
  | { at: "settle" };

interface Ctx {
  g: GroupT;
  me: Me;
  names: Names;
  /** Everybody still in the group, by the name they have on screen. */
  all: string[];
  cash: (paise: number) => string;
  go: (view: View) => void;
  home: () => void;
  fresh: () => Promise<unknown>;
}

/** What a view puts on the screen. The table in the middle is always the same one. */
interface Frame {
  bar: ReactNode;
  small: ReactNode;
  sum: string;
  scene: Scene;
  onTap?: (id: number) => void;
  onShare?: (id: number, next: number, amount: number, done: boolean) => void;
  onPaper?: () => void;
  bottom: ReactNode;
}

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
  const wanted = query.get("e");
  useEffect(() => {
    if (!wanted) return;
    setQuery({}, { replace: true });
    go({ at: "expense", id: wanted });
  }, [wanted]); // eslint-disable-line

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
    case "type": return <Type {...ctx} edit={view.edit} key={view.edit?.id}>{show}</Type>;
    case "parts": return <Parts {...ctx} shots={view.shots}>{show}</Parts>;
    case "sent": return <Sent {...ctx} id={view.key} key={view.key}>{show}</Sent>;
    case "scan": return <Asking {...ctx} scan={view.scan} lines={view.lines} table={table} key={view.scan.id}>{show}</Asking>;
    case "expense": return <Split {...ctx} id={view.id} fresh_={view.fresh} key={view.id}>{show}</Split>;
    case "settle": return <Settle {...ctx} table={table}>{show}</Settle>;
  }
}

type Show = (f: Frame) => ReactNode;

function Screen({ frame, table }: { frame: Frame; table: TableHandle }) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))]">
      <div className="flex min-h-11 items-center gap-1 px-1.5">{frame.bar}</div>
      <div className="px-1.5 pt-3 short:pt-1" aria-live="polite">
        <p className="text-soft-foreground truncate text-lg font-medium">{frame.small}</p>
        <p className="sum" style={{ fontStretch: stretch(frame.sum.length) }}>{frame.sum}</p>
      </div>
      <div className="mx-auto w-full max-w-[min(100%,46svh)] short:max-w-[42svh]"><Place table={table} scene={frame.scene} onTap={frame.onTap} onShare={frame.onShare} onPaper={frame.onPaper} /></div>
      <div className="arrive flex flex-1 flex-col gap-3 pt-2 short:gap-2 short:pt-0">{frame.bottom}</div>
    </main>
  );
}

const Actions = ({ children }: { children: ReactNode }) => <div className="bg-background sticky bottom-0 z-10 mt-auto flex gap-2 pt-2 pb-[max(0.25rem,env(safe-area-inset-bottom))]">{children}</div>;
const Say = ({ children }: { children: ReactNode }) => <p className="px-1.5 text-xl leading-snug font-semibold">{children}</p>;
const Hint = ({ children }: { children: ReactNode }) => <p className="text-soft-foreground px-1.5 text-[0.9375rem] leading-normal">{children}</p>;
const Close = ({ onClick, label = "Close" }: { onClick: () => void; label?: string }) => (
  <button type="button" aria-label={label} onClick={onClick} className="bg-muted-background ml-auto grid size-11 shrink-0 place-items-center rounded-full"><X className="size-5" /></button>
);
const Bar = ({ title, onClose, children }: { title: string; onClose: () => void; children?: ReactNode }) => (
  <><span className="min-w-0 flex-1 truncate font-semibold">{title}</span>{children}<Close onClick={onClose} /></>
);
const Word = ({ children, on, onClick, label }: { children: ReactNode; on?: boolean; onClick: () => void; label?: string }) => (
  <button type="button" aria-pressed={on} aria-label={label} onClick={onClick} className={`rounded-lg px-2.5 py-1 font-semibold ${on ? "bg-foreground text-background" : "bg-muted-background"}`}>{children}</button>
);

// ---- the line: who gets back, who owes ---------------------------------------------------------------------

function Line({ g, me, names, cash, go, fresh, children }: Ctx & { children: Show }) {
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
        <Link href="/" className="-ml-1 flex min-h-11 min-w-0 flex-1 items-center gap-1 px-1 font-semibold" aria-label={`${g.name}. All groups`}><span className="truncate">{g.name}</span><ChevronDown className="text-soft-foreground size-4 shrink-0" /></Link>
        <Link href={`/g/${g.id}/about`} aria-label="People, link and history" className="grid size-11 shrink-0 place-items-center rounded-full"><Users className="size-5.5" /></Link>
        <button type="button" disabled={!g.payments.length} onClick={() => go({ at: "settle" })} className="bg-muted-background disabled:text-soft-foreground h-10 shrink-0 rounded-full px-4 text-[0.9375rem] font-semibold disabled:bg-transparent">Settle up</button>
      </>
    ),
    small: who.balance ? (who.balance > 0 ? (mine ? "You get back" : `${name} gets back`) : mine ? "You owe" : `${name} owes`) : mine ? "You're" : `${name} is`,
    sum: who.balance ? cash(Math.abs(who.balance)) : "Quits",
    scene,
    onTap: (id) => setFocus(focus === id || id === g.me ? undefined : id),
    bottom: (
      <>
        {g.knocks.map((k) => (
          <div key={k.id} role="alert" className="border-foreground flex flex-col gap-3 rounded-3xl border-2 p-4">
            <p className="font-semibold">{k.member === g.me ? `Is this you, on ${article(k.device)}?` : `Is this ${names.get(k.member)}, on ${article(k.device)}?`}<span className="text-soft-foreground block text-sm font-normal">{k.member === g.me ? "It will see all your groups." : `Ask them first. Only this group opens there, and ${names.get(k.member)}'s old phone loses it.`}</span></p>
            <div className="flex gap-2"><button type="button" className="big fill min-h-12 flex-1" disabled={knock.isPending} onClick={() => knock.mutate({ id: k.id, ok: true })}>Yes, let in</button><button type="button" className="big quiet min-h-12" disabled={knock.isPending} onClick={() => knock.mutate({ id: k.id, ok: false })}>No</button></div>
          </div>
        ))}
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
          {me.reads && (
            <>
              <Pick className="big fill flex-1" onFiles={snap} camera><Camera className="size-5.5" /> Snap a bill</Pick>
              <Pick className="big quiet w-14 px-0" onFiles={snap} label="Choose photos"><ImageIcon className="size-5.5" /></Pick>
            </>
          )}
          <button type="button" className={me.reads ? "big quiet w-14 px-0" : "big fill flex-1"} aria-label="Type it" onClick={() => go({ at: "type" })}><Pencil className="size-5" />{!me.reads && " Type an expense"}</button>
        </Actions>
      </>
    ),
  });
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

function useUrl(blob?: Blob) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!blob) return setUrl(undefined);
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);
  return url;
}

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
        <Hint>{found.error ? "Throw it away and try again, or type it." : "It goes out by itself the next time Quits is open with a connection."}</Hint>
        <Actions><button type="button" className="big quiet" onClick={() => void queue.remove(id).then(home)}>Throw away</button><button type="button" className="big fill flex-1" onClick={() => (found.error ? go({ at: "type" }) : home())}>{found.error ? "Type it" : "OK"}</button></Actions>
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
      ...(q?.kind === "who" && { lit: pick, ticket: { name: q.name, amount: q.amount } }),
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
        <Oops error={again.error ?? drop.error} />
        <Actions><button type="button" className="big quiet" disabled={drop.isPending} onClick={() => drop.mutate()}>Throw away</button><button type="button" className="big quiet" onClick={() => go({ at: "type" })}>Type it</button><button type="button" className="big fill flex-1" disabled={again.isPending} onClick={() => again.mutate()}>{again.isPending ? "Reading…" : "Try again"}</button></Actions>
      </>
    );
  } else {
    small = q.left > 1 ? `I have ${q.left} questions` : "I have one question";
    const chosen = all.filter((n) => pick.some((p) => names.get(p) === n));
    bottom = (
      <>
        <Say>{q.title}</Say>
        <Hint>{q.detail}</Hint>
        {q.kind === "tell" && <textarea aria-label="Who had what?" rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder={`I had the dosa, ${all.find((n) => n !== "You") ?? "Asha"} the pongal, the rest is shared`} className="border-input placeholder:text-placeholder-foreground rounded-2xl border bg-transparent px-4 py-3" />}
        <Oops error={say.error} />
        <Actions>
          {q.kind === "who" && <button type="button" className="big fill flex-1" disabled={!pick.length || say.isPending} onClick={() => say.mutate({ who: pick })}>{pick.length ? `${upper(people(chosen, all))}${pick.length > 1 ? `, ${cash(Math.round(q.amount / pick.length / 100) * 100)} each` : ""}` : "Tap at least one face"}</button>}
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
        onTap: (id) => q?.kind === "who" && !say.isPending && setPick((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id])),
      })}
      {zoom && <Zoom photos={scan.photos} onClose={() => setZoom(false)} />}
    </>
  );
}

function Zoom({ photos, onClose }: { photos: string[]; onClose: () => void }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [onClose]);
  return (
    <div role="dialog" aria-modal="true" aria-label="The bill" className="fixed inset-0 z-50 overflow-auto bg-black">
      <button type="button" autoFocus aria-label="Close the photo" onClick={onClose} className="fixed top-[max(1rem,env(safe-area-inset-top))] right-4 z-10 grid size-12 place-items-center rounded-full bg-white text-black"><X className="size-6" /></button>
      {photos.map((p) => <img key={p} src={photoUrl(p)} alt="The bill" className="mx-auto w-full max-w-2xl" />)}
    </div>
  );
}

// ---- one expense -------------------------------------------------------------------------------------------

function Split({ g, me, names, all, cash, id, fresh_, go, home, fresh, children }: Ctx & { id: string; fresh_?: boolean; children: Show }) {
  const known = g.expenses.find((e) => e.id === id);
  const query = useQuery({ queryKey: ["group", g.id, "expense", id, g.version], queryFn: () => api<Expense>(`/expenses/${id}`), initialData: known });
  const e = query.data;
  const [look, setLook] = useState<number>();
  const [choosing, setChoosing] = useState(false);
  const [hand, setHand] = useState<Record<number, number>>();
  const [text, setText] = useState("");
  const [said, setSaid] = useState("");
  const [zoom, setZoom] = useState(false);
  const [sure, setSure] = useState(false);
  // Somebody's own changes wait for each other: each goes out with the version the one before came back with.
  // Otherwise a second drag, faster than the server, would clash with the first.
  const line = { id: `expense-${id}` }, version = useRef(0), moved = useRef<Record<number, number>>(undefined), going = useRef(0);
  version.current = Math.max(version.current, e?.version ?? 0);
  const took = async () => {
    await fresh();
    if (going.current) return;
    moved.current = undefined;
    setHand(undefined);
  };
  const oops = (err: Error) => { toast.error(err.message); };
  const change = useMutation({
    scope: line,
    mutationFn: (body: object) => api<Expense>(`/expenses/${id}`, { method: "PATCH", body: { version: version.current, ...body } }),
    onMutate: () => void going.current++,
    onSuccess: (n) => { version.current = n.version; },
    onError: oops,
    onSettled: async () => { going.current--; await took(); },
  });
  const tell = useMutation({ scope: line, mutationFn: () => api<{ say: string; expense: Expense }>(`/expenses/${id}/tell`, { body: { text } }), onSuccess: async (r) => { version.current = r.expense.version; setSaid(r.say); setText(""); setLook(undefined); await took(); } });
  const drop = useMutation({
    mutationFn: () => api(`/expenses/${id}`, { method: "DELETE" }),
    onSuccess: async () => {
      home();
      await fresh();
      toast(`${e!.title} is removed`, { action: { label: "Bring back", onClick: () => void api(`/expenses/${id}/restore`, { method: "POST" }).then(fresh) } });
    },
    onError: (err) => { oops(err); void took(); },
  });
  const shares = useMemo(() => hand ?? (e ? sharesOf(e) : {}), [hand, e]);
  const payers = useMemo(() => (e ? payersOf(e) : []), [e]);
  const single = payers.length === 1;
  const paid = e?.kind === "payment";
  const scene = useMemo<Scene>(() => {
    const folk = crowd(g, names, e?.parts.map((p) => p.member) ?? []);
    if (paid) return { at: "line", currency: g.currency, people: folk, pay: { payer: payers[0]!, to: +Object.keys(shares)[0]! } };
    return { at: "plate", currency: g.currency, people: folk, amount: e?.amount ?? 0, title: e?.title ?? "", shares, payers, marked: look, choosing, handles: (e?.amount ?? 0) > 0 };
  }, [g, names, e, shares, payers, look, choosing, paid]);
  if (query.isError && !e) return <Trouble error={query.error} />;
  if (!e) return <Busy />;
  const watched = look ?? g.me, theirs = shares[watched] ?? 0;
  const who = people(payers.map((p) => names.get(p)!), all);
  return (
    <>
      {children({
        bar: (
          <Bar title={fresh_ ? g.name : `${e.title}, ${day(e.at).toLowerCase()}`} onClose={home}>
            {!!e.photos.length && <button type="button" aria-label="Show the bill" onClick={() => setZoom(true)} className="grid size-11 place-items-center rounded-full"><ReceiptText className="size-5.5" /></button>}
          </Bar>
        ),
        small: paid ? `${upper(who)} paid ${lower(names.get(+Object.keys(shares)[0]!) ?? "")}` : watched === g.me ? "Your share" : `${names.get(watched)}'s share`,
        sum: cash(paid ? e.amount : theirs),
        scene,
        onTap: paid ? undefined : (m) => {
          if (choosing) { setChoosing(false); change.mutate({ payer: m }); return; }
          setLook(look === m ? undefined : m);
          setSaid("");
        },
        onShare: (a, b, v, done) => {
          const now = moved.current ?? sharesOf(e), next = { ...now, [a]: v, [b]: now[a]! + now[b]! - v };
          if (done) {
            if (moved.current) change.mutate({ weights: next });
            return;
          }
          moved.current = next;
          setHand(next);
          setSaid("");
        },
        bottom: paid ? (
          <><Hint>{day(e.at)}{e.by && `, added by ${e.by}`}</Hint><Actions><button type="button" className="big quiet" disabled={drop.isPending} onClick={() => drop.mutate()}>{fresh_ ? "Undo" : "Didn't happen"}</button><button type="button" className="big fill flex-1" onClick={home}>Done</button></Actions></>
        ) : (
          <>
            <p className="px-1.5 text-lg">{fresh_ && <b className="font-semibold">Saved. </b>}{single ? <Word on={choosing} label={`${upper(who)} paid. Change who paid`} onClick={() => setChoosing(!choosing)}>{upper(who)}</Word> : upper(who)} {e.amount < 0 ? "received it." : "paid."}</p>
            <div aria-live="polite"><Hint>{choosing ? "Tap the face of whoever paid." : tell.isPending ? "Thinking…" : hand ? "Let go when it's right." : look !== undefined ? why(e, look, names, g.currency) : said || story(e, names, all)}</Hint></div>
            {me.reads && (
              <form className="flex gap-2" onSubmit={(ev) => { ev.preventDefault(); if (text.trim()) tell.mutate(); }}>
                <input aria-label="Say what's wrong" value={text} maxLength={500} onChange={(ev) => setText(ev.target.value)} placeholder="Something wrong? Just say it" enterKeyHint="send" className="border-input placeholder:text-placeholder-foreground h-12 min-w-0 flex-1 rounded-2xl border bg-transparent px-4" />
                <button aria-label="Send" disabled={!text.trim() || tell.isPending} className="big quiet size-12 min-h-0 px-0"><ArrowUp className="size-5" /></button>
              </form>
            )}
            <Oops error={tell.error} />
            <Actions>
              <button type="button" className="big quiet" disabled={drop.isPending} onClick={() => (fresh_ || sure ? drop.mutate() : setSure(true))}>{fresh_ ? "Undo" : sure ? "Really remove" : "Remove"}</button>
              {single && e.amount > 0 && !sure && <button type="button" className="big quiet" disabled={change.isPending || tell.isPending} onClick={() => go({ at: "type", edit: e })}>Edit</button>}
              <button type="button" className="big fill flex-1" onClick={home}>Done</button>
            </Actions>
          </>
        ),
      })}
      {zoom && <Zoom photos={e.photos} onClose={() => setZoom(false)} />}
    </>
  );
}

// ---- typing it ---------------------------------------------------------------------------------------------

function Type({ g, me, names, all, cash, edit, go, home, fresh, children }: Ctx & { edit?: Expense; children: Show }) {
  const here = useMemo(() => g.members.filter((m) => !m.left || (edit && edit.parts.some((p) => p.member === m.id))), [g, edit]);
  const everyone = useMemo(() => Object.fromEntries(here.filter((m) => !m.left).map((m) => [m.id, 1])) as Record<number, number>, [here]);
  const [line, setLine] = useState(edit ? `${edit.title} ${edit.amount / 100}` : "");
  const [weights, setWeights] = useState<Record<number, number>>(edit ? sharesOf(edit) : everyone);
  const [payer, setPayer] = useState(edit ? payersOf(edit)[0]! : g.me);
  const [choosing, setChoosing] = useState(false);
  const [touched, setTouched] = useState(!!edit);
  const said = useMemo(() => parse(line, here, g.me), [line, here, g.me]);
  const before = useRef(said);
  const type = (text: string) => {
    const now = parse(text, here, g.me);
    setLine(text);
    // Typed words win only when they change, so taps are kept.
    if (now.payer !== before.current.payer) setPayer(now.payer ?? g.me);
    if (String(now.out) !== String(before.current.out)) {
      const left = Object.fromEntries(Object.keys(everyone).filter((id) => !now.out?.includes(+id)).map((id) => [id, 1]));
      setWeights(Object.keys(left).length ? left : everyone);
    }
    before.current = now;
  };
  // Without an amount the plate shows who is in, in equal slices.
  const shares = useMemo(() => split(said.amount || 100_00 * Object.keys(weights).length, weights, payer), [said.amount, weights, payer]);
  const inside = here.filter((m) => weights[m.id]! > 0), even = new Set(inside.map((m) => weights[m.id])).size < 2;
  const scene = useMemo<Scene>(() => ({ at: "plate", currency: g.currency, people: crowd(g, names, edit?.parts.map((p) => p.member)), amount: said.amount, title: said.title, shares, payers: [payer], choosing, handles: said.amount > 0 }), [g, names, said, shares, payer, choosing, edit]);
  const ask = !said.sure && !touched && me.reads && !edit;
  const change = useMutation({
    mutationFn: () => api<Expense>(`/expenses/${edit!.id}`, { method: "PATCH", body: { version: edit!.version, title: said.title || edit!.title, amount: said.amount, payer, weights: shares } }),
    onSuccess: async () => { await fresh(); go({ at: "expense", id: edit!.id }); },
  });
  const save = async () => {
    if (!said.amount) return;
    if (edit) return change.mutate();
    if (ask) return go({ at: "sent", key: await queue.add({ group: g.id, kind: "sentence", text: line.trim() }) });
    const title = said.title || "Something";
    const key = await queue.add({ group: g.id, kind: "expense", body: { title, amount: said.amount, payer, weights: even ? weights : shares } });
    home();
    toast(`${title}, ${cash(said.amount)}`, {
      action: {
        label: "Undo",
        onClick: () => void (async () => {
          const done = queue.peek().done[key];
          if (done && "expense" in done) await api(`/expenses/${done.expense.id}`, { method: "DELETE" });
          else await queue.remove(key);
          await fresh();
        })().catch((e: Error) => toast.error(e.message)),
      },
    });
  };
  const touch = (w: Record<number, number>) => { setWeights(w); setTouched(true); };
  return children({
    bar: <Bar title={edit ? `Edit ${edit.title}` : g.name} onClose={edit ? () => go({ at: "expense", id: edit.id }) : home} />,
    small: <label htmlFor="line">{edit ? "What it was, and how much" : "What was it, and how much?"}</label>,
    sum: said.amount ? cash(said.amount) : cash(0),
    scene,
    onTap: (id) => {
      if (choosing) { setPayer(id); setChoosing(false); setTouched(true); return; }
      const w = { ...weights };
      if (w[id]) { if (inside.length === 1) return; delete w[id]; }
      else w[id] = inside.reduce((t, m) => t + weights[m.id]!, 0) / inside.length;
      touch(w);
    },
    onShare: (a, b, v) => touch({ ...shares, [a]: v, [b]: shares[a]! + shares[b]! - v }),
    bottom: (
      <form className="flex flex-1 flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <input id="line" autoFocus value={line} maxLength={500} onChange={(e) => type(e.target.value)} placeholder="Cab 640, Meera paid" autoComplete="off" enterKeyHint="done" className="border-input placeholder:text-placeholder-foreground h-14 rounded-2xl border bg-transparent px-4 text-lg font-semibold" />
        <p className="px-1.5 text-lg"><Word on={choosing} label={`${names.get(payer)} paid. Change who paid`} onClick={() => setChoosing(!choosing)}>{names.get(payer)}</Word> paid. {even ? (inside.length === 1 ? `It's all for ${lower(names.get(inside[0]!.id)!)}.` : `Split evenly between ${inside.length === all.length ? "everyone" : inside.length}.`) : <>Split your way. <Word onClick={() => touch(Object.fromEntries(inside.map((m) => [m.id, 1])))}>Make it even</Word></>}</p>
        <div className={choosing || ask ? "" : "short:hidden"}><Hint>{choosing ? "Tap the face of whoever paid." : ask && said.amount ? "There's more in that sentence. Claude will read it." : "Tap a face to leave somebody out. Drag a handle to change shares."}</Hint></div>
        <Oops error={change.error} />
        <Actions><button className="big fill flex-1" disabled={!said.amount || change.isPending}>{!said.amount ? "Save" : ask ? "Let Claude split it" : `Save ${cash(said.amount)}`}</button></Actions>
      </form>
    ),
  });
}

// ---- becoming quits ----------------------------------------------------------------------------------------

function Settle({ g, names, cash, home, fresh, table, children }: Ctx & { table: TableHandle; children: Show }) {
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
                  <Oops error={pay.error ?? undo.error} />
                  <div className="flex gap-2"><button type="button" className="big fill min-h-12 flex-1" disabled={pay.isPending || amount <= 0} onClick={() => pay.mutate()}>Mark as paid</button><button type="button" className="big quiet min-h-12" aria-pressed={other !== undefined} onClick={() => setOther(other === undefined ? String(now.amount / 100) : undefined)}>Other amount</button></div>
                </div>
              )}
            </li>
          ))}
        </ul>
      </>
    ),
  });
}
