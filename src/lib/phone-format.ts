/** Digits from a WhatsApp JID (user or owner). */
export function jidToPhone(jid: string): string {
  return jid.split("@")[0]?.replace(/\D+/g, "") ?? "";
}

/** Full user JID when Evolution/DB stores only digits. */
export function ensureUserJid(input: string): string {
  const t = input.trim();
  if (!t) return t;
  if (t.includes("@")) return t;
  const d = t.replace(/\D/g, "");
  return d ? `${d}@s.whatsapp.net` : t;
}

/**
 * Brazil mobile: old 55+DDD+8digits vs new 55+DDD+9+8digits.
 * e.g. 556598024419 ↔ 5565998024419
 */
export function expandBrazilPhoneDigits(clean: string): string[] {
  const d = clean.replace(/\D/g, "");
  const out = new Set<string>();
  if (!d.startsWith("55") || d.length < 12) return [...out];

  const national = d.slice(2);
  if (national.length < 10) return [...out];

  const ddd = national.slice(0, 2);
  const local = national.slice(2);

  // 12-digit intl (55+DDD+8): often missing the mobile "9" after DDD → 13-digit canonical
  if (d.length === 12 && local.length === 8) {
    const with9AfterDdd = `55${ddd}9${local}`;
    out.add(with9AfterDdd);
    out.add(`${ddd}9${local}`);
  }
  if (local.length === 8 && local[0] !== "9") {
    const with9 = `55${ddd}9${local}`;
    out.add(with9);
    out.add(`${ddd}9${local}`);
  }
  if (local.length === 9 && local[0] === "9") {
    const without9 = `55${ddd}${local.slice(1)}`;
    out.add(without9);
    out.add(`${ddd}${local.slice(1)}`);
  }

  return [...out];
}

/** All JID/phone strings to query Evolution or D1 for one contact. */
export function expandJidLookupVariants(jidOrPhone: string): string[] {
  const out = new Set<string>();
  const raw = jidOrPhone.trim();
  if (!raw) return [];

  out.add(raw);
  const userJid = ensureUserJid(raw);
  out.add(userJid);

  const clean = jidToPhone(userJid);
  if (clean) {
    out.add(clean);
    out.add(`${clean}@s.whatsapp.net`);
    for (const br of expandBrazilPhoneDigits(clean)) {
      out.add(br);
      out.add(`${br}@s.whatsapp.net`);
    }
    if (clean.startsWith("55") && clean.length > 11) {
      const noCc = clean.slice(2);
      out.add(noCc);
      out.add(`${noCc}@s.whatsapp.net`);
    } else if (clean.length >= 10 && clean.length <= 11) {
      out.add(`55${clean}`);
      out.add(`55${clean}@s.whatsapp.net`);
    }
  }

  return [...out].filter(Boolean);
}

/** Human-readable phone, e.g. +55 11 99999-9999 */
export function formatPhoneFromJid(jid: string): string {
  const phone = jidToPhone(jid);
  if (!phone) return jid;
  if (phone.length >= 12) {
    const cc = phone.slice(0, 2);
    const ar = phone.slice(2, 4);
    const mid = phone.slice(4, phone.length - 4);
    const end = phone.slice(-4);
    return `+${cc} ${ar} ${mid}-${end}`;
  }
  return `+${phone}`;
}
