import { describe, expect, test } from "bun:test";
import {
  collectLidMappingsFromWebhook,
  collectMessageQueryJids,
  collectWebhookStorageJids,
  isLidJid,
  messageKeyBelongsToChat,
  normalizeChatMergeKey,
  normalizeWebhookMessageUpserts,
  pickCanonicalContactJid,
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

  test("collectMessageQueryJids includes phone and LID for mapped contact", () => {
    const jids = collectMessageQueryJids("5511999887766@s.whatsapp.net", {
      remoteJidAlt: "113988515950798@lid",
      lidToPhone: { "113988515950798@lid": "5511999887766@s.whatsapp.net" },
    });
    expect(jids).toContain("5511999887766@s.whatsapp.net");
    expect(jids).toContain("113988515950798@lid");
  });

  test("collectMessageQueryJids keeps LID when no phone map", () => {
    const jids = collectMessageQueryJids("113988515950798@lid", {
      remoteJidAlt: "5511999887766@s.whatsapp.net",
    });
    expect(jids).toContain("113988515950798@lid");
    expect(jids).toContain("5511999887766@s.whatsapp.net");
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

  test("normalizeWebhookMessageUpserts expands arrays", () => {
    const items = normalizeWebhookMessageUpserts([
      { key: { id: "a", remoteJid: "5511@s.whatsapp.net" } },
      { key: { id: "b", remoteJid: "5522@s.whatsapp.net" } },
    ]);
    expect(items).toHaveLength(2);
  });

  test("pickCanonicalContactJid prefers phone over LID", () => {
    expect(
      pickCanonicalContactJid([
        "123@lid",
        "5565998024419@s.whatsapp.net",
        "556598024419@s.whatsapp.net",
      ]),
    ).toBe("5565998024419@s.whatsapp.net");
  });

  test("pickCanonicalContactJid prefers group over participant phone", () => {
    expect(
      pickCanonicalContactJid(["5511999887766@s.whatsapp.net", "120363418838154030@g.us"]),
    ).toBe("120363418838154030@g.us");
  });

  test("collectWebhookStorageJids includes BR variants from senderPn", () => {
    const jids = collectWebhookStorageJids({
      remoteJid: "123@lid",
      senderPn: "556598024419@s.whatsapp.net",
    });
    expect(jids.some((j) => j.includes("98024419"))).toBe(true);
  });

  test("normalizeChatMergeKey keeps group and phone distinct", () => {
    expect(normalizeChatMergeKey("120363@g.us")).toBe("g:120363");
    expect(normalizeChatMergeKey("5565998024419@s.whatsapp.net")).toBe("p:5565998024419");
    expect(normalizeChatMergeKey("556598024419@s.whatsapp.net")).not.toBe(
      normalizeChatMergeKey("5565998024419@s.whatsapp.net"),
    );
  });

  test("messageKeyBelongsToChat rejects group key on 1:1 chat", () => {
    expect(
      messageKeyBelongsToChat("5511999887766@s.whatsapp.net", undefined, false, {
        remoteJid: "120363@g.us",
        id: "x",
      } as any),
    ).toBe(false);
    expect(
      messageKeyBelongsToChat("120363@g.us", undefined, true, {
        remoteJid: "120363@g.us",
        id: "x",
      } as any),
    ).toBe(true);
  });
});
