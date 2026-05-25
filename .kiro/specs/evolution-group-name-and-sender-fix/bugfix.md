# Bugfix Requirements Document

## Introduction

Two related defects affect how WhatsApp **group** conversations are persisted by the Evolution API webhook handler (`src/routes/api/public/evolution.webhook.ts`) and rendered in the inbox UI (`src/routes/inbox.tsx`):

1. **Group contact name corruption.** When a `messages.upsert` event arrives for a group chat (`remoteJid` ending in `@g.us`), the webhook stores `msgData.pushName` into `contacts.name`. In the Baileys / Evolution payload, `pushName` for group messages is the **sender's** display name (the participant who wrote the message), not the group subject. As a result, the `contacts` row for a group keeps mutating to whichever member sent the most recent message, and the inbox row for the group is labelled with a person's name instead of the real group subject (e.g. "Família", "Equipe Comercial").

2. **Per-member sender attribution is lost.** The `messages` table has no column for the participant JID or per-message sender display name, and the webhook never persists `msgData.key.participant` (the JID of the actual sender inside the group). Every group message is stored as if it came from the group as a single entity, so the inbox UI cannot show "Member X: …" prefixes for individual messages and cannot tell two different members' messages apart.

The production server is currently inactive. Local development uses **ngrok** to forward the Evolution API webhook to the local dev server, so the fix MUST be exercisable end-to-end against the local API: real `messages.upsert` and group metadata events received via ngrok are the canonical evidence source for the JSON schema and for validating the fix.

This document defines the bug condition, the desired post-fix behavior, and the existing behavior that must be preserved (no regressions for direct 1:1 chats and other event types).

## Bug Analysis

### Current Behavior (Defect)

Observed against the current implementation in `src/routes/api/public/evolution.webhook.ts` (handler for `messages.upsert`) and the schema in `migrations/0000_initial_schema.sql` (no `participant` column on `messages`).

1.1 WHEN a `messages.upsert` event arrives whose `data.key.remoteJid` ends in `@g.us` THEN the webhook calls `db.upsertContact({ jid, name: msgData.pushName || ... })`, which stores the **sender's** push name into the group's `contacts.name`, so the group contact row is labelled with a participant's name instead of the group subject.

1.2 WHEN successive `messages.upsert` events arrive for the same `@g.us` JID from different members THEN the group's `contacts.name` flips to whichever member sent the latest message (each new message overwrites the previous "stable name"), because the existing-name preservation only protects against empty `pushName`, not against the fact that `pushName` itself is the wrong field for groups.

1.3 WHEN a `messages.upsert` event arrives for an `@g.us` JID THEN the webhook persists the row in `messages` without `msgData.key.participant` and without a per-message sender display name, so the database has no way to attribute the message to the specific group member who sent it.

1.4 WHEN the inbox UI (`src/routes/inbox.tsx`) renders the message list for a group conversation built from persisted DB rows THEN every message appears as if from one anonymous sender — there is no "Member X:" prefix and two consecutive messages from different members are visually indistinguishable.

1.5 WHEN a group's subject is changed on WhatsApp (Evolution emits a `groups.update` / `group-update` event) THEN the webhook does not handle the event, so even if a group contact ever had the correct subject stored, it would not be refreshed when the subject changes upstream.

### Expected Behavior (Correct)

2.1 WHEN a `messages.upsert` event arrives whose effective JID ends in `@g.us` THEN the system SHALL store the group's **subject** (resolved from `data.message.messageContextInfo`/`groupMetadata.subject` if present in the payload, else fetched via the Evolution API group-info endpoint, e.g. `chat/findGroupInfos` or `group/findGroupInfos`) into `contacts.name` for that group JID, and SHALL NOT use `msgData.pushName` as the group's name.

2.2 WHEN successive `messages.upsert` events arrive for the same `@g.us` JID from different members THEN the system SHALL keep `contacts.name` stable on the group's subject (it MUST NOT flip to the latest sender's name); the only legitimate triggers for changing a group's `contacts.name` SHALL be (a) a refreshed subject from a successful group-info lookup or (b) a `groups.update`/`group-update` event whose payload changes the subject.

2.3 WHEN a `messages.upsert` event arrives for an `@g.us` JID THEN the system SHALL persist, on the corresponding `messages` row, the sender's participant JID (from `msgData.key.participant`, falling back to `participantAlt`/`participantPn` when present) and the sender's display name (from `msgData.pushName` for that message), so that each group message is unambiguously attributable to the member who sent it.

2.4 WHEN the inbox UI renders the message list for a group conversation built from persisted DB rows THEN the system SHALL show a per-message sender label (display name when known, otherwise a phone-formatted participant JID) for every non-`fromMe` message, so that messages from different members are visually distinguishable without relying on the live Evolution `chat/findChats` response.

2.5 WHEN a `groups.update` / `group-update` event arrives with a new subject for a `@g.us` JID THEN the system SHALL update `contacts.name` for that JID to the new subject (without touching unrelated columns), so the inbox name stays in sync with WhatsApp.

2.6 WHEN the local dev server is reachable via ngrok and an Evolution instance is configured to deliver webhooks there THEN the fix SHALL be validatable end-to-end by sending real group messages and group-update actions on WhatsApp and observing (a) the raw JSON payloads logged by the webhook (used to confirm the actual schema) and (b) the resulting `contacts.name` and `messages.participant` / sender-name columns in the local D1 database.

### Unchanged Behavior (Regression Prevention)

3.1 WHEN a `messages.upsert` event arrives whose effective JID ends in `@s.whatsapp.net` (1:1 chat, not `@g.us`) THEN the system SHALL CONTINUE TO use `msgData.pushName` (with the existing-name preservation logic) as the contact's `name`, exactly as it does today.

3.2 WHEN a `messages.upsert` event arrives for a 1:1 chat THEN the system SHALL CONTINUE TO persist the message with the same `id`, `contact_id`, `from_me`, `content`, `type`, `raw_message`, and `timestamp` semantics it persists today (the participant/sender-name columns added for groups SHALL be `NULL`/empty for 1:1 messages, leaving 1:1 message rows byte-equivalent in their existing columns).

3.3 WHEN a `messages.upsert` event for an `@g.us` JID is processed THEN the system SHALL CONTINUE TO call the AI orchestrator via `OrchestratorService.handleIncomingMessage(payload)` exactly as it does today (the orchestrator contract MUST NOT change as a side effect of this fix).

3.4 WHEN the webhook receives an event other than `messages.upsert` and (after this fix) `groups.update`/`group-update` — e.g. `connection.update`, `presence.update`, `chats.update` — THEN the system SHALL CONTINUE TO ignore it with the same no-op behavior it has today.

3.5 WHEN the webhook receives a `messages.upsert` event whose effective JID is `status@broadcast` or otherwise contains `@broadcast` THEN the system SHALL CONTINUE TO short-circuit and return `{ ok: true, ignored: true, reason: "broadcast" }`, unchanged.

3.6 WHEN a group contact already has a non-empty `contacts.name` that was set by a user (manual rename via the existing leads/contact UI) THEN the system SHALL CONTINUE TO preserve that manual name with the same precedence rules it uses today for 1:1 contacts (i.e. the group-subject auto-fill must not overwrite a name that a user explicitly set).

3.7 WHEN the inbox UI renders a 1:1 conversation THEN the system SHALL CONTINUE TO render messages without a per-message sender prefix (the new sender label is for group conversations only).

## Bug Condition (Derivation)

Two related but separable bug conditions are in scope. Both are functions of a single webhook event `X` (the parsed Evolution webhook payload) plus the resulting persisted state.

### Sub-bug A: Group contact name uses sender pushName

```pascal
FUNCTION isBugCondition_A(X)
  INPUT: X = parsed Evolution webhook event
  OUTPUT: boolean

  // True when X is a messages.upsert for a group chat:
  // i.e. the event that today causes contacts.name to be overwritten with the sender's pushName.
  RETURN
    normalize(X.event) = "messages.upsert"
    AND effectiveJid(X.data.key) ends with "@g.us"
END FUNCTION
```

```pascal
// Property: Fix Checking - Group name resolution
FOR ALL X WHERE isBugCondition_A(X) DO
  applyWebhook'(X)                              // F' = fixed handler
  groupJid ← effectiveJid(X.data.key)
  contact  ← db.getContact(groupJid)

  ASSERT contact.name = expectedGroupSubject(groupJid)
         // expectedGroupSubject is resolved from the payload's groupMetadata.subject
         // when present, else from a successful chat/findGroupInfos call,
         // else preserved from any prior known subject — but NEVER equal to X.data.pushName
         // (unless X.data.pushName happens to coincide with the real subject).
  ASSERT contact.name ≠ X.data.pushName WHEN X.data.pushName is a participant display name
  ASSERT contact.type = "group"
END FOR
```

### Sub-bug B: Per-member sender attribution is missing

```pascal
FUNCTION isBugCondition_B(X)
  INPUT: X = parsed Evolution webhook event
  OUTPUT: boolean

  // True when X is a messages.upsert from a group AND carries a participant JID,
  // i.e. the event that today is persisted without sender attribution.
  RETURN
    normalize(X.event) = "messages.upsert"
    AND effectiveJid(X.data.key) ends with "@g.us"
    AND X.data.key.participant is non-empty
END FUNCTION
```

```pascal
// Property: Fix Checking - Per-member attribution
FOR ALL X WHERE isBugCondition_B(X) DO
  applyWebhook'(X)
  msg ← db.getMessageById(X.data.key.id)

  ASSERT msg.participant_jid  = X.data.key.participant      // exact match (or normalized variant)
  ASSERT msg.sender_name      = X.data.pushName             // when pushName is provided
  ASSERT msg.from_me          = (X.data.key.fromMe ? 1 : 0) // unchanged
  ASSERT msg.contact_id       = effectiveJid(X.data.key)    // unchanged: contact is the group
END FOR
```

### Preservation (applies to both sub-bugs)

```pascal
// Property: Preservation Checking
FOR ALL X WHERE NOT (isBugCondition_A(X) OR isBugCondition_B(X)) DO
  state_F  ← snapshot(applyWebhook (X))   // F  = original handler
  state_F' ← snapshot(applyWebhook'(X))   // F' = fixed handler
  ASSERT state_F = state_F'
END FOR
```

In particular: 1:1 (`@s.whatsapp.net`) `messages.upsert` events, broadcast/status events, and unrelated event types MUST produce the same observable DB state and the same orchestrator call as before the fix. The only intentional new event handled is `groups.update`/`group-update`, whose pre-fix behavior was a no-op; for that event the preservation property is interpreted as "no other table or column is mutated besides the affected group's `contacts.name`".

## Validation Plan (Local Dev via ngrok)

Per requirement 2.6, the fix is validated by exercising the local API through ngrok with a real Evolution instance:

- **Capture phase.** With debug logging already present in the webhook (`[webhook] FULL PAYLOAD ...`), trigger (a) a group message from another member, (b) a group message from the bot account, (c) a 1:1 message, (d) a group subject change. The captured JSON is the source of truth for the actual schema (field locations of `key.participant`, `pushName`, `groupMetadata.subject`, the exact `event` string for group updates, etc.).
- **Fix-check phase.** Re-trigger the same scenarios against `F'` and assert the post-conditions in the property blocks above by reading `contacts` and `messages` directly from the local D1 database.
- **Preservation phase.** Replay the captured 1:1 and broadcast payloads against `F'` and assert byte-equivalent DB rows and identical orchestrator invocation.
