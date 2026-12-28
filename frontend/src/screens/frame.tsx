/** What every view at the table is made of. */
import { X } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { photoUrl, type Expense, type Group, type Me, type Scan } from "@/lib/api";
import { digits, paise } from "@/lib/amount";
import type { Shot } from "@/lib/photos";
import { stretch, type Scene } from "@/stage/stage";
import { Place, type TableHandle } from "@/stage/table";
import type { Names } from "./group-parts";

export type View =
  | { at: "line" }
  | { at: "hand"; edit?: Expense; scan?: Scan }
  | { at: "parts"; shots: Shot[] }
  | { at: "sent"; key: string }
  | { at: "scan"; scan: Scan; lines?: boolean }
  | { at: "expense"; id: string; fresh?: boolean }
  | { at: "dish"; id: string; n: number | null; charge?: boolean }
  | { at: "settle" }
  | { at: "pay" };

export interface Ctx {
  g: Group;
  me: Me;
  names: Names;
  /** Everybody still in the group, by the name they have on screen. */
  all: string[];
  cash: (paise: number) => string;
  go: (view: View) => void;
  home: () => void;
  fresh: () => Promise<unknown>;
}

/** What a view puts on the screen. The table in the middle is always the same one. */
export interface Frame {
  bar: ReactNode;
  /** The two lines above the table: a few words and a number. */
  small?: ReactNode;
  sum?: string;
  /** Or fields, where something is typed in. */
  top?: ReactNode;
  scene: Scene;
  onTap?: (id: number) => void;
  onShare?: (id: number, next: number, amount: number, done: boolean) => void;
  onPaper?: () => void;
  bottom: ReactNode;
}
export type Show = (f: Frame) => ReactNode;

export function Screen({ frame, table }: { frame: Frame; table: TableHandle }) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))]">
      <div className="flex min-h-11 items-center gap-1 px-1.5">{frame.bar}</div>
      {frame.top ? <div className="flex flex-col gap-2 px-1.5 pt-2">{frame.top}</div> : (
        <div className="px-1.5 pt-3 short:pt-1" aria-live="polite">
          <p className="text-soft-foreground truncate text-lg font-medium">{frame.small}</p>
          <p className="sum" style={{ fontStretch: stretch(frame.sum!.length) }}>{frame.sum}</p>
        </div>
      )}
      <div className="mx-auto w-full max-w-[min(100%,46svh)] short:max-w-[42svh]"><Place table={table} scene={frame.scene} onTap={frame.onTap} onShare={frame.onShare} onPaper={frame.onPaper} /></div>
      <div className="arrive flex flex-1 flex-col gap-3 pt-2 short:gap-2 short:pt-0">{frame.bottom}</div>
    </main>
  );
}

export const Actions = ({ children }: { children: ReactNode }) => <div className="bg-background sticky bottom-0 z-10 mt-auto flex gap-2 pt-2 pb-[max(0.25rem,env(safe-area-inset-bottom))]">{children}</div>;
export const Say = ({ children }: { children: ReactNode }) => <p className="px-1.5 text-xl leading-snug font-semibold">{children}</p>;
export const Hint = ({ children }: { children: ReactNode }) => <p className="text-soft-foreground px-1.5 text-[0.9375rem] leading-normal">{children}</p>;
export const Bar = ({ title, onClose, children }: { title: string; onClose: () => void; children?: ReactNode }) => (
  <>
    <span className="min-w-0 flex-1 truncate font-semibold">{title}</span>
    {children}
    <button type="button" aria-label="Close" onClick={onClose} className="bg-muted-background ml-auto grid size-11 shrink-0 place-items-center rounded-full"><X className="size-5" /></button>
  </>
);
const word = (on?: boolean) => `inline-flex min-h-9 items-center rounded-xl px-3 font-semibold ${on ? "bg-foreground text-background" : "bg-muted-background"}`;
export const Word = ({ children, on, onClick, label }: { children: ReactNode; on?: boolean; onClick: () => void; label?: string }) => (
  <button type="button" aria-pressed={on} aria-label={label} onClick={onClick} className={word(on)}>{children}</button>
);

/** A number as large as the ones that are only shown, that can be typed over. */
export function Sum({ value, onChange, sign, label, form, focus, next }: { value: string; onChange: (v: string) => void; sign: string; label: string; form?: string; focus?: boolean; /** The field the keyboard's Next leads to. */ next?: string }) {
  return (
    <label className="sum focus-within:border-foreground border-strong-border flex items-baseline border-b-2" style={{ fontStretch: stretch(value.length + 1) }}>
      <span aria-hidden className={paise(value) ? "" : "text-soft-foreground"}>{sign}</span>
      <input aria-label={label} form={form} autoFocus={focus} inputMode="decimal" autoComplete="off" enterKeyHint={next ? "next" : "done"} placeholder="0" onKeyDown={(e) => { if (next && e.key === "Enter") { e.preventDefault(); document.getElementById(next)?.focus(); } }} value={value} onChange={(e) => onChange(digits(e.target.value))} onFocus={(e) => e.target.select()} className="placeholder:text-soft-foreground w-full min-w-0 bg-transparent outline-none [font:inherit] [letter-spacing:inherit]" />
    </label>
  );
}

/** The day it happened: a word that opens the phone's own calendar. */
export function When({ at, onChange }: { at: Date; onChange: (d: Date) => void }) {
  const iso = (d: Date) => new Date(+d - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10), now = new Date();
  const text = iso(at) === iso(now) ? "Today" : iso(at) === iso(new Date(+now - 864e5)) ? "Yesterday" : at.toLocaleDateString("en-IN", { day: "numeric", month: "short", ...(at.getFullYear() !== now.getFullYear() && { year: "numeric" }) });
  return (
    <label className={`${word()} focus-within:outline-ring relative focus-within:outline-3 focus-within:outline-offset-2`}>
      {text}
      <input
        type="date" aria-label={`The day, ${text}`} max={iso(now)} value={iso(at)} className="absolute inset-0 w-full cursor-pointer opacity-0"
        onClick={(e) => { try { e.currentTarget.showPicker(); } catch { /* the phone opens it by itself */ } }}
        onChange={(e) => { if (!e.target.value) return; const d = new Date(`${e.target.value}T12:00`); onChange(iso(d) === iso(now) ? now : d); }}
      />
    </label>
  );
}

export function Zoom({ photos, onClose }: { photos: string[]; onClose: () => void }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [onClose]);
  return (
    <div role="dialog" aria-modal="true" aria-label="The bill" className="fixed inset-0 z-50 overflow-auto bg-black">
      <button type="button" autoFocus aria-label="Close the photo" onClick={onClose} className="fixed top-[max(1rem,env(safe-area-inset-top))] right-4 z-10 grid size-12 place-items-center rounded-full bg-white text-black"><X className="size-6" /></button>
      {photos.map((p) => <img key={p} src={photoUrl(p)} alt="The bill" className="mx-auto w-full max-w-2xl" />)}
    </div>
  );
}

export function useUrl(blob?: Blob) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!blob) return setUrl(undefined);
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);
  return url;
}
