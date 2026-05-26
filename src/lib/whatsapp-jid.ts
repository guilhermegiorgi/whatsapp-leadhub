/**
 * WhatsApp identifiers: phone JID (@s.whatsapp.net), group (@g.us), LID (@lid).
 * Evolution/Baileys may send LID as remoteJid with the real JID in *Alt / *Pn fields.
 */

import { ensureUserJid, expandJidLookupVariants } from "./phone-format";

export function isLidJid(jid?: string | null): boolean {
  return typeof jid === "string" && jid.endsWith("@lid");
}

export function isPhoneJid(jid?: string | null): boolean {
  return typeof jid === "string" && jid.endsWith("@s.whatsapp.net");
}

export function isGroupJid(jid?: string | null): boolean {
  return typeof jid === "string" && jid.endsWith("@g.us");
}

/** Merge/dedup key for inbox chat maps — keeps @g.us / @lid / phone distinct. */
export function normalizeChatMergeKey(jid: string): string {
  const trimmed = jid.trim();
  const at = trimmed.indexOf("@");
  if (at === -1) return `p:${trimmed.replace(/\D/g, "")}`;
  const user = trimmed.slice(0, at);
  const domain = trimmed.slice(at + 1).toLowerCase();
  const digits = user.replace(/\D/g, "");
  if (domain === "g.us") return `g:${digits}`;
  if (domain === "lid") return `lid:${digits}`;
  if (domain === "s.whatsapp.net") return `p:${digits}`;
  return `${domain}:${digits}`;
}

function chatJidVariantSet(jid: string, altJid?: string | null): Set<string> {
  const set = new Set<string>();
  const add = (j?: string | null) => {
    if (!j) return;
    for (const v of expandJidLookupVariants(ensureUserJid(j))) set.add(v);
  };
  add(jid);
  add(altJid);
  return set;
}

/** True when a message key targets this chat (not another group/contact). */
export function messageKeyBelongsToChat(
  chatRemoteJid: string,
  chatRemoteJidAlt: string | null | undefined,
  isGroup: boolean,
  key: WhatsAppKeyLike | null | undefined,
): boolean {
  if (!key) return false;

  const chatSet = chatJidVariantSet(chatRemoteJid, chatRemoteJidAlt);

  const candidates = [
    key.remoteJid,
    key.remoteJidAlt,
    key.senderPn,
    resolveMessageKeyJid(key),
  ].filter((j): j is string => typeof j === "string" && j.length > 0);

  if (!isGroup && candidates.some((j) => isGroupJid(j))) return false;

  if (isGroup) {
    const groupCandidates = candidates.filter((j) => isGroupJid(j));
    if (groupCandidates.length > 0) {
      return groupCandidates.some((j) => chatSet.has(ensureUserJid(j)));
    }
    // Inbound group msgs sometimes omit @g.us on key; trust the group chat row
    return true;
  }

  for (const c of candidates) {
    const ej = ensureUserJid(c);
    if (isGroupJid(ej)) continue;
    for (const v of expandJidLookupVariants(ej)) {
      if (chatSet.has(v)) return true;
    }
  }
  return false;
}

export type WhatsAppKeyLike = {
  remoteJid?: string | null;
  remoteJidAlt?: string | null;
  participant?: string | null;
  participantAlt?: string | null;
  participantPn?: string | null;
  senderPn?: string | null;
};

function firstNonLid(...candidates: Array<string | null | undefined>): string | null {
  for (const c of candidates) {
    if (typeof c === "string" && c.length > 0 && !isLidJid(c)) return c;
  }
  return null;
}

/** Resolve chat/contact JID from key fields (messages, webhooks). */
export function resolveWhatsAppJid(
  rawJid?: string | null,
  altJid?: string | null,
  extras?: { senderPn?: string | null; fallbackId?: string | null },
): string | null {
  if (!rawJid || typeof rawJid !== "string") {
    return firstNonLid(altJid, extras?.senderPn, extras?.fallbackId);
  }

  if (!isLidJid(rawJid)) return rawJid;

  return (
    firstNonLid(altJid, extras?.senderPn, extras?.fallbackId) ??
    // Unresolved LID — caller may still show by pushName; avoid persisting as primary key when possible
    null
  );
}

export function resolveMessageKeyJid(key?: WhatsAppKeyLike | null): string | null {
  if (!key) return null;
  return resolveWhatsAppJid(key.remoteJid, key.remoteJidAlt, { senderPn: key.senderPn });
}

/** Resolve group participant to phone JID when possible. */
export function resolveParticipantJid(key?: WhatsAppKeyLike | null): string | null {
  if (!key?.participant) return null;
  const raw = key.participant;
  if (!isLidJid(raw)) return raw;
  return key.participantAlt || key.participantPn || raw;
}

export type ChatLike = {
  remoteJid?: string | null;
  id?: string | null;
  jid?: string | null;
  remoteJidAlt?: string | null;
  lastMessage?: { key?: WhatsAppKeyLike | null } | null;
};

/** Resolve JID from Evolution findChats row (multiple field names). */
/** Numeric LID token as shown in message text (@113988515950798). */
export function lidNumericFromJid(jid?: string | null): string | null {
  if (!jid || typeof jid !== "string") return null;
  const base = jid.split("@")[0]?.replace(/\D/g, "");
  return base && base.length >= 8 ? base : null;
}

export function toLidJid(numeric: string): string {
  const n = numeric.replace(/\D/g, "");
  return `${n}@lid`;
}

const MENTION_NUMERIC_RE = /@(\d{8,20})\b/g;

export function extractMentionNumericIds(text: string): string[] {
  const ids: string[] = [];
  let m: RegExpExecArray | null;
  const re = new RegExp(MENTION_NUMERIC_RE.source, "g");
  while ((m = re.exec(text)) !== null) {
    if (m[1]) ids.push(m[1]);
  }
  return ids;
}

export type LidMappingInput = {
  lidKey: string;
  phoneJid: string;
  displayName?: string | null;
};

/** Collect LID→phone pairs from webhook message payload. */
export function collectLidMappingsFromWebhook(
  msgData: { key?: WhatsAppKeyLike | null; pushName?: string | null },
  messageObj: Record<string, unknown> | null | undefined,
): LidMappingInput[] {
  const out: LidMappingInput[] = [];
  const seen = new Set<string>();
  const pushName = msgData.pushName?.trim() || undefined;

  const push = (
    lidRaw: string | null | undefined,
    phoneJid: string | null | undefined,
    name?: string,
  ) => {
    if (!lidRaw || !phoneJid || !isLidJid(lidRaw) || !isPhoneJid(phoneJid)) return;
    const numeric = lidNumericFromJid(lidRaw);
    if (!numeric) return;
    for (const lidKey of [numeric, toLidJid(numeric), lidRaw]) {
      const k = `${lidKey}|${phoneJid}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ lidKey, phoneJid, displayName: name });
    }
  };

  const key = msgData.key;
  if (key) {
    push(key.remoteJid, resolveMessageKeyJid(key), pushName);
    push(key.participant, resolveParticipantJid(key), pushName);
  }

  const ctx =
    (messageObj?.extendedTextMessage as { contextInfo?: Record<string, unknown> } | undefined)
      ?.contextInfo ||
    (messageObj?.imageMessage as { contextInfo?: Record<string, unknown> } | undefined)
      ?.contextInfo ||
    (messageObj?.videoMessage as { contextInfo?: Record<string, unknown> } | undefined)
      ?.contextInfo ||
    (messageObj?.documentMessage as { contextInfo?: Record<string, unknown> } | undefined)
      ?.contextInfo;

  const mentioned = ctx?.mentionedJid;
  const mentionedList = ctx?.mentionedJidList;
  const text =
    (messageObj?.extendedTextMessage as { text?: string } | undefined)?.text ||
    (messageObj?.conversation as string | undefined) ||
    "";

  if (Array.isArray(mentionedList)) {
    for (const item of mentionedList) {
      if (!item || typeof item !== "object") continue;
      const row = item as Record<string, unknown>;
      const lidRaw =
        (typeof row.lid === "string" && row.lid) ||
        (typeof row.userJid === "string" && row.userJid) ||
        (typeof row.id === "string" && row.id) ||
        null;
      const phoneRaw =
        (typeof row.phoneNumber === "string" && row.phoneNumber) ||
        (typeof row.pnJid === "string" && row.pnJid) ||
        (typeof row.participantPn === "string" && row.participantPn) ||
        null;
      const phoneJid =
        phoneRaw && !phoneRaw.includes("@")
          ? `${phoneRaw.replace(/\D/g, "")}@s.whatsapp.net`
          : phoneRaw;
      push(lidRaw, phoneJid, typeof row.name === "string" ? row.name : pushName);
    }
  }

  if (Array.isArray(mentioned)) {
    const tokens = extractMentionNumericIds(text);
    const lidJids = mentioned.filter((m): m is string => typeof m === "string" && isLidJid(m));
    const phoneJids = mentioned.filter((m): m is string => typeof m === "string" && isPhoneJid(m));

    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i];
      const lidJid = lidJids[i] || toLidJid(token);
      const phone = phoneJids[i] || (phoneJids.length === 1 ? phoneJids[0] : null);
      if (phone) push(lidJid, phone);
    }

    mentioned.forEach((mj: unknown, i: number) => {
      if (typeof mj !== "string") return;
      if (isPhoneJid(mj)) {
        const token = tokens[i] || lidNumericFromJid(mj);
        if (token) {
          push(toLidJid(token), mj);
          push(token, mj);
        }
        return;
      }
      if (isLidJid(mj)) {
        if (key) {
          const alt = key.participantAlt || key.remoteJidAlt || key.participantPn || key.senderPn;
          if (typeof alt === "string" && isPhoneJid(alt)) push(mj, alt, pushName);
        }
      }
    });
  }

  return out;
}

/** Replace @113988515950798 tokens with @DisplayName using a lidKey→label map. */
export function resolveMentionsInText(
  text: string,
  labelsByLidKey: Record<string, string>,
): string {
  if (!text || Object.keys(labelsByLidKey).length === 0) return text;
  return text.replace(MENTION_NUMERIC_RE, (full, numeric: string) => {
    const label =
      labelsByLidKey[numeric] ||
      labelsByLidKey[toLidJid(numeric)] ||
      labelsByLidKey[`${numeric}@lid`];
    return label ? `@${label}` : full;
  });
}

export function resolveParticipantDisplayName(
  senderName: string | null | undefined,
  participantJid: string | null | undefined,
  rawKey: WhatsAppKeyLike | null | undefined,
  labelsByLidKey: Record<string, string>,
): string {
  if (senderName?.trim()) return senderName.trim();
  const numeric = lidNumericFromJid(participantJid);
  if (numeric && labelsByLidKey[numeric]) return labelsByLidKey[numeric];
  const phone = resolveParticipantJid(rawKey || { participant: participantJid });
  if (phone && isPhoneJid(phone)) {
    const n = phone.split("@")[0];
    return labelsByLidKey[n] || n;
  }
  if (participantJid) return participantJid.split("@")[0];
  return "";
}

export function resolveChatJid(
  chat: ChatLike,
  lidToPhone?: Record<string, string> | null,
): {
  jid: string | null;
  unresolvedLid: boolean;
} {
  const rawJid = chat.remoteJid ?? chat.id ?? chat.jid ?? null;
  if (rawJid && isGroupJid(rawJid)) {
    return { jid: rawJid, unresolvedLid: false };
  }
  const lastKey = chat.lastMessage?.key;
  if (lastKey?.remoteJid && isGroupJid(lastKey.remoteJid)) {
    return { jid: lastKey.remoteJid, unresolvedLid: false };
  }
  const altJid =
    chat.remoteJidAlt ??
    lastKey?.remoteJidAlt ??
    lastKey?.senderPn ??
    lastKey?.participantPn ??
    null;
  const fallbackId =
    typeof chat.id === "string" && !isLidJid(chat.id) && chat.id !== rawJid ? chat.id : null;

  let jid = resolveWhatsAppJid(rawJid, altJid, {
    senderPn: lastKey?.senderPn,
    fallbackId,
  });

  if (!jid && lastKey) {
    jid = resolveMessageKeyJid(lastKey);
  }

  if (!jid && rawJid && lidToPhone) {
    const numeric = lidNumericFromJid(rawJid);
    jid =
      lidToPhone[rawJid] ||
      (numeric ? lidToPhone[numeric] || lidToPhone[toLidJid(numeric)] : null) ||
      null;
  }

  const rawForLid = rawJid || lastKey?.remoteJid || null;
  return {
    jid,
    unresolvedLid: isLidJid(rawForLid) && !jid,
  };
}

export function lidLookupKeys(jid: string): string[] {
  const numeric = lidNumericFromJid(jid);
  const keys = [jid];
  if (numeric) {
    keys.push(numeric, toLidJid(numeric));
  }
  return keys;
}

export type MessageQueryJidOptions = {
  remoteJidAlt?: string | null;
  lidToPhone?: Record<string, string> | null;
  lastMessageKey?: WhatsAppKeyLike | null;
};

/** All JIDs to query Evolution/DB for history (LID + phone + alts). */
export function collectMessageQueryJids(
  remoteJid: string,
  opts?: MessageQueryJidOptions,
): string[] {
  const out = new Set<string>();
  const add = (j?: string | null) => {
    if (typeof j === "string" && j.length > 0 && !j.includes("@broadcast")) out.add(j);
  };

  add(remoteJid);
  add(opts?.remoteJidAlt);

  const key = opts?.lastMessageKey;
  const queryAsGroup = isGroupJid(remoteJid);

  if (key) {
    if (queryAsGroup) {
      if (isGroupJid(key.remoteJid)) add(key.remoteJid);
      const resolved = resolveMessageKeyJid(key);
      if (isGroupJid(resolved)) add(resolved);
    } else {
      add(key.remoteJid);
      add(key.remoteJidAlt);
      add(key.senderPn);
      add(resolveMessageKeyJid(key));
      add(resolveParticipantJid(key));
    }
  }

  const { jid: resolved } = resolveChatJid(
    {
      remoteJid,
      remoteJidAlt: opts?.remoteJidAlt,
      lastMessage: key ? { key } : null,
    },
    opts?.lidToPhone,
  );
  add(resolved);

  const map = opts?.lidToPhone;
  if (map) {
    for (const lookupKey of lidLookupKeys(remoteJid)) {
      if (map[lookupKey]) add(map[lookupKey]);
    }
    if (resolved && isPhoneJid(resolved)) {
      for (const [lidKey, phoneJid] of Object.entries(map)) {
        if (phoneJid === resolved) {
          add(lidKey);
          if (!lidKey.includes("@")) add(toLidJid(lidKey));
        }
      }
    }
    if (isLidJid(remoteJid)) {
      for (const lookupKey of lidLookupKeys(remoteJid)) {
        const phone = map[lookupKey];
        if (phone) add(phone);
      }
    }
  }

  for (const extra of expandJidLookupVariants(remoteJid)) add(extra);
  if (opts?.remoteJidAlt) {
    for (const extra of expandJidLookupVariants(opts.remoteJidAlt)) add(extra);
  }

  return [...out];
}

/** JIDs to persist webhook messages under (phone + LID + BR variants). */
export function collectWebhookStorageJids(key: WhatsAppKeyLike): string[] {
  const set = new Set<string>();
  const add = (j?: string | null) => {
    if (!j || j.includes("@broadcast")) return;
    for (const v of expandJidLookupVariants(ensureUserJid(j))) set.add(v);
  };
  const resolved = resolveMessageKeyJid(key);
  const groupJid = [key.remoteJid, resolved, key.remoteJidAlt].find((j) => isGroupJid(j));
  if (groupJid) {
    add(groupJid);
    return [...set];
  }
  add(resolved);
  add(key.remoteJid);
  add(key.remoteJidAlt);
  add(key.senderPn);
  return [...set];
}

export function pickCanonicalContactJid(jids: string[]): string | null {
  const group = jids.find((j) => isGroupJid(j));
  if (group) return group;
  const phone = jids.find((j) => isPhoneJid(j) && !isLidJid(j));
  if (phone) return phone;
  return jids.find((j) => !j.includes("@broadcast")) ?? null;
}

/** Evolution messages.upsert payloads vary by version. */
export function normalizeWebhookMessageUpserts(data: unknown): Array<{
  key?: WhatsAppKeyLike | null;
  message?: Record<string, unknown>;
  pushName?: string;
  messageTimestamp?: number;
  groupMetadata?: { subject?: string };
  base64?: unknown;
}> {
  if (!data || typeof data !== "object") return [];
  const d = data as Record<string, unknown>;
  if (Array.isArray(data)) {
    return (data as unknown[]).filter((m) => m && typeof m === "object") as ReturnType<
      typeof normalizeWebhookMessageUpserts
    >;
  }
  if (d.key) return [d as ReturnType<typeof normalizeWebhookMessageUpserts>[number]];
  if (Array.isArray(d.messages)) {
    return d.messages.filter((m) => m && typeof m === "object") as ReturnType<
      typeof normalizeWebhookMessageUpserts
    >;
  }
  return [];
}
