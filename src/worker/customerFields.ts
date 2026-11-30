/**
 * Customer fields each workspace configures: the built-in ones (website, email, plan, MRR, notes) can be
 * renamed, reordered and made mandatory, and admins add their own (phone, account ID, region…).
 * Custom values live in customers.custom (JSON). Name is always required.
 * Mandatory fields must be filled in when a person creates a customer (from the customer form, the
 * new-ticket form or a feature request); agents creating customers by name aren't held to them.
 */
import { Hono } from "hono";
import type { Actor, MemberRow, WorkspaceRow } from "./domain";
import { notify } from "./domain";
import { slug } from "./taxonomy";
import { type AppEnv, badRequest, forbidden, notFound, nowIso } from "./util";

export const FIELD_TYPES = ["text", "longtext", "number", "email", "phone", "url", "date", "select"] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

export interface CustomerField {
  key: string;
  label: string;
  type: FieldType;
  options: string[];
  required: boolean;
  builtin: boolean;
  position: number;
}

/** Built-in fields map to columns on customers. */
export const BUILTIN_FIELDS: CustomerField[] = [
  { key: "email", label: "Contact email", type: "email", options: [], required: false, builtin: true, position: 1000 },
  { key: "domain", label: "Store or website", type: "url", options: [], required: false, builtin: true, position: 2000 },
  { key: "plan", label: "Plan", type: "text", options: [], required: false, builtin: true, position: 3000 },
  { key: "mrr", label: "MRR", type: "number", options: [], required: false, builtin: true, position: 4000 },
  { key: "notes", label: "Notes", type: "longtext", options: [], required: false, builtin: true, position: 5000 },
];
const isBuiltin = (key: string) => BUILTIN_FIELDS.some((f) => f.key === key);
const MAX_CUSTOM = 30;

interface FieldRow {
  key: string;
  label: string;
  type: FieldType;
  options: string;
  required: number;
  position: number;
}

export async function listCustomerFields(env: AppEnv, workspaceId: string): Promise<CustomerField[]> {
  const rows = (await env.DB.prepare("SELECT key, label, type, options, required, position FROM customer_fields WHERE workspace_id = ?").bind(workspaceId).all<FieldRow>()).results;
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const out: CustomerField[] = BUILTIN_FIELDS.map((b) => {
    const r = byKey.get(b.key);
    return r ? { ...b, label: r.label, required: !!r.required, position: r.position } : { ...b };
  });
  for (const r of rows) {
    if (isBuiltin(r.key)) continue;
    out.push({ key: r.key, label: r.label, type: r.type, options: JSON.parse(r.options || "[]"), required: !!r.required, builtin: false, position: r.position });
  }
  return out.sort((a, b) => a.position - b.position);
}

async function upsert(env: AppEnv, workspaceId: string, f: CustomerField) {
  await env.DB.prepare(
    `INSERT INTO customer_fields (workspace_id, key, label, type, options, required, position, created_at) VALUES (?,?,?,?,?,?,?,?)
     ON CONFLICT (workspace_id, key) DO UPDATE SET label = excluded.label, type = excluded.type, options = excluded.options, required = excluded.required, position = excluded.position`,
  )
    .bind(workspaceId, f.key, f.label, f.type, JSON.stringify(f.options), f.required ? 1 : 0, f.position, nowIso())
    .run();
}

function requireAdmin(me: MemberRow) {
  if (me.kind !== "human" || me.role !== "admin") throw forbidden("Only admins can change customer fields");
}
function cleanLabel(raw: unknown) {
  const label = typeof raw === "string" ? raw.trim().replace(/\s+/g, " ") : "";
  if (!label || label.length > 40) throw badRequest("Field name must be 1–40 characters");
  return label;
}
function cleanOptions(raw: unknown) {
  if (!Array.isArray(raw)) throw badRequest("A dropdown field needs a list of options");
  const opts = [...new Set(raw.map((o) => String(o).trim()).filter(Boolean))].slice(0, 50);
  if (!opts.length) throw badRequest("Give the dropdown at least one option");
  if (opts.some((o) => o.length > 60)) throw badRequest("Options can be 60 characters at most");
  return opts;
}

export async function createCustomerField(env: AppEnv, ws: WorkspaceRow, me: MemberRow, b: { label?: unknown; type?: unknown; options?: unknown; required?: unknown }) {
  requireAdmin(me);
  const label = cleanLabel(b.label);
  const type = (b.type ?? "text") as FieldType;
  if (!FIELD_TYPES.includes(type)) throw badRequest(`Type must be one of ${FIELD_TYPES.join(", ")}`);
  const list = await listCustomerFields(env, ws.id);
  if (list.filter((f) => !f.builtin).length >= MAX_CUSTOM) throw badRequest(`Up to ${MAX_CUSTOM} custom fields`);
  if (list.some((f) => f.label.toLowerCase() === label.toLowerCase()) || label.toLowerCase() === "name") throw badRequest(`There's already a field called ${label}`);
  let key = `cf_${slug(label)}`;
  for (let i = 2; list.some((f) => f.key === key); i++) key = `cf_${slug(label).slice(0, 24)}_${i}`;
  const f: CustomerField = { key, label, type, options: type === "select" ? cleanOptions(b.options) : [], required: !!b.required, builtin: false, position: (list.at(-1)?.position ?? 0) + 1000 };
  await upsert(env, ws.id, f);
  await notify(env, ws.id, { type: "customers" });
  return f;
}

export async function updateCustomerField(env: AppEnv, ws: WorkspaceRow, me: MemberRow, key: string, b: { label?: unknown; options?: unknown; required?: unknown }) {
  requireAdmin(me);
  const list = await listCustomerFields(env, ws.id);
  const cur = list.find((f) => f.key === key);
  if (!cur) throw notFound("Field");
  const next = { ...cur };
  if (b.label !== undefined) {
    next.label = cleanLabel(b.label);
    if (list.some((f) => f.key !== key && f.label.toLowerCase() === next.label.toLowerCase())) throw badRequest(`There's already a field called ${next.label}`);
  }
  if (b.required !== undefined) next.required = !!b.required;
  if (b.options !== undefined && cur.type === "select") next.options = cleanOptions(b.options);
  await upsert(env, ws.id, next);
  await notify(env, ws.id, { type: "customers" });
  return next;
}

export async function reorderCustomerFields(env: AppEnv, ws: WorkspaceRow, me: MemberRow, keys: unknown) {
  requireAdmin(me);
  const list = await listCustomerFields(env, ws.id);
  if (!Array.isArray(keys) || keys.length !== list.length || new Set(keys).size !== list.length || !list.every((f) => keys.includes(f.key))) {
    throw badRequest("Send every field key exactly once");
  }
  for (const [i, k] of keys.entries()) await upsert(env, ws.id, { ...list.find((f) => f.key === k)!, position: (i + 1) * 1000 });
  await notify(env, ws.id, { type: "customers" });
  return listCustomerFields(env, ws.id);
}

/** Custom fields are removed (their saved values stay hidden in the JSON); built-ins go back to their defaults. */
export async function deleteCustomerField(env: AppEnv, ws: WorkspaceRow, me: MemberRow, key: string) {
  requireAdmin(me);
  const r = await env.DB.prepare("DELETE FROM customer_fields WHERE workspace_id = ? AND key = ?").bind(ws.id, key).run();
  if (!r.meta.changes && !isBuiltin(key)) throw notFound("Field");
  await notify(env, ws.id, { type: "customers" });
  return { ok: true, reset: isBuiltin(key) };
}

/** Validate custom values by type; unknown keys are dropped. "" or null clears a value. */
export function cleanCustomValues(fields: CustomerField[], raw: unknown): Record<string, string | number | null> {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== "object" || Array.isArray(raw)) throw badRequest("custom must be an object of field values");
  const out: Record<string, string | number | null> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const f = fields.find((x) => x.key === k && !x.builtin);
    if (!f) continue;
    const s = v === null || v === undefined ? "" : String(v).trim();
    if (!s) {
      out[k] = null;
      continue;
    }
    if (s.length > (f.type === "longtext" ? 5000 : 500)) throw badRequest(`${f.label} is too long`);
    switch (f.type) {
      case "number": {
        const n = Number(s);
        if (!Number.isFinite(n)) throw badRequest(`${f.label} must be a number`);
        out[k] = n;
        break;
      }
      case "email":
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s)) throw badRequest(`${f.label} looks wrong`);
        out[k] = s.toLowerCase();
        break;
      case "phone":
        if (!/^[+()\d\s.-]{5,30}$/.test(s)) throw badRequest(`${f.label} doesn't look like a phone number`);
        out[k] = s;
        break;
      case "url":
        if (!/^(https?:\/\/)?[^\s.]+\.[^\s]+$/i.test(s)) throw badRequest(`${f.label} doesn't look like a link`);
        out[k] = s;
        break;
      case "date":
        if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw badRequest(`${f.label} must be a date (YYYY-MM-DD)`);
        out[k] = s;
        break;
      case "select":
        if (!f.options.includes(s)) throw badRequest(`${f.label} must be one of: ${f.options.join(", ")}`);
        out[k] = s;
        break;
      default:
        out[k] = s;
    }
  }
  return out;
}

/** Labels of required fields that have no value, given built-in columns and custom values. */
export function missingRequired(fields: CustomerField[], builtin: Record<string, unknown>, custom: Record<string, unknown>) {
  const empty = (v: unknown) => v === undefined || v === null || String(v).trim() === "";
  return fields.filter((f) => f.required && empty(f.builtin ? builtin[f.key] : custom[f.key])).map((f) => f.label);
}

export const isHuman = (actor: Actor) => actor.member.kind === "human";

// ---------- HTTP ----------

type Vars = { me: MemberRow; ws: WorkspaceRow; actor: Actor };
export const customerFieldRoutes = new Hono<{ Bindings: AppEnv; Variables: Vars }>();

customerFieldRoutes.get("/api/customer-fields", async (c) => c.json(await listCustomerFields(c.env, c.get("ws").id)));
customerFieldRoutes.post("/api/customer-fields", async (c) => c.json(await createCustomerField(c.env, c.get("ws"), c.get("me"), await c.req.json()), 201));
customerFieldRoutes.put("/api/customer-fields/order", async (c) => c.json(await reorderCustomerFields(c.env, c.get("ws"), c.get("me"), (await c.req.json<{ keys?: unknown }>()).keys)));
customerFieldRoutes.patch("/api/customer-fields/:key", async (c) => c.json(await updateCustomerField(c.env, c.get("ws"), c.get("me"), c.req.param("key"), await c.req.json())));
customerFieldRoutes.delete("/api/customer-fields/:key", async (c) => c.json(await deleteCustomerField(c.env, c.get("ws"), c.get("me"), c.req.param("key"))));
