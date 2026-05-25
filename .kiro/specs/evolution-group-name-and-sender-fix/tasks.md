# Implementation Plan

- [x] 1. Write bug condition exploration test
  - **Property 1: Bug Condition** - Group Contact Name Uses Sender pushName Instead of Group Subject
  - **CRITICAL**: This test MUST FAIL on unfixed code - failure confirms the bug exists
  - **DO NOT attempt to fix the test or the code when it fails**
  - **NOTE**: This test encodes the expected behavior - it will validate the fix when it passes after implementation
  - **GOAL**: Surface counterexamples that demonstrate the bug exists
  - **Scoped PBT Approach**: Scope the property to concrete failing cases: any `messages.upsert` event where `effectiveJid` ends in `@g.us`
  - Generate webhook payloads where `event = "messages.upsert"`, `data.key.remoteJid` ends in `@g.us`, `data.pushName` is a person's name (e.g. "João"), and `data.groupMetadata.subject` is a group name (e.g. "Família")
  - Assert: after processing, `contacts.name` for the group JID equals the group subject (NOT the sender's pushName)
  - Assert: `messages` row has `participant_jid = data.key.participant` and `sender_name = data.pushName`
  - Run test on UNFIXED code
  - **EXPECTED OUTCOME**: Test FAILS (this is correct - it proves the bug exists: contacts.name will equal pushName, and participant columns won't exist)
  - Document counterexamples found (e.g., "Group '120363...@g.us' has contacts.name='João' instead of 'Família'; messages row has no participant_jid column")
  - Mark task complete when test is written, run, and failure is documented
  - _Requirements: 1.1, 1.2, 1.3, 2.1, 2.3_

- [x] 2. Write preservation property tests (BEFORE implementing fix)
  - **Property 2: Preservation** - 1:1 Chat and Non-Group Event Behavior Unchanged
  - **IMPORTANT**: Follow observation-first methodology
  - Observe: 1:1 message (`@s.whatsapp.net`) → `contacts.name` uses `pushName` with existing-name preservation, `participant_jid` is NULL, `sender_name` is NULL
  - Observe: broadcast/status event (`@broadcast`) → short-circuit returns `{ ok: true, ignored: true, reason: "broadcast" }`
  - Observe: unrelated events (`connection.update`, `presence.update`) → no DB mutations, returns `{ ok: true }`
  - Write property-based test: for all webhook payloads where `effectiveJid` does NOT end in `@g.us` (i.e. `@s.whatsapp.net` JIDs, broadcast JIDs, non-`messages.upsert` events), the handler produces the same DB state as the original handler
  - Specifically test: `contacts.name` uses pushName for 1:1, `participant_jid` and `sender_name` are NULL for 1:1 messages, orchestrator is called with identical payload
  - Verify tests pass on UNFIXED code
  - **EXPECTED OUTCOME**: Tests PASS (this confirms baseline behavior to preserve)
  - Mark task complete when tests are written, run, and passing on unfixed code
  - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5_

- [x] 3. Fix for group contact name corruption and missing sender attribution

  - [x] 3.1 Add DB migration for participant columns
    - Create `migrations/0001_add_message_participant.sql`
    - Add `ALTER TABLE messages ADD COLUMN participant_jid TEXT;`
    - Add `ALTER TABLE messages ADD COLUMN sender_name TEXT;`
    - _Bug_Condition: isBugCondition_B(X) where X is a group message with key.participant_
    - _Requirements: 2.3_

  - [x] 3.2 Extend `saveMessage()` in db.service.ts to persist participant info
    - Add `participant_jid` and `sender_name` to the INSERT column list and VALUES placeholders
    - Bind new parameters from the `msg` object (defaulting to `null` for 1:1 messages)
    - _Bug_Condition: isBugCondition_B(X) — group messages need participant_jid and sender_name persisted_
    - _Expected_Behavior: msg.participant_jid = X.data.key.participant, msg.sender_name = X.data.pushName_
    - _Preservation: 1:1 messages have participant_jid=NULL, sender_name=NULL — existing columns unchanged_
    - _Requirements: 2.3, 3.2_

  - [x] 3.3 Add `findGroupInfo` helper in evolution.functions.ts
    - Create server function that calls `GET /group/findGroupInfos/{instanceName}?groupJid={jid}`
    - Return group metadata including `subject`
    - Handle API errors gracefully (return null on failure)
    - _Requirements: 2.1_

  - [x] 3.4 Branch webhook handler on group vs 1:1 for contact name resolution
    - After computing `jid`, check `jid.endsWith("@g.us")`
    - If group: resolve group subject from `data.groupMetadata?.subject` first, then call `findGroupInfo` API, then fall back to preserving existing `contacts.name`
    - If group: do NOT use `msgData.pushName` as the contact name
    - If 1:1: preserve existing behavior exactly (use `pushName` with existing-name preservation)
    - Respect manual name precedence: if existing name differs from pushName and was likely user-set, preserve it
    - _Bug_Condition: isBugCondition_A(X) where effectiveJid ends in "@g.us" — contacts.name must be group subject_
    - _Expected_Behavior: contact.name = resolvedGroupSubject(groupJid), contact.name ≠ pushName (when pushName is a participant name)_
    - _Preservation: 1:1 path unchanged — contacts.name from pushName with existing-name preservation_
    - _Requirements: 2.1, 2.2, 3.1, 3.6_

  - [x] 3.5 Persist participant info on group messages in webhook handler
    - When `jid.endsWith("@g.us")`, extract `msgData.key.participant` (with fallback to `participantAlt`/`participantPn`)
    - Pass `participant_jid` and `sender_name` (from `msgData.pushName`) to `db.saveMessage()`
    - For 1:1 messages, pass `null` for both fields
    - _Bug_Condition: isBugCondition_B(X) — group messages must have participant attribution_
    - _Expected_Behavior: message.participant_jid = key.participant, message.sender_name = pushName_
    - _Preservation: 1:1 messages have participant_jid=NULL, sender_name=NULL_
    - _Requirements: 2.3, 3.2_

  - [x] 3.6 Add `groups.update`/`group-update` event handler in webhook
    - Add new branch: when `normalizedEvent` matches `"groups.update"` or `"group.update"`, extract group JID and new subject from payload
    - Call `db.updateContact(groupJid, { name: newSubject })` to sync group name
    - Do not modify other columns or other contacts
    - _Bug_Condition: Group subject changes on WhatsApp are not synced_
    - _Expected_Behavior: contacts.name for the group JID updates to the new subject_
    - _Preservation: No other table or column is mutated besides the affected group's contacts.name_
    - _Requirements: 2.5_

  - [x] 3.7 Update inbox UI to render per-message sender labels for group conversations
    - For group conversations, when rendering each non-`fromMe` message bubble, display a sender label using `sender_name` (or formatted `participant_jid` as fallback)
    - Ensure `findMessages` merge logic preserves `participant_jid` and `sender_name` from local DB rows
    - For 1:1 conversations, do NOT render sender labels (unchanged behavior)
    - _Bug_Condition: Group messages are visually indistinguishable between members_
    - _Expected_Behavior: Each non-fromMe group message shows "SenderName:" prefix_
    - _Preservation: 1:1 conversations render without sender prefix (unchanged)_
    - _Requirements: 2.4, 3.7_

  - [x] 3.8 Verify bug condition exploration test now passes
    - **Property 1: Expected Behavior** - Group Contact Name Uses Group Subject
    - **IMPORTANT**: Re-run the SAME test from task 1 - do NOT write a new test
    - The test from task 1 encodes the expected behavior
    - When this test passes, it confirms the expected behavior is satisfied
    - Run bug condition exploration test from step 1
    - **EXPECTED OUTCOME**: Test PASSES (confirms bug is fixed — contacts.name equals group subject, participant columns populated)
    - _Requirements: 2.1, 2.2, 2.3_

  - [x] 3.9 Verify preservation tests still pass
    - **Property 2: Preservation** - 1:1 Chat and Non-Group Event Behavior Unchanged
    - **IMPORTANT**: Re-run the SAME tests from task 2 - do NOT write new tests
    - Run preservation property tests from step 2
    - **EXPECTED OUTCOME**: Tests PASS (confirms no regressions for 1:1 chats, broadcasts, and unrelated events)
    - Confirm all tests still pass after fix (no regressions)

- [x] 4. Checkpoint - Ensure all tests pass
  - Run full test suite to confirm both bug condition and preservation tests pass
  - Verify DB migration applies cleanly
  - Ensure no regressions in 1:1 chat flow, broadcast handling, or orchestrator invocation
  - Ask the user if questions arise
