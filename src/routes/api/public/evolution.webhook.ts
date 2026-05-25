import { createFileRoute } from "@tanstack/react-router";
import {
  collectLidMappingsFromWebhook,
  resolveMessageKeyJid,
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
            // Em algumas versões data é um objeto, em outras é o que está dentro de key
            const msgData = data.message ? data : Array.isArray(data) ? data[0] : data;

            if (!msgData?.key) {
              console.warn("[webhook] No key found in msgData:", msgData);
              return jsonResponse({ ok: true });
            }

            const jid = resolveMessageKeyJid(msgData.key);

            if (!jid) {
              console.warn("[webhook] Ignorando evento sem JID utilizável (LID sem alt/Pn)", {
                remoteJid: msgData.key.remoteJid,
                remoteJidAlt: msgData.key.remoteJidAlt,
                senderPn: msgData.key.senderPn,
              });
              return jsonResponse({ ok: true, ignored: true, reason: "no_jid" });
            }

            // Ignorar mensagens de status (stories) e listas de transmissão genéricas
            if (jid === "status@broadcast" || jid?.includes("@broadcast")) {
              console.log("[webhook] Ignorando status/broadcast:", jid);
              return jsonResponse({ ok: true, ignored: true, reason: "broadcast" });
            }
            const fromMe = msgData.key.fromMe ? 1 : 0;
            const messageObj = msgData.message || {};

            // Debug log for message structure
            console.log("[webhook] messageObj keys:", Object.keys(messageObj));
            console.log("[webhook] full messageObj:", JSON.stringify(messageObj).substring(0, 500));

            // Check for base64 at data/msgData/message level (Evolution API webhookBase64=true)
            // Evolution can send base64 in multiple locations depending on message type
            const base64Data = messageObj.base64 || msgData.base64 || data.base64;
            if (base64Data) {
              console.log("[webhook] base64 detected:", {
                type: base64Data.type,
                mimetype: base64Data.mimetype,
                hasData: !!base64Data.data,
                location: messageObj.base64 ? "messageObj" : msgData.base64 ? "msgData" : "data",
              });
            }

            // Extract text content - also check base64 caption
            const content =
              messageObj.conversation ||
              messageObj.extendedTextMessage?.text ||
              messageObj.imageMessage?.caption ||
              messageObj.videoMessage?.caption ||
              messageObj.documentMessage?.caption ||
              base64Data?.caption ||
              "";
            const messageId = msgData.key.id;

            // Detect message type - check both messageObj and base64Data
            let msgType = "text";

            // First check messageObj for standard WhatsApp message types
            if (messageObj.imageMessage) msgType = "image";
            else if (messageObj.audioMessage || messageObj.pttMessage) msgType = "audio";
            else if (messageObj.videoMessage) msgType = "video";
            else if (messageObj.documentMessage) msgType = "document";
            else if (messageObj.stickerMessage) msgType = "sticker";
            else if (messageObj.locationMessage) msgType = "location";
            else if (messageObj.contactMessage) msgType = "contact";
            else if (messageObj.extendedTextMessage) msgType = "extendedText";

            // Also check base64 data from Evolution API (webhookBase64=true)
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
              else if (base64Type === "video" || base64Mime.startsWith("video/")) msgType = "video";
              else if (
                base64Type === "document" ||
                base64Mime.includes("pdf") ||
                base64Mime.includes("doc")
              )
                msgType = "document";
              else if (base64Type === "sticker" || base64Mime.includes("webp")) msgType = "sticker";
            }

            // Serialize raw_message for later media download - include base64Data if present
            const rawMessageJson = JSON.stringify({
              key: msgData.key,
              message: messageObj,
              base64: base64Data,
              messageTimestamp: msgData.messageTimestamp,
            });

            // 1. Upsert Contact (preserve manual/custom name if already saved)
            const existingContact = await db.getContact(jid);
            const existingName =
              typeof existingContact?.name === "string" ? existingContact.name.trim() : "";
            const isGroup = jid.endsWith("@g.us");

            let stableName: string;

            if (isGroup) {
              // For groups: resolve group subject, NEVER use pushName (that's the sender's name)
              let groupSubject: string | undefined;

              // Try 1: Check if payload includes groupMetadata.subject
              groupSubject = data.groupMetadata?.subject || msgData.groupMetadata?.subject;

              // Try 2: Call Evolution API to get group info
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

              // Resolve: use group subject if found, else preserve existing name, else use JID prefix
              if (groupSubject) {
                stableName = existingName || groupSubject;
                // If existing name looks like a sender's pushName (matches current sender), override with subject
                const currentPushName = (msgData.pushName || data.pushName || "").trim();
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
              // For 1:1: use pushName with existing-name preservation (unchanged behavior)
              const incomingName = (
                msgData.pushName ||
                data.pushName ||
                jid.split("@")[0] ||
                ""
              ).trim();
              stableName = existingName || incomingName;
            }

            await db.upsertContact({
              jid,
              instance_id: instance,
              name: stableName,
              phone: jid.split("@")[0],
              type: isGroup ? "group" : "lead",
            });

            // 2. Save Message with proper type, raw_message, and participant info for groups
            const participantJid = isGroup ? resolveParticipantJid(msgData.key) : null;
            const senderName = isGroup ? msgData.pushName || data.pushName || null : null;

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

            // 3. Trigger AI Orchestrator
            const orchestrator = new (
              await import("../../../lib/services/orchestrator.service")
            ).OrchestratorService(env);
            await orchestrator.handleIncomingMessage(payload);
            console.log("[webhook] processed messages.upsert");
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
