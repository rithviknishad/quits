import "./index.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { registerSW } from "virtual:pwa-register";
import { App } from "./App";
import { ApiError } from "./lib/api";

// Passkeys and the session cookie only work over https, and a proxy in front may serve both.
if (location.protocol === "http:" && !["localhost", "127.0.0.1"].includes(location.hostname))
  location.replace(location.href.replace(/^http:/, "https:"));

const dark = matchMedia("(prefers-color-scheme: dark)");
const follow = () => document.documentElement.classList.toggle("dark", dark.matches);
follow();
dark.addEventListener("change", follow);

// On Android the page can shrink above the keyboard, so Save stays in reach. Safari doesn't know this word.
if (/Android/.test(navigator.userAgent)) document.querySelector<HTMLMetaElement>('meta[name="viewport"]')!.content += ", interactive-widget=resizes-content";

registerSW({ immediate: true });

const client = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      retry: (n, e) => n < 2 && !(e instanceof ApiError && e.status >= 400 && e.status < 500),
    },
  },
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={client}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
);
