import { startAuthentication, startRegistration, WebAuthnError } from "@simplewebauthn/browser";
import { api, type Me } from "./api";

type RegistrationOptions = Parameters<typeof startRegistration>[0]["optionsJSON"];
type LoginOptions = Parameters<typeof startAuthentication>[0]["optionsJSON"];

/** The browser's own messages are for developers. */
function explain(e: unknown): never {
  if (e instanceof WebAuthnError && e.code === "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED")
    throw new Error("This device already has a passkey for your account. Sign in with it.");
  if (e instanceof Error && (e.name === "NotAllowedError" || e.name === "AbortError"))
    throw new Error("The passkey was cancelled. Try again when you're ready.");
  throw e;
}

export const device = () => /iPhone|iPad|Android|Mac|Windows|Linux/.exec(navigator.userAgent)?.[0] ?? "phone";

export async function addPasskey() {
  const optionsJSON = await api<RegistrationOptions>("/passkeys/begin", { method: "POST" });
  const credential = await startRegistration({ optionsJSON }).catch(explain);
  return api<Me>("/passkeys/finish", { body: { credential, label: device() } });
}

export async function signIn() {
  const optionsJSON = await api<LoginOptions>("/login/begin", { method: "POST" });
  const credential = await startAuthentication({ optionsJSON }).catch(explain);
  return api<Me>("/login/finish", { body: { credential } });
}
