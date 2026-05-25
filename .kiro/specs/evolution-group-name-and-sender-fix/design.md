# Evolution Group Name & Sender Fix — Bugfix Design

## Overview

Two related defects corrupt group chat data persisted by the Evolution API webhook handler:

1. **Group contact name uses sender pushName** — The `contacts.name` for `@g.us` JIDs is overwritten on every inbound message with the sender's `pushName` instead of the group subject.
2. **Per-member sender attribution missing** — The `messages` table lacks columns for `participant_jid` and `sender_name`, so group messages cannot be attributed to individual members.

The fix adds a DB migration, modifies the webhook handler to resolve group subjects and persist participant info, introduces a handler for `groups.update`/`group-update` events, and updates the inbox UI to render per-message sender labels for group conversations.

## Glossary

- **Bug_Condition (C)**: A `messages.upsert` webhook event whose effective JID ends in `@g.us` — the condition that triggers incorrect name storage and missing attribution.
- **Property (P)**: After processing a group message, `contacts.name` equals the group subject (not the sender's pushName), and `messages.participant_jid` / `messages.sender_name` are populated.
- **Preservation**: All 1:1 (`@s.whatsapp.net`) messages, broadcast/status events, and unrelated event types produce identical DB state and orchestrator calls as before the fix.
- **effectiveJid**: The resolved JID after the existing `@lid` → `altJid` fallback logic in the webhook handler.
- **groupSubject**: The WhatsApp group name (e.g. "Família", "Equipe Comercial") as returned by the Evolution API `group/findGroupInfos` endpoint or present in `data.groupMetadata.subject`.
- **participant**: The JID of the individual member who sent a message inside a group (`msgData.key.participant`).

## Bug Details

### Bug Condition

The bug manifests when a `messages.upsert` event arrives for a group chat (`remoteJid` ending in `@g.us`). The webhook handler stores `msgData.pushName` (the sender's display name) into `contacts.name` for the group JID, and persists the message without participant attribution.

**Formal Specification:**
```
FUNCTION isBugCondition(input)
  INPUT: input = parsed Evolution webhook payload { event, instance, data }
  OUTPUT: boolean

  LET normalizedEvent = normalize(input.event)
  LET jid = effectiveJid(input.data.key)

  RETURN normalizedEvent = "messages.upsert"
         AND jid ends with "@g.us"
END FUNCTION
```

### Examples

- **Example 1**: Group "Família" (`120363...@g.us`), member "João" sends a message → `contacts.name` becomes "João" instead of "Família". Next message from "Maria" → `contacts.name` flips to "Maria".
- **Example 2**: Group "Equipe Comercial" (`120363...@g.us`), member sends message → `messages` row has no `participant_jid`, so inbox cannot show "João: Bom dia" prefix.
- **Example 3**: Group subject is renamed from "Projeto X" to "Projeto Y" on WhatsApp → `contacts.name` stays stale because `groups.update` event is not handled.
- **Example 4 (edge case)**: A 1:1 message from "João" (`5511...@s.whatsapp.net`) → `contacts.name` correctly stores "João" via `pushName` (this must remain unchanged).

## Expected Behavior

### Preservation Requirements

**Unchanged Behaviors:**
- 1:1 chat (`@s.whatsapp.net`) contact name resolution via `pushName` with existing-name preservation logic
- 1:1 message persistence with identical column semantics (`participant_jid` and `sender_name` will be NULL for 1:1 messages)
- Broadcast/status event short-circuit returning `{ ok: true, ignored: true, reason: "broadcast" }`
- AI orchestrator invocation via `OrchestratorService.handleIncomingMessage(payload)` — contract unchanged
- All non-`messages.upsert` and non-`groups.update` events remain no-ops
- Manual contact name overrides (user-set names) are preserved with same precedence

**Scope:**
All inputs that do NOT involve `@g.us` JIDs in `messages.upsert` events, and all events other than `groups.update`/`group-update`, should be completely unaffected by this fix. This includes:
- 1:1 messages (`@s.whatsapp.net`)
- Status/broadcast messages (`@broadcast`)
- Connection, presence, and chat update events
- Mouse/keyboard interactions in the inbox UI for 1:1 conversations

## Hypothesized Root Cause

Based on the bug description and code analysis, the root causes are:

1. **Incorrect name source for groups**: In the webhook handler (line ~143), `incomingName` is derived from `msgData.pushName || data.pushName || jid.split("@")[0]`. For group messages, `pushName` is the **sender's** display name, not the group subject. The code does not differentiate between group and 1:1 JIDs when computing the contact name.

2. **No group subject resolution**: The handler never calls the Evolution API `group/findGroupInfos` endpoint and does not check for `data.groupMetadata.subject` in the payload, so the actual group subject is never available.

3. **Missing DB columns**: The `messages` table schema (`migrations/0000_initial_schema.sql`) has no `participant_jid` or `sender_name` columns, and `db.saveMessage()` does not accept or persist these fields.

4. **No `groups.update` handler**: The webhook only processes `messages.upsert`; it does not handle `groups.update` or `group-update` events, so group subject changes are never synced.

5. **Inbox UI lacks sender labels**: The inbox message rendering does not display per-message sender names for group conversations because the data is not available in the DB.

## Correctness Properties

Property 1: Bug Condition - Group Subject Stored as Contact Name

_For any_ `messages.upsert` webhook event where the effective JID ends in `@g.us`, the fixed handler SHALL store the group's subject (resolved from `data.groupMetadata.subject`, or fetched via the Evolution API `group/findGroupInfos` endpoint, or preserved from a prior known subject) into `contacts.name` for that group JID, and SHALL NOT use `msgData.pushName` as the group's name.

**Validates: Requirements 2.1, 2.2**

Property 2: Bug Condition - Participant Attribution Persisted

_For any_ `messages.upsert` webhook event where the effective JID ends in `@g.us` and `msgData.key.participant` is non-empty, the fixed handler SHALL persist `participant_jid = msgData.key.participant` and `sender_name = msgData.pushName` on the corresponding `messages` row.

**Validates: Requirements 2.3, 2.4**

Property 3: Preservation - 1:1 Chat Behavior Unchanged

_For any_ webhook event where the effective JID ends in `@s.whatsapp.net` (or is a broadcast/status), the fixed handler SHALL produce exactly the same DB state and orchestrator invocation as the original handler, with `participant_jid` and `sender_name` being NULL for 1:1 messages.

**Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.5**

Property 4: Event - Group Subject Update Synced

_For any_ `groups.update` or `group-update` webhook event carrying a new subject for a `@g.us` JID, the fixed handler SHALL update `contacts.name` for that JID to the new subject without modifying other columns or other contacts.

**Validates: Requirements 2.5**

## Fix Implementation

### Changes Required

Assuming our root cause analysis is correct:

**File**: `migrations/0001_add_message_participant.sql`

**Change**: Add new migration to extend the `messages` table.

**Specific Changes**:
1. **Add `participant_jid` column**: `ALTER TABLE messages ADD COLUMN participant_jid TEXT;` — stores `msgData.key.participant` for group messages, NULL for 1:1.
2. **Add `sender_name` column**: `ALTER TABLE messages ADD COLUMN sender_name TEXT;` — stores `msgData.pushName` per-message for group messages, NULL for 1:1.

---

**File**: `src/routes/api/public/evolution.webhook.ts`

**Function**: POST handler

**Specific Changes**:
1. **Branch on group vs 1:1 for contact name**: After computing `jid`, check `jid.endsWith("@g.us")`. If true, resolve group subject instead of using `pushName`.
2. **Resolve group subject**: Try `data.groupMetadata?.subject` first (some Evolution payloads include it). If absent, call the Evolution API `group/findGroupInfos/{instance}` with `groupJid` query param. Fall back to preserving existing `contacts.name` if API call fails.
3. **Persist participant info**: When `jid.endsWith("@g.us")`, extract `msgData.key.participant` (with fallback to `msgData.key.participantAlt` or `msgData.key.participantPn`) and `msgData.pushName`, pass them to `db.saveMessage()`.
4. **Handle `groups.update`/`group-update` event**: Add a new branch in the event processing: when `normalizedEvent` matches `"groups.update"` or `"group.update"`, extract the group JID and new subject from the payload, then call `db.updateContact(groupJid, { name: newSubject })`.
5. **Preserve manual names**: When resolving group subject, respect the same precedence as 1:1: if `existingContact.name` was manually set (non-empty and different from any prior auto-resolved subject), do not overwrite. For the initial implementation, treat any existing non-empty name as potentially manual and only overwrite if the resolved subject differs from the current stored name AND the current name looks like a pushName (heuristic: if it matches the sender's pushName from the current event, it was likely auto-set incorrectly).

---

**File**: `src/lib/services/db.service.ts`

**Function**: `saveMessage()`

**Specific Changes**:
1. **Extend INSERT statement**: Add `participant_jid` and `sender_name` to the INSERT column list and VALUES placeholders.
2. **Bind new parameters**: Accept `participant_jid` and `sender_name` in the `msg` parameter object, bind them (defaulting to `null`).

---

**File**: `src/lib/evolution.functions.ts` (or new helper)

**Function**: New `findGroupInfo` server function

**Specific Changes**:
1. **Add `findGroupInfo` function**: Create a server function that calls `GET /group/findGroupInfos/{instanceName}?groupJid={jid}` and returns the group metadata including `subject`.

---

**File**: `src/routes/inbox.tsx`

**Function**: Message rendering section

**Specific Changes**:
1. **Render sender label**: For group conversations, when rendering each message bubble that is not `from_me`, display a sender label above the message content using `sender_name` (or formatted `participant_jid` as fallback).
2. **Pass participant data through**: Ensure the `findMessages` merge logic preserves `participant_jid` and `sender_name` from local DB rows.

## Testing Strategy

### Validation Approach

The testing strategy follows a two-phase approach: first, surface counterexamples that demonstrate the bug on unfixed code, then verify the fix works correctly and preserves existing behavior.

### Exploratory Bug Condition Checking

**Goal**: Surface counterexamples that demonstrate the bug BEFORE implementing the fix. Confirm or refute the root cause analysis. If we refute, we will need to re-hypothesize.

**Test Plan**: Send real group messages via WhatsApp to the local dev server (via ngrok) and inspect the resulting DB state. Log the full webhook payload to confirm field locations (`key.participant`, `pushName`, `groupMetadata.subject`).

**Test Cases**:
1. **Group Message from Member A**: Send a message in a group from member A → observe `contacts.name` becomes A's pushName (will demonstrate bug on unfixed code)
2. **Group Message from Member B**: Send a second message from member B → observe `contacts.name` flips to B's pushName (will demonstrate bug on unfixed code)
3. **Check messages table**: Query `SELECT participant_jid, sender_name FROM messages WHERE contact_id LIKE '%@g.us'` → both columns don't exist (will demonstrate bug on unfixed code)
4. **Group Subject Change**: Rename the group on WhatsApp → observe no `contacts.name` update (will demonstrate bug on unfixed code)

**Expected Counterexamples**:
- `contacts.name` for the group JID equals the sender's pushName instead of the group subject
- `messages` rows for group messages have no participant attribution
- Possible causes: webhook uses `pushName` indiscriminately, no group-info API call, no participant columns

### Fix Checking

**Goal**: Verify that for all inputs where the bug condition holds, the fixed function produces the expected behavior.

**Pseudocode:**
```
FOR ALL input WHERE isBugCondition(input) DO
  result := applyWebhook_fixed(input)
  groupJid := effectiveJid(input.data.key)
  contact := db.getContact(groupJid)
  message := db.getMessageById(input.data.key.id)

  ASSERT contact.name = resolvedGroupSubject(groupJid)
  ASSERT contact.name ≠ input.data.pushName (when pushName is a participant name)
  ASSERT message.participant_jid = input.data.key.participant
  ASSERT message.sender_name = input.data.pushName
END FOR
```

### Preservation Checking

**Goal**: Verify that for all inputs where the bug condition does NOT hold, the fixed function produces the same result as the original function.

**Pseudocode:**
```
FOR ALL input WHERE NOT isBugCondition(input) DO
  ASSERT applyWebhook_original(input) = applyWebhook_fixed(input)
END FOR
```

**Testing Approach**: Property-based testing is recommended for preservation checking because:
- It generates many test cases automatically across the input domain (random 1:1 JIDs, random event types)
- It catches edge cases that manual unit tests might miss (e.g. JIDs that look like groups but aren't)
- It provides strong guarantees that behavior is unchanged for all non-buggy inputs

**Test Plan**: Observe behavior on UNFIXED code first for 1:1 messages and broadcast events, then write property-based tests capturing that behavior.

**Test Cases**:
1. **1:1 Message Preservation**: Send a 1:1 message → verify `contacts.name` uses `pushName` with existing-name preservation, `participant_jid` is NULL, `sender_name` is NULL
2. **Broadcast Ignore Preservation**: Send a status/broadcast event → verify short-circuit response unchanged
3. **Orchestrator Call Preservation**: Verify `OrchestratorService.handleIncomingMessage(payload)` is called with identical payload for both group and 1:1 messages
4. **Unrelated Event Preservation**: Send `connection.update`, `presence.update` events → verify no DB mutations

### Unit Tests

- Test group subject resolution logic (payload has `groupMetadata.subject` → use it; absent → call API; API fails → preserve existing name)
- Test participant extraction (`key.participant` present → store; absent → NULL)
- Test `saveMessage` with new columns (participant_jid and sender_name bound correctly)
- Test `groups.update` handler (extracts subject, updates correct contact)
- Test 1:1 path unchanged (participant columns NULL, name from pushName)

### Property-Based Tests

- Generate random webhook payloads with `@s.whatsapp.net` JIDs and verify DB state matches original handler behavior (preservation)
- Generate random group payloads with varying `pushName` and `groupMetadata.subject` values and verify `contacts.name` always equals the subject, never the pushName
- Generate random participant JIDs and verify they are persisted correctly on group messages

### Integration Tests

- End-to-end via ngrok: send group message → verify DB has correct `contacts.name` (group subject) and `messages.participant_jid`
- End-to-end: rename group on WhatsApp → verify `contacts.name` updates via `groups.update` event
- End-to-end: send 1:1 message after fix → verify identical behavior to pre-fix
- Inbox UI: load group conversation → verify sender labels render for non-fromMe messages
- Inbox UI: load 1:1 conversation → verify no sender labels render
