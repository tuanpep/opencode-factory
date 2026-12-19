import type { ProxyError } from "./proxy";

/** Browser-side access to the console's proxy. Nothing here knows the token. */
export const BASE = "/api/factory";

export class FactoryError extends Error {
  readonly status: number;
  readonly code: ProxyError["code"] | "http" | "network";

  constructor(message: string, status: number, code: FactoryError["code"]) {
    super(message);
    this.name = "FactoryError";
    this.status = status;
    this.code = code;
  }
}

export function apiPath(
  path: string,
  params?: Record<string, string | number | undefined>,
): string {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(params ?? {})) {
    if (value !== undefined && value !== "") query.set(name, String(value));
  }
  const text = query.toString();
  return `${BASE}/${path}${text ? `?${text}` : ""}`;
}

export async function getJson<T>(
  path: string,
  signal?: AbortSignal,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      headers: { accept: "application/json" },
      cache: "no-store",
      ...(signal ? { signal } : {}),
    });
  } catch {
    throw new FactoryError("The console server did not answer.", 0, "network");
  }
  const body: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    const failure = (body ?? {}) as Partial<ProxyError>;
    throw new FactoryError(
      failure.error ?? `Request failed with ${response.status}.`,
      response.status,
      failure.code ?? "http",
    );
  }
  return body as T;
}
