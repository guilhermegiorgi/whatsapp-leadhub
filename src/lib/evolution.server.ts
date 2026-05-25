// Server-only helper for the Evolution API (WhatsApp).
// Must NOT be imported from client code.

type Method = "GET" | "POST" | "PUT" | "DELETE";

export type EvolutionRequestOptions = {
  method?: Method;
  path: string;
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined>;
  /** Optional per-instance token (overrides global apikey). */
  instanceToken?: string;
  /** Whether to return null instead of throwing on 404. */
  ignore404?: boolean;
};

function getCreds() {
  // @ts-ignore
  const env = (globalThis as any).env || process.env;

  const url = env.EVOLUTION_API_URL || env.EVOLUTION_API_BASE_URL;
  const key = env.EVOLUTION_API_KEY || env.EVOLUTION_API_GLOBAL_KEY;

  if (!url)
    throw new Error(
      "EVOLUTION_API_URL is not configured (checked EVOLUTION_API_URL and EVOLUTION_API_BASE_URL)",
    );
  if (!key)
    throw new Error(
      "EVOLUTION_API_KEY is not configured (checked EVOLUTION_API_KEY and EVOLUTION_API_GLOBAL_KEY)",
    );

  return { url: url.replace(/\/+$/, ""), key };
}

function buildUrl(base: string, path: string, query?: EvolutionRequestOptions["query"]) {
  const p = path.startsWith("/") ? path : `/${path}`;
  const u = new URL(base + p);
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      if (v === undefined || v === null) continue;
      u.searchParams.set(k, String(v));
    }
  }
  return u.toString();
}

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

export async function evolutionFetch<T extends JsonValue = JsonValue>(
  opts: EvolutionRequestOptions,
): Promise<T> {
  const { url, key } = getCreds();
  const target = buildUrl(url, opts.path, opts.query);

  const res = await fetch(target, {
    method: opts.method ?? "GET",
    headers: {
      "Content-Type": "application/json",
      apikey: opts.instanceToken ?? key,
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });

  const text = await res.text();
  let data: unknown;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }

  if (!res.ok) {
    if (res.status === 404 && opts.ignore404) {
      return null as any;
    }
    const msg =
      typeof data === "object" && data && "message" in data
        ? JSON.stringify((data as Record<string, unknown>).message)
        : typeof data === "string"
          ? data
          : `HTTP ${res.status}`;
    throw new Error(
      `Evolution API ${opts.method ?? "GET"} ${opts.path} failed [${res.status}]: ${msg}`,
    );
  }

  return data as T;
}

/** Normalize phone-like string. Strips non-digits from prefix but preserves @ suffix for groups/JIDs. */
export function normalizePhone(input: string): string {
  const at = input.indexOf("@");
  if (at >= 0) {
    const prefix = input.slice(0, at).replace(/\D+/g, "");
    return prefix + input.slice(at);
  }
  return input.replace(/\D+/g, "");
}
