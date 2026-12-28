import { ChevronLeft, ChevronRight, LoaderCircle } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** One column, clear of notches, with room for a button at the bottom. */
export function Page({ title, back = "/", footer, children }: { title?: string; back?: string | null; footer?: ReactNode; children: ReactNode }) {
  const width = "mx-auto w-full max-w-md px-5";
  return (
    <div className="flex min-h-dvh flex-col">
      {title && (
        <header className="bg-background/90 sticky top-0 z-20 pt-[env(safe-area-inset-top)] backdrop-blur">
          <div className={cn(width, "flex min-h-14 items-center gap-1")}>
            {back && <Link href={back} aria-label="Back" className="-ml-3 grid size-11 place-items-center rounded-full"><ChevronLeft className="size-6" /></Link>}
            <h1 className="min-w-0 flex-1 truncate text-lg font-semibold">{title}</h1>
          </div>
        </header>
      )}
      <main className={cn(width, "arrive flex flex-1 flex-col gap-8 pt-3 pb-8", !title && "pt-[max(1rem,env(safe-area-inset-top))]")}>{children}</main>
      {footer && (
        <footer className="bg-background/95 sticky bottom-0 z-20 pb-[max(1rem,env(safe-area-inset-bottom))] backdrop-blur">
          <div className={cn(width, "flex flex-col gap-2 pt-3")}>{footer}</div>
        </footer>
      )}
    </div>
  );
}

export const Section = ({ title, hint, children }: { title: string; hint?: ReactNode; children?: ReactNode }) => (
  <section className="flex min-w-0 flex-col gap-3">
    <h2 className="font-semibold">{title}</h2>
    {hint && <p className="text-soft-foreground -mt-2 text-sm">{hint}</p>}
    {children}
  </section>
);

export const List = ({ children }: { children: ReactNode }) => <ul className="divide-border border-border divide-y border-y">{children}</ul>;

export function Row({ href, onClick, dot, title, detail, value, note }: {
  href?: string;
  onClick?: () => void;
  dot?: number;
  title: ReactNode;
  detail?: ReactNode;
  value?: ReactNode;
  note?: ReactNode;
}) {
  const inner = (
    <>
      {dot !== undefined && <i aria-hidden className="size-3 shrink-0 rounded-full" style={{ background: `var(--p${dot % 12})` }} />}
      <span className="min-w-0 flex-1 text-left leading-tight">
        <span className="block truncate font-semibold">{title}</span>
        {detail && <span className="text-soft-foreground block truncate text-sm">{detail}</span>}
      </span>
      {value != null && (
        <span className="num shrink-0 text-right leading-tight">
          <span className="block font-semibold">{value}</span>
          {note && <span className="text-soft-foreground block text-sm">{note}</span>}
        </span>
      )}
      {href && value == null && <ChevronRight className="text-soft-foreground -mr-1 size-4 shrink-0" />}
    </>
  );
  const style = "flex min-h-13 w-full items-center gap-3 py-2";
  return (
    <li>
      {href ? <Link href={href} className={style}>{inner}</Link> : onClick ? <button type="button" onClick={onClick} className={style}>{inner}</button> : <div className={style}>{inner}</div>}
    </li>
  );
}

export const Busy = () => (
  <div role="status" className="text-soft-foreground grid min-h-dvh place-items-center">
    <LoaderCircle className="size-7 animate-spin" />
    <span className="sr-only">Loading</span>
  </div>
);

export const Trouble = ({ error, retry }: { error: Error; retry?: () => void }) => (
  <Page>
    <div className="my-auto flex flex-col items-start gap-4">
      <h1 className="text-xl font-semibold">{error.message}</h1>
      {retry && <Button size="lg" onClick={retry}>Try again</Button>}
      <Link href="/" className="underline underline-offset-4">Go to your groups</Link>
    </div>
  </Page>
);

export const Oops = ({ error }: { error: Error | null }) => (error ? <p role="alert" className="text-(--bad) text-sm">{error.message}</p> : null);
