import { toast } from "sonner";

export async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(what);
  } catch {
    toast.error("Copying isn't allowed here. Select the text instead.");
  }
}
