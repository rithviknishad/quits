import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Link, useLocation } from "wouter";
import { Busy, List, Oops, Page, Row, Section, Trouble } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, type Change, type Group, type Same } from "@/lib/api";
import { day, people, time } from "@/lib/format";
import { remember } from "@/lib/last";
import { useGroup } from "@/lib/use-group";
import { Invite } from "./group-parts";

export default function About({ id }: { id: string }) {
  const qc = useQueryClient();
  const [, go] = useLocation();
  const { data: g, error, refetch } = useGroup(id);
  const [added, setAdded] = useState("");
  const [title, setTitle] = useState<string | null>(null);
  const [sure, setSure] = useState(false);
  const same = useQuery({ queryKey: ["same"], queryFn: () => api<Same[]>("/people/same") });
  const changes = useQuery({ queryKey: ["group", id, "changes", g?.version], queryFn: () => api<Change[]>(`/groups/${id}/changes`), enabled: !!g });
  const act = useMutation({
    mutationFn: ({ path, ...init }: { path: string; method?: string; body?: unknown }) => api<Group | undefined>(path, init),
    onSuccess: (r) => {
      if (r) qc.setQueryData(["group", id], r);
      else void refetch();
      void qc.invalidateQueries({ queryKey: ["groups"] });
      setAdded("");
      setTitle(null);
      setSure(false);
    },
  });
  const away = useMutation({ mutationFn: () => api(`/groups/${id}/archive`, { body: { on: true } }), onSuccess: async () => { remember(null); await qc.invalidateQueries({ queryKey: ["groups"] }); go("/", { replace: true }); toast(`${g!.name} is archived. A new expense brings it back.`); } });
  if (error && !g) return <Trouble error={error} retry={() => void refetch()} />;
  if (!g) return <Busy />;
  const here = g.members.filter((m) => !m.left), admin = here.find((m) => m.id === g.me)!.role === "admin";
  return (
    <Page title={g.name} back={`/g/${id}`}>
      <Section title="Invite" hint="Whoever has the link can join and see the group's expenses. Send it to the group, not to the world."><Invite g={g} /></Section>
      <Section title="People">
        <List>
          {here.map((m) => <Row key={m.id} href={`/g/${id}/p/${m.id}`} dot={m.position} title={m.id === g.me ? `${m.name} (you)` : m.name} detail={[m.role === "admin" && "Admin", m.joined ? "joined" : "hasn't joined yet", m.weight !== 1 && `counts as ${m.weight}`, m.upi].filter(Boolean).join(", ")} />)}
        </List>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); act.mutate({ path: `/groups/${id}/members`, body: { name: added } }); }}>
          <Input aria-label="Somebody new" placeholder="Somebody new" value={added} maxLength={40} onChange={(e) => setAdded(e.target.value)} className="h-12 rounded-2xl" />
          <Button type="submit" size="lg" className="h-12 rounded-2xl" variant="secondary" disabled={!added.trim() || act.isPending}>Add</Button>
        </form>
        <Oops error={act.error} />
        {!!same.data?.length && <Link href="/people" className="big quiet">Some of them are in your other groups too</Link>}
      </Section>
      {!!g.habits.length && (
        <Section title="What Quits has learned" hint="From your answers. Delete a line and it asks again.">
          <List>
            {g.habits.map((h) => (
              <li key={h.id} className="flex min-h-13 items-center justify-between gap-3">
                <span><span className="font-semibold">{h.what}</span> is for {people(h.who, here.map((m) => m.name))}<span className="text-soft-foreground block text-sm">{h.asks ? "Still asks, with this answer ready" : "Doesn't ask any more"}</span></span>
                <Button variant="ghost" size="icon" aria-label={`Forget ${h.what}`} onClick={() => act.mutate({ path: `/habits/${h.id}`, method: "DELETE" })}><X /></Button>
              </li>
            ))}
          </List>
        </Section>
      )}
      <Section title="This group" hint={admin ? undefined : `Renaming, a new link and deleting are for admins: ${here.filter((m) => m.role === "admin").map((m) => m.name).join(", ")}.`}>
        {admin && (title === null ? <Button size="lg" variant="secondary" onClick={() => setTitle(g.name)}>Rename the group</Button> : (
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); act.mutate({ path: `/groups/${id}`, method: "PATCH", body: { name: title } }); }}>
            <Input autoFocus aria-label="The group's name" value={title} maxLength={60} onChange={(e) => setTitle(e.target.value)} className="h-12 rounded-2xl" />
            <Button type="submit" size="lg" className="h-12 rounded-2xl" disabled={!title.trim() || act.isPending}>Save</Button>
          </form>
        ))}
        {admin && <Button size="lg" variant="secondary" disabled={act.isPending} onClick={() => (sure ? act.mutate({ path: `/groups/${id}/link`, method: "POST" }) : setSure(true))}>{sure ? "Yes, the old link stops working" : "Replace the link"}</Button>}
        <Button size="lg" variant="secondary" disabled={away.isPending} onClick={() => away.mutate()}>Archive, just for me</Button>
        <Oops error={away.error} />
        {admin ? <Link href={`/g/${id}/delete`} className="big quiet text-(--bad)!">Delete the group</Link> : <Link href={`/g/${id}/p/${g.me}`} className="big quiet">Leave the group</Link>}
      </Section>
      <Section title="History">
        <ul className="flex flex-col gap-3">
          {changes.data?.slice(0, 60).map((c, i) => <li key={i} className="leading-snug"><b className="font-semibold">{c.who}</b> {c.text}<span className="text-soft-foreground block text-sm">{day(c.at)}, {time(c.at)}</span></li>)}
        </ul>
      </Section>
    </Page>
  );
}
