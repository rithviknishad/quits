import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import { useDeferredValue, useState } from "react";
import { useLocation } from "wouter";
import { Busy, List, Page, Trouble } from "@/components/page";
import { Input } from "@/components/ui/input";
import { api, type Expense } from "@/lib/api";
import { day } from "@/lib/format";
import { useGroup } from "@/lib/use-group";
import { ExpenseRow } from "./group-parts";

export default function All({ id }: { id: string }) {
  const [, go] = useLocation();
  const { data: g, error, names, refetch } = useGroup(id);
  const [text, setText] = useState(""), find = useDeferredValue(text.trim());
  const list = useInfiniteQuery({
    queryKey: ["group", id, "all", g?.version, find],
    queryFn: ({ pageParam }) => api<Expense[]>(`/groups/${id}/expenses?before=${encodeURIComponent(pageParam)}&find=${encodeURIComponent(find)}`),
    placeholderData: keepPreviousData,
    initialPageParam: "2100-01-01T00:00:00Z",
    getNextPageParam: (page) => (page.length < 40 ? undefined : page.at(-1)!.at),
    enabled: !!g,
  });
  if (error && !g) return <Trouble error={error} retry={() => void refetch()} />;
  if (!g || list.isPending) return <Busy />;
  const all = list.data?.pages.flat() ?? [];
  const days = [...new Set(all.map((e) => day(e.at)))];
  return (
    <Page title="Everything" back={`/g/${id}`} footer={list.hasNextPage && <button type="button" className="big quiet" disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>Older</button>}>
      <Input type="search" aria-label="Find an expense" placeholder="Find an expense" value={text} onChange={(e) => setText(e.target.value)} className="h-12 rounded-2xl" />
      {!all.length && <p className="text-soft-foreground">{find ? `Nothing called “${find}”.` : "Nothing here yet."}</p>}
      {days.map((d) => (
        <section key={d} className="flex flex-col gap-2">
          <h2 className="text-soft-foreground text-sm font-semibold">{d}</h2>
          <List>{all.filter((e) => day(e.at) === d).map((e) => <ExpenseRow key={e.id} e={e} g={g} names={names} onClick={() => go(`/g/${id}?e=${e.id}`)} />)}</List>
        </section>
      ))}
    </Page>
  );
}
