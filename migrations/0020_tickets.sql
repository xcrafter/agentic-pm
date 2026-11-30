-- Customer tickets: issues a customer raised, with a severity, open / closed / cancelled status,
-- labels (escalation is the "Escalated" label), an owner and whoever handled it.
-- Off until an admin turns it on per workspace.
ALTER TABLE workspaces ADD COLUMN tickets_enabled INTEGER NOT NULL DEFAULT 0;
ALTER TABLE workspaces ADD COLUMN next_ticket_number INTEGER NOT NULL DEFAULT 1;

CREATE TABLE tickets (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  number INTEGER NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  severity TEXT NOT NULL DEFAULT 'medium' CHECK (severity IN ('low', 'medium', 'high', 'critical')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed', 'cancelled')),
  customer_id TEXT REFERENCES customers(id),
  owner_id TEXT REFERENCES members(id),
  handled_by TEXT REFERENCES members(id),
  -- Note given when it was closed or cancelled.
  resolution TEXT NOT NULL DEFAULT '',
  closed_at TEXT,
  closed_by TEXT REFERENCES members(id),
  created_by TEXT REFERENCES members(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX tickets_number ON tickets(workspace_id, number);
CREATE INDEX tickets_customer ON tickets(customer_id);

CREATE TABLE ticket_labels (
  ticket_id TEXT NOT NULL REFERENCES tickets(id),
  label_id TEXT NOT NULL REFERENCES labels(id),
  created_at TEXT NOT NULL,
  PRIMARY KEY (ticket_id, label_id)
);
CREATE INDEX ticket_labels_label ON ticket_labels(label_id);

-- The ticket's thread: comments, and events (status, labels, owner changes...).
CREATE TABLE ticket_entries (
  id TEXT PRIMARY KEY,
  ticket_id TEXT NOT NULL REFERENCES tickets(id),
  author_id TEXT REFERENCES members(id),
  kind TEXT NOT NULL CHECK (kind IN ('comment', 'event')),
  body TEXT NOT NULL DEFAULT '',
  data TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX ticket_entries_ticket ON ticket_entries(ticket_id, created_at);

-- Saved views are either task views or ticket views.
ALTER TABLE views ADD COLUMN scope TEXT NOT NULL DEFAULT 'tasks';
