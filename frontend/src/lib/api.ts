import type { components } from "./schema";

type S = components["schemas"];
export type Me = S["Me"];
export type Door = S["Door"];
export type Knock = S["KnockOut"];
export type Passkey = S["PasskeyOut"];
export type Group = S["GroupOut"];
export type GroupRow = S["GroupRow"];
export type Member = S["MemberOut"];
export type Expense = S["ExpenseOut"];
export type Scan = S["ScanOut"];
export type Question = S["QuestionOut"];
export type Change = S["ChangeOut"];
export type Person = S["PersonOut"];
export type Same = S["SameOut"];
export type Deleted = S["DeletedRow"];

/** What went wrong, in words meant for the person. Status 0 means there was no connection. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

const cookie = (name: string) => document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`))?.[1] ?? "";

export async function api<T>(path: string, init: { method?: string; body?: unknown; headers?: HeadersInit } = {}) {
  const { method = init.body ? "POST" : "GET", body } = init;
  const headers = new Headers(init.headers);
  if (method !== "GET") headers.set("X-CSRFToken", cookie("csrftoken"));
  const form = body instanceof FormData;
  if (body !== undefined && !form) headers.set("Content-Type", "application/json");
  let response: Response;
  try {
    response = await fetch(`/api/v1${path}`, { method, headers, body: form ? body : JSON.stringify(body) });
  } catch {
    throw new ApiError("There's no connection right now.", 0);
  }
  if (response.status === 204) return undefined as T;
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = data?.detail;
    // Validation errors come as a list, one per field.
    const text = typeof detail === "string" ? detail : Array.isArray(detail) ? detail[0]?.msg : null;
    // A gateway answering for a server that is down is the same to the user as no connection.
    const down = response.status === 502 || response.status === 503 || response.status === 504 || response.status >= 520;
    throw new ApiError(text ?? "Something went wrong. Try again.", down ? 0 : response.status);
  }
  return data as T;
}

export const photoUrl = (id: string) => `/api/v1/photos/${id}`;
