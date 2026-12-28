import { useSyncExternalStore } from "react";

/** Whether this phone offers Claude at all. Everything works without it. */
const KEY = "claude", listeners = new Set<() => void>();
const read = () => {
  try {
    return localStorage.getItem(KEY) !== "off";
  } catch {
    return true;
  }
};
let on = read();
export function setClaude(next: boolean) {
  on = next;
  try {
    if (next) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, "off");
  } catch {
    // A private window: it holds until the app closes.
  }
  listeners.forEach((l) => l());
}
export const useClaude = () => useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => on);
