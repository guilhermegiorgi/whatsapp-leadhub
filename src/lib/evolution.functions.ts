// Type-safe server functions wrapping the Evolution API.
// Safe to import from client code: build replaces handlers with RPC stubs.

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { evolutionFetch, normalizePhone } from "./evolution.server";
import {
  collectMessageQueryJids,
  isLidJid,
  resolveChatJid,
  resolveParticipantJid,
} from "./whatsapp-jid";

/* ----------------------------- shared schemas ----------------------------- */

const InstanceName = z.string().trim().min(1).max(120);

/* ============================== INSTANCES ================================ */

export const listInstances = createServerFn({ method: "GET" }).handler(async () => {
  const data: any = await evolutionFetch({ path: "/instance/fetchInstances" });

  if (Array.isArray(data)) {
    return { instances: data };
  }

  if (Array.isArray(data?.instances)) {
    return { instances: data.instances };
  }

  if (Array.isArray(data?.data)) {
    return { instances: data.data };
  }

  if (
    data &&
    typeof data === "object" &&
    (data.instanceName || data.name || data.instance?.instanceName)
  ) {
    return { instances: [data] };
  }

  return { instances: [] as any[] };
});

export const createInstance = createServerFn({ method: "POST" })
  .inputValidator((input) =>
    z
      .object({
        instanceName: InstanceName,
        number: z.string().trim().optional(),
        token: z.string().trim().optional(),
        qrcode: z.boolean().default(true),
        integration: z
          .enum(["WHATSAPP-BAILEYS", "WHATSAPP-BUSINESS", "EVOLUTION"])
          .default("WHATSAPP-BAILEYS"),
        rejectCall: z.boolean().optional(),
        msgCall: z.string().optional(),
        groupsIgnore: z.boolean().optional(),
        alwaysOnline: z.boolean().optional(),
        readMessages: z.boolean().optional(),
        readStatus: z.boolean().optional(),
        syncFullHistory: z.boolean().optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    return evolutionFetch({
      method: "POST",
      path: "/instance/create",
      body: {
        instanceName: data.instanceName,
        number: data.number ? normalizePhone(data.number) : undefined,
        token: data.token,
        qrcode: data.qrcode,
        integration: data.integration,
        reject_call: data.rejectCall,
        msgCall: data.msgCall,
        groupsIgnore: data.groupsIgnore,
        alwaysOnline: data.alwaysOnline,
        readMessages: data.readMessages,
        readStatus: data.readStatus,
        syncFullHistory: data.syncFullHistory,
      },
    });
  });

export const connectInstance = createServerFn({ method: "GET" })
  .inputValidator((input) => z.object({ instanceName: InstanceName }).parse(input))
  .handler(async ({ data }) => {
    return evolutionFetch<{ code?: string; base64?: string; pairingCode?: string }>({
      path: `/instance/connect/${encodeURIComponent(data.instanceName)}`,
    });
  });

export const connectionState = createServerFn({ method: "GET" })
  .inputValidator((input) => z.object({ instanceName: InstanceName }).parse(input))
  .handler(async ({ data }) => {
    return evolutionFetch<{
      instance: { instanceName: string; state: "open" | "connecting" | "close" };
    }>({
      path: `/instance/connectionState/${encodeURIComponent(data.instanceName)}`,
    });
  });

export const restartInstance = createServerFn({ method: "POST" })
  .inputValidator((input) => z.object({ instanceName: InstanceName }).parse(input))
  .handler(async ({ data }) =>
    evolutionFetch({
      method: "PUT",
      path: `/instance/restart/${encodeURIComponent(data.instanceName)}`,
    }),
  );

export const logoutInstance = createServerFn({ method: "POST" })
  .inputValidator((input) => z.object({ instanceName: InstanceName }).parse(input))
  .handler(async ({ data }) =>
    evolutionFetch({
      method: "DELETE",
      path: `/instance/logout/${encodeURIComponent(data.instanceName)}`,
    }),
  );

export const deleteInstance = createServerFn({ method: "POST" })
  .inputValidator((input) => z.object({ instanceName: InstanceName }).parse(input))
  .handler(async ({ data }) =>
    evolutionFetch({
      method: "DELETE",
      path: `/instance/delete/${encodeURIComponent(data.instanceName)}`,
    }),
  );

export const setPresence = createServerFn({ method: "POST" })
  .inputValidator((input) =>
    z
      .object({
        instanceName: InstanceName,
        presence: z.enum(["available", "unavailable"]),
      })
      .parse(input),
  )
  .handler(async ({ data }) =>
    evolutionFetch({
      method: "POST",
      path: `/instance/setPresence/${encodeURIComponent(data.instanceName)}`,
      body: { presence: data.presence },
    }),
  );

/* =============================== SETTINGS ================================ */

export const setInstanceSettings = createServerFn({ method: "POST" })
  .inputValidator((input) =>
    z
      .object({
        instanceName: InstanceName,
        rejectCall: z.boolean().optional(),
        msgCall: z.string().optional(),
        groupsIgnore: z.boolean().optional(),
        alwaysOnline: z.boolean().optional(),
        readMessages: z.boolean().optional(),
        readStatus: z.boolean().optional(),
        syncFullHistory: z.boolean().optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }) =>
    evolutionFetch({
      method: "POST",
      path: `/settings/set/${encodeURIComponent(data.instanceName)}`,
      body: {
        reject_call: data.rejectCall,
        msg_call: data.msgCall,
        groups_ignore: data.groupsIgnore,
        always_online: data.alwaysOnline,
        read_messages: data.readMessages,
        read_status: data.readStatus,
        sync_full_history: data.syncFullHistory,
      },
    }),
  );

export const getInstanceSettings = createServerFn({ method: "GET" })
  .inputValidator((input) => z.object({ instanceName: InstanceName }).parse(input))
  .handler(async ({ data }) =>
    evolutionFetch({
      path: `/settings/find/${encodeURIComponent(data.instanceName)}`,
      ignore404: true,
    }),
  );

/* ============================== MESSAGES ================================= */

const QuotedSchema = z
  .object({
    key: z.object({
      id: z.string(),
    }),
    message: z.any(),
  })
  .optional();

export const sendText = createServerFn({ method: "POST" })
  .inputValidator((input) =>
    z
      .object({
        instanceName: InstanceName,
        number: z.string().min(8).max(40),
        text: z.string().min(1).max(8000),
        delay: z.number().int().min(0).max(60_000).optional(),
        mentioned: z.array(z.string()).optional(),
        mentionsEveryOne: z.boolean().optional(),
        quoted: QuotedSchema,
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const body: any = {
      number: normalizePhone(data.number),
      text: data.text,
      delay: data.delay ?? 1200,
    };
    if (data.quoted) {
      body.quoted = data.quoted;
      console.log("[sendText] quoted body:", JSON.stringify(body).slice(0, 600));
    }
    if (data.mentioned) body.mentioned = data.mentioned;
    if (data.mentionsEveryOne !== undefined) body.mentionsEveryOne = data.mentionsEveryOne;

    return evolutionFetch({
      method: "POST",
      path: `/message/sendText/${encodeURIComponent(data.instanceName)}`,
      body,
    });
  });

export const sendMedia = createServerFn({ method: "POST" })
  .inputValidator((input) =>
    z
      .object({
        instanceName: InstanceName,
        number: z.string().min(8).max(40),
        mediatype: z.enum(["image", "video", "document", "gif"]),
        mimetype: z.string().min(1).max(120),
        media: z.string().min(1), // URL or base64
        caption: z.string().max(2000).optional(),
        fileName: z.string().max(200).optional(),
        delay: z.number().int().min(0).max(60_000).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }) =>
    evolutionFetch({
      method: "POST",
      path: `/message/sendMedia/${encodeURIComponent(data.instanceName)}`,
      body: { ...data, number: normalizePhone(data.number) },
    }),
  );

export const sendAudio = createServerFn({ method: "POST" })
  .inputValidator((input) =>
    z
      .object({
        instanceName: InstanceName,
        number: z.string().min(8).max(40),
        audio: z.string().min(1),
        delay: z.number().int().min(0).max(60_000).optional(),
        encoding: z.boolean().default(true),
      })
      .parse(input),
  )
  .handler(async ({ data }) =>
    evolutionFetch({
      method: "POST",
      path: `/message/sendAudio/${encodeURIComponent(data.instanceName)}`,
      body: { ...data, number: normalizePhone(data.number) },
    }),
  );

export const sendSticker = createServerFn({ method: "POST" })
  .inputValidator((input) =>
    z
      .object({
        instanceName: InstanceName,
        number: z.string().min(8).max(40),
        sticker: z.string().min(1),
        delay: z.number().int().min(0).max(60_000).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }) =>
    evolutionFetch({
      method: "POST",
      path: `/message/sendSticker/${encodeURIComponent(data.instanceName)}`,
      body: { ...data, number: normalizePhone(data.number) },
    }),
  );

export const sendLocation = createServerFn({ method: "POST" })
  .inputValidator((input) =>
    z
      .object({
        instanceName: InstanceName,
        number: z.string().min(8).max(40),
        name: z.string().min(1).max(120),
        address: z.string().min(1).max(240),
        latitude: z.number(),
        longitude: z.number(),
        delay: z.number().int().min(0).max(60_000).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }) =>
    evolutionFetch({
      method: "POST",
      path: `/message/sendLocation/${encodeURIComponent(data.instanceName)}`,
      body: { ...data, number: normalizePhone(data.number) },
    }),
  );

export const sendContactCard = createServerFn({ method: "POST" })
  .inputValidator((input) =>
    z
      .object({
        instanceName: InstanceName,
        number: z.string().min(8).max(40),
        contact: z
          .array(
            z.object({
              fullName: z.string().min(1).max(120),
              wuid: z.string().min(8).max(40),
              phoneNumber: z.string().min(8).max(40),
              organization: z.string().max(120).optional(),
              email: z.string().email().optional(),
              url: z.string().url().optional(),
            }),
          )
          .min(1)
          .max(20),
      })
      .parse(input),
  )
  .handler(async ({ data }) =>
    evolutionFetch({
      method: "POST",
      path: `/message/sendContact/${encodeURIComponent(data.instanceName)}`,
      body: { number: normalizePhone(data.number), contact: data.contact },
    }),
  );

export const sendReaction = createServerFn({ method: "POST" })
  .inputValidator((input) =>
    z
      .object({
        instanceName: InstanceName,
        key: z.object({ remoteJid: z.string(), fromMe: z.boolean(), id: z.string() }),
        reaction: z.string().max(8),
      })
      .parse(input),
  )
  .handler(async ({ data }) =>
    evolutionFetch({
      method: "POST",
      path: `/message/sendReaction/${encodeURIComponent(data.instanceName)}`,
      body: { key: data.key, reaction: data.reaction },
    }),
  );

export const deleteMessage = createServerFn({ method: "POST" })
  .inputValidator((input) =>
    z
      .object({
        instanceName: InstanceName,
        key: z.object({
          remoteJid: z.string(),
          fromMe: z.boolean(),
          id: z.string(),
          participant: z.string().optional(),
        }),
      })
      .parse(input),
  )
  .handler(async ({ data }) =>
    evolutionFetch({
      method: "POST",
      path: `/chat/deleteMessageForEveryone/${encodeURIComponent(data.instanceName)}`,
      body: {
        id: data.key.id,
        remoteJid: data.key.remoteJid,
        fromMe: data.key.fromMe,
        participant: data.key.participant || "",
      },
    }),
  );

export const sendPoll = createServerFn({ method: "POST" })
  .inputValidator((input) =>
    z
      .object({
        instanceName: InstanceName,
        number: z.string().min(8).max(40),
        name: z.string().min(1).max(120),
        selectableCount: z.number().int().min(1).max(12).default(1),
        values: z.array(z.string().min(1).max(80)).min(2).max(12),
        delay: z.number().int().min(0).max(60_000).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }) =>
    evolutionFetch({
      method: "POST",
      path: `/message/sendPoll/${encodeURIComponent(data.instanceName)}`,
      body: { ...data, number: normalizePhone(data.number) },
    }),
  );

export const sendList = createServerFn({ method: "POST" })
  .inputValidator((input) =>
    z
      .object({
        instanceName: InstanceName,
        number: z.string().min(8).max(40),
        title: z.string().min(1).max(120),
        description: z.string().max(500),
        buttonText: z.string().min(1).max(40),
        footerText: z.string().max(120).optional(),
        sections: z
          .array(
            z.object({
              title: z.string().min(1).max(80),
              rows: z
                .array(
                  z.object({
                    title: z.string().min(1).max(80),
                    description: z.string().max(120).optional(),
                    rowId: z.string().min(1).max(80),
                  }),
                )
                .min(1)
                .max(20),
            }),
          )
          .min(1)
          .max(10),
        delay: z.number().int().min(0).max(60_000).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }) =>
    evolutionFetch({
      method: "POST",
      path: `/message/sendList/${encodeURIComponent(data.instanceName)}`,
      body: { ...data, number: normalizePhone(data.number) },
    }),
  );

const ReplyButtonSchema = z.object({
  type: z.literal("reply"),
  displayText: z.string().min(1).max(40),
  id: z.string().max(80),
});

const UrlButtonSchema = z.object({
  type: z.literal("url"),
  displayText: z.string().min(1).max(40),
  url: z.string().url(),
});

const CallButtonSchema = z.object({
  type: z.literal("call"),
  displayText: z.string().min(1).max(40),
  phoneNumber: z.string().min(8).max(40),
});

const PixButtonSchema = z.object({
  type: z.literal("pix"),
  currency: z.string().default("BRL"),
  name: z.string().min(1).max(120),
  keyType: z.enum(["random", "cpf", "cnpj", "email", "phone"]),
  key: z.string().min(1),
});

const ButtonSchema = z.discriminatedUnion("type", [
  ReplyButtonSchema,
  UrlButtonSchema,
  CallButtonSchema,
  PixButtonSchema,
]);

export const sendButton = createServerFn({ method: "POST" })
  .inputValidator((input) =>
    z
      .object({
        instanceName: InstanceName,
        number: z.string().min(8).max(40),
        title: z.string().min(1).max(120),
        description: z.string().max(500),
        footer: z.string().max(120).optional(),
        buttons: z.array(ButtonSchema).min(1).max(5),
        delay: z.number().int().min(0).max(60_000).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }) =>
    evolutionFetch({
      method: "POST",
      path: `/message/sendButtons/${encodeURIComponent(data.instanceName)}`,
      body: { ...data, number: normalizePhone(data.number) },
    }),
  );

export const sendCarousel = createServerFn({ method: "POST" })
  .inputValidator((input) =>
    z
      .object({
        instanceName: InstanceName,
        number: z.string().min(8).max(40),
        body: z.string().min(1).max(500),
        cards: z
          .array(
            z.object({
              body: z.string().min(1).max(200),
              footer: z.string().max(120).optional(),
              imageUrl: z.string().min(1).max(500_000),
              buttons: z.array(ButtonSchema).min(1).max(3),
            }),
          )
          .min(1)
          .max(10),
        delay: z.number().int().min(0).max(60_000).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }) =>
    evolutionFetch({
      method: "POST",
      path: `/message/sendCarousel/${encodeURIComponent(data.instanceName)}`,
      body: { ...data, number: normalizePhone(data.number) },
    }),
  );

/* ================================ CHAT =================================== */

export const checkIsWhatsapp = createServerFn({ method: "POST" })
  .inputValidator((input) =>
    z
      .object({
        instanceName: InstanceName,
        numbers: z.array(z.string().min(8).max(40)).min(1).max(50),
      })
      .parse(input),
  )
  .handler(async ({ data }) =>
    evolutionFetch<Array<{ exists: boolean; jid: string; name?: string }>>({
      method: "POST",
      path: `/chat/checkIsWhatsapp/${encodeURIComponent(data.instanceName)}`,
      body: { numbers: data.numbers.map(normalizePhone) },
      ignore404: true,
    }),
  );

export const findChats = createServerFn({ method: "GET" })
  .inputValidator((input) => z.object({ instanceName: InstanceName }).parse(input))
  .handler(async ({ data }) => {
    const res = await evolutionFetch<any>({
      method: "POST",
      path: `/chat/findChats/${encodeURIComponent(data.instanceName)}`,
      body: {},
      ignore404: true,
    });

    if (Array.isArray(res)) {
      return res
        .filter((c) => {
          const jid = c.remoteJid ?? c.id ?? c.jid ?? "";
          if (!jid || jid === "status@broadcast") return false;
          if (String(jid).includes("@broadcast")) return false;
          return true;
        })
        .map((c) => {
          const { jid } = resolveChatJid(c);
          if (!jid) return c;
          const patched =
            jid === c.remoteJid
              ? c
              : {
                  ...c,
                  remoteJid: jid,
                  remoteJidAlt: isLidJid(c.remoteJid) ? c.remoteJid : c.remoteJidAlt,
                };
          if (jid.endsWith("@g.us")) {
            const subject =
              patched.name ?? patched.subject ?? patched.groupMetadata?.subject ?? patched.pushName;
            if (subject) {
              return { ...patched, name: subject, pushName: subject };
            }
          }
          return patched;
        });
    }
    return res;
  });

export const findContacts = createServerFn({ method: "GET" })
  .inputValidator((input) =>
    z.object({ instanceName: InstanceName, jid: z.string().optional() }).parse(input),
  )
  .handler(async ({ data }) =>
    evolutionFetch({
      method: "POST",
      path: `/chat/findContacts/${encodeURIComponent(data.instanceName)}`,
      body: data.jid ? { "where[id]": data.jid } : {},
      ignore404: true,
    }),
  );

function parseFindContactsRows(res: unknown): any[] {
  if (!res) return [];
  if (Array.isArray(res)) return res;
  const r = res as Record<string, unknown>;
  if (Array.isArray(r.contacts)) return r.contacts as any[];
  if (Array.isArray((r.data as { contacts?: unknown })?.contacts)) {
    return (r.data as { contacts: any[] }).contacts;
  }
  return [];
}

/** Resolve display name + canonical JID from Evolution (tries BR phone variants). */
export const findContactProfile = createServerFn({ method: "GET" })
  .inputValidator((input) =>
    z.object({ instanceName: InstanceName, remoteJid: z.string().min(1) }).parse(input),
  )
  .handler(async ({ data }) => {
    const { expandJidLookupVariants } = await import("./phone-format");
    const variants = expandJidLookupVariants(data.remoteJid);

    for (const jid of variants) {
      const res = await evolutionFetch({
        method: "POST",
        path: `/chat/findContacts/${encodeURIComponent(data.instanceName)}`,
        body: { "where[id]": jid },
        ignore404: true,
      });
      const rows = parseFindContactsRows(res);
      const row = rows.find((c) => c?.id === jid || c?.jid === jid) ?? rows[0];
      if (!row) continue;

      const pushName = (row.pushName || row.name || row.verifiedName || row.notify || "").trim();
      const canonicalJid = (row.id || row.jid || jid) as string;
      const profilePicUrl = row.profilePicUrl || row.profilePictureUrl || null;

      if (pushName || canonicalJid) {
        return { jid: canonicalJid, pushName: pushName || undefined, profilePicUrl };
      }
    }

    return { jid: data.remoteJid, pushName: undefined, profilePicUrl: null };
  });

function extractEvoMessageRecords(evoResolved: unknown): any[] {
  if (!evoResolved) return [];
  const r = evoResolved as Record<string, unknown>;
  if (Array.isArray(evoResolved)) return evoResolved;
  const records = (r.messages as { records?: unknown })?.records;
  if (Array.isArray(records)) return records;
  if (Array.isArray(r.messages)) return r.messages as any[];
  return [];
}

function mapLocalRow(m: {
  id: string;
  content: string;
  from_me: number;
  timestamp: string;
  type: string;
  raw_message?: string;
  sender_name?: string | null;
  participant_jid?: string | null;
}) {
  let rawMessage = null;
  if (m.raw_message) {
    try {
      rawMessage = JSON.parse(m.raw_message);
    } catch {
      rawMessage = null;
    }
  }
  return {
    id: m.id,
    content: m.content,
    from_me: m.from_me,
    timestamp: m.timestamp,
    type: m.type,
    sender_name: m.sender_name ?? null,
    participant_jid: m.participant_jid ?? null,
    raw_message: rawMessage,
  };
}

function mapEvoRow(m: any) {
  const id = m.key?.id || m.id;
  if (!id) return null;

  let type = m.messageType || m.type || "text";
  if (m.message && !m.messageType) {
    const keys = Object.keys(m.message).filter((k) => k !== "messageContextInfo");
    if (keys.length > 0) type = keys[0];
  }

  const isGroup = m.key?.remoteJid?.endsWith("@g.us");
  const ts = m.messageTimestamp ?? m.timestamp;
  const tsMs = typeof ts === "number" ? (ts < 1e12 ? ts * 1000 : ts) : Date.now();

  return {
    id,
    content: m.message?.conversation || m.message?.extendedTextMessage?.text || m.content || "",
    from_me: m.key?.fromMe ? 1 : 0,
    timestamp: new Date(tsMs).toISOString(),
    type,
    sender_name: isGroup ? m.pushName || null : null,
    participant_jid: isGroup ? resolveParticipantJid(m.key) : null,
    raw_message: {
      key: m.key,
      message: m.message,
      messageTimestamp: m.messageTimestamp,
    },
  };
}

function mergeMessageRows(localArr: any[], evoMsgs: any[]) {
  const msgMap = new Map<string, any>();
  for (const m of evoMsgs) {
    const row = mapEvoRow(m);
    if (row) msgMap.set(row.id, row);
  }
  for (const m of localArr) {
    msgMap.set(m.id, mapLocalRow(m));
  }
  return Array.from(msgMap.values()).sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime(),
  );
}

export const findMessages = createServerFn({ method: "GET" })
  .inputValidator((input) =>
    z
      .object({
        instanceName: InstanceName,
        remoteJid: z.string(),
        remoteJidAlt: z.string().optional(),
        lastMessageKey: z
          .object({
            remoteJid: z.string().optional(),
            remoteJidAlt: z.string().optional(),
            senderPn: z.string().optional(),
            participant: z.string().optional(),
            participantAlt: z.string().optional(),
          })
          .optional(),
        limit: z.number().int().min(1).max(200).default(40),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const env = {
      ...(process.env || {}),
      ...((context as any)?.env || {}),
      ...((context as any)?.cloudflare?.env || {}),
      ...((globalThis as any).env || {}),
    };
    const dbInstance = env.DB || env.ggailabs_leadflow || (globalThis as any).DB;

    const { DatabaseService } = await import("./services/db.service");
    let queryJids = [data.remoteJid];
    if (dbInstance) {
      const db = new DatabaseService(dbInstance);
      queryJids = await db.getMessageQueryJids(
        data.instanceName,
        data.remoteJid,
        data.remoteJidAlt,
        data.lastMessageKey ?? null,
      );
    } else {
      queryJids = collectMessageQueryJids(data.remoteJid, {
        remoteJidAlt: data.remoteJidAlt,
        lastMessageKey: data.lastMessageKey ?? null,
      });
    }

    const uniqueJids = [...new Set(queryJids.filter(Boolean))].slice(0, 12);

    const localPromise = (async () => {
      try {
        if (dbInstance) {
          const db = new DatabaseService(dbInstance);
          return db.getMessagesForChat(
            data.instanceName,
            data.remoteJid,
            data.limit,
            data.remoteJidAlt,
            data.lastMessageKey ?? null,
          );
        }
      } catch (err) {
        console.error("[findMessages] Local DB error:", err);
      }
      return [] as any[];
    })();

    const fetchEvoForJid = async (jid: string) => {
      const bodies = [
        { where: { key: { remoteJid: jid } }, limit: data.limit },
        { where: { remoteJid: jid }, limit: data.limit },
      ];
      for (const body of bodies) {
        try {
          const res = await evolutionFetch<any>({
            method: "POST",
            path: `/chat/findMessages/${encodeURIComponent(data.instanceName)}`,
            body,
            ignore404: true,
          });
          const arr = extractEvoMessageRecords(res);
          if (arr.length > 0) return res;
        } catch {
          // try next body shape
        }
      }
      return null;
    };

    const evoPromise = Promise.all(uniqueJids.map((jid) => fetchEvoForJid(jid)));

    const localArr = await localPromise;

    const evoTimeoutMs = localArr.length > 0 ? 1500 : 4500;
    const evoRace = await Promise.race([
      evoPromise
        .then((value) => ({ kind: "ok" as const, value }))
        .catch((error) => ({ kind: "error" as const, error })),
      new Promise<{ kind: "timeout" }>((resolve) =>
        setTimeout(() => resolve({ kind: "timeout" }), evoTimeoutMs),
      ),
    ]);

    if (evoRace.kind === "timeout" && localArr.length > 0) {
      return mergeMessageRows(localArr, []);
    }

    let evoResolvedList: unknown[] = [];
    if (evoRace.kind === "ok") {
      evoResolvedList = evoRace.value;
    } else if (evoRace.kind === "timeout") {
      try {
        evoResolvedList = await evoPromise;
      } catch {
        evoResolvedList = [];
      }
    }

    const evoMsgs: any[] = [];
    for (const res of evoResolvedList) {
      evoMsgs.push(...extractEvoMessageRecords(res));
    }

    return mergeMessageRows(localArr, evoMsgs);
  });

export const getMediaData = createServerFn({ method: "POST" })
  .inputValidator((input) =>
    z
      .object({
        instanceName: InstanceName,
        message: z.any(),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    // The Evolution API expects { message: <raw_message> }
    const res = await evolutionFetch<any>({
      method: "POST",
      path: `/chat/getBase64FromMediaMessage/${encodeURIComponent(data.instanceName)}`,
      body: { message: data.message },
    });
    return res; // usually { base64: "..." }
  });

export const fetchProfilePictureUrl = createServerFn({ method: "GET" })
  .inputValidator((input) =>
    z.object({ instanceName: InstanceName, number: z.string().min(8).max(40) }).parse(input),
  )
  .handler(async ({ data }) =>
    evolutionFetch<{ profilePictureUrl?: string }>({
      path: `/chat/fetchProfilePictureUrl/${encodeURIComponent(data.instanceName)}`,
      query: { number: normalizePhone(data.number) },
      ignore404: true,
    }),
  );

export const markMessageAsRead = createServerFn({ method: "POST" })
  .inputValidator((input) =>
    z
      .object({
        instanceName: InstanceName,
        readMessages: z
          .array(z.object({ remoteJid: z.string(), fromMe: z.boolean(), id: z.string() }))
          .min(1)
          .max(50),
      })
      .parse(input),
  )
  .handler(async ({ data }) =>
    evolutionFetch({
      method: "POST",
      path: `/chat/markMessageAsRead/${encodeURIComponent(data.instanceName)}`,
      body: { readMessages: data.readMessages },
    }),
  );

export const sendChatPresence = createServerFn({ method: "POST" })
  .inputValidator((input) =>
    z
      .object({
        instanceName: InstanceName,
        number: z.string().min(8).max(40),
        delay: z.number().int().min(0).max(60_000).default(2000),
        presence: z.enum(["composing", "recording", "paused"]),
      })
      .parse(input),
  )
  .handler(async ({ data }) =>
    evolutionFetch({
      method: "POST",
      path: `/chat/sendPresence/${encodeURIComponent(data.instanceName)}`,
      body: { ...data, number: normalizePhone(data.number) },
    }),
  );

export const getBase64FromMediaMessage = createServerFn({ method: "POST" })
  .inputValidator((input) =>
    z
      .object({
        instanceName: InstanceName,
        message: z.object({
          key: z.object({ remoteJid: z.string(), fromMe: z.boolean(), id: z.string() }),
        }),
        convertToMp4: z.boolean().default(false),
      })
      .parse(input),
  )
  .handler(async ({ data }) =>
    evolutionFetch<{ base64: string; mimetype?: string; fileName?: string }>({
      method: "POST",
      path: `/chat/getBase64FromMediaMessage/${encodeURIComponent(data.instanceName)}`,
      body: { message: data.message, convertToMp4: data.convertToMp4 },
    }),
  );

/* ============================== WEBHOOK ================================== */

export const setWebhook = createServerFn({ method: "POST" })
  .inputValidator((input) =>
    z
      .object({
        instanceName: InstanceName,
        url: z.string().url(),
        webhookByEvents: z.boolean().default(false),
        webhookBase64: z.boolean().default(false),
        events: z.array(z.string().min(1).max(80)).min(1).max(40),
      })
      .parse(input),
  )
  .handler(async ({ data }) =>
    evolutionFetch({
      method: "POST",
      path: `/webhook/set/${encodeURIComponent(data.instanceName)}`,
      body: {
        url: data.url,
        webhook_by_events: data.webhookByEvents,
        webhook_base64: data.webhookBase64,
        events: data.events,
      },
    }),
  );

export const findWebhook = createServerFn({ method: "GET" })
  .inputValidator((input) => z.object({ instanceName: InstanceName }).parse(input))
  .handler(async ({ data }) =>
    evolutionFetch({
      path: `/webhook/find/${encodeURIComponent(data.instanceName)}`,
      ignore404: true,
    }),
  );

/* ============================== GROUP INFO ================================ */

export const findGroupInfo = createServerFn({ method: "GET" })
  .inputValidator((input) =>
    z.object({ instanceName: InstanceName, groupJid: z.string().min(1) }).parse(input),
  )
  .handler(async ({ data }) => {
    try {
      const result = await evolutionFetch<{ subject?: string; id?: string; [key: string]: any }>({
        path: `/group/findGroupInfos/${encodeURIComponent(data.instanceName)}`,
        query: { groupJid: data.groupJid },
        ignore404: true,
      });
      return result;
    } catch (err) {
      console.warn("[findGroupInfo] Failed to fetch group info:", err);
      return null;
    }
  });
