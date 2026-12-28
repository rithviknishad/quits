import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { Redirect, useLocation } from "wouter";
import { Busy, Oops, Trouble } from "@/components/page";
import { Input } from "@/components/ui/input";
import { api, type Door, type Knock, type Me } from "@/lib/api";
import { device } from "@/lib/passkey";
import type { Scene } from "@/stage/stage";
import { Table } from "@/stage/table";

/** Tap your name. That is the whole sign-up. */
export function Join({ link, me }: { link: string; me: Me }) {
  const qc = useQueryClient();
  const [, go] = useLocation();
  const [pick, setPick] = useState<number | null>(null);
  const [name, setName] = useState<string | null>(null);
  const [knock, setKnock] = useState<string | null>(null);
  const door = useQuery({ queryKey: ["door", link], queryFn: () => api<Door>(`/join/${link}`), retry: false });
  const enter = async (group: string) => {
    await qc.invalidateQueries({ queryKey: ["me"] });
    go(`/g/${group}`, { replace: true });
  };
  const join = useMutation({ mutationFn: (body: object) => api<{ group: string }>(`/join/${link}`, { body }), onSuccess: (r) => enter(r.group), onError: () => void door.refetch() });
  const ask = useMutation({ mutationFn: (member: number) => api<Knock>(`/join/${link}/knock`, { body: { member, device: device() } }), onSuccess: (k) => setKnock(k.id) });
  const answer = useQuery({ queryKey: ["knock", knock], queryFn: () => api<Knock>(`/knocks/${knock}`), enabled: !!knock, refetchInterval: (q) => (q.state.data?.state === "waiting" || !q.state.data ? 2500 : false) });
  useEffect(() => {
    if (answer.data?.state === "in") void enter(answer.data.group);
  }, [answer.data]); // eslint-disable-line

  const seats = door.data?.seats;
  const scene = useMemo<Scene>(
    () => ({ at: "bill", currency: "INR", words: door.data?.group, lit: pick === null ? undefined : [pick], people: (seats ?? []).map((s) => ({ id: s.id, name: s.name, seat: s.position, balance: 0 })) }),
    [seats, pick, door.data?.group],
  );
  if (door.isPending) return <Busy />;
  if (door.isError) return <Trouble error={door.error} />;
  if (door.data.id) return <Redirect to={`/g/${door.data.id}`} replace />;
  const seat = seats!.find((s) => s.id === pick);
  const waiting = knock && answer.data?.state !== "closed";

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col gap-3 px-5 pt-[max(2rem,env(safe-area-inset-top))] pb-[max(1.25rem,env(safe-area-inset-bottom))]">
      <p className="text-soft-foreground">You're invited to</p>
      <h1 className="font-num text-5xl leading-none font-bold tracking-tight">{door.data.group}</h1>
      <Table scene={scene} onTap={(id) => { if (!waiting) { setPick(id === pick ? null : id); setName(null); setKnock(null); } }} />
      <div className="mt-auto flex flex-col gap-3" aria-live="polite">
        {waiting ? (
          <>
            <p className="text-xl font-semibold">Waiting for a yes</p>
            <p className="text-soft-foreground">{seat?.name} already joined on another phone. Open Quits there and say yes, or ask somebody in the group to.</p>
          </>
        ) : name !== null ? (
          <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); join.mutate({ name }); }}>
            <label className="flex flex-col gap-2 text-xl font-semibold">What's your name?<Input autoFocus value={name} maxLength={40} onChange={(e) => setName(e.target.value)} className="h-13 rounded-2xl" autoComplete="given-name" /></label>
            <button className="big fill" disabled={!name.trim() || join.isPending}>Join as {name.trim() || "…"}</button>
          </form>
        ) : seat ? (
          <>
            <p className="text-xl font-semibold">{seat.claimed ? `${seat.name} has already joined` : `Are you ${seat.name}?`}</p>
            <p className="text-soft-foreground">{seat.claimed ? "If that's you on a new phone, ask to be let in." : "What you owe and what you get back is waiting inside."}</p>
            <button type="button" className="big fill" disabled={join.isPending || ask.isPending} onClick={() => (seat.claimed ? ask.mutate(seat.id) : join.mutate({ member: seat.id }))}>{seat.claimed ? "It's me, let me in" : `Yes, I'm ${seat.name}`}</button>
          </>
        ) : (
          <p className="text-xl font-semibold">Which one are you?</p>
        )}
        {knock && answer.data?.state === "closed" && <p role="alert">Somebody said no. Talk to the group, then try again.</p>}
        <Oops error={join.error ?? ask.error} />
        {name === null && !waiting && !seat && <button type="button" className="big quiet" onClick={() => { setName(me.signed_in ? me.name : ""); setPick(null); }}>I'm not here yet</button>}
        <p className="text-soft-foreground text-sm">Everybody in the group sees its expenses. Photos of bills are read by Claude, an AI by Anthropic, together with the first names here.</p>
      </div>
    </main>
  );
}
