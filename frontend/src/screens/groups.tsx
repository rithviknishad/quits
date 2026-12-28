import { useQuery } from "@tanstack/react-query";
import { Plus, Settings } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, Redirect } from "wouter";
import { Busy, Trouble } from "@/components/page";
import { api, type GroupRow } from "@/lib/api";
import { money } from "@/lib/format";
import { last, remember } from "@/lib/last";

// Only when the app itself is opened, not when somebody walks back to the list.
let started = window.location.pathname !== "/";

export function Groups() {
  // Opening the app goes straight to the last table. After that, this is the list.
  const [first] = useState(() => !started && last());
  useEffect(() => void (started = true), []);
  const groups = useQuery({ queryKey: ["groups"], queryFn: () => api<GroupRow[]>("/groups") });
  if (first && !started) return <Redirect to={`/g/${first}`} />;
  if (groups.isPending) return <Busy />;
  if (groups.isError) return <Trouble error={groups.error} retry={() => void groups.refetch()} />;
  if (!groups.data.some((g) => g.id === last())) remember(null);
  if (!groups.data.length) return groups.isFetching ? <Busy /> : <Redirect to="/new" replace />;
  return (
    <main className="arrive mx-auto flex min-h-dvh w-full max-w-md flex-col gap-5 px-5 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1.25rem,env(safe-area-inset-bottom))]">
      <header className="flex items-center justify-between">
        <h1 className="font-num text-4xl font-extrabold tracking-tight [font-stretch:112%]">Quits</h1>
        <Link href="/settings" aria-label="Settings" className="-mr-2.5 grid size-11 place-items-center rounded-full"><Settings className="size-5.5" /></Link>
      </header>
      <ul className="flex flex-col gap-3">
        {groups.data.map((g) => (
          <li key={g.id}>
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
        ))}
      </ul>
      <Link href="/new" className="big quiet mt-auto"><Plus className="size-5" /> New group</Link>
    </main>
  );
}
