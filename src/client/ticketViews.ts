/**
 * Ticket list views: the same idea as task views (filters + sort + layout, built-in presets and saved
 * views shared with the workspace), with ticket fields: severity, escalation, customer, owner, handler.
 */
import { type SeverityDef, type Ticket, type TicketSeverity, type TicketStatus, DEFAULT_SEVERITIES, TICKET_STATUSES } from "./api";

export type TicketSortKey = "severity" | "created" | "updated" | "closed" | "status" | "title";
export type CreatedFilter = "any" | "today" | "week" | "month";
export type TicketGroup = "status" | "severity";

export interface TicketViewConfig {
  layout: "table" | "board";
  /** Board columns. */
  group: TicketGroup;
  /** Hide closed and cancelled tickets (an explicit status filter wins). */
  hideClosed: boolean;
  status: TicketStatus[];
  severities: TicketSeverity[];
  escalated: "any" | "yes" | "no";
  /** member ids, plus "me" and "none" */
  owners: string[];
  handlers: string[];
  /** customer ids, plus "none" */
  customers: string[];
  /** label ids; a ticket matches when it has any of them */
  labels: string[];
  created: CreatedFilter;
  q: string;
  sort: TicketSortKey;
}

export const DEFAULT_TICKET_CONFIG: TicketViewConfig = {
  layout: "table",
  group: "status",
  hideClosed: true,
  status: [],
  severities: [],
  escalated: "any",
  owners: [],
  handlers: [],
  customers: [],
  labels: [],
  created: "any",
  q: "",
  sort: "severity",
};

const SORTS: TicketSortKey[] = ["severity", "created", "updated", "closed", "status", "title"];

export function normalizeTicketConfig(raw: unknown): TicketViewConfig {
  const c = (raw && typeof raw === "object" ? raw : {}) as Partial<TicketViewConfig>;
  const arr = <T>(v: unknown, allowed?: readonly T[]) =>
    Array.isArray(v) ? (v.filter((x) => typeof x === "string" && (!allowed || allowed.includes(x as T))) as T[]) : [];
  return {
    layout: c.layout === "board" ? "board" : "table",
    group: c.group === "severity" ? "severity" : "status",
    hideClosed: typeof c.hideClosed === "boolean" ? c.hideClosed : true,
    status: arr<TicketStatus>(c.status, TICKET_STATUSES),
    severities: arr<TicketSeverity>(c.severities),
    escalated: c.escalated === "yes" || c.escalated === "no" ? c.escalated : "any",
    owners: arr<string>(c.owners),
    handlers: arr<string>(c.handlers),
    customers: arr<string>(c.customers),
    labels: arr<string>(c.labels),
    created: c.created === "today" || c.created === "week" || c.created === "month" ? c.created : "any",
    q: typeof c.q === "string" ? c.q : "",
    sort: SORTS.includes(c.sort as TicketSortKey) ? (c.sort as TicketSortKey) : "severity",
  };
}

export const sameTicketConfig = (a: TicketViewConfig, b: TicketViewConfig) => JSON.stringify(normalizeTicketConfig(a)) === JSON.stringify(normalizeTicketConfig(b));

export function ticketFilterCount(c: TicketViewConfig) {
  return (
    (c.status.length ? 1 : 0) +
    (c.severities.length ? 1 : 0) +
    (c.escalated !== "any" ? 1 : 0) +
    (c.owners.length ? 1 : 0) +
    (c.handlers.length ? 1 : 0) +
    (c.customers.length ? 1 : 0) +
    (c.labels.length ? 1 : 0) +
    (c.created !== "any" ? 1 : 0) +
    (c.q.trim() ? 1 : 0)
  );
}

export const CLEAR_TICKET_FILTERS: Partial<TicketViewConfig> = {
  status: [],
  severities: [],
  escalated: "any",
  owners: [],
  handlers: [],
  customers: [],
  labels: [],
  created: "any",
  q: "",
};

export const isTicketClosed = (t: Pick<Ticket, "status">) => t.status !== "open";

function createdSince(f: CreatedFilter) {
  const d = new Date();
  if (f === "today") d.setHours(0, 0, 0, 0);
  if (f === "week") d.setTime(d.getTime() - 7 * 86400_000);
  if (f === "month") d.setTime(d.getTime() - 30 * 86400_000);
  return d.toISOString();
}

const matchPeople = (wanted: string[], id: string | null, meId: string | undefined) =>
  wanted.some((w) => w === (id ?? "none") || (w === "me" && !!id && id === meId));

export function applyTicketFilters(tickets: Ticket[], c: TicketViewConfig, meId: string | undefined, memberName: (id: string) => string = () => "") {
  const q = c.q.trim().toLowerCase();
  const hideClosed = c.hideClosed && !c.status.length;
  const since = c.created !== "any" ? createdSince(c.created) : null;
  return tickets.filter((t) => {
    if (hideClosed && isTicketClosed(t)) return false;
    if (c.status.length && !c.status.includes(t.status)) return false;
    if (c.severities.length && !c.severities.includes(t.severity)) return false;
    if (c.escalated === "yes" && !t.escalated) return false;
    if (c.escalated === "no" && t.escalated) return false;
    if (c.owners.length && !matchPeople(c.owners, t.owner_id, meId)) return false;
    if (c.handlers.length && !matchPeople(c.handlers, t.handled_by, meId)) return false;
    if (c.customers.length && !c.customers.includes(t.customer?.id ?? "none")) return false;
    if (c.labels.length && !t.labels.some((l) => c.labels.includes(l.id))) return false;
    if (since && t.created_at < since) return false;
    if (
      q &&
      !t.title.toLowerCase().includes(q) &&
      !t.key.toLowerCase().includes(q) &&
      !(t.customer?.name.toLowerCase().includes(q) ?? false) &&
      !(t.owner_id && memberName(t.owner_id).toLowerCase().includes(q))
    )
      return false;
    return true;
  });
}

const STATUS_ORDER: Record<TicketStatus, number> = { open: 0, closed: 1, cancelled: 2 };

/** Sorts by `sort`; severity follows the workspace's level order (most severe first). */
export function sortTickets(tickets: Ticket[], sort: TicketSortKey, severities: SeverityDef[] = DEFAULT_SEVERITIES) {
  const order = new Map(severities.map((s, i) => [s.key, i]));
  const rank = (t: Ticket) => order.get(t.severity) ?? 99;
  const byCreated = (a: Ticket, b: Ticket) => b.created_at.localeCompare(a.created_at);
  // Escalated tickets lead within the same severity.
  const sev = (a: Ticket, b: Ticket) => rank(a) - rank(b) || Number(b.escalated) - Number(a.escalated);
  const cmp: Record<TicketSortKey, (a: Ticket, b: Ticket) => number> = {
    severity: (a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || sev(a, b) || byCreated(a, b),
    created: byCreated,
    updated: (a, b) => b.updated_at.localeCompare(a.updated_at),
    closed: (a, b) => (b.closed_at ?? "").localeCompare(a.closed_at ?? "") || byCreated(a, b),
    status: (a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || sev(a, b) || byCreated(a, b),
    title: (a, b) => a.title.localeCompare(b.title),
  };
  return [...tickets].sort(cmp[sort]);
}

export const TICKET_SORT_LABEL: Record<TicketSortKey, string> = {
  severity: "Severity",
  status: "Status",
  created: "Newest",
  updated: "Last updated",
  closed: "Recently closed",
  title: "Title",
};

/** Views that ship with the app. Their ids are "tpreset:<key>". */
export const TICKET_PRESETS: { id: string; name: string; config: TicketViewConfig }[] = [
  { id: "tpreset:open", name: "Open tickets", config: { ...DEFAULT_TICKET_CONFIG } },
  { id: "tpreset:escalated", name: "Escalated", config: { ...DEFAULT_TICKET_CONFIG, escalated: "yes" } },
  { id: "tpreset:mine", name: "My tickets", config: { ...DEFAULT_TICKET_CONFIG, owners: ["me"] } },
  { id: "tpreset:urgent", name: "Critical and high", config: { ...DEFAULT_TICKET_CONFIG, severities: ["critical", "high"] } },
  { id: "tpreset:closed", name: "Recently closed", config: { ...DEFAULT_TICKET_CONFIG, hideClosed: false, status: ["closed", "cancelled"], sort: "closed" } },
  { id: "tpreset:all", name: "All tickets", config: { ...DEFAULT_TICKET_CONFIG, hideClosed: false, sort: "created" } },
];

/** What a new ticket created from this view should start with, so it lands inside the view. */
export function ticketDefaultsFrom(c: TicketViewConfig, meId: string | undefined) {
  const d: { severity?: TicketSeverity; ownerId?: string | null; customerId?: string; escalated?: boolean } = {};
  if (c.severities.length === 1) d.severity = c.severities[0];
  if (c.owners.length === 1) d.ownerId = c.owners[0] === "none" ? null : c.owners[0] === "me" ? (meId ?? null) : c.owners[0];
  if (c.customers.length === 1 && c.customers[0] !== "none") d.customerId = c.customers[0];
  if (c.escalated === "yes") d.escalated = true;
  return d;
}
