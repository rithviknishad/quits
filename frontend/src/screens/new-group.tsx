import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus, X } from "lucide-react";
import { useState } from "react";
import { useLocation } from "wouter";
import { Oops, Page } from "@/components/page";
import { Input } from "@/components/ui/input";
import { api, type Group, type Me } from "@/lib/api";

export default function NewGroup({ me }: { me: Me }) {
  const qc = useQueryClient();
  const [, go] = useLocation();
  const [name, setName] = useState("");
  const [people, setPeople] = useState<string[]>([]);
  const [next, setNext] = useState("");
  const put = () => {
    const names = next.split(",").map((n) => n.trim()).filter(Boolean);
    setPeople((p) => [...p, ...names.filter((n) => !p.some((q) => q.toLowerCase() === n.toLowerCase()))]);
    setNext("");
  };
  const make = useMutation({
    mutationFn: () => api<Group>("/groups", { body: { name, people: [...people, ...(next.trim() ? [next.trim()] : [])] } }),
    onSuccess: (g) => {
      qc.setQueryData(["group", g.id], g);
      void qc.invalidateQueries({ queryKey: ["groups"] });
      go(`/g/${g.id}`, { replace: true });
    },
  });
  return (
    <Page title="New group" footer={<><Oops error={make.error} /><button type="button" className="big fill" disabled={!name.trim() || make.isPending} onClick={() => make.mutate()}>Start{name.trim() && ` ${name.trim()}`}</button></>}>
      <label className="flex flex-col gap-2 font-semibold">What's it called?<Input autoFocus value={name} maxLength={60} placeholder="Gokarna trip" onChange={(e) => setName(e.target.value)} className="h-13 rounded-2xl text-lg" /></label>
      <div className="flex flex-col gap-3">
        <form onSubmit={(e) => { e.preventDefault(); put(); }}>
          <label className="flex flex-col gap-2 font-semibold">Who's in it?
            <span className="flex gap-2"><Input value={next} maxLength={200} placeholder="Asha" onChange={(e) => setNext(e.target.value)} className="h-13 rounded-2xl" enterKeyHint="next" /><button aria-label="Add this person" disabled={!next.trim()} className="big quiet w-14 px-0"><Plus className="size-5" /></button></span>
          </label>
        </form>
        <ul className="flex flex-wrap gap-2">
          {[me.name, ...people].map((p, i) => (
            <li key={p} className="flex h-10 items-center gap-1 rounded-full pr-1 pl-4 font-semibold text-(--on-person)" style={{ background: `var(--p${i % 12})` }}>
              {i ? p : "You"}
              {i ? <button type="button" aria-label={`Take ${p} out`} onClick={() => setPeople(people.filter((q) => q !== p))} className="grid size-8 place-items-center"><X className="size-4" /></button> : <span className="w-3" />}
            </li>
          ))}
        </ul>
        <p className="text-soft-foreground text-sm">Names are enough. They can join later with the group's link, and find their history there.</p>
      </div>
    </Page>
  );
}
