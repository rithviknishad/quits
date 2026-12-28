import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { List, Oops, Page, Section } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, type Me, type Passkey } from "@/lib/api";
import { day } from "@/lib/format";
import { remember } from "@/lib/last";
import { addPasskey } from "@/lib/passkey";

export default function Settings({ me }: { me: Me }) {
  const qc = useQueryClient();
  const [name, setName] = useState(me.name);
  const [sure, setSure] = useState(false);
  const keys = useQuery({ queryKey: ["passkeys"], queryFn: () => api<Passkey[]>("/passkeys") });
  const after = () => { void keys.refetch(); void qc.invalidateQueries({ queryKey: ["me"] }); };
  const add = useMutation({ mutationFn: addPasskey, onSuccess: after });
  const drop = useMutation({ mutationFn: (id: number) => api(`/passkeys/${id}`, { method: "DELETE" }), onSuccess: after });
  const save = useMutation({ mutationFn: () => api<Me>("/me", { method: "PATCH", body: { name } }), onSuccess: (m) => qc.setQueryData(["me"], m) });
  const out = useMutation({
    mutationFn: () => api("/logout", { method: "POST" }),
    onSuccess: async () => {
      remember(null);
      for (const c of await caches?.keys() ?? []) if (c.includes("quits-data")) await caches.delete(c);
      location.href = "/";
    },
  });
  return (
    <Page title="Settings">
      <Section title="Your name" hint="For new groups. In a group you can be called something else.">
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
          <Input aria-label="Your name" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} className="h-12 rounded-2xl" />
          <Button type="submit" size="lg" className="h-12 rounded-2xl" variant="secondary" disabled={!name.trim() || name === me.name || save.isPending}>Save</Button>
        </form>
        <Oops error={save.error} />
      </Section>
      <Section title="Passkeys" hint={me.passkeys ? "They sign you in on other phones and computers." : "Without one, you are only signed in on this phone. If you lose it, somebody in the group has to let you in again."}>
        {!!keys.data?.length && (
          <List>
            {keys.data.map((k) => <li key={k.id} className="flex min-h-13 items-center justify-between gap-3"><span>{k.name}<span className="text-soft-foreground block text-sm">added {day(k.created_at)}</span></span><Button variant="ghost" onClick={() => drop.mutate(k.id)} disabled={drop.isPending} aria-label={`Remove ${k.name}`}>Remove</Button></li>)}
          </List>
        )}
        <Oops error={add.error ?? drop.error} />
        <button type="button" className={me.passkeys ? "big quiet" : "big fill"} disabled={add.isPending} onClick={() => add.mutate()}>Add a passkey</button>
      </Section>
      <Section title="Sign out" hint={me.passkeys ? undefined : "You have no passkey, so you'd need somebody in the group to let you back in."}>
        <Oops error={out.error} />
        <button type="button" className="big quiet" disabled={out.isPending} onClick={() => (me.passkeys || sure ? out.mutate() : setSure(true))}>{sure && !me.passkeys ? "Sign out anyway" : "Sign out"}</button>
      </Section>
    </Page>
  );
}
