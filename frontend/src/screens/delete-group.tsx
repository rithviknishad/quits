import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Link, useLocation } from "wouter";
import { Busy, List, Oops, Page, Row, Trouble } from "@/components/page";
import { api } from "@/lib/api";
import { lower, money } from "@/lib/format";
import { remember } from "@/lib/last";
import { useGroup } from "@/lib/use-group";

/** Always asks, and says what is still open. */
export default function DeleteGroup({ id }: { id: string }) {
  const qc = useQueryClient();
  const [, go] = useLocation();
  const { data: g, error, names, refetch } = useGroup(id);
  const [sure, setSure] = useState(false);
  const away = useMutation({
    mutationFn: (how: "delete" | "archive") => (how === "delete" ? api(`/groups/${id}`, { method: "DELETE" }) : api(`/groups/${id}/archive`, { body: { on: true } })),
    onSuccess: async (_, how) => {
      remember(null);
      await qc.invalidateQueries({ queryKey: ["groups"] });
      await qc.invalidateQueries({ queryKey: ["deleted"] });
      go("/", { replace: true });
      toast(how === "delete" ? `${g!.name} is deleted. It waits under Recently deleted for 30 days.` : `${g!.name} is archived.`);
    },
  });
  if (error && !g) return <Trouble error={error} retry={() => void refetch()} />;
  if (!g) return <Busy />;
  const here = g.members.filter((m) => !m.left), admins = here.filter((m) => m.role === "admin"), admin = admins.some((m) => m.id === g.me);
  if (!admin) return <Trouble error={new Error(`Only an admin can delete the group. Ask ${admins.map((m) => m.name).join(" or ")}.`)} />;
  const open = g.payments.reduce((t, p) => t + p.amount, 0), others = here.filter((m) => m.joined && m.id !== g.me).length;
  return (
    <Page
      title="Delete the group" back={`/g/${id}/about`}
      footer={
        <>
          <Oops error={away.error} />
          <Link href={`/g/${id}`} className="big fill">Keep it</Link>
          <button type="button" className="big quiet text-(--bad)!" disabled={away.isPending || (!!open && !sure)} onClick={() => away.mutate("delete")}>{open ? `Delete ${g.name} anyway` : `Delete ${g.name}`}</button>
        </>
      }
    >
      <h2 className="font-num text-4xl leading-none font-bold tracking-tight text-balance">Delete {g.name}?</h2>
      {open ? (
        <section role="alert" className="flex flex-col gap-3 rounded-3xl border-2 border-(--bad) p-4">
          <p><b className="font-semibold">{money(open, g.currency)} is still not settled.</b> If you delete the group, nobody can see any more who owes it:</p>
          <List>{g.payments.map((p) => <Row key={`${p.payer}-${p.to}`} dot={g.members.find((m) => m.id === p.payer)!.position} title={`${names.get(p.payer)} ${p.payer === g.me ? "owe" : "owes"} ${lower(names.get(p.to)!)}`} value={money(p.amount, g.currency)} />)}</List>
          <Link href={`/g/${id}?settle=1`} className="big quiet min-h-12">Settle up first</Link>
          <label className="flex min-h-11 items-center gap-3 font-semibold"><input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} className="size-6 shrink-0 accent-(--foreground)" />I know, delete it anyway</label>
        </section>
      ) : <p className="text-lg">Everybody is quits, so nothing is left open.</p>}
      <ul className="flex list-disc flex-col gap-2 pl-5">
        <li>{others ? `It disappears for everybody: you and ${others} ${others === 1 ? "other person" : "others"} who joined.` : "Nobody else has joined it."}</li>
        <li>All its expenses and photos of bills go with it.</li>
        <li>For 30 days an admin can bring it back. After that it's gone for good.</li>
      </ul>
      <section className="flex flex-col gap-3">
        <h2 className="font-semibold">Just want it out of the way?</h2>
        <p className="text-soft-foreground -mt-2 text-sm">Archiving hides it from your list only. A new expense brings it back.</p>
        <button type="button" className="big quiet" disabled={away.isPending} onClick={() => away.mutate("archive")}>Archive instead</button>
      </section>
    </Page>
  );
}
