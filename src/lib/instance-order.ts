/** Ordem salva no D1 (instances.display_order). Helpers puras no cliente. */

export function instanceOrderFromDb(
  instances: Array<{ name: string; display_order?: number }>,
): string[] {
  return [...instances]
    .sort((a, b) => (a.display_order ?? 0) - (b.display_order ?? 0) || a.name.localeCompare(b.name))
    .map((i) => i.name);
}

/** Prioridade da lista salva primeiro; instâncias novas vão ao final. */
export function sortInstancesByOrder(names: string[], savedOrder: string[] = []): string[] {
  const remaining = new Set(names);
  const sorted: string[] = [];
  for (const n of savedOrder) {
    if (remaining.has(n)) {
      sorted.push(n);
      remaining.delete(n);
    }
  }
  for (const n of names) {
    if (remaining.has(n)) sorted.push(n);
  }
  return sorted;
}

export function getPrimaryInstance(names: string[], savedOrder: string[] = []): string | null {
  return sortInstancesByOrder(names, savedOrder)[0] ?? null;
}

/** Migra ordem antiga do localStorage para o banco (uma vez). */
const LEGACY_ORDER_KEY = "evolution.instanceOrder";

export function readLegacyInstanceOrder(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(LEGACY_ORDER_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((n) => typeof n === "string" && n.trim()) : [];
  } catch {
    return [];
  }
}

export function clearLegacyInstanceOrder(): void {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(LEGACY_ORDER_KEY);
}
