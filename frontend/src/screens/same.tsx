import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useLocation } from "wouter";
import { Busy, Oops, Page, Trouble } from "@/components/page";
import { api, type Same } from "@/lib/api";

/** The same name in several groups: one tap makes them one person, with one profile. */
export default function SamePeople() {
  const qc = useQueryClient();
  const [, go] = useLocation();
  const same = useQuery({ queryKey: ["same"], queryFn: () => api<Same[]>("/people/same") });
  const key = (s: Same) => s.members.join();
  // Those that would also let somebody into a group are for you to tick.
  const [flipped, setFlipped] = useState<string[]>([]);
  const on = (s: Same) => flipped.includes(key(s)) !== !s.opens.length;
  const join = useMutation({
    mutationFn: async (all: Same[]) => { for (const s of all) await api("/people/same", { body: { members: s.members } }); },
    onSuccess: () => go("/", { replace: true }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["same"] }); void qc.invalidateQueries({ queryKey: ["group"] }); },
  });
  if (same.isError) return <Trouble error={same.error} />;
  if (!same.data) return <Busy />;
  const chosen = same.data.filter(on);
  return (
    <Page title="Same people?" footer={<><Oops error={join.error} /><button type="button" className="big fill" disabled={!chosen.length || join.isPending} onClick={() => join.mutate(chosen)}>{chosen.length ? `Yes, ${chosen.length === 1 ? "that's one person" : `these ${chosen.length} are the same`}` : "Tick who is the same"}</button></>}>
      <p className="text-soft-foreground">These names are in more than one of your groups. If it's the same person, they get one profile, with one UPI ID for all of them.</p>
      {!same.data.length && <p className="font-semibold">Nobody left to sort out.</p>}
      <ul className="flex flex-col gap-2">
        {same.data.map((s) => (
          <li key={key(s)}>
            <label className="bg-soft-background flex cursor-pointer items-start gap-4 rounded-3xl p-4">
              <input type="checkbox" checked={on(s)} onChange={() => setFlipped((f) => (f.includes(key(s)) ? f.filter((k) => k !== key(s)) : [...f, key(s)]))} className="mt-0.5 size-6 shrink-0 accent-(--foreground)" />
              <span className="min-w-0"><b className="font-semibold">{s.name}</b><span className="text-soft-foreground block text-sm">{s.groups.join(", ")}</span>{!!s.opens.length && <span className="block text-sm font-semibold">They have joined, so this also lets them into {s.opens.join(" and ")}.</span>}</span>
            </label>
          </li>
        ))}
      </ul>
    </Page>
  );
}
