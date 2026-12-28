/**
 * What is waiting to be sent: photos of bills, sentences and typed expenses. It is written to the phone first
 * and removed only when the server has it, so closing the app or a beach without signal can't lose a bill.
 * Everything has its own key, which the server uses to recognise it: sending twice never adds twice.
 */
import { useSyncExternalStore } from "react";
import { api, ApiError, type Expense, type Scan } from "./api";

export interface Job {
  key: string;
  group: string;
  at: number;
  kind: "photos" | "sentence" | "expense";
  blobs: Blob[];
  text: string;
  body?: { title: string; amount: number; payer: number; weights?: Record<number, number>; shares?: Record<number, number>; scan?: string };
  error?: string;
}
export type Done = { scan: Scan } | { expense: Expense };

const STORE = "jobs";
let opening: Promise<IDBDatabase> | undefined;

function db() {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open("quits", 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "key" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return opening;
}

/**
 * What is kept on the phone: bytes, because Safari can refuse to store a Blob. If the phone won't store
 * anything (a private window, a full disk), the job lives in memory and is sent from there.
 */
type Kept = Omit<Job, "blobs"> & { photos: { type: string; bytes: ArrayBuffer }[] };
const memory = new Map<string, Job>();

async function keep(job: Job) {
  const { blobs, ...rest } = job;
  try {
    const photos = await Promise.all(blobs.map(async (b) => ({ type: b.type, bytes: await b.arrayBuffer() })));
    await run("readwrite", (s) => s.put({ ...rest, photos } satisfies Kept));
    memory.delete(job.key);
  } catch {
    memory.set(job.key, job);
  }
}

async function run<T>(mode: IDBTransactionMode, act: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const tx = (await db()).transaction(STORE, mode);
  const request = act(tx.objectStore(STORE));
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve(request.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

// ---- what the screens see ----

export interface QueueState {
  waiting: Job[];
  sending: string | null;
  done: Record<string, Done>;
}
let state: QueueState = { waiting: [], sending: null, done: {} };
const listeners = new Set<() => void>();
const set = (next: Partial<QueueState>) => {
  state = { ...state, ...next };
  listeners.forEach((l) => l());
};
export const useQueue = () =>
  useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => state,
  );
export const peek = () => state;

async function load() {
  const kept = await run<Kept[]>("readonly", (s) => s.getAll()).catch(() => []);
  // The same job keeps the same Blobs, so pictures on screen don't flicker.
  const known = new Map(state.waiting.map((v) => [v.key, v.blobs]));
  const all = kept.map(({ photos, ...j }): Job => ({ ...j, blobs: known.get(j.key) ?? photos.map((p) => new Blob([p.bytes], { type: p.type })) }));
  set({ waiting: [...all, ...memory.values()].sort((a, b) => a.at - b.at) });
}

// ---- putting in, sending ----

export async function add(job: Pick<Job, "group" | "kind"> & Partial<Job>): Promise<string> {
  const full: Job = { key: crypto.randomUUID(), at: Date.now(), blobs: [], text: "", ...job };
  await keep(full);
  await load();
  void send();
  return full.key;
}

export async function remove(key: string) {
  memory.delete(key);
  await run("readwrite", (s) => s.delete(key)).catch(() => {});
  await load();
}

async function post({ key, group, at, kind, blobs, text, body }: Job): Promise<Done> {
  const when = new Date(at).toISOString();
  if (kind === "expense") return { expense: await api<Expense>(`/groups/${group}/expenses`, { body: { ...body, at: when, key } }) };
  if (kind === "sentence") return { scan: await api<Scan>(`/groups/${group}/sentences`, { body: { text, at: when, key } }) };
  const form = new FormData();
  blobs.forEach((b, i) => form.append("photos", b, `${i}.jpg`));
  form.append("at", when);
  return { scan: await api<Scan>(`/groups/${group}/scans`, { body: form, headers: { "Idempotency-Key": key } }) };
}

let busy = false;
let onSent: (group: string) => void = () => {};
export const whenSent = (f: typeof onSent) => void (onSent = f);

/** Send everything that waits, oldest first. */
export async function send() {
  if (busy) return;
  busy = true;
  try {
    await load();
    const tried = new Set<string>();
    for (;;) {
      const job = state.waiting.find((v) => !tried.has(v.key) && !v.error);
      if (!job) break;
      tried.add(job.key);
      set({ sending: job.key });
      try {
        const done = await post(job);
        set({ done: { ...state.done, [job.key]: done } });
        await remove(job.key);
        onSent(job.group);
      } catch (e) {
        const error = e as ApiError;
        if (!error.status || error.status === 401 || error.status === 403) break; // later, unchanged
        await keep({ ...job, error: error.message });
        await load();
      }
    }
  } finally {
    busy = false;
    set({ sending: null });
  }
}

export function start() {
  void send();
  addEventListener("online", () => void send());
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && void send());
}
