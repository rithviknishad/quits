import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { useLocation } from "wouter";
import { Oops } from "@/components/page";
import { api, type Me } from "@/lib/api";
import { signIn } from "@/lib/passkey";
import type { Scene } from "@/stage/stage";
import { Table } from "@/stage/table";

const crowd = [["You", 3610], ["Asha", 2910], ["Dev", -2190], ["Meera", -1340], ["Kiran", -2990]] as const;

/** The whole idea in one picture: people off the line, then on it. */
export function Picture() {
  const [quits, setQuits] = useState(false);
  useEffect(() => {
    const t = setInterval(() => setQuits((q) => !q), 2600);
    return () => clearInterval(t);
  }, []);
  const scene = useMemo<Scene>(
    () => ({ at: "line", quits, currency: "INR", people: crowd.map(([name, v], i) => ({ id: i, name, seat: i, balance: quits ? 0 : v * 100 })) }),
    [quits],
  );
  return <Table scene={scene} picture />;
}

const Shell = ({ children }: { children: React.ReactNode }) => (
  <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col gap-6 px-5 pt-[max(2.5rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))]">{children}</main>
);

export function Front() {
  const qc = useQueryClient();
  const go = useMutation({ mutationFn: signIn, onSuccess: (me) => qc.setQueryData(["me"], me) });
  return (
    <Shell>
      <h1 className="font-num text-[min(24vw,7rem)] leading-[0.85] font-extrabold tracking-tight [font-stretch:112%]">Quits</h1>
      <p className="text-xl">Photograph the bill. The split comes up.</p>
      <Picture />
      <div className="mt-auto flex flex-col gap-3">
        <p className="text-soft-foreground">Got a link to a group? Open it and tap your name. That's all.</p>
        <Oops error={go.error} />
        <button type="button" className="big quiet" disabled={go.isPending} onClick={() => go.mutate()}>Sign in with a passkey</button>
      </div>
    </Shell>
  );
}

/** A one-time link. It waits for a tap, because chat apps open links to preview them. */
export function ComeIn({ token }: { token: string }) {
  const qc = useQueryClient();
  const [, go] = useLocation();
  const use = useMutation({
    mutationFn: () => api<Me>("/in", { body: { token } }),
    onSuccess: (me) => {
      qc.setQueryData(["me"], me);
      go("/", { replace: true });
    },
  });
  return (
    <Shell>
      <h1 className="font-num text-6xl leading-none font-extrabold tracking-tight">Come in</h1>
      <p className="text-soft-foreground">This link works once, on one phone.</p>
      <Picture />
      <Oops error={use.error} />
      <button type="button" className="big fill mt-auto" disabled={use.isPending} onClick={() => use.mutate()}>Sign in on this phone</button>
    </Shell>
  );
}
