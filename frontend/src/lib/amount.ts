/** What somebody typed, in paise. 0 for anything that isn't an amount yet. */
export const paise = (text: string) => {
  const n = parseFloat(text.replace(/[,\s₹]/g, ""));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : 0;
};
/** 1234.5 for a field: digits only, so it can be typed over. */
export const plain = (paise: number) => (paise % 100 ? (paise / 100).toFixed(2) : String(paise / 100));
/** Keeps what can be part of an amount. */
export const digits = (text: string) => {
  const clean = text.replace(/[^\d.]/g, ""), dot = clean.indexOf(".");
  return (dot < 0 ? clean : clean.slice(0, dot + 1) + clean.slice(dot + 1).replace(/\./g, "").slice(0, 2)).slice(0, 11);
};
