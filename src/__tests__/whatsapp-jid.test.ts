import { describe, expect, test } from "bun:test";
import {
  collectLidMappingsFromWebhook,
  isLidJid,
  resolveChatJid,
  resolveMentionsInText,
  resolveMessageKeyJid,
  resolveParticipantJid,
} from "../lib/whatsapp-jid";

describe("whatsapp-jid", () => {
  test("resolveMessageKeyJid uses remoteJid when not LID", () => {
    expect(
      resolveMessageKeyJid({
        remoteJid: "5511999887766@s.whatsapp.net",
      }),
    ).toBe("5511999887766@s.whatsapp.net");
  });

  test("resolveMessageKeyJid prefers remoteJidAlt over LID", () => {
    expect(
      resolveMessageKeyJid({
        remoteJid: "123456789012345@lid",
        remoteJidAlt: "5511999887766@s.whatsapp.net",
      }),
    ).toBe("5511999887766@s.whatsapp.net");
  });

  test("resolveMessageKeyJid falls back to senderPn", () => {
    expect(
      resolveMessageKeyJid({
        remoteJid: "123456789012345@lid",
        senderPn: "5511888776655@s.whatsapp.net",
      }),
    ).toBe("5511888776655@s.whatsapp.net");
  });

  test("resolveMessageKeyJid returns null when LID has no mapping", () => {
    expect(
      resolveMessageKeyJid({
        remoteJid: "123456789012345@lid",
      }),
    ).toBeNull();
  });

  test("resolveParticipantJid maps LID participant to alt", () => {
    expect(
      resolveParticipantJid({
        participant: "999@lid",
        participantAlt: "5511999887766@s.whatsapp.net",
      }),
    ).toBe("5511999887766@s.whatsapp.net");
  });

  test("resolveChatJid uses chat id when remoteJid is LID", () => {
    const { jid, unresolvedLid } = resolveChatJid({
      remoteJid: "123@lid",
      id: "5511999887766@s.whatsapp.net",
    });
    expect(jid).toBe("5511999887766@s.whatsapp.net");
    expect(unresolvedLid).toBe(false);
  });

  test("resolveChatJid uses lidToPhone map when Evolution omits alt", () => {
    const { jid } = resolveChatJid(
      { remoteJid: "113988515950798@lid", pushName: "Guilherme" } as any,
      { "113988515950798@lid": "5511999887766@s.whatsapp.net" },
    );
    expect(jid).toBe("5511999887766@s.whatsapp.net");
  });

  test("resolveMentionsInText replaces LID token with display name", () => {
    const text = "@113988515950798 boa tarde! O projeto da sw";
    const resolved = resolveMentionsInText(text, {
      "113988515950798": "Guilherme",
    });
    expect(resolved).toBe("@Guilherme boa tarde! O projeto da sw");
  });

  test("collectLidMappingsFromWebhook pairs mention text with phone jid", () => {
    const mappings = collectLidMappingsFromWebhook(
      {
        key: {
          remoteJid: "120363@g.us",
          participant: "5511888776655@s.whatsapp.net",
        },
        pushName: "Maria",
      },
      {
        extendedTextMessage: {
          text: "@113988515950798 boa tarde",
          contextInfo: {
            mentionedJid: ["113988515950798@lid", "5511999887766@s.whatsapp.net"],
          },
        },
      },
    );
    expect(
      mappings.some(
        (m) => m.lidKey === "113988515950798" && m.phoneJid === "5511999887766@s.whatsapp.net",
      ),
    ).toBe(true);
  });

  test("resolveChatJid marks unresolved when only LID", () => {
    const { jid, unresolvedLid } = resolveChatJid({
      remoteJid: "123@lid",
      pushName: "João",
    } as any);
    expect(jid).toBeNull();
    expect(unresolvedLid).toBe(true);
    expect(isLidJid("123@lid")).toBe(true);
  });
});
