import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy } from "lucide-react";
import { useState } from "react";
import { Link, useLocation } from "wouter";
import { Busy, Oops, Page, Section, Trouble } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, type Group, type Person } from "@/lib/api";
import { copy } from "@/lib/copy";
import { money } from "@/lib/format";
import { useGroup } from "@/lib/use-group";
import { Word } from "./frame";

const COUNTS = [[0, "Only when picked"], [0.5, "Half"], [1, "One"], [2, "Two"], [3, "Three"]] as const;

/** One person in this group: their profile, and what an admin can change about them. */
export default function PersonPage({ id, member }: { id: string; member: number }) {
  const qc = useQueryClient();
  const [, go] = useLocation();
  const { data: g, error, refetch } = useGroup(id);
  const more = useQuery({ queryKey: ["group", id, "person", member, g?.version], queryFn: () => api<Person>(`/members/${member}`), enabled: !!g, retry: false });
  const m = g?.members.find((x) => x.id === member && !x.left);
  const [name, setName] = useState<string>(), [upi, setUpi] = useState<string>(), [twin, setTwin] = useState<number>(), [sure, setSure] = useState(false);
  const act = useMutation({
    mutationFn: ({ path = `/members/${member}`, method = "PATCH", body }: { path?: string; method?: string; body?: unknown }) => api<Group | undefined>(path, { method, body }),
    onSuccess: (r) => {
      if (r) qc.setQueryData(["group", id], r);
      else void refetch();
      void qc.invalidateQueries({ queryKey: ["groups"] });
      void qc.invalidateQueries({ queryKey: ["same"] });
      setName(undefined); setUpi(undefined); setTwin(undefined); setSure(false);
    },
  });
  if (error && !g) return <Trouble error={error} retry={() => void refetch()} />;
  if (!g) return <Busy />;
  if (!m) return <Trouble error={new Error("They aren't in this group any more.")} />;
  const mine = m.id === g.me, admin = g.members.find((x) => x.id === g.me)!.role === "admin", back = `/g/${id}/about`;
  const others = g.members.filter((x) => !x.left && x.id !== m.id && !(x.joined && m.joined));
  const gone = twin === undefined ? undefined : g.members.find((x) => x.id === twin);
  const field = "h-12 rounded-2xl";
  return (
    <Page title={m.name} back={back}>
      <div className="flex items-center gap-4">
        <span aria-hidden className="font-num grid size-16 shrink-0 place-items-center rounded-full text-2xl font-bold text-(--on-person)" style={{ background: `var(--p${m.position % 12})` }}>{m.name[0]}</span>
        <p className="min-w-0 leading-snug">
          <span className="font-semibold">{mine ? "You" : m.joined ? "Has joined" : "Hasn't joined yet"}{m.role === "admin" && ", admin"}</span>
          <span className="text-soft-foreground block">{m.balance ? `${m.balance > 0 ? "gets back" : "owes"} ${money(Math.abs(m.balance), g.currency)}` : "quits"}</span>
          {!!more.data?.groups.length && <span className="text-soft-foreground block">Also in {more.data.groups.join(", ")}</span>}
        </p>
      </div>
      <Section title="UPI ID" hint={mine ? "The same in all your groups. Change it in your profile." : m.joined ? `From ${m.name}'s profile. Only they can change it.` : admin ? "You can note it for them. Once they join, it's theirs." : undefined}>
        {!mine && !m.joined && admin ? (
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); act.mutate({ body: { upi: upi ?? m.upi } }); }}>
            <Input aria-label={`UPI ID of ${m.name}`} value={upi ?? m.upi} placeholder="name@bank" inputMode="email" autoCapitalize="none" spellCheck={false} onChange={(e) => setUpi(e.target.value)} className={field} />
            <Button type="submit" size="lg" className={field} variant="secondary" disabled={upi === undefined || upi === m.upi || act.isPending}>Save</Button>
          </form>
        ) : m.upi ? (
          <p className="flex items-center justify-between gap-3"><span className="font-semibold break-all select-all">{m.upi}</span><Button variant="secondary" onClick={() => void copy(m.upi, "UPI ID copied")}><Copy /> Copy</Button></p>
        ) : !mine && <p className="text-soft-foreground">Not added yet.</p>}
        {mine && <Link href="/settings" className="big quiet">{m.upi ? "Your profile" : "Add it to your profile"}</Link>}
      </Section>
      {(mine || admin || !m.joined) && (
        <Section title="Name in this group">
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); act.mutate({ body: { name } }); }}>
            <Input aria-label="Name in this group" value={name ?? m.name} maxLength={40} onChange={(e) => setName(e.target.value)} className={field} />
            <Button type="submit" size="lg" className={field} variant="secondary" disabled={!name?.trim() || name === m.name || act.isPending}>Save</Button>
          </form>
        </Section>
      )}
      <Section title="Counts as" hint="When something is split evenly. Two for a couple.">
        <p className="flex flex-wrap gap-2">
          {[...COUNTS, ...(COUNTS.some(([w]) => w === m.weight) ? [] : [[m.weight, String(m.weight)] as const])].map(([w, label]) => <Word key={w} on={m.weight === w} onClick={() => m.weight !== w && act.mutate({ body: { weight: w } })}>{label}</Word>)}
        </p>
      </Section>
      {admin && m.joined && (
        <Section title="Admin" hint="Admins can delete the group, choose admins, and take people out.">
          <Button size="lg" variant="secondary" disabled={act.isPending} onClick={() => act.mutate({ body: { role: m.role === "admin" ? "member" : "admin" } })}>{m.role === "admin" ? (mine ? "Stop being an admin" : "Take admin away") : "Make admin"}</Button>
        </Section>
      )}
      {more.data?.shared && (
        <Section title="Not the same person?" hint={`This is one profile with ${more.data.groups.join(", ")}.`}>
          <Button size="lg" variant="secondary" disabled={act.isPending} onClick={() => act.mutate({ path: `/members/${member}/split`, method: "POST" })}>Somebody else, separate them</Button>
        </Section>
      )}
      {admin && !!others.length && (
        <Section title="In here twice?" hint={gone ? undefined : `If somebody else in this list is also ${mine ? "you" : m.name}, pick them.`}>
          {gone ? (
            <div role="alert" className="border-foreground flex flex-col gap-3 rounded-3xl border-2 p-4">
              <p><b className="font-semibold">Everything of {gone.name} becomes {mine ? "yours" : `${m.name}'s`}.</b> {gone.name} disappears from the group. This can't be undone.</p>
              <div className="flex gap-2"><button type="button" className="big fill min-h-12 flex-1" disabled={act.isPending} onClick={() => act.mutate({ path: `/members/${member}/merge`, method: "POST", body: { gone: gone.id } })}>Merge them</button><button type="button" className="big quiet min-h-12" onClick={() => setTwin(undefined)}>No</button></div>
            </div>
          ) : <p className="flex flex-wrap gap-2">{others.map((o) => <Word key={o.id} onClick={() => setTwin(o.id)}>{o.name}</Word>)}</p>}
        </Section>
      )}
      <Oops error={act.error} />
      {(mine || admin) && (
        <Section title={mine ? "Leave" : `Take ${m.name} out`} hint={m.balance ? `${mine ? "You have" : `${m.name} has`} to be quits first.` : "Their past expenses stay as they are."}>
          <Button size="lg" variant="secondary" disabled={!!m.balance || act.isPending} onClick={() => (sure ? void act.mutateAsync({ method: "DELETE" }).then(() => go(mine ? "/" : back, { replace: true }), () => {}) : setSure(true))}>{sure ? (mine ? "Yes, leave the group" : "Yes, take them out") : mine ? "Leave the group" : "Take out"}</Button>
        </Section>
      )}
    </Page>
  );
}
