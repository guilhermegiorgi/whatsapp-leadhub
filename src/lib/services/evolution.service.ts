import { z } from "zod";

export const EvolutionInstanceSchema = z.object({
  instanceName: z.string(),
  status: z.string(),
  apikey: z.string().optional(),
});

export type EvolutionInstance = z.infer<typeof EvolutionInstanceSchema>;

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

export class EvolutionService {
  private baseUrl: string;
  private globalKey: string;

  constructor(baseUrl: string, globalKey: string) {
    this.baseUrl = baseUrl.endsWith("/") ? baseUrl.slice(0, -1) : baseUrl;
    this.globalKey = globalKey;
  }

  private async request(path: string, options: RequestInit = {}) {
    const url = `${this.baseUrl}${path}`;
    const headers = {
      "Content-Type": "application/json",
      apikey: this.globalKey,
      ...options.headers,
    };

    const response = await fetch(url, { ...options, headers });

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`Evolution API Error: ${response.status} - ${error}`);
    }

    return response.json();
  }

  /* ============================ Instances ============================ */

  async fetchInstances() {
    return this.request("/instance/fetchInstances");
  }

  async connectionState(instanceName: string) {
    return this.request(`/instance/connectionState/${instanceName}`);
  }

  async connect(instanceName: string) {
    return this.request(`/instance/connect/${instanceName}`);
  }

  /* ============================ Messages ============================ */

  async sendText(instanceName: string, number: string, text: string, delay = 1200) {
    return this.request(`/message/sendText/${instanceName}`, {
      method: "POST",
      body: JSON.stringify({ number, text, delay }),
    });
  }

  async sendMedia(
    instanceName: string,
    number: string,
    media: string,
    options?: {
      mediatype?: "image" | "video" | "document" | "gif";
      mimetype?: string;
      caption?: string;
      fileName?: string;
      delay?: number;
    },
  ) {
    return this.request(`/message/sendMedia/${instanceName}`, {
      method: "POST",
      body: JSON.stringify({
        number,
        media,
        mediatype: options?.mediatype ?? "image",
        mimetype: options?.mimetype ?? "image/jpeg",
        caption: options?.caption,
        fileName: options?.fileName,
        delay: options?.delay ?? 1200,
      }),
    });
  }

  async sendAudio(instanceName: string, number: string, audio: string, delay = 1200) {
    return this.request(`/message/sendAudio/${instanceName}`, {
      method: "POST",
      body: JSON.stringify({ number, audio, delay }),
    });
  }

  async sendList(
    instanceName: string,
    number: string,
    data: {
      title: string;
      description: string;
      buttonText: string;
      footerText?: string;
      sections: Array<{
        title: string;
        rows: Array<{ title: string; description?: string; rowId: string }>;
      }>;
      delay?: number;
    },
  ) {
    return this.request(`/message/sendList/${instanceName}`, {
      method: "POST",
      body: JSON.stringify({ number, ...data }),
    });
  }

  async sendButtons(
    instanceName: string,
    number: string,
    data: {
      title: string;
      description: string;
      footer?: string;
      buttons: Array<{
        type: "reply" | "url" | "call" | "pix";
        displayText?: string;
        id?: string;
        url?: string;
        phoneNumber?: string;
        currency?: string;
        name?: string;
        keyType?: string;
        key?: string;
      }>;
      delay?: number;
    },
  ) {
    return this.request(`/message/sendButtons/${instanceName}`, {
      method: "POST",
      body: JSON.stringify({ number, ...data }),
    });
  }

  async sendCarousel(
    instanceName: string,
    number: string,
    data: {
      body: string;
      cards: Array<{
        body: string;
        footer?: string;
        imageUrl: string;
        buttons: Array<{
          type: "reply" | "url" | "call" | "pix";
          displayText?: string;
          id?: string;
          url?: string;
          phoneNumber?: string;
          currency?: string;
          name?: string;
          keyType?: string;
          key?: string;
        }>;
      }>;
      delay?: number;
    },
  ) {
    return this.request(`/message/sendCarousel/${instanceName}`, {
      method: "POST",
      body: JSON.stringify({ number, ...data }),
    });
  }

  async sendReaction(
    instanceName: string,
    key: { remoteJid: string; fromMe: boolean; id: string },
    reaction: string,
  ) {
    return this.request(`/message/sendReaction/${instanceName}`, {
      method: "POST",
      body: JSON.stringify({ key, reaction }),
    });
  }

  async sendSticker(instanceName: string, number: string, sticker: string, delay = 1200) {
    return this.request(`/message/sendSticker/${instanceName}`, {
      method: "POST",
      body: JSON.stringify({ number, sticker, delay }),
    });
  }

  async sendLocation(
    instanceName: string,
    number: string,
    data: { name: string; address: string; latitude: number; longitude: number; delay?: number },
  ) {
    return this.request(`/message/sendLocation/${instanceName}`, {
      method: "POST",
      body: JSON.stringify({ number, ...data }),
    });
  }

  async sendContactCard(
    instanceName: string,
    number: string,
    contacts: Array<{
      fullName: string;
      wuid: string;
      phoneNumber: string;
      organization?: string;
      email?: string;
      url?: string;
    }>,
  ) {
    return this.request(`/message/sendContact/${instanceName}`, {
      method: "POST",
      body: JSON.stringify({ number, contact: contacts }),
    });
  }

  async sendPoll(
    instanceName: string,
    number: string,
    data: { name: string; selectableCount?: number; values: string[]; delay?: number },
  ) {
    return this.request(`/message/sendPoll/${instanceName}`, {
      method: "POST",
      body: JSON.stringify({ number, ...data }),
    });
  }

  /* ============================ Chat ============================ */

  async checkIsWhatsapp(instanceName: string, numbers: string[]) {
    return this.request(`/chat/checkIsWhatsapp/${instanceName}`, {
      method: "POST",
      body: JSON.stringify({ numbers }),
    });
  }

  async findChats(instanceName: string) {
    return this.request(`/chat/findChats/${instanceName}`, {
      method: "POST",
      body: JSON.stringify({}),
    });
  }

  async findMessages(instanceName: string, remoteJid: string, limit = 40) {
    return this.request(`/chat/findMessages/${instanceName}`, {
      method: "POST",
      body: JSON.stringify({
        where: { key: { remoteJid } },
        limit,
      }),
    });
  }

  async markMessageAsRead(
    instanceName: string,
    readMessages: Array<{ remoteJid: string; fromMe: boolean; id: string }>,
  ) {
    return this.request(`/chat/markMessageAsRead/${instanceName}`, {
      method: "POST",
      body: JSON.stringify({ readMessages }),
    });
  }

  async sendPresence(
    instanceName: string,
    number: string,
    presence: "composing" | "recording" | "paused",
    delay = 2000,
  ) {
    return this.request(`/chat/sendPresence/${instanceName}`, {
      method: "POST",
      body: JSON.stringify({ number, presence, delay }),
    });
  }

  /* ============================ Groups ============================ */

  async findGroupInfo(instanceName: string, groupJid: string) {
    return this.request(`/group/findGroupInfos/${instanceName}?groupJid=${encodeURIComponent(groupJid)}`);
  }

  /* ============================ Webhook ============================ */

  async setWebhook(
    instanceName: string,
    data: { url: string; webhookByEvents?: boolean; webhookBase64?: boolean; events: string[] },
  ) {
    return this.request(`/webhook/set/${instanceName}`, {
      method: "POST",
      body: JSON.stringify({
        url: data.url,
        webhook_by_events: data.webhookByEvents ?? false,
        webhook_base64: data.webhookBase64 ?? false,
        events: data.events,
      }),
    });
  }

  async findWebhook(instanceName: string) {
    return this.request(`/webhook/find/${instanceName}`);
  }

  /* ============================ Legacy aliases ============================ */

  /** @deprecated Use sendText() */
  async sendMessage(instanceName: string, number: string, text: string) {
    return this.sendText(instanceName, number, text, 300);
  }
}
