/** The group opened last, so the app starts where the table is. */
const KEY = "group";
export function last(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}
export function remember(id: string | null) {
  try {
    if (id) localStorage.setItem(KEY, id);
    else localStorage.removeItem(KEY);
  } catch {
    // A private window: the list of groups is one tap more.
  }
}
