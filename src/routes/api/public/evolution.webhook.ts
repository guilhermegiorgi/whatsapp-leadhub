import { createFileRoute } from "@tanstack/react-router";
import {
  collectLidMappingsFromWebhook,
  collectWebhookStorageJids,
  normalizeWebhookMessageUpserts,
  pickCanonicalContactJid,
  resolveParticipantJid,
} from "../../../lib/whatsapp-jid";
import { DatabaseService } from "../../../lib/services/db.service";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, apikey, Authorization",
} as const;

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...CORS },
  });
}

export const Route = createFileRoute("/api/public/evolution/webhook")({
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: CORS }),

      POST: async ({ request, context }) => {
        const reqUrl = new URL(request.url);
        console.log("[webhook] HIT", reqUrl.pathname);

        // Robust env resolution
        const env = {
          ...(process.env || {}),
          ...((context as any)?.env || {}),
          ...((context as any)?.cloudflare?.env || {}),
          ...((globalThis as any).env || {}),
        };

        const dbInstance = env.DB || env.ggailabs_leadflow || (globalThis as any).DB;

        if (!dbInstance) {
          console.error("WEBHOOK: DATABASE NOT FOUND");
          console.log(
            "Available env keys:",
            Object.keys(env).filter((k) => !k.startsWith("npm_")),
          );
          return jsonResponse({ ok: false, error: "no_db" }, 500);
        }

        const db = new DatabaseService(dbInstance);
        const expected = env.EVOLUTION_WEBHOOK_TOKEN;

        if (expected) {
          const token = reqUrl.searchParams.get("token") ?? request.headers.get("x-webhook-token");
          if (token !== expected) {
            console.warn("[webhook] invalid token");
            return jsonResponse({ ok: false, error: "invalid_token" }, 401);
          }
        }

        let payload: any = null;
        try {
          const text = await request.text();
          // Log full payload for debugging media issues (truncated)
          console.log("[webhook] FULL PAYLOAD (first 800 chars):", text.substring(0, 800));
          payload = text ? JSON.parse(text) : null;
        } catch {
          return jsonResponse({ ok: false, error: "invalid_json" }, 400);
        }

        if (!payload || typeof payload !== "object") {
          return jsonResponse({ ok: false, error: "no_payload" }, 400);
        }

        const { event, instance, data } = payload;
        const normalizedEvent = (event || "").toLowerCase().replace(/_/g, ".");
        console.log(`[webhook] received event=${normalizedEvent} instance=${instance}`);

        try {
          if (normalizedEvent === "messages.upsert" && data) {
            const upserts = normalizeWebhookMessageUpserts(data);
            if (upserts.length === 0) {
              console.warn("[webhook] messages.upsert sem itens com key:", data);
              return jsonResponse({ ok: true });
            }

            const dataEnvelope =
              data && typeof data === "object" && !Array.isArray(data)
                ? (data as Record<string, unknown>)
                : null;
            let processed = 0;

            for (const msgData of upserts) {
              if (!msgData?.key) continue;

              const storageJids = collectWebhookStorageJids(msgData.key);
              const jid = pickCanonicalContactJid(storageJids);

              if (!jid) {
                console.warn("[webhook] Ignorando mensagem sem JID utilizável", {
                  remoteJid: msgData.key.remoteJid,
                  remoteJidAlt: msgData.key.remoteJidAlt,
                  senderPn: msgData.key.senderPn,
                });
                continue;
              }

              if (jid === "status@broadcast" || jid.includes("@broadcast")) {
                console.log("[webhook] Ignorando status/broadcast:", jid);
                continue;
              }

              const fromMe = msgData.key.fromMe ? 1 : 0;
              const messageObj = (msgData.message || {}) as Record<string, any>;

              console.log("[webhook] messageObj keys:", Object.keys(messageObj));

              const base64Data = messageObj.base64 || msgData.base64 || dataEnvelope?.base64;
              const content =
                messageObj.conversation ||
                messageObj.extendedTextMessage?.text ||
                messageObj.imageMessage?.caption ||
                messageObj.videoMessage?.caption ||
                messageObj.documentMessage?.caption ||
                base64Data?.caption ||
                "";
              const messageId = msgData.key.id;
              if (!messageId) continue;

              let msgType = "text";
              if (messageObj.imageMessage) msgType = "image";
              else if (messageObj.audioMessage || messageObj.pttMessage) msgType = "audio";
              else if (messageObj.videoMessage) msgType = "video";
              else if (messageObj.documentMessage) msgType = "document";
              else if (messageObj.stickerMessage) msgType = "sticker";
              else if (messageObj.locationMessage) msgType = "location";
              else if (messageObj.contactMessage) msgType = "contact";
              else if (messageObj.extendedTextMessage) msgType = "extendedText";

              if (msgType === "text" && base64Data) {
                const base64Type = (base64Data.type || "").toLowerCase();
                const base64Mime = (base64Data.mimetype || "").toLowerCase();
                if (base64Type === "image" || base64Mime.startsWith("image/")) msgType = "image";
                else if (
                  base64Type === "audio" ||
                  base64Mime.startsWith("audio/") ||
                  base64Mime.includes("ogg")
                )
                  msgType = "audio";
                else if (base64Type === "video" || base64Mime.startsWith("video/"))
                  msgType = "video";
                else if (
                  base64Type === "document" ||
                  base64Mime.includes("pdf") ||
                  base64Mime.includes("doc")
                )
                  msgType = "document";
                else if (base64Type === "sticker" || base64Mime.includes("webp"))
                  msgType = "sticker";
              }

              const rawMessageJson = JSON.stringify({
                key: msgData.key,
                message: messageObj,
                base64: base64Data,
                messageTimestamp: msgData.messageTimestamp,
              });

              const existingContact = await db.getContact(jid);
              const existingName =
                typeof existingContact?.name === "string" ? existingContact.name.trim() : "";
              const isGroup = jid.endsWith("@g.us");

              let stableName: string;

              if (isGroup) {
                let groupSubject: string | undefined;
                groupSubject =
                  dataEnvelope?.groupMetadata &&
                  typeof dataEnvelope.groupMetadata === "object" &&
                  "subject" in (dataEnvelope.groupMetadata as object)
                    ? (dataEnvelope.groupMetadata as { subject?: string }).subject
                    : msgData.groupMetadata?.subject;

                if (!groupSubject && instance) {
                  try {
                    const { evolutionFetch } = await import("../../../lib/evolution.server");
                    const groupInfo = await evolutionFetch<{ subject?: string }>({
                      path: `/group/findGroupInfos/${encodeURIComponent(instance)}`,
                      query: { groupJid: jid },
                      ignore404: true,
                    });
                    groupSubject = groupInfo?.subject;
                  } catch (err) {
                    console.warn("[webhook] Failed to fetch group info for", jid, err);
                  }
                }

                if (groupSubject) {
                  stableName = existingName || groupSubject;
                  const currentPushName = (msgData.pushName || "").trim();
                  if (
                    existingName &&
                    existingName === currentPushName &&
                    groupSubject !== existingName
                  ) {
                    stableName = groupSubject;
                  }
                } else {
                  stableName = existingName || jid.split("@")[0];
                }
              } else {
                const incomingName = (msgData.pushName || jid.split("@")[0] || "").trim();
                stableName = existingName || incomingName;
              }

              await db.upsertContact({
                jid,
                instance_id: instance,
                name: stableName,
                phone: jid.split("@")[0],
                type: isGroup ? "group" : "lead",
              });

              const participantJid = isGroup ? resolveParticipantJid(msgData.key) : null;
              const senderName = isGroup ? msgData.pushName || null : null;

              await db.saveMessage({
                id: messageId,
                contact_id: jid,
                from_me: fromMe,
                content,
                type: msgType,
                raw_message: rawMessageJson,
                timestamp: new Date(
                  (msgData.messageTimestamp || Date.now() / 1000) * 1000,
                ).toISOString(),
                participant_jid: participantJid,
                sender_name: senderName,
              });

              if (instance) {
                const lidMappings = collectLidMappingsFromWebhook(msgData, messageObj);
                if (lidMappings.length > 0) {
                  await db.upsertLidMappings(instance, lidMappings);
                }
              }

              processed += 1;
            }

            if (processed > 0) {
              const orchestrator = new (
                await import("../../../lib/services/orchestrator.service")
              ).OrchestratorService(env);
              await orchestrator.handleIncomingMessage(payload);
              console.log(`[webhook] processed messages.upsert (${processed}/${upserts.length})`);
            }
          }

          // Handle group subject updates
          if ((normalizedEvent === "groups.update" || normalizedEvent === "group.update") && data) {
            // Evolution API sends group updates as array or single object
            const updates = Array.isArray(data) ? data : [data];

            for (const update of updates) {
              const groupJid = update.id || update.jid || update.remoteJid;
              const newSubject = update.subject;

              if (groupJid && newSubject) {
                console.log(
                  `[webhook] groups.update: updating name for ${groupJid} to "${newSubject}"`,
                );
                await db.updateContact(groupJid, { name: newSubject });
              }
            }

            console.log("[webhook] processed groups.update");
          }
        } catch (err) {
          console.error("[webhook] Error processing event:", err);
          // Still return 200 to Evolution API to avoid retries if it's a logic error
        }

        return jsonResponse({ ok: true });
      },
    },
  },
});
