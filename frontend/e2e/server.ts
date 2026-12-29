import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test as base, type Page } from "@playwright/test";

export const PORT = 8123;
export const ORIGIN = `http://localhost:${PORT}`;
const data = path.join(tmpdir(), "quits-e2e");
export const env = {
  QUITS_DEBUG: "1",
  QUITS_ORIGIN: ORIGIN,
  QUITS_DATA_DIR: data,
  QUITS_READER: "fake",
  QUITS_FAKE_SCRIPT: path.join(data, "script.json"),
  LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH ?? "",
  PATH: process.env.PATH ?? "",
};

export const manage = (...args: string[]) =>
  execFileSync(".venv/bin/python", ["manage.py", ...args], { cwd: "../backend", env, encoding: "utf8" }).trim();

// ---- what Claude will say ----

export const item = (name: string, qty: number, amount: number, whose: "one" | "all" = "all", who: string[] = []) => ({ name, qty, amount: String(amount), for: whose, who });
export const shack = {
  title: "Beach shack", total: "2562", charges: [{ name: "GST 5%", amount: "122" }],
  items: [item("Fish thali", 4, 1240, "one"), item("Beer", 2, 360, "one"), item("Prawn fry", 1, 420), item("Chapati", 6, 120), item("Lime soda", 5, 300, "one")],
};
export function script(answers: { first?: unknown[]; second?: unknown[]; understand?: unknown[]; correct?: unknown[] }) {
  mkdirSync(data, { recursive: true });
  writeFileSync(env.QUITS_FAKE_SCRIPT, JSON.stringify({ first: [], second: [], understand: [], correct: [], ...answers }));
}

// ---- people ----

let n = 0;
/** Somebody signed in, in a group with these people. Returns the group's address and its link. */
export async function group(page: Page, people: string[], { me = "Rithvik", name = "Gokarna trip", as = "" } = {}) {
  const handle = as || `p${Date.now()}${n++}`;
  const out = JSON.parse(manage("shell", "-v", "0", "-c", `
import json
from importlib import import_module
from django.conf import settings
from quits import ledger
from quits.models import Group, User
u = User.objects.filter(handle="${handle}").first() or User.objects.create_user(${JSON.stringify(me)}, "${handle}")
g = Group.objects.create(name=${JSON.stringify(name)}, created_by=u)
ledger.seat(g, u.name, u)
for name in ${JSON.stringify(people)}: ledger.seat(g, name)
s = import_module(settings.SESSION_ENGINE).SessionStore()
s["_auth_user_id"], s["_auth_user_backend"] = str(u.pk), "django.contrib.auth.backends.ModelBackend"
s["_auth_user_hash"] = u.get_session_auth_hash()
s.create()
print(json.dumps({"key": s.session_key, "group": str(g.pk), "link": g.link}))`).split("\n").at(-1)!);
  await page.context().addCookies([{ name: "sessionid", value: out.key, url: ORIGIN }]);
  return { url: `/g/${out.group}`, link: `/join/${out.link}`, handle };
}

/** A fingerprint reader that always says yes. Chromium only. */
export async function fingerprint(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
}

/** Every test fails on a script error or a blocked request, whatever else it checks. (Safari calls a request that
 *  was cut off by leaving the page an access control problem. Everything here is one origin.) */
export const test = base.extend<{ quiet: void }>({
  quiet: [
    async ({ page }, use) => {
      const errors: string[] = [];
      const note = (text: string) => /Failed to load resource|^Fetch API cannot load \S+ ?\S+ due to access control checks\.$/.test(text) || errors.push(text);
      page.on("pageerror", (e) => note(String(e)));
      page.on("console", (m) => m.type() === "error" && note(m.text()));
      await use();
      if (errors.length) throw new Error(`The page reported errors:\n${errors.join("\n")}`);
    },
    { auto: true },
  ],
});
export { expect };

/** Nothing scrolls sideways, and nothing breaks the accessibility rules. */
export async function fine(page: Page, where: string) {
  // Contrast is measured at rest, not halfway through a fade, also on a screen that is only just loading.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.waitForLoadState("networkidle");
  // Lists scroll under the bar with the buttons. What it covers at the moment is no smaller for it.
  const flat = await page.addStyleTag({ content: ".sticky { position: static !important; }" });
  await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))));
  const extra = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(extra, `${where} scrolls sideways`).toBeLessThanOrEqual(0);
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
  await flat.evaluate((e) => (e as HTMLStyleElement).remove());
  await page.emulateMedia({ reducedMotion: null });
  expect(violations.map((v) => `${where}: ${v.id} ${v.nodes.map((n) => `${n.target} ${n.failureSummary}`).join(" | ")}`)).toEqual([]);
}
