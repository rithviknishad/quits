/**
 * The table everybody sits at. One set of faces that never leaves the screen and moves between three
 * formations: on a line (who gets back, who owes), around a bill, and around a plate cut into shares.
 *
 * Plain SVG and one spring per value. React only says what the scene is; see table.tsx.
 */
import { money } from "@/lib/format";

export interface Person {
  id: number;
  name: string;
  seat: number;
  balance: number;
}

export type Scene = { people: Person[]; currency: string } & (
  | { at: "line"; focus?: number; pay?: { payer: number; to: number }; quits?: boolean }
  | {
      at: "bill";
      photo?: string;
      words?: string;
      reading?: boolean;
      /** Only these faces are lit. Without it, all are. */
      lit?: number[];
      ticket?: { name: string; amount: number };
    }
  | { at: "plate"; amount: number; title: string; shares: Record<number, number>; payers: number[]; marked?: number; choosing?: boolean; handles?: boolean }
);

interface Spots { x: number; y: number; o: number; r: number; a0: number; a1: number }
interface Face {
  now: Spots;
  speed: Spots;
  g: SVGGElement;
  disc: SVGCircleElement;
  ring: SVGCircleElement;
  name: SVGTextElement;
  tag: SVGGElement;
  stem: SVGLineElement;
  slice: SVGPathElement;
  cut: SVGTextElement;
  bal: SVGTextElement;
  seam: SVGGElement;
}

const TAU = Math.PI * 2;
export const W = 360;
export const H = 344;
const CX = 180, CY = 168, IN = 60, OUT = 105, SEAT = 138, DISC = 23.5;
const NS = "http://www.w3.org/2000/svg";
const unit = (x: number) => Math.max(0, Math.min(1, x));
/** The number's own width shrinks as it gets longer, so a big sum stays on its line. */
export const stretch = (n: number) => `${Math.max(75, Math.min(112, 112 - (n - 5) * 11))}%`;

/** The name as it fits on a disc: whole, a little smaller, or two letters. */
export function label(name: string, r: number): { text: string; size: number } {
  const first = name.split(" ")[0]!;
  const size = Math.min(14.5, (2 * r - 5) / (first.length * 0.46));
  if (size >= 9.5) return { text: first, size };
  const parts = name.split(" ");
  const short = parts.length > 1 ? parts[0]![0]! + parts.at(-1)![0]! : first.slice(0, 2);
  return { text: short, size: Math.min(14.5, r * 0.75) };
}

/** Handles change two neighbours' shares in steps people would choose. */
export const step = (amount: number) => {
  const r = Math.abs(amount) / 100;
  return (r < 100 ? 1 : r <= 500 ? 5 : r <= 3000 ? 10 : r <= 20000 ? 50 : 100) * 100;
};

export class Stage {
  private scene?: Scene;
  private faces = new Map<number, Face>();
  private view = { flat: 1, open: 0, sheet: 0, card: 0 };
  private rate = { flat: 0, open: 0, sheet: 0, card: 0 };
  private flying: { e: SVGCircleElement; to: number; y: number; at: number }[] = [];
  private running = false;
  private before = 0;
  /** Where the plate's first slice starts. It stays put while a handle is dragged. */
  private base: number | null = null;
  private dragging = false;
  private readonly still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  private readonly layer: Record<"stems" | "plate" | "seams" | "faces" | "dots", SVGGElement>;
  private readonly level: SVGLineElement;
  private readonly paper: SVGGElement;
  private readonly print: SVGGElement;
  private readonly beam: SVGRectElement;
  private readonly ticket: SVGGElement;
  private readonly arc: SVGPathElement;
  private readonly mid: SVGTextElement;
  private readonly title: SVGTextElement;

  constructor(
    private readonly svg: SVGSVGElement,
    private readonly on: { tap?: (id: number) => void; share?: (id: number, next: number, amount: number, done: boolean) => void; paper?: () => void },
  ) {
    svg.replaceChildren();
    this.level = this.el("line", { class: "level", x1: 10, x2: W - 10, y1: CY, y2: CY });
    const stems = this.el("g", {}), plate = this.el("g", {});
    this.paper = this.el("g", { class: "paper" });
    const clip = this.el("clipPath", { id: "sheet" }, this.el("defs", {}, this.paper));
    this.el("rect", { x: -59, y: -79, width: 118, height: 158, rx: 7 }, clip);
    this.el("rect", { class: "sheet", x: -59, y: -79, width: 118, height: 158, rx: 7 }, this.paper);
    this.print = this.el("g", {}, this.paper);
    this.beam = this.el("rect", { class: "beam", x: -64, y: -1.5, width: 128, height: 3, rx: 1.5 }, this.paper);
    this.paper.addEventListener("click", () => this.on.paper?.());
    this.ticket = this.el("g", { class: "ticket" });
    this.el("rect", { x: -80, y: -26, width: 160, height: 52, rx: 16 }, this.ticket);
    this.el("text", { y: -7 }, this.ticket).style.fontSize = "15.5px";
    this.el("text", { y: 12 }, this.ticket).style.fontSize = "13px";
    this.arc = this.el("path", { class: "arc" });
    const seams = this.el("g", {});
    this.mid = this.el("text", { class: "mid", x: CX, y: CY - 3 });
    this.title = this.el("text", { class: "title", x: CX, y: CY + 24 });
    this.layer = { stems, plate, seams, faces: this.el("g", {}), dots: this.el("g", {}) };
  }

  private el<K extends keyof SVGElementTagNameMap>(tag: K, at: Record<string, string | number>, to: SVGElement = this.svg) {
    const e = document.createElementNS(NS, tag);
    for (const k in at) e.setAttribute(k, String(at[k]));
    to.appendChild(e);
    return e;
  }

  // ---- what the scene is ----

  set(scene: Scene) {
    const first = !this.scene, was = this.scene;
    const same = was?.at === "plate" && scene.at === "plate" && Object.keys(was.shares).join() === Object.keys(scene.shares).join();
    if (!(same && this.dragging)) if (!same) this.base = null;
    this.scene = scene;
    const here = new Set(scene.people.map((p) => p.id));
    for (const [id, f] of this.faces)
      if (!here.has(id)) {
        for (const e of [f.g, f.stem, f.slice, f.cut, f.bal, f.seam]) e.remove();
        this.faces.delete(id);
      }
    for (const p of scene.people) if (!this.faces.has(p.id)) this.faces.set(p.id, this.face(p));
    this.words(scene, was);
    this.move(first);
  }

  private face(p: Person): Face {
    const colour = `var(--p${p.seat % 12})`, { stems, plate, seams, faces } = this.layer;
    const stem = this.el("line", { "stroke-width": 9, "stroke-linecap": "round" }, stems);
    stem.style.stroke = colour;
    const slice = this.el("path", { class: "slice" }, plate);
    slice.style.fill = colour;
    const cut = this.el("text", { class: "cut", "aria-hidden": "true" }, plate);
    const g = this.el("g", { class: "face", role: "button", tabindex: 0 }, faces);
    const ring = this.el("circle", { class: "ring" }, g), disc = this.el("circle", { class: "disc" }, g);
    disc.style.fill = colour;
    const name = this.el("text", { y: 1 }, g);
    const tag = this.el("g", { class: "tag", "aria-hidden": "true" }, g); // the face's label says it
    this.el("rect", { x: -17, y: -8.5, width: 34, height: 17, rx: 8.5 }, tag);
    this.el("text", { y: 0.5 }, tag).textContent = "paid";
    const bal = this.el("text", { class: "bal", "aria-hidden": "true" }, faces);
    const seam = this.el("g", { class: "seam", role: "slider", tabindex: 0 }, seams);
    this.el("circle", { r: 20, class: "hit" }, seam);
    this.el("circle", { r: 6, class: "grip" }, seam);
    const tap = () => this.on.tap?.(p.id);
    g.addEventListener("click", tap);
    g.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault();
      tap();
    });
    seam.addEventListener("pointerdown", (e) => this.grab(e, p.id, seam));
    seam.addEventListener("keydown", (e) => {
      const way = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
      const s = this.scene;
      if (!way || s?.at !== "plate") return;
      e.preventDefault();
      this.shift(p.id, (s.shares[p.id] ?? 0) + way * step(s.amount), true);
    });
    const zero = { x: 0, y: 0, o: 0, r: 0, a0: 0, a1: 0 };
    return { now: { x: CX, y: CY, o: 0, r: DISC, a0: 0, a1: 0 }, speed: { ...zero }, g, disc, ring, name, tag, stem, slice, cut, bal, seam };
  }

  /** Text and labels. They change at once; only positions move. */
  private words(s: Scene, was?: Scene) {
    const money_ = (v: number) => money(v, s.currency);
    const plate = s.at === "plate" ? s : null, bill = s.at === "bill" ? s : null;
    const inside = plate ? s.people.filter((p) => plate.shares[p.id]) : [];
    this.svg.setAttribute("aria-label", plate ? "Who shares it" : bill ? "The people at the table" : "Who gets back and who owes");
    for (const p of s.people) {
      const f = this.faces.get(p.id)!, share = plate?.shares[p.id] ?? 0;
      f.bal.textContent = (p.balance > 0 ? "+" : "−") + money(Math.abs(p.balance), s.currency, true);
      // Inside a slice there is no room for paise on a large share. The exact amount is a tap away.
      f.cut.textContent = share ? money_(Math.abs(share) > 999_99 ? Math.round(share / 100) * 100 : share) : "";
      const n = f.cut.textContent.length;
      f.cut.style.fontStretch = n > 6 ? "75%" : "95%";
      f.cut.style.fontSize = n > 7 ? "12px" : "14px";
      f.tag.style.opacity = plate?.payers.includes(p.id) ? "1" : "0";
      const lit = bill?.lit?.includes(p.id);
      f.g.classList.toggle("on", (s.at === "line" && s.focus === p.id) || !!plate?.choosing || (!!plate && plate.marked === p.id));
      const says = plate
        ? plate.choosing ? `${p.name} paid` : `${p.name}, ${share ? money_(share) : "not in it"}`
        : bill ? p.name : p.name === "You"
          ? p.balance ? `You ${p.balance > 0 ? "get back" : "owe"} ${money_(Math.abs(p.balance))}` : "You are quits"
          : `${p.name} ${p.balance ? (p.balance > 0 ? "gets back " : "owes ") + money_(Math.abs(p.balance)) : "is quits"}`;
      f.g.setAttribute("aria-label", says);
      if (bill?.lit) f.g.setAttribute("aria-pressed", String(!!lit));
      else if (plate?.handles && !plate.choosing) f.g.setAttribute("aria-pressed", String(!!share));
      else f.g.removeAttribute("aria-pressed");
      const live = !!plate?.handles && inside.length > 1 && !!share && plate.amount > 0;
      f.seam.dataset.live = String(live);
      if (live) {
        const next = inside[(inside.indexOf(p) + 1) % inside.length]!;
        f.seam.setAttribute("aria-label", `Between ${p.name} and ${next.name}`);
        f.seam.setAttribute("aria-valuemin", "0");
        f.seam.setAttribute("aria-valuemax", String(plate!.amount / 100));
        f.seam.setAttribute("aria-valuenow", String(share / 100));
        f.seam.setAttribute("aria-valuetext", `${p.name} ${money_(share)}, ${next.name} ${money_(plate!.shares[next.id]!)}`);
      }
    }
    if (plate) {
      const t = money_(plate.amount);
      this.mid.textContent = t;
      this.mid.style.fontStretch = stretch(t.length);
      this.mid.style.fontSize = `${t.length > 9 ? 25 : t.length > 7 ? 30 : 35}px`;
      this.title.textContent = plate.title.length > 16 ? `${plate.title.slice(0, 15)}…` : plate.title;
    }
    if (bill) {
      const old = was?.at === "bill" ? was : null;
      if (!old || old.photo !== bill.photo || old.words !== bill.words) this.printed(bill);
      this.beam.style.display = bill.reading ? "" : "none";
      if (bill.ticket) {
        const [name, amount] = this.ticket.querySelectorAll("text");
        const t = bill.ticket.name;
        name!.textContent = t.length > 19 ? `${t.slice(0, 18)}…` : t;
        amount!.textContent = money_(bill.ticket.amount);
      }
    }
  }

  private printed({ photo, words }: { photo?: string; words?: string }) {
    this.print.replaceChildren();
    if (photo) this.el("image", { x: -59, y: -79, width: 118, height: 158, preserveAspectRatio: "xMidYMid slice", "clip-path": "url(#sheet)", href: photo }, this.print);
    else if (words) {
      const lines: string[] = [""];
      for (const w of words.split(/\s+/)) {
        if ((lines.at(-1) + " " + w).trim().length > 17) lines.push(w);
        else lines[lines.length - 1] = `${lines.at(-1)} ${w}`.trim();
      }
      lines.slice(0, 9).forEach((l, i, all) => {
        this.el("text", { class: "words", y: (i - (all.length - 1) / 2) * 15 }, this.print).textContent = l;
      });
    }
  }

  // ---- where everything goes ----

  private wanted() {
    const s = this.scene!;
    const card = s.at === "bill" && s.ticket ? 1 : 0;
    return { flat: s.at === "line" ? 1 : 0, open: s.at === "plate" ? 1 : 0, sheet: s.at === "bill" ? (card ? 0.82 : 1) : 0, card };
  }

  private targets(): Map<number, Partial<Spots>> {
    const s = this.scene!, out = new Map<number, Partial<Spots>>(), n = s.people.length;
    if (s.at === "line") {
      const most = Math.max(500_00, ...s.people.map((p) => Math.abs(p.balance)));
      const r = Math.min(DISC, (W - 16) / n / 2 - 1), edge = Math.max(36, r + 4);
      s.people.forEach((p, i) => {
        const lit = !s.pay || p.id === s.pay.payer || p.id === s.pay.to;
        out.set(p.id, {
          x: s.quits ? CX + (i - (n - 1) / 2) * (r * 2 - 1) : n === 1 ? CX : edge + (i * (W - 2 * edge)) / (n - 1),
          y: CY - (p.balance / most) * (128 - r * 0.7),
          o: lit ? 1 : 0.3,
          r,
        });
      });
      return out;
    }
    const around = (count: number) => Math.min(DISC, SEAT * Math.sin(Math.PI / Math.max(3, count)) - 1);
    if (s.at === "bill") {
      s.people.forEach((p, i) => {
        const a = (i / n - 0.25) * TAU;
        out.set(p.id, {
          x: CX + SEAT * Math.cos(a), y: CY + SEAT * Math.sin(a), o: !s.lit || s.lit.includes(p.id) ? 1 : 0.34, r: around(n),
          a0: a - TAU / n / 2, a1: a + TAU / n / 2,
        });
      });
      return out;
    }
    const inside = s.people.filter((p) => s.shares[p.id]);
    const total = inside.reduce((t, p) => t + Math.abs(s.shares[p.id]!), 0) || 1;
    if (this.base === null) this.base = -Math.PI / 2 - (Math.PI * Math.abs(s.shares[inside[0]?.id ?? -1] ?? 0)) / total;
    let at = this.base, away = 0;
    for (const p of s.people) {
      const a0 = at, a1 = at + (TAU * Math.abs(s.shares[p.id] ?? 0)) / total;
      at = a1;
      if (a1 > a0) out.set(p.id, { x: CX + SEAT * Math.cos((a0 + a1) / 2), y: CY + SEAT * Math.sin((a0 + a1) / 2), o: 1, r: around(inside.length), a0, a1 });
      else {
        const small = n - inside.length > 4 ? 15 : 20, inwards = Math.floor(away / 4) * (small * 2 + 3);
        out.set(p.id, { x: away % 2 ? W - 26 - inwards : 26 + inwards, y: away % 4 < 2 ? H - 26 : 26, o: 0.45, r: small, a0, a1: a0 });
        away++;
      }
    }
    return out;
  }

  // ---- moving there ----

  private move(now = false) {
    if (now || this.still || document.hidden) {
      const to = this.targets();
      for (const [id, t] of to) {
        const f = this.faces.get(id)!;
        Object.assign(f.now, t);
        f.speed = { x: 0, y: 0, o: 0, r: 0, a0: 0, a1: 0 };
      }
      Object.assign(this.view, this.wanted());
      this.rate = { flat: 0, open: 0, sheet: 0, card: 0 };
      this.paint();
      return;
    }
    if (this.running) return;
    this.running = true;
    this.before = performance.now();
    requestAnimationFrame(this.tick);
  }

  private tick = (now: number) => {
    const span = Math.min(0.04, (now - this.before) / 1000 || 0.016) / 4;
    this.before = now;
    const to = this.targets(), view = this.wanted();
    let more = false;
    const spring = <K extends string>(o: Record<K, number>, v: Record<K, number>, k: K, target: number) => {
      v[k] += (210 * (target - o[k]) - 24 * v[k]) * span;
      o[k] += v[k] * span;
      if (Math.abs(target - o[k]) < 0.002 && Math.abs(v[k]) < 0.02) {
        o[k] = target;
        v[k] = 0;
      } else more = true;
    };
    for (let i = 0; i < 4; i++) {
      for (const k in view) spring(this.view, this.rate, k as keyof typeof view, view[k as keyof typeof view]);
      for (const [id, t] of to) {
        const f = this.faces.get(id)!;
        for (const k in t) spring(f.now as unknown as Record<string, number>, f.speed as unknown as Record<string, number>, k, t[k as keyof Spots]!);
      }
    }
    this.paint();
    this.flying = this.flying.filter((d) => {
      const u = (now - d.at) / 520, face = this.faces.get(d.to);
      if (u < 0) return true;
      if (u >= 1 || !face) {
        d.e.remove();
        return false;
      }
      const e = 1 - (1 - u) ** 3;
      d.e.setAttribute("cx", String(CX + (face.now.x - CX) * e));
      d.e.setAttribute("cy", String(CY + d.y + (face.now.y - CY - d.y) * e - Math.sin(u * Math.PI) * 16));
      d.e.setAttribute("opacity", String(Math.min(1, u * 10)));
      return true;
    });
    if (more || this.flying.length) requestAnimationFrame(this.tick);
    else this.running = false;
  };

  private paint() {
    const s = this.scene!, k = Math.max(0, this.view.open), flat = unit(this.view.flat * 1.6 - 0.6), at = (e: SVGElement, a: Record<string, string | number>) => {
      for (const n in a) e.setAttribute(n, String(a[n]));
    };
    at(this.level, { opacity: flat });
    at(this.layer.plate, { opacity: unit(k * 1.4) });
    for (const p of s.people) {
      const f = this.faces.get(p.id)!, q = f.now, a = (q.a0 + q.a1) / 2, up = q.y <= CY, r = ((IN + OUT) / 2) * k, l = label(p.name, q.r);
      at(f.g, { transform: `translate(${q.x.toFixed(2)} ${q.y.toFixed(2)})`, opacity: q.o.toFixed(3) });
      at(f.disc, { r: q.r.toFixed(2) });
      at(f.ring, { r: (q.r + 4.5).toFixed(2) });
      if (f.name.textContent !== l.text) f.name.textContent = l.text;
      f.name.style.fontSize = `${l.size.toFixed(1)}px`;
      at(f.tag, { transform: `translate(0 ${(q.r + 1.5).toFixed(1)})` });
      at(f.stem, { x1: q.x, x2: q.x, y1: CY, y2: q.y, opacity: (0.4 * flat * unit(q.o)).toFixed(3) });
      at(f.bal, { x: q.x, y: q.y + (up ? -1 : 1) * (q.r + 13.5), opacity: p.balance ? (flat * unit(q.o)).toFixed(3) : 0 });
      f.bal.style.fontSize = `${Math.min(14, q.r * 0.62)}px`;
      at(f.slice, { d: wedge(q.a0, q.a1, k) });
      at(f.cut, { x: CX + r * Math.cos(a), y: CY + r * Math.sin(a) + 1, opacity: s.at === "plate" && q.a1 - q.a0 > 0.42 ? 1 : 0 });
      f.seam.style.display = f.seam.dataset.live === "true" && k > 0.8 ? "" : "none";
      at(f.seam, { transform: `translate(${CX + OUT * Math.cos(q.a1)} ${CY + OUT * Math.sin(q.a1)})` });
    }
    const m = unit(k * 2 - 1), { sheet, card } = this.view;
    at(this.mid, { opacity: m * (s.at === "plate" && !s.amount ? 0.35 : 1) });
    at(this.title, { opacity: m });
    at(this.paper, { transform: `translate(${CX} ${CY}) scale(${Math.max(0.001, sheet).toFixed(3)})`, opacity: unit(sheet * 1.3) * (1 - 0.55 * unit(card)) });
    this.paper.style.pointerEvents = sheet > 0.5 ? "" : "none";
    at(this.ticket, { transform: `translate(${CX} ${CY}) scale(${Math.max(0.001, card).toFixed(3)})`, opacity: unit(card) });
    this.ticket.style.pointerEvents = "none";
    const pay = s.at === "line" && s.pay, A = pay && this.faces.get(pay.payer), B = pay && this.faces.get(pay.to);
    if (pay && A && B) {
      const dx = B.now.x - A.now.x, side = dx < 0 ? -1 : 1, ax = A.now.x + side * 27, bx = B.now.x - side * 27;
      at(this.arc, { d: `M${ax} ${A.now.y}C${ax + dx * 0.3} ${A.now.y} ${bx - dx * 0.3} ${B.now.y} ${bx} ${B.now.y}` });
      this.arc.style.stroke = A.disc.style.fill;
      this.arc.style.display = "";
    } else this.arc.style.display = "none";
  }

  // ---- moments ----

  /** A dot per dish and person, from the bill to the face. Resolves when the money has landed. */
  fly(dishes: number[][]): Promise<void> {
    if (this.still || document.hidden || !dishes.length) return Promise.resolve();
    const start = performance.now();
    let n = 0;
    dishes.forEach((who, row) => {
      for (const id of who) {
        const face = this.faces.get(id);
        if (!face || n > 70) continue;
        const e = this.el("circle", { r: 5.5, opacity: 0 }, this.layer.dots);
        e.style.fill = face.disc.style.fill;
        this.flying.push({ e, to: id, y: dishes.length > 1 ? -50 + (100 * row) / (dishes.length - 1) : 0, at: start + n++ * 34 });
      }
    });
    this.move();
    return new Promise((ok) => setTimeout(ok, n * 34 + 430));
  }

  /** Everybody is quits: a wave goes through the row. */
  hop() {
    if (this.still) return;
    this.scene?.people.forEach((p, i) =>
      setTimeout(() => {
        const f = this.faces.get(p.id);
        if (f) f.speed.y -= 620;
        this.move();
      }, 420 + i * 80),
    );
  }

  // ---- dragging a handle moves money between two neighbours, and nobody else ----

  private shift(id: number, want: number, done: boolean) {
    const s = this.scene;
    if (s?.at !== "plate") return;
    const inside = s.people.filter((p) => s.shares[p.id]).map((p) => p.id), i = inside.indexOf(id), next = inside[(i + 1) % inside.length]!;
    const both = s.shares[id]! + s.shares[next]!, least = Math.max(100, Math.ceil((s.amount * 0.05) / 100) * 100);
    if (both < least * 2) return;
    want = Math.max(least, Math.min(both - least, Math.round(want / step(s.amount)) * step(s.amount)));
    if (want !== s.shares[id]) {
      // The last handle is also where the circle starts.
      if (i === inside.length - 1 && this.base !== null) this.base += (TAU * (want - s.shares[id]!)) / s.amount;
      this.dragging = true;
      this.on.share?.(id, next, want, false);
      this.dragging = false;
    }
    if (done) this.on.share?.(id, next, want, true);
  }

  private grab(e: PointerEvent, id: number, seam: SVGGElement) {
    e.preventDefault();
    seam.setPointerCapture(e.pointerId);
    let last: number | null = null;
    const to = (ev: PointerEvent) => {
      const s = this.scene;
      if (s?.at !== "plate") return;
      const box = this.svg.getBoundingClientRect();
      const x = ((ev.clientX - box.left) / box.width) * W - CX, y = ((ev.clientY - box.top) / box.height) * H - CY;
      let turn = Math.atan2(y, x) - this.targets().get(id)!.a1!;
      while (turn > Math.PI) turn -= TAU;
      while (turn < -Math.PI) turn += TAU;
      last = s.shares[id]! + (turn / TAU) * s.amount;
      this.shift(id, last, false);
    };
    const end = () => {
      for (const n of ["pointermove", "pointerup", "pointercancel"] as const) seam.removeEventListener(n, n === "pointermove" ? to : end);
      const s = this.scene;
      if (last !== null && s?.at === "plate") this.shift(id, s.shares[id]!, true);
    };
    seam.addEventListener("pointermove", to);
    seam.addEventListener("pointerup", end);
    seam.addEventListener("pointercancel", end);
  }
}

function wedge(a0: number, a1: number, k: number) {
  a1 = Math.min(a1, a0 + TAU - 1e-3);
  if (a1 - a0 < 0.002 || k < 0.02) return "";
  const r0 = IN * k, r1 = OUT * k, big = a1 - a0 > Math.PI ? 1 : 0;
  const p = (r: number, a: number) => `${(CX + r * Math.cos(a)).toFixed(2)} ${(CY + r * Math.sin(a)).toFixed(2)}`;
  return `M${p(r1, a0)}A${r1} ${r1} 0 ${big} 1 ${p(r1, a1)}L${p(r0, a1)}A${r0} ${r0} 0 ${big} 0 ${p(r0, a0)}Z`;
}
