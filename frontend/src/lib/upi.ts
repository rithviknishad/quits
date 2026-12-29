import qrcode from "qrcode-generator";

/**
 * What a UPI app reads from the code: who, how much, what for. Scanned inside the app it works everywhere,
 * unlike opening the app from a web page, which most of them refuse for a personal UPI ID.
 */
export function upiLink(upi: string, name: string, paise: number, note: string) {
  const plain = (s: string) => encodeURIComponent(s.normalize("NFKD").replace(/[^A-Za-z0-9 ]/g, "").replace(/\s+/g, " ").trim().slice(0, 40));
  return `upi://pay?pa=${encodeURIComponent(upi).replace("%40", "@")}&pn=${plain(name) || "Friend"}&am=${(paise / 100).toFixed(2)}&cu=INR&tn=${plain(note)}`;
}

/** The code as one SVG path, and how many modules wide it is. */
export function qr(text: string): { path: string; size: number } {
  const code = qrcode(0, "M");
  code.addData(text);
  code.make();
  const size = code.getModuleCount();
  let path = "";
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (code.isDark(y, x)) path += `M${x} ${y}h1v1h-1z`;
  return { path, size };
}
