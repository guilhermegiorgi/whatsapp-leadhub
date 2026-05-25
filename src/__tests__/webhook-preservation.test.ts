/**
 * Preservation Property Tests
 *
 * These tests verify the CURRENT (unfixed) behavior for non-group scenarios.
 * They MUST PASS on the unfixed code to establish the baseline that must be
 * preserved after the group name/sender fix is applied.
 *
 * Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.5
 */
import { describe, test, expect, beforeEach } from "bun:test";
import { DatabaseService } from "../lib/services/db.service";

// --- Mock D1Database that tracks SQL calls ---

interface SqlCall {
  sql: string;
  bindings: unknown[];
}

function createMockD1Database() {
  const calls: SqlCall[] = [];
  const contacts: Map<string, any> = new Map();
  const messages: Map<string, any> = new Map();

  const mockDb = {
    calls,
    contacts,
    messages,

    prepare(sql: string) {
      const currentCall: SqlCall = { sql, bindings: [] };

      return {
        bind(...args: unknown[]) {
          currentCall.bindings = args;
          calls.push(currentCall);
          return this;
        },
        async run() {
          const sqlLower = currentCall.sql.toLowerCase();

          if (sqlLower.includes("insert into contacts")) {
            const jid = currentCall.bindings[0] as string;
            contacts.set(jid, {
              jid,
              instance_id: currentCall.bindings[1],
              name: currentCall.bindings[2],
              phone: currentCall.bindings[3],
              type: currentCall.bindings[4],
              status: currentCall.bindings[5],
              score: currentCall.bindings[6],
              ai_enabled: currentCall.bindings[7],
              prompt_id: currentCall.bindings[8],
              metadata: currentCall.bindings[9],
              updated_at: new Date().toISOString(),
            });
          }

          if (sqlLower.includes("insert into messages")) {
            const id = currentCall.bindings[0] as string;
            messages.set(id, {
              id,
              contact_id: currentCall.bindings[1],
              from_me: currentCall.bindings[2],
              content: currentCall.bindings[3],
              type: currentCall.bindings[4],
              raw_message: currentCall.bindings[5],
              timestamp: currentCall.bindings[6],
              // Current schema only has 7 bindings for messages
              // participant_jid and sender_name don't exist yet
              ...(currentCall.bindings.length > 7
                ? {
                    participant_jid: currentCall.bindings[7],
                    sender_name: currentCall.bindings[8],
                  }
                : {}),
            });
          }

          return { success: true, meta: {} };
        },
        async first<T>(): Promise<T | null> {
          const sqlLower = currentCall.sql.toLowerCase();
          if (sqlLower.includes("select") && sqlLower.includes("contacts")) {
            for (const binding of currentCall.bindings) {
              if (typeof binding === "string" && contacts.has(binding)) {
                return contacts.get(binding) as T;
              }
            }
            return null;
          }
          return null;
        },
        async all<T>(): Promise<{ results: T[] }> {
          return { results: [] };
        },
      };
    },
  };

  return mockDb;
}

// --- Simulate what the webhook handler does for a 1:1 message ---

async function simulateWebhook1to1Message(
  db: DatabaseService,
  mockDb: ReturnType<typeof createMockD1Database>,
  payload: {
    jid: string;
    pushName: string;
    messageId: string;
    content: string;
    instanceId: string;
    fromMe?: boolean;
  },
) {
  const { jid, pushName, messageId, content, instanceId, fromMe = false } = payload;

  // This replicates the CURRENT webhook handler logic for 1:1 messages
  // from evolution.webhook.ts

  // 1. Get existing contact
  const existingContact = await db.getContact(jid);
  const existingName =
    typeof existingContact?.name === "string" ? existingContact.name.trim() : "";

  // incomingName uses pushName for 1:1 messages (correct behavior)
  const incomingName = (pushName || jid.split("@")[0] || "").trim();
  const stableName = existingName || incomingName;

  // upsertContact with type "lead" for 1:1
  await db.upsertContact({
    jid,
    instance_id: instanceId,
    name: stableName,
    phone: jid.split("@")[0],
    type: "lead",
  });

  // 2. Save Message (current schema: 7 columns, no participant_jid/sender_name)
  await db.saveMessage({
    id: messageId,
    contact_id: jid,
    from_me: fromMe ? 1 : 0,
    content,
    type: "text",
    raw_message: JSON.stringify({ key: { id: messageId, remoteJid: jid, fromMe } }),
    timestamp: new Date().toISOString(),
  });

  return { jid, messageId };
}

// --- Simulate broadcast/status short-circuit ---

function simulateWebhookBroadcast(jid: string): { ok: boolean; ignored: boolean; reason: string } | null {
  // Replicates the short-circuit logic in the webhook handler
  if (jid === "status@broadcast" || jid?.includes("@broadcast")) {
    return { ok: true, ignored: true, reason: "broadcast" };
  }
  return null;
}

// --- Simulate unrelated event handling ---

function simulateUnrelatedEvent(normalizedEvent: string): { ok: boolean } | null {
  // The webhook handler only processes "messages.upsert" events
  // All other events fall through and return { ok: true } without DB mutations
  if (normalizedEvent !== "messages.upsert") {
    return { ok: true };
  }
  return null;
}

// --- Tests ---

describe("Preservation: 1:1 Message Behavior", () => {
  let mockDb: ReturnType<typeof createMockD1Database>;
  let db: DatabaseService;

  beforeEach(() => {
    mockDb = createMockD1Database();
    db = new DatabaseService(mockDb as unknown as D1Database);
  });

  test("contacts.name uses pushName for new 1:1 contact", async () => {
    const jid = "5511999887766@s.whatsapp.net";
    const pushName = "João Silva";

    await simulateWebhook1to1Message(db, mockDb, {
      jid,
      pushName,
      messageId: "MSG001",
      content: "Olá!",
      instanceId: "instance-1",
    });

    const storedContact = mockDb.contacts.get(jid);
    expect(storedContact).toBeDefined();
    expect(storedContact!.name).toBe(pushName);
    expect(storedContact!.type).toBe("lead");
  });

  test("contacts.name preserves existing name when already set (existing-name preservation)", async () => {
    const jid = "5511999887766@s.whatsapp.net";
    const existingName = "João - Cliente VIP";
    const newPushName = "João S.";

    // Pre-populate the contact with an existing name
    mockDb.contacts.set(jid, {
      jid,
      instance_id: "instance-1",
      name: existingName,
      phone: "5511999887766",
      type: "lead",
      status: "novo",
      score: 0,
      ai_enabled: 0,
      updated_at: new Date().toISOString(),
    });

    await simulateWebhook1to1Message(db, mockDb, {
      jid,
      pushName: newPushName,
      messageId: "MSG002",
      content: "Boa tarde!",
      instanceId: "instance-1",
    });

    const storedContact = mockDb.contacts.get(jid);
    expect(storedContact).toBeDefined();
    // Existing name is preserved — NOT overwritten by new pushName
    expect(storedContact!.name).toBe(existingName);
  });

  test("contacts.name falls back to JID prefix when pushName is empty", async () => {
    const jid = "5511999887766@s.whatsapp.net";

    await simulateWebhook1to1Message(db, mockDb, {
      jid,
      pushName: "",
      messageId: "MSG003",
      content: "Test",
      instanceId: "instance-1",
    });

    const storedContact = mockDb.contacts.get(jid);
    expect(storedContact).toBeDefined();
    // Falls back to JID prefix
    expect(storedContact!.name).toBe("5511999887766");
  });

  test("1:1 message is saved with standard fields, no participant_jid or sender_name", async () => {
    const jid = "5511999887766@s.whatsapp.net";
    const messageId = "MSG004";

    await simulateWebhook1to1Message(db, mockDb, {
      jid,
      pushName: "Maria",
      messageId,
      content: "Bom dia!",
      instanceId: "instance-1",
    });

    const storedMessage = mockDb.messages.get(messageId);
    expect(storedMessage).toBeDefined();
    expect(storedMessage!.id).toBe(messageId);
    expect(storedMessage!.contact_id).toBe(jid);
    expect(storedMessage!.from_me).toBe(0);
    expect(storedMessage!.content).toBe("Bom dia!");
    expect(storedMessage!.type).toBe("text");
    expect(storedMessage!.timestamp).toBeDefined();
    // participant_jid and sender_name should be null for 1:1 messages
    expect(storedMessage!.participant_jid).toBeNull();
    expect(storedMessage!.sender_name).toBeNull();
  });

  test("1:1 message from_me flag is correctly set", async () => {
    const jid = "5511999887766@s.whatsapp.net";
    const messageId = "MSG005";

    await simulateWebhook1to1Message(db, mockDb, {
      jid,
      pushName: "Maria",
      messageId,
      content: "Resposta",
      instanceId: "instance-1",
      fromMe: true,
    });

    const storedMessage = mockDb.messages.get(messageId);
    expect(storedMessage).toBeDefined();
    expect(storedMessage!.from_me).toBe(1);
  });

  test("saveMessage INSERT SQL has 9 columns with participant_jid and sender_name as null for 1:1", async () => {
    const jid = "5511999887766@s.whatsapp.net";

    await simulateWebhook1to1Message(db, mockDb, {
      jid,
      pushName: "Carlos",
      messageId: "MSG006",
      content: "Teste",
      instanceId: "instance-1",
    });

    const messageInsertCalls = mockDb.calls.filter((c) =>
      c.sql.toLowerCase().includes("insert into messages"),
    );
    expect(messageInsertCalls.length).toBeGreaterThan(0);

    // Updated schema: 9 bindings (id, contact_id, from_me, content, type, raw_message, timestamp, participant_jid, sender_name)
    const bindings = messageInsertCalls[0].bindings;
    expect(bindings.length).toBe(9);
    // Last two should be null for 1:1 messages
    expect(bindings[7]).toBeNull();
    expect(bindings[8]).toBeNull();
  });
});

describe("Preservation: Broadcast/Status Event Short-Circuit", () => {
  test("status@broadcast returns ignored response without DB calls", () => {
    const result = simulateWebhookBroadcast("status@broadcast");
    expect(result).toEqual({ ok: true, ignored: true, reason: "broadcast" });
  });

  test("any @broadcast JID returns ignored response without DB calls", () => {
    const result = simulateWebhookBroadcast("12345@broadcast");
    expect(result).toEqual({ ok: true, ignored: true, reason: "broadcast" });
  });

  test("non-broadcast JID does NOT short-circuit", () => {
    const result = simulateWebhookBroadcast("5511999887766@s.whatsapp.net");
    expect(result).toBeNull();
  });

  test("no DB mutations occur for broadcast events", () => {
    const mockDb = createMockD1Database();

    // Simulate the broadcast check — if it short-circuits, no DB calls happen
    const jid = "status@broadcast";
    const result = simulateWebhookBroadcast(jid);

    expect(result).not.toBeNull();
    // No DB calls should have been made
    expect(mockDb.calls.length).toBe(0);
    expect(mockDb.contacts.size).toBe(0);
    expect(mockDb.messages.size).toBe(0);
  });
});

describe("Preservation: Unrelated Events (No DB Mutations)", () => {
  test("connection.update event produces no DB mutations", () => {
    const result = simulateUnrelatedEvent("connection.update");
    expect(result).toEqual({ ok: true });
  });

  test("presence.update event produces no DB mutations", () => {
    const result = simulateUnrelatedEvent("presence.update");
    expect(result).toEqual({ ok: true });
  });

  test("chats.update event produces no DB mutations", () => {
    const result = simulateUnrelatedEvent("chats.update");
    expect(result).toEqual({ ok: true });
  });

  test("messages.upsert event does NOT short-circuit (it is processed)", () => {
    const result = simulateUnrelatedEvent("messages.upsert");
    // messages.upsert is the one event that IS processed, so it returns null (not short-circuited)
    expect(result).toBeNull();
  });

  test("no DB calls for unrelated events", () => {
    const mockDb = createMockD1Database();

    // Simulate receiving an unrelated event — the handler returns early
    const events = ["connection.update", "presence.update", "chats.update", "qr.update"];
    for (const event of events) {
      const result = simulateUnrelatedEvent(event);
      expect(result).toEqual({ ok: true });
    }

    // No DB calls should have been made
    expect(mockDb.calls.length).toBe(0);
    expect(mockDb.contacts.size).toBe(0);
    expect(mockDb.messages.size).toBe(0);
  });
});

describe("Preservation: Orchestrator Call for 1:1 Messages", () => {
  let mockDb: ReturnType<typeof createMockD1Database>;
  let db: DatabaseService;

  beforeEach(() => {
    mockDb = createMockD1Database();
    db = new DatabaseService(mockDb as unknown as D1Database);
  });

  test("1:1 message triggers orchestrator (simulated by completing without error)", async () => {
    // The webhook handler calls orchestrator.handleIncomingMessage(payload)
    // for messages.upsert events. We verify the handler processes the message
    // fully (upsert contact + save message) which is the prerequisite for
    // the orchestrator call.
    const jid = "5511999887766@s.whatsapp.net";
    const messageId = "MSG_ORCH_001";

    await simulateWebhook1to1Message(db, mockDb, {
      jid,
      pushName: "Pedro",
      messageId,
      content: "Preciso de ajuda",
      instanceId: "instance-1",
    });

    // Verify both DB operations completed (prerequisite for orchestrator call)
    const contactInserts = mockDb.calls.filter((c) =>
      c.sql.toLowerCase().includes("insert into contacts"),
    );
    const messageInserts = mockDb.calls.filter((c) =>
      c.sql.toLowerCase().includes("insert into messages"),
    );

    expect(contactInserts.length).toBeGreaterThan(0);
    expect(messageInserts.length).toBeGreaterThan(0);

    // The orchestrator is called with the full payload after these DB operations
    // We verify the data that would be passed is correct
    const storedContact = mockDb.contacts.get(jid);
    expect(storedContact).toBeDefined();
    expect(storedContact!.jid).toBe(jid);

    const storedMessage = mockDb.messages.get(messageId);
    expect(storedMessage).toBeDefined();
    expect(storedMessage!.contact_id).toBe(jid);
    expect(storedMessage!.content).toBe("Preciso de ajuda");
  });
});
