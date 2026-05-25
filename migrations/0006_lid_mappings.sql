-- Maps WhatsApp LID identifiers to phone JIDs for mentions and participant labels
CREATE TABLE IF NOT EXISTS lid_mappings (
    lid_key TEXT NOT NULL,
    instance_id TEXT NOT NULL,
    phone_jid TEXT NOT NULL,
    display_name TEXT,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (lid_key, instance_id)
);

CREATE INDEX IF NOT EXISTS idx_lid_mappings_phone ON lid_mappings (phone_jid, instance_id);
