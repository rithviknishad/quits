import { toast } from "sonner";

/** One message at a time says what was just done and takes it back. Each is a new one: a message that is still
 *  fading out can't be reused, its button would be dead. */
let last: string | number | undefined;
export function forget() {
  if (last !== undefined) toast.dismiss(last);
  last = undefined;
}
export function offer(text: string, label: string, act: () => void) {
  forget();
  last = toast(text, { action: { label, onClick: act } });
}
