/**
 * Customer tickets: an issue a customer raised. Each has a severity, a status (open / closed / cancelled),
 * an owner, whoever handled it, labels and a thread of comments and events. Escalation is a label:
 * the workspace's "Escalated" label, created the first time a ticket is escalated.
 * Workspaces turn tickets on in settings; while off, every ticket route answers 404.
 */
import { Hono } from "hono";
import type { Actor, MemberRow, WorkspaceRow } from "./domain";
import { logActivity, notify } from "./domain";
import { type CustomerInput, fillCustomer, requiredError, resolveCustomer } from "./customers";
import { type LabelRow, type LabelRef, cleanColor, cleanName, resolveLabels, slug } from "./taxonomy";
import { type AppEnv, HttpError, badRequest, forbidden, newId, notFound, nowIso } from "./util";

/** A severity level's key: one of the defaults or a workspace's own. */
export type TicketSeverity = string;

// ---------- severity levels ----------

export interface SeverityDef {
  key: string;
  name: string;
  color: string;
  position: number;
}
/** Most severe first. A workspace uses these until someone edits its levels. */
export const DEFAULT_SEVERITIES: SeverityDef[] = [
  { key: "critical", name: "Critical", color: "#d64545", position: 1000 },
  { key: "high", name: "High", color: "#e5791d", position: 2000 },
  { key: "medium", name: "Medium", color: "#c9a227", position: 3000 },
  { key: "low", name: "Low", color: "#8a8d93", position: 4000 },
];
const MAX_SEVERITIES = 12;

export async function listSeverities(env: AppEnv, workspaceId: string): Promise<SeverityDef[]> {
  const rows = (await env.DB.prepare("SELECT key, name, color, position FROM ticket_severities WHERE workspace_id = ? ORDER BY position").bind(workspaceId).all<SeverityDef>()).results;
  return rows.length ? rows : DEFAULT_SEVERITIES.map((s) => ({ ...s }));
}

/** Write the defaults out the first time a workspace edits its levels. */
async function materializeSeverities(env: AppEnv, workspaceId: string) {
  const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM ticket_severities WHERE workspace_id = ?").bind(workspaceId).first<{ n: number }>();
  if (n?.n) return;
  const now = nowIso();
  await env.DB.batch(
    DEFAULT_SEVERITIES.map((s) =>
      env.DB.prepare("INSERT OR IGNORE INTO ticket_severities (workspace_id, key, name, color, position, created_at) VALUES (?,?,?,?,?,?)").bind(workspaceId, s.key, s.name, s.color, s.position, now),
    ),
  );
}

function requireAdmin(me: MemberRow, what: string) {
  if (me.kind !== "human" || me.role !== "admin") throw forbidden(`Only admins can change ${what}`);
}

export async function createSeverity(env: AppEnv, ws: WorkspaceRow, me: MemberRow, input: { name?: unknown; color?: unknown }) {
  requireAdmin(me, "severity levels");
  const name = cleanName(input.name, "Severity");
  const list = await listSeverities(env, ws.id);
  if (list.length >= MAX_SEVERITIES) throw badRequest(`A workspace can have up to ${MAX_SEVERITIES} severity levels`);
  if (list.some((s) => s.name.toLowerCase() === name.toLowerCase())) throw badRequest(`There's already a severity called ${name}`);
  await materializeSeverities(env, ws.id);
  let key = slug(name);
  for (let i = 2; list.some((s) => s.key === key); i++) key = `${slug(name).slice(0, 26)}_${i}`;
  const def: SeverityDef = { key, name, color: cleanColor(input.color, "#8a8d93"), position: (list.at(-1)?.position ?? 0) + 1000 };
  await env.DB.prepare("INSERT INTO ticket_severities (workspace_id, key, name, color, position, created_at) VALUES (?,?,?,?,?,?)")
    .bind(ws.id, def.key, def.name, def.color, def.position, nowIso())
    .run();
  await notify(env, ws.id, { type: "tickets" });
  return def;
}

export async function updateSeverity(env: AppEnv, ws: WorkspaceRow, me: MemberRow, key: string, input: { name?: unknown; color?: unknown }) {
  requireAdmin(me, "severity levels");
  const list = await listSeverities(env, ws.id);
  const cur = list.find((s) => s.key === key);
  if (!cur) throw notFound("Severity");
  const name = input.name === undefined ? cur.name : cleanName(input.name, "Severity");
  if (list.some((s) => s.key !== key && s.name.toLowerCase() === name.toLowerCase())) throw badRequest(`There's already a severity called ${name}`);
  const color = input.color === undefined ? cur.color : cleanColor(input.color, cur.color);
  await materializeSeverities(env, ws.id);
  await env.DB.prepare("UPDATE ticket_severities SET name = ?, color = ? WHERE workspace_id = ? AND key = ?").bind(name, color, ws.id, key).run();
  await notify(env, ws.id, { type: "tickets" });
  return { ...cur, name, color };
}

export async function reorderSeverities(env: AppEnv, ws: WorkspaceRow, me: MemberRow, keys: unknown) {
  requireAdmin(me, "severity levels");
  const list = await listSeverities(env, ws.id);
  if (!Array.isArray(keys) || keys.length !== list.length || new Set(keys).size !== list.length || !list.every((s) => keys.includes(s.key))) {
    throw badRequest("Send every severity key exactly once");
  }
  await materializeSeverities(env, ws.id);
  await env.DB.batch(keys.map((k, i) => env.DB.prepare("UPDATE ticket_severities SET position = ? WHERE workspace_id = ? AND key = ?").bind((i + 1) * 1000, ws.id, k)));
  await notify(env, ws.id, { type: "tickets" });
  return listSeverities(env, ws.id);
}

/** Remove a level; its tickets move to `moveTo` (default: the next level down, or the one above). */
export async function deleteSeverity(env: AppEnv, ws: WorkspaceRow, me: MemberRow, key: string, moveTo?: string) {
  requireAdmin(me, "severity levels");
  const list = await listSeverities(env, ws.id);
  const i = list.findIndex((s) => s.key === key);
  if (i < 0) throw notFound("Severity");
  if (list.length === 1) throw badRequest("Keep at least one severity level");
  const target = moveTo ? list.find((s) => s.key === moveTo && s.key !== key) : (list[i + 1] ?? list[i - 1]);
  if (!target) throw badRequest("Pick another severity to move its tickets to");
  await materializeSeverities(env, ws.id);
  const moved = await env.DB.prepare("UPDATE tickets SET severity = ?, updated_at = ? WHERE workspace_id = ? AND severity = ?").bind(target.key, nowIso(), ws.id, key).run();
  await env.DB.prepare("DELETE FROM ticket_severities WHERE workspace_id = ? AND key = ?").bind(ws.id, key).run();
  await notify(env, ws.id, { type: "tickets" });
  return { moved: moved.meta.changes ?? 0, moved_to: target.key };
}

async function severityCounts(env: AppEnv, workspaceId: string) {
  const r = await env.DB.prepare("SELECT severity, COUNT(*) AS n FROM tickets WHERE workspace_id = ? GROUP BY severity").bind(workspaceId).all<{ severity: string; n: number }>();
  return new Map(r.results.map((x) => [x.severity, x.n]));
}
export const TICKET_STATUSES = ["open", "closed", "cancelled"] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

export interface TicketRow {
  id: string;
  workspace_id: string;
  number: number;
  title: string;
  description: string;
  severity: TicketSeverity;
  status: TicketStatus;
  customer_id: string | null;
  owner_id: string | null;
  handled_by: string | null;
  resolution: string;
  closed_at: string | null;
  closed_by: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

interface EntryRow {
  id: string;
  ticket_id: string;
  author_id: string | null;
  kind: "comment" | "event";
  body: string;
  data: string | null;
  created_at: string;
}

export const ticketKey = (n: number) => `TKT-${n}`;

/** The label that marks a ticket as escalated. */
export const ESCALATED_LABEL = "Escalated";
const isEscalatedLabel = (l: { name: string }) => l.name.toLowerCase() === ESCALATED_LABEL.toLowerCase();

type ListRow = TicketRow & { customer_name: string | null; comment_count: number };

function ticketOut(r: ListRow, labels: LabelRef[]) {
  return {
    id: r.id,
    key: ticketKey(r.number),
    number: r.number,
    title: r.title,
    severity: r.severity,
    status: r.status,
    escalated: labels.some(isEscalatedLabel),
    customer: r.customer_id ? { id: r.customer_id, name: r.customer_name ?? "Deleted customer" } : null,
    owner_id: r.owner_id,
    handled_by: r.handled_by,
    resolution: r.resolution,
    closed_at: r.closed_at,
    closed_by: r.closed_by,
    created_by: r.created_by,
    created_at: r.created_at,
    updated_at: r.updated_at,
    labels,
    comment_count: r.comment_count ?? 0,
  };
}

const LIST_SQL = `SELECT t.*, c.name AS customer_name,
  (SELECT COUNT(*) FROM ticket_entries e WHERE e.ticket_id = t.id AND e.kind = 'comment') AS comment_count
  FROM tickets t LEFT JOIN customers c ON c.id = t.customer_id`;

async function labelsByTicket(env: AppEnv, ids: string[]) {
  const out = new Map<string, LabelRef[]>();
  if (!ids.length) return out;
  // Chunk to stay under D1's bound-parameter limit.
  for (let i = 0; i < ids.length; i += 90) {
    const chunk = ids.slice(i, i + 90);
    const r = await env.DB.prepare(
      `SELECT tl.ticket_id, l.id, l.name, l.color FROM ticket_labels tl JOIN labels l ON l.id = tl.label_id
       WHERE tl.ticket_id IN (${chunk.map(() => "?").join(",")}) ORDER BY l.name COLLATE NOCASE`,
    )
      .bind(...chunk)
      .all<LabelRef & { ticket_id: string }>();
    for (const { ticket_id, ...l } of r.results) out.set(ticket_id, [...(out.get(ticket_id) ?? []), l]);
  }
  return out;
}

export async function listTickets(env: AppEnv, ws: WorkspaceRow, opts: { customerId?: string } = {}) {
  const rows = (
    await env.DB.prepare(`${LIST_SQL} WHERE t.workspace_id = ? ${opts.customerId ? "AND t.customer_id = ?" : ""} ORDER BY t.number DESC LIMIT 2000`)
      .bind(ws.id, ...(opts.customerId ? [opts.customerId] : []))
      .all<ListRow>()
  ).results;
  const labels = await labelsByTicket(env, rows.map((r) => r.id));
  return rows.map((r) => ticketOut(r, labels.get(r.id) ?? []));
}

async function findTicket(env: AppEnv, ws: WorkspaceRow, ref: string) {
  const m = /^(?:TKT-)?(\d+)$/i.exec(ref.trim());
  const row = m
    ? await env.DB.prepare("SELECT * FROM tickets WHERE workspace_id = ? AND number = ?").bind(ws.id, Number(m[1])).first<TicketRow>()
    : await env.DB.prepare("SELECT * FROM tickets WHERE workspace_id = ? AND id = ?").bind(ws.id, ref).first<TicketRow>();
  if (!row) throw notFound("Ticket");
  return row;
}

// ---------- files (screenshots etc.), stored in R2 ----------

export const MAX_TICKET_FILE_BYTES = 25 * 1024 * 1024;
interface TicketFileRow {
  id: string;
  workspace_id: string;
  ticket_id: string | null;
  filename: string;
  content_type: string;
  size: number;
  r2_key: string;
  uploaded_by: string;
  created_at: string;
}
const fileOut = (f: TicketFileRow) => ({
  id: f.id,
  ticket_id: f.ticket_id,
  filename: f.filename,
  content_type: f.content_type,
  size: f.size,
  uploaded_by: f.uploaded_by,
  created_at: f.created_at,
  url: `/api/ticket-files/${f.id}`,
});

/** Save uploaded files to R2. With no ticket they wait for the ticket being written to claim them. */
export async function saveTicketFiles(env: AppEnv, ws: WorkspaceRow, actor: Actor, ticketId: string | null, files: File[]) {
  if (!files.length) throw badRequest("No file uploaded");
  if (files.length > 20) throw badRequest("Upload up to 20 files at a time");
  const out: TicketFileRow[] = [];
  for (const f of files) {
    if (f.size > MAX_TICKET_FILE_BYTES) throw new HttpError(413, `${f.name || "A file"} is larger than 25 MB`);
    const id = newId();
    const filename = (f.name || "file").replace(/[^\w.\- ]+/g, "_").slice(0, 200) || "file";
    const r2_key = `${ws.id}/tickets/${ticketId ?? "drafts"}/${id}/${filename}`;
    const content_type = f.type || "application/octet-stream";
    await env.FILES.put(r2_key, await f.arrayBuffer(), { httpMetadata: { contentType: content_type } });
    const row: TicketFileRow = { id, workspace_id: ws.id, ticket_id: ticketId, filename, content_type, size: f.size, r2_key, uploaded_by: actor.member.id, created_at: nowIso() };
    await env.DB.prepare("INSERT INTO ticket_files (id, workspace_id, ticket_id, filename, content_type, size, r2_key, uploaded_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)")
      .bind(row.id, row.workspace_id, row.ticket_id, row.filename, row.content_type, row.size, row.r2_key, row.uploaded_by, row.created_at)
      .run();
    out.push(row);
  }
  return out.map(fileOut);
}

async function streamTicketFile(env: AppEnv, ws: WorkspaceRow, id: string) {
  const f = await env.DB.prepare("SELECT * FROM ticket_files WHERE id = ? AND workspace_id = ?").bind(id, ws.id).first<TicketFileRow>();
  if (!f) return new Response("Not found", { status: 404 });
  const obj = await env.FILES.get(f.r2_key);
  if (!obj) return new Response("Not found", { status: 404 });
  const inline = /^(image\/(png|jpe?g|gif|webp|avif)|application\/pdf|text\/plain|video\/(mp4|webm))/.test(f.content_type);
  return new Response(obj.body, {
    headers: {
      "Content-Type": f.content_type,
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${f.filename.replace(/"/g, "")}"`,
      "Cache-Control": "private, max-age=86400",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "sandbox",
    },
  });
}

async function deleteTicketFile(env: AppEnv, ws: WorkspaceRow, me: MemberRow, id: string) {
  const f = await env.DB.prepare("SELECT * FROM ticket_files WHERE id = ? AND workspace_id = ?").bind(id, ws.id).first<TicketFileRow>();
  if (!f) throw notFound("File");
  if (me.role !== "admin" && f.uploaded_by !== me.id) throw forbidden("Only admins or whoever uploaded this file can delete it");
  await env.DB.prepare("DELETE FROM ticket_files WHERE id = ?").bind(id).run();
  await env.FILES.delete(f.r2_key);
  if (f.ticket_id) await notify(env, ws.id, { type: "tickets" });
}

export async function getTicket(env: AppEnv, ws: WorkspaceRow, ref: string) {
  const t = await findTicket(env, ws, ref);
  const row = await env.DB.prepare(`${LIST_SQL} WHERE t.id = ?`).bind(t.id).first<ListRow>();
  const labels = await labelsByTicket(env, [t.id]);
  const entries = (await env.DB.prepare("SELECT * FROM ticket_entries WHERE ticket_id = ? ORDER BY created_at, id").bind(t.id).all<EntryRow>()).results;
  return {
    ...ticketOut(row!, labels.get(t.id) ?? []),
    description: t.description,
    entries: entries.map((e) => ({ ...e, data: e.data ? JSON.parse(e.data) : null })),
    files: (await env.DB.prepare("SELECT * FROM ticket_files WHERE ticket_id = ? ORDER BY created_at").bind(t.id).all<TicketFileRow>()).results.map(fileOut),
  };
}

async function addEntry(env: AppEnv, ticketId: string, actor: Actor | null, kind: "comment" | "event", body: string, data?: unknown) {
  await env.DB.prepare("INSERT INTO ticket_entries (id, ticket_id, author_id, kind, body, data, created_at) VALUES (?,?,?,?,?,?,?)")
    .bind(newId(), ticketId, actor?.member.id ?? null, kind, body, data === undefined ? null : JSON.stringify(data), nowIso())
    .run();
}

async function checkMember(env: AppEnv, ws: WorkspaceRow, id: string | null | undefined, what: string) {
  if (!id) return null;
  const m = await env.DB.prepare("SELECT id FROM members WHERE id = ? AND workspace_id = ?").bind(id, ws.id).first<{ id: string }>();
  if (!m) throw badRequest(`Unknown member for ${what}`);
  return m.id;
}

/** A severity key or name (case-insensitive) → the key. */
async function cleanSeverity(env: AppEnv, workspaceId: string, v: unknown): Promise<TicketSeverity> {
  const list = await listSeverities(env, workspaceId);
  const ref = String(v ?? "").trim().toLowerCase();
  const hit = list.find((s) => s.key === ref) ?? list.find((s) => s.name.toLowerCase() === ref);
  if (!hit) throw badRequest(`Unknown severity "${v}". Severities: ${list.map((s) => s.name).join(", ")}`);
  return hit.key;
}

async function setTicketLabels(env: AppEnv, ticketId: string, actor: Actor, labels: LabelRow[]) {
  const cur = (await env.DB.prepare("SELECT l.* FROM ticket_labels tl JOIN labels l ON l.id = tl.label_id WHERE tl.ticket_id = ?").bind(ticketId).all<LabelRow>()).results;
  const curIds = new Set(cur.map((l) => l.id));
  const nextIds = new Set(labels.map((l) => l.id));
  const added = labels.filter((l) => !curIds.has(l.id));
  const removed = cur.filter((l) => !nextIds.has(l.id));
  if (!added.length && !removed.length) return false;
  const now = nowIso();
  await env.DB.batch([
    ...removed.map((l) => env.DB.prepare("DELETE FROM ticket_labels WHERE ticket_id = ? AND label_id = ?").bind(ticketId, l.id)),
    ...added.map((l) => env.DB.prepare("INSERT OR IGNORE INTO ticket_labels (ticket_id, label_id, created_at) VALUES (?,?,?)").bind(ticketId, l.id, now)),
  ]);
  await addEntry(env, ticketId, actor, "event", "", { type: "labels", added: added.map((l) => l.name), removed: removed.map((l) => l.name) });
  return true;
}

export interface CreateTicketInput {
  title?: string;
  description?: string;
  severity?: string;
  /** An existing customer's id, or a name: an unknown name becomes a new customer. */
  customer_id?: string | null;
  customer_name?: string | null;
  customer_email?: string | null;
  /**
   * Customer details collected in the ticket form: everything for a new customer (its mandatory
   * fields must be there), or the empty fields of an existing one (filled in, never overwritten).
   */
  customer_fields?: CustomerInput;
  owner_id?: string | null;
  handled_by?: string | null;
  /** Adds the "Escalated" label. */
  escalated?: boolean;
  labels?: string[];
  create_missing_labels?: boolean;
  /** Files uploaded while writing the ticket (POST /api/ticket-files) to attach to it. */
  file_ids?: string[];
}

export async function createTicket(env: AppEnv, ws: WorkspaceRow, actor: Actor, b: CreateTicketInput) {
  const title = b.title?.trim();
  if (!title || title.length > 200) throw badRequest("Title must be 1–200 characters");
  const levels = await listSeverities(env, ws.id);
  // Default: "medium" if the workspace still has it, else the middle level.
  const severity = b.severity ? await cleanSeverity(env, ws.id, b.severity) : (levels.find((s) => s.key === "medium") ?? levels[Math.floor((levels.length - 1) / 2)]).key;
  const owner = await checkMember(env, ws, b.owner_id, "owner");
  const handler = await checkMember(env, ws, b.handled_by, "handled by");
  let customerId: string | null = null;
  let customerCreated = false;
  if (b.customer_id || b.customer_name?.trim()) {
    const fields: CustomerInput = { ...(b.customer_fields ?? {}), ...(b.customer_email ? { email: b.customer_email } : {}) };
    const r = await resolveCustomer(env, ws, actor, { ...fields, id: b.customer_id, name: b.customer_name ?? undefined });
    customerId = r.customer.id;
    customerCreated = r.created;
    if (!r.created) {
      // An existing customer: take any details the form filled in, and hold people to the mandatory ones.
      const filled = await fillCustomer(env, ws, r.customer, fields);
      if (filled.missing.length && actor.member.kind === "human") throw requiredError(filled.missing);
    }
  }
  let labels = b.labels?.length ? await resolveLabels(env, ws, actor, b.labels, !!b.create_missing_labels) : [];
  if (b.escalated && !labels.some(isEscalatedLabel)) labels = [...labels, ...(await resolveLabels(env, ws, actor, [ESCALATED_LABEL], true))];
  const counter = await env.DB.prepare("UPDATE workspaces SET next_ticket_number = next_ticket_number + 1 WHERE id = ? RETURNING next_ticket_number - 1 AS n")
    .bind(ws.id)
    .first<{ n: number }>();
  const now = nowIso();
  const id = newId();
  await env.DB.prepare(
    `INSERT INTO tickets (id, workspace_id, number, title, description, severity, status, customer_id, owner_id, handled_by, created_by, created_at, updated_at)
     VALUES (?,?,?,?,?,?,'open',?,?,?,?,?,?)`,
  )
    .bind(id, ws.id, counter!.n, title, (b.description ?? "").slice(0, 20000), severity, customerId, owner, handler, actor.member.id, now, now)
    .run();
  if (labels.length) {
    await env.DB.batch(labels.map((l) => env.DB.prepare("INSERT INTO ticket_labels (ticket_id, label_id, created_at) VALUES (?,?,?)").bind(id, l.id, now)));
  }
  if (b.file_ids?.length) {
    const ids = [...new Set(b.file_ids)].slice(0, 50);
    // Only drafts this person uploaded in this workspace.
    await env.DB.prepare(`UPDATE ticket_files SET ticket_id = ? WHERE workspace_id = ? AND uploaded_by = ? AND ticket_id IS NULL AND id IN (${ids.map(() => "?").join(",")})`)
      .bind(id, ws.id, actor.member.id, ...ids)
      .run();
  }
  await addEntry(env, id, actor, "event", "", { type: "created", customer_created: customerCreated });
  await logActivity(env, ws.id, actor, "ticket", id, "created", undefined, { key: ticketKey(counter!.n), title, severity });
  await notify(env, ws.id, { type: "tickets" });
  if (customerCreated) await notify(env, ws.id, { type: "customers" });
  return getTicket(env, ws, id);
}

export interface UpdateTicketInput {
  title?: string;
  description?: string;
  severity?: string;
  status?: string;
  /** Closing or cancelling must be confirmed. */
  confirm?: boolean;
  resolution?: string;
  /** Adds or removes the "Escalated" label. */
  escalated?: boolean;
  customer_id?: string | null;
  customer_name?: string | null;
  owner_id?: string | null;
  handled_by?: string | null;
  labels?: string[];
  create_missing_labels?: boolean;
}

export async function updateTicket(env: AppEnv, ws: WorkspaceRow, actor: Actor, ref: string, b: UpdateTicketInput) {
  const t = await findTicket(env, ws, ref);
  const sets: string[] = [];
  const binds: unknown[] = [];
  const set = (col: string, v: unknown) => (sets.push(`${col} = ?`), binds.push(v));
  const events: Record<string, unknown>[] = [];
  const now = nowIso();

  if (b.title !== undefined) {
    const title = b.title.trim();
    if (!title || title.length > 200) throw badRequest("Title must be 1–200 characters");
    if (title !== t.title) set("title", title);
  }
  if (b.description !== undefined && b.description !== t.description) set("description", b.description.slice(0, 20000));
  if (b.severity !== undefined) {
    const next = await cleanSeverity(env, ws.id, b.severity);
    if (next !== t.severity) {
      set("severity", next);
      events.push({ type: "severity", from: t.severity, to: next });
    }
  }
  if (b.owner_id !== undefined && (b.owner_id || null) !== t.owner_id) {
    set("owner_id", await checkMember(env, ws, b.owner_id, "owner"));
    events.push({ type: "owner", from: t.owner_id, to: b.owner_id || null });
  }
  let handler = t.handled_by;
  if (b.handled_by !== undefined && (b.handled_by || null) !== t.handled_by) {
    handler = await checkMember(env, ws, b.handled_by, "handled by");
    set("handled_by", handler);
    events.push({ type: "handler", from: t.handled_by, to: handler });
  }
  if (b.customer_id !== undefined || b.customer_name !== undefined) {
    let next: string | null = null;
    let created = false;
    if (b.customer_id || b.customer_name?.trim()) {
      const r = await resolveCustomer(env, ws, actor, { id: b.customer_id, name: b.customer_name ?? undefined });
      next = r.customer.id;
      created = r.created;
    }
    if (next !== t.customer_id) {
      set("customer_id", next);
      events.push({ type: "customer", from: t.customer_id, to: next });
    }
    if (created) await notify(env, ws.id, { type: "customers" });
  }
  if (b.status !== undefined && b.status !== t.status) {
    if (!TICKET_STATUSES.includes(b.status as TicketStatus)) throw badRequest("Status must be open, closed or cancelled");
    const to = b.status as TicketStatus;
    if (to !== "open") {
      if (!b.confirm) throw new HttpError(409, `Confirm to ${to === "closed" ? "close" : "cancel"} this ticket (send confirm: true)`);
      set("closed_at", now);
      set("closed_by", actor.member.id);
      set("resolution", (b.resolution ?? "").trim().slice(0, 5000));
      // Whoever closes it handled it, unless someone else was named.
      if (!handler && actor.member.kind === "human") {
        handler = actor.member.id;
        set("handled_by", handler);
      }
    } else {
      set("closed_at", null);
      set("closed_by", null);
      set("resolution", "");
    }
    set("status", to);
    events.push({ type: "status", from: t.status, to, resolution: to !== "open" ? (b.resolution ?? "").trim().slice(0, 5000) : undefined });
  }

  if (sets.length) {
    set("updated_at", now);
    await env.DB.prepare(`UPDATE tickets SET ${sets.join(", ")} WHERE id = ?`).bind(...binds, t.id).run();
  }
  for (const e of events) await addEntry(env, t.id, actor, "event", "", e);
  let labelsChanged = false;
  if (b.labels !== undefined || b.escalated !== undefined) {
    let next =
      b.labels !== undefined
        ? await resolveLabels(env, ws, actor, b.labels, !!b.create_missing_labels)
        : (await env.DB.prepare("SELECT l.* FROM ticket_labels tl JOIN labels l ON l.id = tl.label_id WHERE tl.ticket_id = ?").bind(t.id).all<LabelRow>()).results;
    if (b.escalated === true && !next.some(isEscalatedLabel)) next = [...next, ...(await resolveLabels(env, ws, actor, [ESCALATED_LABEL], true))];
    if (b.escalated === false) next = next.filter((l) => !isEscalatedLabel(l));
    labelsChanged = await setTicketLabels(env, t.id, actor, next);
    if (labelsChanged && !sets.length) await env.DB.prepare("UPDATE tickets SET updated_at = ? WHERE id = ?").bind(now, t.id).run();
  }
  if (sets.length || labelsChanged) {
    await logActivity(env, ws.id, actor, "ticket", t.id, "updated", undefined, { key: ticketKey(t.number), ...b, confirm: undefined });
    await notify(env, ws.id, { type: "tickets" });
  }
  return getTicket(env, ws, t.id);
}

export async function deleteTicket(env: AppEnv, ws: WorkspaceRow, me: MemberRow, actor: Actor, ref: string) {
  const t = await findTicket(env, ws, ref);
  if (me.role !== "admin" && t.created_by !== me.id) throw forbidden("Only admins or whoever created this ticket can delete it");
  const keys = (await env.DB.prepare("SELECT r2_key FROM ticket_files WHERE ticket_id = ?").bind(t.id).all<{ r2_key: string }>()).results.map((f) => f.r2_key);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM ticket_entries WHERE ticket_id = ?").bind(t.id),
    env.DB.prepare("DELETE FROM ticket_labels WHERE ticket_id = ?").bind(t.id),
    env.DB.prepare("DELETE FROM ticket_files WHERE ticket_id = ?").bind(t.id),
    env.DB.prepare("DELETE FROM tickets WHERE id = ?").bind(t.id),
  ]);
  if (keys.length) await env.FILES.delete(keys);
  await logActivity(env, ws.id, actor, "ticket", t.id, "deleted", { key: ticketKey(t.number), title: t.title });
  await notify(env, ws.id, { type: "tickets" });
}

// ---------- HTTP ----------

type Vars = { me: MemberRow; ws: WorkspaceRow; actor: Actor };
export const ticketRoutes = new Hono<{ Bindings: AppEnv; Variables: Vars }>();

ticketRoutes.use("/api/tickets/*", async (c, next) => {
  if (!c.get("ws").tickets_enabled) throw new HttpError(404, "Tickets are turned off for this workspace. An admin can turn them on in Workspace settings.");
  await next();
});
ticketRoutes.use("/api/tickets", async (c, next) => {
  if (!c.get("ws").tickets_enabled) throw new HttpError(404, "Tickets are turned off for this workspace. An admin can turn them on in Workspace settings.");
  await next();
});

// Severity levels (anyone reads; admins edit). Gated like the rest of tickets.
for (const path of ["/api/ticket-severities", "/api/ticket-severities/*"]) {
  ticketRoutes.use(path, async (c, next) => {
    if (!c.get("ws").tickets_enabled) throw new HttpError(404, "Tickets are turned off for this workspace. An admin can turn them on in Workspace settings.");
    await next();
  });
}
ticketRoutes.get("/api/ticket-severities", async (c) => {
  const ws = c.get("ws");
  const counts = await severityCounts(c.env, ws.id);
  return c.json((await listSeverities(c.env, ws.id)).map((s) => ({ ...s, ticket_count: counts.get(s.key) ?? 0 })));
});
ticketRoutes.post("/api/ticket-severities", async (c) => c.json(await createSeverity(c.env, c.get("ws"), c.get("me"), await c.req.json()), 201));
ticketRoutes.put("/api/ticket-severities/order", async (c) => c.json(await reorderSeverities(c.env, c.get("ws"), c.get("me"), (await c.req.json<{ keys?: unknown }>()).keys)));
ticketRoutes.patch("/api/ticket-severities/:key", async (c) => c.json(await updateSeverity(c.env, c.get("ws"), c.get("me"), c.req.param("key"), await c.req.json())));
ticketRoutes.delete("/api/ticket-severities/:key", async (c) =>
  c.json(await deleteSeverity(c.env, c.get("ws"), c.get("me"), c.req.param("key"), c.req.query("move_to") || undefined)),
);

// Files: upload while writing a new ticket, upload onto a ticket, view, delete.
for (const path of ["/api/ticket-files", "/api/ticket-files/*"]) {
  ticketRoutes.use(path, async (c, next) => {
    if (!c.get("ws").tickets_enabled) throw new HttpError(404, "Tickets are turned off for this workspace. An admin can turn them on in Workspace settings.");
    await next();
  });
}
const formFiles = async (c: { req: { formData: () => Promise<FormData> } }) =>
  (await c.req.formData()).getAll("file").filter((f): f is File => typeof f !== "string");
ticketRoutes.post("/api/ticket-files", async (c) => c.json(await saveTicketFiles(c.env, c.get("ws"), c.get("actor"), null, await formFiles(c)), 201));
ticketRoutes.get("/api/ticket-files/:id", async (c) => streamTicketFile(c.env, c.get("ws"), c.req.param("id")));
ticketRoutes.delete("/api/ticket-files/:id", async (c) => (await deleteTicketFile(c.env, c.get("ws"), c.get("me"), c.req.param("id")), c.json({ ok: true })));
/** ?inline=1 when the files were pasted into the description or a comment (no separate thread event). */
ticketRoutes.post("/api/tickets/:ref/files", async (c) => {
  const ws = c.get("ws");
  const t = await findTicket(c.env, ws, c.req.param("ref"));
  const out = await saveTicketFiles(c.env, ws, c.get("actor"), t.id, await formFiles(c));
  if (!c.req.query("inline")) await addEntry(c.env, t.id, c.get("actor"), "event", "", { type: "files", names: out.map((f) => f.filename) });
  await c.env.DB.prepare("UPDATE tickets SET updated_at = ? WHERE id = ?").bind(nowIso(), t.id).run();
  await notify(c.env, ws.id, { type: "tickets" });
  return c.json(out, 201);
});

ticketRoutes.get("/api/tickets", async (c) => c.json(await listTickets(c.env, c.get("ws"), { customerId: c.req.query("customer") || undefined })));
ticketRoutes.post("/api/tickets", async (c) => c.json(await createTicket(c.env, c.get("ws"), c.get("actor"), await c.req.json<CreateTicketInput>()), 201));
ticketRoutes.get("/api/tickets/:ref", async (c) => c.json(await getTicket(c.env, c.get("ws"), c.req.param("ref"))));
ticketRoutes.patch("/api/tickets/:ref", async (c) =>
  c.json(await updateTicket(c.env, c.get("ws"), c.get("actor"), c.req.param("ref"), await c.req.json<UpdateTicketInput>())),
);
ticketRoutes.delete("/api/tickets/:ref", async (c) => {
  await deleteTicket(c.env, c.get("ws"), c.get("me"), c.get("actor"), c.req.param("ref"));
  return c.json({ ok: true });
});
ticketRoutes.post("/api/tickets/:ref/comments", async (c) => {
  const ws = c.get("ws");
  const t = await findTicket(c.env, ws, c.req.param("ref"));
  const { body } = await c.req.json<{ body?: string }>();
  const text = (body ?? "").trim();
  if (!text) throw badRequest("Write a comment first");
  await addEntry(c.env, t.id, c.get("actor"), "comment", text.slice(0, 20000));
  await c.env.DB.prepare("UPDATE tickets SET updated_at = ? WHERE id = ?").bind(nowIso(), t.id).run();
  await notify(c.env, ws.id, { type: "tickets" });
  return c.json(await getTicket(c.env, ws, t.id), 201);
});
