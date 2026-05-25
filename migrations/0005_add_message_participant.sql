-- migrations/0005_add_message_participant.sql
-- Add participant attribution columns for group messages
ALTER TABLE messages ADD COLUMN participant_jid TEXT;
ALTER TABLE messages ADD COLUMN sender_name TEXT;
