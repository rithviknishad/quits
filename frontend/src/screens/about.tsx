import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useState } from "react";
import { useLocation } from "wouter";
import { Busy, List, Oops, Page, Row, Section, Trouble } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, type Change, type Group } from "@/lib/api";
import { day, people, time } from "@/lib/format";
import { useGroup } from "@/lib/use-group";
import { Invite } from "./group-parts";

export default function About({ id }: { id: string }) {
  const qc = useQueryClient();
  const [, go] = useLocation();
  const { data: g, error, refetch } = useGroup(id);
  const [open, setOpen] = useState<number | null>(null);
  const [name, setName] = useState("");
  const [added, setAdded] = useState("");
  const [title, setTitle] = useState<string | null>(null);
  const [sure, setSure] = useState(false);
  const changes = useQuery({ queryKey: ["group", id, "changes", g?.version], queryFn: () => api<Change[]>(`/groups/${id}/changes`), enabled: !!g });
  const act = useMutation({
    mutationFn: ({ path, ...init }: { path: string; method?: string; body?: unknown }) => api<Group | undefined>(path, init),
    onSuccess: (r) => {
      if (r) qc.setQueryData(["group", id], r);
      else void refetch();
      void qc.invalidateQueries({ queryKey: ["groups"] });
      setOpen(null);
      setAdded("");
      setTitle(null);
      setSure(false);
    },
  });
  if (error && !g) return <Trouble error={error} retry={() => void refetch()} />;
  if (!g) return <Busy />;
  const here = g.members.filter((m) => !m.left);
  return (
    <Page title={g.name} back={`/g/${id}`}>
      <Section title="Invite" hint="Whoever has the link can join and see the group's expenses. Send it to the group, not to the world."><Invite g={g} /></Section>
      <Section title="People">
        <List>
          {here.map((m) => (
            <li key={m.id} className="flex flex-col">
              <ul><Row dot={m.position} title={m.id === g.me ? `${m.name} (you)` : m.name} detail={m.joined ? "joined" : "hasn't joined yet"} onClick={() => { setOpen(open === m.id ? null : m.id); setName(m.name); act.reset(); }} /></ul>
              {open === m.id && (
                <form className="flex flex-col gap-3 pb-4" onSubmit={(e) => { e.preventDefault(); act.mutate({ path: `/members/${m.id}`, method: "PATCH", body: { name } }); }}>
                  <Input aria-label={`New name for ${m.name}`} value={name} maxLength={40} onChange={(e) => setName(e.target.value)} className="h-12 rounded-2xl" />
                  <Oops error={act.error} />
                  <span className="flex gap-2">
                    <Button type="submit" size="lg" disabled={!name.trim() || name === m.name || act.isPending}>Rename</Button>
                    <Button type="button" size="lg" variant="secondary" disabled={act.isPending} onClick={() => void act.mutateAsync({ path: `/members/${m.id}`, method: "DELETE" }).then(() => m.id === g.me && go("/", { replace: true })).catch(() => {})}>{m.id === g.me ? "Leave the group" : "Take out"}</Button>
                  </span>
                </form>
              )}
            </li>
          ))}
        </List>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); act.mutate({ path: `/groups/${id}/members`, body: { name: added } }); }}>
          <Input aria-label="Somebody new" placeholder="Somebody new" value={added} maxLength={40} onChange={(e) => setAdded(e.target.value)} className="h-12 rounded-2xl" />
          <Button type="submit" size="lg" className="h-12 rounded-2xl" variant="secondary" disabled={!added.trim() || act.isPending}>Add</Button>
        </form>
        {open === null && <Oops error={act.error} />}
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
      <Section title="History">
        <ul className="flex flex-col gap-3">
          {changes.data?.slice(0, 60).map((c, i) => <li key={i} className="leading-snug"><b className="font-semibold">{c.who}</b> {c.text}<span className="text-soft-foreground block text-sm">{day(c.at)}, {time(c.at)}</span></li>)}
        </ul>
      </Section>
      <Section title="This group">
        {title === null ? <Button size="lg" variant="secondary" onClick={() => setTitle(g.name)}>Rename the group</Button> : (
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); act.mutate({ path: `/groups/${id}`, method: "PATCH", body: { name: title } }); }}>
            <Input autoFocus aria-label="The group's name" value={title} maxLength={60} onChange={(e) => setTitle(e.target.value)} className="h-12 rounded-2xl" />
            <Button type="submit" size="lg" className="h-12 rounded-2xl" disabled={!title.trim() || act.isPending}>Save</Button>
          </form>
        )}
        <Button size="lg" variant="secondary" disabled={act.isPending} onClick={() => (sure ? act.mutate({ path: `/groups/${id}/link`, method: "POST" }) : setSure(true))}>{sure ? "Yes, the old link stops working" : "Replace the link"}</Button>
      </Section>
    </Page>
  );
}
