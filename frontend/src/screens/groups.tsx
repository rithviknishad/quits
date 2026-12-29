import { useMutation, useQuery } from "@tanstack/react-query";
import { CircleUserRound, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, Redirect } from "wouter";
import { Busy, Oops, Trouble } from "@/components/page";
import { api, type Deleted, type GroupRow, type Same } from "@/lib/api";
import { money } from "@/lib/format";
import { last, remember } from "@/lib/last";

// Only when the app itself is opened, not when somebody walks back to the list.
let started = window.location.pathname !== "/";

export function Groups() {
  // Opening the app goes straight to the last table. After that, this is the list.
  const [first] = useState(() => (started ? null : last()));
  useEffect(() => void (started = true), []);
  const groups = useQuery({ queryKey: ["groups"], queryFn: () => api<GroupRow[]>("/groups") });
  const same = useQuery({ queryKey: ["same"], queryFn: () => api<Same[]>("/people/same") });
  const deleted = useQuery({ queryKey: ["deleted"], queryFn: () => api<Deleted[]>("/groups/deleted") });
  const back = useMutation({ mutationFn: (id: string) => api(`/groups/${id}/restore`, { method: "POST" }), onSuccess: () => { void deleted.refetch(); void groups.refetch(); } });
  if (groups.isPending) return <Busy />;
  if (groups.isError) return <Trouble error={groups.error} retry={() => void groups.refetch()} />;
  // Unless it was deleted, left or put away in the meantime.
  if (first && groups.data.some((g) => g.id === first && !g.archived)) return <Redirect to={`/g/${first}`} />;
  if (!groups.data.some((g) => g.id === last())) remember(null);
  if (!groups.data.length && !deleted.data?.length) return groups.isFetching || deleted.isPending ? <Busy /> : <Redirect to="/new" replace />;
  const archived = groups.data.filter((g) => g.archived);
  return (
    <main className="arrive mx-auto flex min-h-dvh w-full max-w-md flex-col gap-5 px-5 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1.25rem,env(safe-area-inset-bottom))]">
      <header className="flex items-center justify-between">
        <h1 className="font-num text-4xl font-extrabold tracking-tight [font-stretch:112%]">Quits</h1>
        <Link href="/settings" aria-label="Your profile" className="-mr-2.5 grid size-11 place-items-center rounded-full"><CircleUserRound className="size-6" /></Link>
      </header>
      {!!same.data?.length && <Link href="/people" className="border-foreground flex flex-col gap-1 rounded-3xl border-2 p-4"><b className="font-semibold">{same.data.length === 1 ? `${same.data[0]!.name} is` : `${same.data.length} people are`} in more than one group</b><span className="text-soft-foreground text-sm">Make them one profile each, with one UPI ID.</span></Link>}
      <ul className="flex flex-col gap-3">{groups.data.filter((g) => !g.archived).map((g) => <Card key={g.id} g={g} />)}</ul>
      {!!archived.length && (
        <details className="group flex flex-col">
          <summary className="min-h-11 cursor-pointer content-center font-semibold">Archived ({archived.length})</summary>
          <ul className="flex flex-col gap-3 pt-2">{archived.map((g) => <Card key={g.id} g={g} />)}</ul>
        </details>
      )}
      {!!deleted.data?.length && (
        <details>
          <summary className="min-h-11 cursor-pointer content-center font-semibold">Recently deleted ({deleted.data.length})</summary>
          <ul className="divide-border border-border divide-y border-y">
            {deleted.data.map((d) => <li key={d.id} className="flex min-h-14 items-center justify-between gap-3 py-2"><span className="min-w-0 leading-tight"><span className="block truncate font-semibold">{d.name}</span><span className="text-soft-foreground block text-sm">Deleted by {d.by}. Gone for good in {d.days} {d.days === 1 ? "day" : "days"}.</span></span>{d.mine && <button type="button" className="big quiet min-h-11 shrink-0 px-4 text-sm" disabled={back.isPending} onClick={() => back.mutate(d.id)}>Bring back</button>}</li>)}
          </ul>
          <Oops error={back.error} />
        </details>
      )}
      <Link href="/new" className="big quiet mt-auto"><Plus className="size-5" /> New group</Link>
    </main>
  );
}

const Card = ({ g }: { g: GroupRow }) => (
  <li>
    <Link href={`/g/${g.id}`} className="bg-soft-background flex flex-col gap-3 rounded-3xl p-5 transition-transform active:scale-[0.98]">
      <span className="flex items-baseline justify-between gap-3">
        <span className="truncate text-lg font-semibold">{g.name}</span>
        <span className="text-soft-foreground shrink-0 text-sm">{g.balance ? (g.balance > 0 ? "you get back" : "you owe") : "you're quits"}</span>
      </span>
      <span className="flex items-end justify-between gap-3">
        <span aria-hidden className="flex pl-2">
          {g.seats.slice(0, 8).map((s, i) => <i key={s} className="border-soft-background -ml-2 grid size-8 place-items-center rounded-full border-2 text-xs font-semibold text-(--on-person) not-italic" style={{ background: `var(--p${s % 12})` }}>{g.people[i]![0]}</i>)}
        </span>
        <span className="font-num num text-3xl leading-none font-bold">{g.balance ? money(Math.abs(g.balance), g.currency) : ""}</span>
      </span>
    </Link>
  </li>
);
