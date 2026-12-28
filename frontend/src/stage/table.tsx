import { useLayoutEffect, useRef, useState } from "react";
import { H, Stage, W, type Scene } from "./stage";

interface Handlers {
  onTap?: (id: number) => void;
  onShare?: (id: number, next: number, amount: number, done: boolean) => void;
  onPaper?: () => void;
}
export interface TableHandle {
  svg: SVGSVGElement;
  stage: Stage;
  on: Handlers;
}

/**
 * One table that outlives the views around it. Its SVG is made once and handed from view to view, so the same
 * faces walk from the line to the bill to the plate instead of being drawn again.
 */
export function useTable(): TableHandle {
  const [table] = useState(() => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.setAttribute("class", "table");
    svg.setAttribute("role", "group");
    const t: TableHandle = { svg, on: {}, stage: undefined as unknown as Stage };
    t.stage = new Stage(svg, { tap: (id) => t.on.onTap?.(id), share: (...a) => t.on.onShare?.(...a), paper: () => t.on.onPaper?.() });
    return t;
  });
  return table;
}

/** Where the table stands in a view. */
export function Place({ table, scene, picture, ...on }: Handlers & { table: TableHandle; scene: Scene; picture?: boolean }) {
  const here = useRef<HTMLDivElement>(null);
  table.on = on;
  useLayoutEffect(() => {
    if (here.current && table.svg.parentNode !== here.current) here.current.appendChild(table.svg);
  }, [table]);
  useLayoutEffect(() => table.stage.set(scene), [table, scene]);
  // `picture`: only to look at, like on the front page.
  return <div ref={here} {...(picture ? { "aria-hidden": true, inert: true } : {})} />;
}

/** A table that belongs to one screen. */
export const Table = (props: Handlers & { scene: Scene; picture?: boolean }) => <Place table={useTable()} {...props} />;
