-- Ticket severities become a list each workspace can edit (rename, recolor, reorder, add, remove),
-- so tickets.severity loses its fixed CHECK: rebuild the table without it. Rows that reference tickets
-- (labels, thread entries) are set aside first so dropping the old table leaves nothing dangling.
PRAGMA defer_foreign_keys = true;

CREATE TABLE ticket_labels_keep AS SELECT * FROM ticket_labels;
CREATE TABLE ticket_entries_keep AS SELECT * FROM ticket_entries;
DELETE FROM ticket_labels;
DELETE FROM ticket_entries;

CREATE TABLE tickets_new (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  number INTEGER NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  severity TEXT NOT NULL DEFAULT 'medium',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed', 'cancelled')),
  customer_id TEXT REFERENCES customers(id),
  owner_id TEXT REFERENCES members(id),
  handled_by TEXT REFERENCES members(id),
  resolution TEXT NOT NULL DEFAULT '',
  closed_at TEXT,
  closed_by TEXT REFERENCES members(id),
  created_by TEXT REFERENCES members(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
INSERT INTO tickets_new SELECT id, workspace_id, number, title, description, severity, status, customer_id, owner_id, handled_by, resolution, closed_at, closed_by, created_by, created_at, updated_at FROM tickets;
DROP TABLE tickets;
ALTER TABLE tickets_new RENAME TO tickets;
CREATE UNIQUE INDEX tickets_number ON tickets(workspace_id, number);
CREATE INDEX tickets_customer ON tickets(customer_id);

INSERT INTO ticket_labels SELECT * FROM ticket_labels_keep;
INSERT INTO ticket_entries SELECT * FROM ticket_entries_keep;
DROP TABLE ticket_labels_keep;
DROP TABLE ticket_entries_keep;

-- A workspace's severity levels, most severe first. No rows = the four defaults
-- (critical, high, medium, low); the first edit writes them all out.
CREATE TABLE ticket_severities (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  key TEXT NOT NULL,
  name TEXT NOT NULL,
  color TEXT NOT NULL,
  position REAL NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, key)
);

-- Customer fields: the built-in ones (domain, email, plan, mrr, notes) can be renamed and made
-- mandatory; custom fields are added per workspace and their values live in customers.custom (JSON).
-- Built-in fields only get a row once someone changes them.
CREATE TABLE customer_fields (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  key TEXT NOT NULL,
  label TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('text', 'longtext', 'number', 'email', 'phone', 'url', 'date', 'select')),
  options TEXT NOT NULL DEFAULT '[]',
  required INTEGER NOT NULL DEFAULT 0,
  position REAL NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, key)
);

ALTER TABLE customers ADD COLUMN custom TEXT NOT NULL DEFAULT '{}';

-- Screenshots and other files on tickets. The bytes live in R2 (the FILES bucket); this is the index.
-- ticket_id is NULL while the file sits in a ticket that's still being written (claimed on create).
CREATE TABLE ticket_files (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  ticket_id TEXT REFERENCES tickets(id),
  filename TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size INTEGER NOT NULL,
  r2_key TEXT NOT NULL,
  uploaded_by TEXT NOT NULL REFERENCES members(id),
  created_at TEXT NOT NULL
);
CREATE INDEX ticket_files_ticket ON ticket_files(ticket_id);
