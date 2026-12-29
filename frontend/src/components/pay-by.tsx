import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Copy, QrCode, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Oops } from "@/components/page";
import { plain } from "@/lib/amount";
import { api, type Group, type Me, type Member } from "@/lib/api";
import { copy } from "@/lib/copy";
import { money } from "@/lib/format";
import { qr, upiLink } from "@/lib/upi";

/** Your own UPI ID, typed where it is needed. */
export function MyUpi({ me, onDone, label = "Your UPI ID" }: { me: Me; onDone?: () => void; label?: string }) {
  const qc = useQueryClient();
  const [upi, setUpi] = useState(me.upi);
  const save = useMutation({
    mutationFn: () => api<Me>("/me", { method: "PATCH", body: { upi } }),
    onSuccess: (m) => {
      qc.setQueryData(["me"], m);
      setUpi(m.upi);
      void qc.invalidateQueries({ queryKey: ["group"] });
      onDone?.();
    },
  });
  return (
    <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
      <span className="flex gap-2">
        <input aria-label={label} value={upi} onChange={(e) => setUpi(e.target.value)} placeholder="name@bank" inputMode="email" autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="off" className="border-input placeholder:text-placeholder-foreground h-12 min-w-0 flex-1 rounded-2xl border bg-transparent px-4" />
        <button className="big quiet min-h-12" disabled={upi.trim() === me.upi || save.isPending}>Save</button>
      </span>
      <Oops error={save.error} />
    </form>
  );
}

/** How one person pays another: a code to scan when they are together, the ID and the amount when they aren't. */
export function PayBy({ g, me, payee, amount }: { g: Group; me: Me; payee: Member; amount: number }) {
  const [open, setOpen] = useState(false);
  const mine = payee.id === g.me, name = mine ? me.name : payee.name;
  if (g.currency !== "INR") return null;
  if (!payee.upi && !mine) return <p className="text-soft-foreground px-2 text-sm">{payee.name} hasn't added a UPI ID yet.</p>;
  if (!payee.upi) return <div className="flex flex-col gap-2 px-2"><p className="text-soft-foreground text-sm">Add your UPI ID, and they can scan a code to pay you.</p><MyUpi me={me} /></div>;
  return (
    <div className="flex flex-col gap-2">
      {!mine && <p className="px-2 text-sm"><span className="text-soft-foreground">UPI ID </span><span className="font-semibold break-all select-all">{payee.upi}</span></p>}
      <div className="flex gap-2">
        <button type="button" className="big quiet tight flex-1" onClick={() => setOpen(true)} disabled={amount <= 0}><QrCode className="size-4.5 shrink-0" /> {mine ? "Show my QR code" : "QR code"}</button>
        {!mine && <button type="button" className="big quiet tight flex-1" onClick={() => void copy(payee.upi, "UPI ID copied")}><Copy className="size-4 shrink-0" /> Copy ID</button>}
        {!mine && <button type="button" className="big quiet tight flex-1" onClick={() => void copy(plain(amount), "Amount copied")}><Copy className="size-4 shrink-0" /> Amount</button>}
      </div>
      {open && <Code link={upiLink(payee.upi, name, amount, `Quits ${g.name}`)} name={name} upi={payee.upi} amount={money(amount, g.currency)} onClose={() => setOpen(false)} />}
    </div>
  );
}

function Code({ link, name, upi, amount, onClose }: { link: string; name: string; upi: string; amount: string; onClose: () => void }) {
  const { path, size } = useMemo(() => qr(link), [link]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", key);
    // A dimmed screen is hard to scan.
    const lock = navigator.wakeLock?.request("screen").catch(() => null);
    return () => { removeEventListener("keydown", key); void lock?.then((l) => l?.release()); };
  }, [onClose]);
  // White whatever the theme: some apps can't read a dark code.
  return (
    <div role="dialog" aria-modal="true" aria-label={`Pay ${name} ${amount}`} className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-5 bg-white p-6 text-black">
      <button type="button" autoFocus aria-label="Close the code" onClick={onClose} className="absolute top-[max(1rem,env(safe-area-inset-top))] right-4 grid size-12 place-items-center rounded-full bg-black/5"><X className="size-6" /></button>
      <p className="sum">{amount}</p>
      <svg data-link={link} role="img" aria-label="UPI code" viewBox={`-2 -2 ${size + 4} ${size + 4}`} className="w-full max-w-80" shapeRendering="crispEdges"><path d={path} fill="#000" /></svg>
      <p className="text-center text-lg"><b className="font-semibold">{name}</b><span className="block text-base break-all text-black/70">{upi}</span></p>
      <p className="text-center text-black/70">Scan it with any UPI app. The amount is already in it.</p>
    </div>
  );
}
