import type { ApiError } from "@/lib/types";

/** An error response from our own API, with the message already written for people. */
export class ApiFailure extends Error {
  readonly status: number;
  readonly code: string;
  readonly fields: Record<string, string>;
  readonly data: ApiError;

  constructor(status: number, data: ApiError) {
    super(data.message);
    this.name = "ApiFailure";
    this.status = status;
    this.code = data.error;
    this.fields = data.fields ?? {};
    this.data = data;
  }
}

const OFFLINE: ApiError = { error: "network", message: "Couldn't reach the server. Check your connection and try again." };

/**
 * Calls the API and returns the parsed JSON. Anything other than a 2xx is
 * thrown as an `ApiFailure`, including the network being down, so callers
 * have exactly one error shape to handle.
 */
export async function api<T>(path: string, options: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: options.method ?? (options.body === undefined ? "GET" : "POST"),
      headers: options.body === undefined ? { accept: "application/json" } : { accept: "application/json", "content-type": "application/json" },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: options.signal,
      credentials: "same-origin",
      cache: "no-store",
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiFailure(0, OFFLINE);
  }

  let data: unknown = null;
  try {
    data = await response.json();
  } catch {
    // An empty or non-JSON body: fine for a success, generic for a failure.
  }
  if (!response.ok) {
    const shaped = data && typeof data === "object" && "message" in data ? (data as ApiError) : { error: "server_error", message: "Something went wrong. Please try again." };
    throw new ApiFailure(response.status, shaped);
  }
  return data as T;
}

/** The message to show for any thrown value. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiFailure) return error.message;
  return "Something went wrong. Please try again.";
}
