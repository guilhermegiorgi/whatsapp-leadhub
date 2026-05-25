export const DEFAULT_CONVERSATION_CATEGORIES = [
  "lead",
  "group",
  "amigo",
  "familia",
  "marketing",
] as const;

/** Cannot be removed from settings (system categories) */
export const PROTECTED_CONVERSATION_CATEGORIES = ["lead", "group", "personal", "business"] as const;

export type ConversationCategory = (typeof DEFAULT_CONVERSATION_CATEGORIES)[number];

const FIXED_LABELS: Record<string, string> = {
  lead: "LEAD",
  group: "GRUPO",
  amigo: "AMIGO",
  familia: "FAMÍLIA",
  marketing: "MARKETING",
  personal: "PESSOAL",
  business: "EMPRESA",
};

const BADGE_CLASSES: Record<string, string> = {
  group: "border-purple-10/40 bg-purple-10/10 text-purple-10",
  amigo: "border-green-4/40 bg-green-4/10 text-green-4",
  familia: "border-yellow-9/40 bg-yellow-9/10 text-yellow-9",
  marketing: "border-blue-10/40 bg-blue-10/10 text-blue-10",
  lead: "border-primary/30 bg-primary/10 text-primary",
  personal: "border-border/20 bg-muted/50 text-muted-foreground",
  business: "border-border/20 bg-muted/50 text-muted-foreground",
};

export function normalizeConversationCategory(raw?: string): string {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_|_$/g, "");
}

export function formatConversationCategoryLabel(raw?: string): string {
  const v = normalizeConversationCategory(raw);
  if (!v) return "LEAD";
  if (FIXED_LABELS[v]) return FIXED_LABELS[v];
  return v.replace(/_/g, " ").toUpperCase();
}

export function conversationCategoryBadgeClass(category: string): string {
  const c = normalizeConversationCategory(category);
  return BADGE_CLASSES[c] || "border-border/20 bg-white/[0.04] text-muted-foreground";
}

export function isProtectedConversationCategory(cat: string): boolean {
  return (PROTECTED_CONVERSATION_CATEGORIES as readonly string[]).includes(
    normalizeConversationCategory(cat),
  );
}
