const symbol: Record<string, string> = { INR: "₹", EUR: "€", USD: "$", GBP: "£" };

/** ₹12,34,567.50 from paise. `bare` leaves the sign of the currency out. */
export function money(paise: number, currency = "INR", bare = false) {
  const text = (Math.abs(paise) / 100).toLocaleString(currency === "INR" ? "en-IN" : "en-US", {
    minimumFractionDigits: paise % 100 ? 2 : 0,
    maximumFractionDigits: 2,
  });
  return (paise < 0 ? "−" : "") + (bare ? "" : (symbol[currency] ?? `${currency} `)) + text;
}

const today = () => new Date().toDateString();
export function day(iso: string) {
  const d = new Date(iso);
  if (d.toDateString() === today()) return "Today";
  if (new Date(+d + 864e5).toDateString() === today()) return "Yesterday";
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", ...(d.getFullYear() !== new Date().getFullYear() && { year: "numeric" }) });
}
export const time = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });

/** "You and Dev", "everyone but Kiran". `you` is already the word to use for the person looking. */
export function people(who: string[], all: string[]) {
  if (who.length === all.length) return "everyone";
  if (who.length === all.length - 1 && all.length > 2) return `everyone but ${lower(all.find((n) => !who.includes(n))!)}`;
  if (who.length > 4) return who.includes("You") ? `you and ${who.length - 1} others` : `${who.length} people`;
  const names = who.map((n, i) => (i ? lower(n) : n));
  return names.length < 2 ? (names[0] ?? "nobody") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}
export const lower = (name: string) => (name === "You" ? "you" : name);
export const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** On a button that gives something to people: "Only Dev", "You and Dev, ₹300 each". */
export const giving = (who: string[], all: string[], each: string) => (who.length === 1 ? `Only ${lower(who[0]!)}` : upper(people(who, all)) + (each && `, ${each} each`));
