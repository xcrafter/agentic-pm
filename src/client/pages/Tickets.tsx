import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowUpDown,
  Building,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  CircleDot,
  Columns3,
  Eye,
  EyeOff,
  Filter,
  Flame,
  Layers,
  LifeBuoy,
  MoreHorizontal,
  Paperclip,
  Plus,
  RotateCcw,
  Search,
  Signal,
  SlidersHorizontal,
  Table2,
  Tag as TagIcon,
  Trash2,
  UserCheck,
  UserRound,
  X,
  XCircle,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import {
  type LabelRef,
  type Member,
  type Ticket,
  type TicketDetail,
  type TicketEntry,
  type TicketFile,
  type TicketSeverity,
  type TicketStatus,
  type SeverityDef,
  DEFAULT_SEVERITIES,
  TICKET_STATUSES,
  TICKET_STATUS_LABEL,
  api,
} from "../api";
import {
  type Tone,
  Avatar,
  Button,
  Chip,
  EmptyState,
  IconButton,
  LabelChip,
  LabelPicker,
  Markdown,
  MemberChip,
  Menu,
  Modal,
  ModalFooter,
  MultiSelect,
  Popover,
  Tag,
  TopBar,
  assigneeOptions,
  canDelete,
  cx,
  inputClass,
  textareaClass,
  timeAgo,
  useLabels,
  useMe,
  useMembers,
  useSavedViews,
} from "../components";
import { type EditorHandle, RichEditor } from "../editor";
import type { SavedView } from "../taskViews";
import {
  type TicketGroup,
  type TicketSortKey,
  type TicketViewConfig,
  CLEAR_TICKET_FILTERS,
  DEFAULT_TICKET_CONFIG,
  TICKET_PRESETS,
  TICKET_SORT_LABEL,
  applyTicketFilters,
  isTicketClosed,
  normalizeTicketConfig,
  sameTicketConfig,
  sortTickets,
  ticketDefaultsFrom,
  ticketFilterCount,
} from "../ticketViews";
import { Segmented, ViewRow } from "./Board";
import { type CustomerValues, CustomerFieldInputs, CustomerPicker, customerPayload, customerValuesOf, missingFields, useCustomerFields, useCustomers } from "./Customers";

// ---------- small pieces ----------

/** The workspace's severity levels, most severe first (the defaults until loaded). */
export function useSeverities(): SeverityDef[] {
  const on = !!useMe().data?.workspace?.tickets_enabled;
  const q = useQuery({ queryKey: ["ticket-severities"], queryFn: () => api.get<SeverityDef[]>("/api/ticket-severities"), staleTime: 60_000, enabled: on });
  return q.data ?? DEFAULT_SEVERITIES;
}
export const findSeverity = (list: SeverityDef[], key: string): SeverityDef => list.find((s) => s.key === key) ?? { key, name: key, color: "#8a8d93", position: 0 };
const severityTint = (color: string) => ({ background: `color-mix(in srgb, ${color} 14%, transparent)`, color: `color-mix(in srgb, ${color} 85%, var(--c-ink, #111))` });
const STATUS_TONE: Record<TicketStatus, Tone> = { open: "blue", closed: "green", cancelled: "gray" };

export function SeverityTag({ severity }: { severity: TicketSeverity }) {
  const def = findSeverity(useSeverities(), severity);
  return (
    <span className="inline-flex h-[22px] max-w-full items-center gap-1 rounded-[6px] px-1.5 text-[12px] font-medium whitespace-nowrap" style={severityTint(def.color)}>
      <Signal size={11} /> <span className="truncate">{def.name}</span>
    </span>
  );
}
export function TicketStatusTag({ status }: { status: TicketStatus }) {
  const icon = status === "open" ? <CircleDot size={11} /> : status === "closed" ? <CheckCircle2 size={11} /> : <XCircle size={11} />;
  return (
    <Tag tone={STATUS_TONE[status]}>
      {icon} {TICKET_STATUS_LABEL[status]}
    </Tag>
  );
}
const fmtDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
const fmtDateTime = (iso: string) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });

const severityOptions = (list: SeverityDef[]) => list.map((s) => ({ value: s.key, label: s.name, icon: <Signal size={13} style={{ color: s.color }} /> }));
const statusOptions = TICKET_STATUSES.map((s) => ({ value: s, label: TICKET_STATUS_LABEL[s] }));
function peopleOptions(members: Member[], none: string) {
  return assigneeOptions(members).map((o) => (o.value === "none" ? { ...o, label: none } : o));
}

export const useTickets = (enabled = true) => useQuery({ queryKey: ["tickets"], queryFn: () => api.get<Ticket[]>("/api/tickets"), enabled });

function loadLocal(): TicketViewConfig | null {
  try {
    const raw = localStorage.getItem("apm:tcfg");
    return raw ? normalizeTicketConfig(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}
function saveLocal(c: TicketViewConfig) {
  try {
    localStorage.setItem("apm:tcfg", JSON.stringify(c));
  } catch {
    /* per-viewer convenience only */
  }
}

// ---------- page ----------

export function TicketsPage() {
  const [search, setSearch] = useSearchParams();
  const viewId = search.get("view");
  const selected = search.get("ticket");
  const me = useMe().data!;
  const enabled = !!me.workspace?.tickets_enabled;
  const meId = me.member?.id;
  const members = useMembers().data ?? [];
  const byId = new Map(members.map((m) => [m.id, m]));
  const allViews = useSavedViews();
  const views = (allViews.data ?? []).filter((v) => v.scope === "tickets");
  const qc = useQueryClient();
  const [creating, setCreating] = useState<null | { customerId?: string }>(null);
  const [confirming, setConfirming] = useState<{ ticket: Ticket; to: "closed" | "cancelled" } | null>(null);

  // /tickets?new=1&customer=<id> opens the form (from a customer's page).
  useEffect(() => {
    if (search.get("new")) {
      setCreating({ customerId: search.get("customer") ?? undefined });
      const next = new URLSearchParams(search);
      next.delete("new");
      next.delete("customer");
      setSearch(next, { replace: true });
    }
  }, [search, setSearch]);

  const preset = viewId ? TICKET_PRESETS.find((p) => p.id === viewId) : undefined;
  const saved = viewId && !preset ? views.find((v) => v.id === viewId) : undefined;
  const base: TicketViewConfig = preset ? preset.config : saved ? normalizeTicketConfig(saved.config) : (loadLocal() ?? DEFAULT_TICKET_CONFIG);
  const draftKey = viewId ?? "local";
  const [drafts, setDrafts] = useState<Record<string, TicketViewConfig>>({});
  const cfg = drafts[draftKey] ?? base;
  const setCfg = (patch: Partial<TicketViewConfig>) => {
    const next = { ...cfg, ...patch };
    setDrafts((d) => ({ ...d, [draftKey]: next }));
    if (!viewId) saveLocal(next);
  };
  const dirty = !!viewId && !sameTicketConfig(cfg, base);
  const resetDraft = () =>
    setDrafts((d) => {
      const { [draftKey]: _, ...rest } = d;
      return rest;
    });

  const tickets = useTickets(enabled);
  const all = tickets.data ?? [];
  const memberName = (id: string) => byId.get(id)?.name ?? "";
  const severities = useSeverities();
  const list = sortTickets(applyTicketFilters(all, cfg, meId, memberName), cfg.sort, severities);
  const closedHidden = cfg.hideClosed ? applyTicketFilters(all, { ...cfg, hideClosed: false }, meId, memberName).filter(isTicketClosed).length : 0;
  const filters = ticketFilterCount(cfg);

  const setParam = (k: string, v: string | null) => {
    const next = new URLSearchParams(search);
    if (v) next.set(k, v);
    else next.delete(k);
    setSearch(next, { replace: true });
  };

  const saveView = useMutation({
    mutationFn: (v: { id?: string; name?: string }) =>
      v.id
        ? api.patch<SavedView>(`/api/views/${v.id}`, { config: cfg, ...(v.name ? { name: v.name } : {}) })
        : api.post<SavedView>("/api/views", { name: v.name, config: cfg, scope: "tickets" }),
    onSuccess: (v) => {
      qc.invalidateQueries({ queryKey: ["views"] });
      resetDraft();
      if (v.id !== viewId) setSearch({ view: v.id });
    },
  });

  const patch = useMutation({
    mutationFn: ({ key, body }: { key: string; body: Record<string, unknown> }) => api.patch<TicketDetail>(`/api/tickets/${key}`, body),
    onMutate: async ({ key, body }) => {
      await qc.cancelQueries({ queryKey: ["tickets"] });
      qc.setQueryData<Ticket[]>(["tickets"], (old) => old?.map((t) => (t.key === key ? ({ ...t, ...body } as Ticket) : t)));
    },
    onSettled: () => (qc.invalidateQueries({ queryKey: ["tickets"] }), qc.invalidateQueries({ queryKey: ["ticket"] })),
  });

  // Moving a card: to closed / cancelled asks first; anything else applies straight away.
  const moveTo = (t: Ticket, group: TicketGroup, value: string) => {
    if (group === "severity") {
      if (value !== t.severity) patch.mutate({ key: t.key, body: { severity: value } });
    } else if (value !== t.status) {
      if (value === "open") patch.mutate({ key: t.key, body: { status: "open" } });
      else setConfirming({ ticket: t, to: value as "closed" | "cancelled" });
    }
  };

  const viewName = preset?.name ?? saved?.name;
  const defaults = ticketDefaultsFrom(cfg, meId);

  if (!enabled) {
    return (
      <div className="flex h-full flex-col">
        <TopBar crumbs={[{ label: "Tickets", icon: <LifeBuoy size={15} className="text-ink-3" /> }]} />
        <EmptyState icon={<LifeBuoy size={18} />} title="Tickets are turned off">
          {me.member?.role === "admin" ? "Turn them on in Workspace settings → Tickets." : "Ask a workspace admin to turn them on in Workspace settings."}
        </EmptyState>
      </div>
    );
  }

  const columns: { value: string; label: ReactNode }[] =
    cfg.group === "severity"
      ? severities.map((s) => ({ value: s.key, label: <SeverityTag severity={s.key} /> }))
      : TICKET_STATUSES.filter((s) => (cfg.status.length ? cfg.status.includes(s) : !cfg.hideClosed || s === "open")).map((s) => ({ value: s, label: <TicketStatusTag status={s} /> }));
  // With closed tickets hidden, still offer Closed / Cancelled as drop targets on the status board.
  const dropOnly = cfg.group === "status" && cfg.hideClosed && !cfg.status.length ? (["closed", "cancelled"] as const) : [];

  return (
    <div className="flex h-full flex-col">
      <TopBar
        crumbs={[{ label: "Tickets", icon: <LifeBuoy size={15} className="text-ink-3" />, to: viewName ? "/tickets" : undefined }, ...(viewName ? [{ label: viewName }] : [])]}
        actions={
          <Button variant="primary" onClick={() => setCreating({ customerId: defaults.customerId })}>
            <Plus size={15} /> New ticket
          </Button>
        }
      />
      <TicketToolbar
        cfg={cfg}
        setCfg={setCfg}
        viewId={viewId}
        viewName={viewName}
        savedViews={views}
        onPickView={(id) => setSearch(id ? { view: id } : {})}
        dirty={dirty}
        onReset={resetDraft}
        onSave={(name) => saveView.mutate(saved && !name ? { id: saved.id } : { name })}
        saving={saveView.isPending}
        saveError={saveView.error ? (saveView.error as Error).message : null}
        count={list.length}
        closedHidden={closedHidden}
        canSaveInPlace={!!saved}
        members={members}
      />
      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          {tickets.isLoading ? (
            <div className="p-6 text-[13px] text-ink-3">Loading…</div>
          ) : !all.length ? (
            <EmptyState
              icon={<LifeBuoy size={18} />}
              title="No tickets yet"
              action={
                <Button variant="primary" onClick={() => setCreating({})}>
                  <Plus size={15} /> New ticket
                </Button>
              }
            >
              Log an issue a customer raised: how severe it is, who owns it, and whether it's escalated. Close or cancel it when it's handled.
            </EmptyState>
          ) : !list.length ? (
            <EmptyState icon={<Filter size={18} />} title="No tickets match" action={<Button onClick={() => setCfg({ ...CLEAR_TICKET_FILTERS, hideClosed: false })}>Clear filters</Button>}>
              {filters ? `${filters} filter${filters > 1 ? "s" : ""} applied` : ""}
              {cfg.hideClosed && closedHidden ? `${filters ? "; " : ""}${closedHidden} closed hidden` : ""}.
            </EmptyState>
          ) : cfg.layout === "table" ? (
            <TicketTable tickets={list} byId={byId} sort={cfg.sort} onSort={(sort) => setCfg({ sort })} selected={selected} onOpen={(k) => setParam("ticket", k)} />
          ) : (
            <div className="flex min-h-0 flex-1 gap-3 overflow-x-auto bg-subtle p-3 md:p-4">
              {columns.map((col) => (
                <BoardColumn
                  key={col.value}
                  label={col.label}
                  tickets={list.filter((t) => (cfg.group === "severity" ? t.severity : t.status) === col.value)}
                  byId={byId}
                  onDrop={(key) => {
                    const t = all.find((x) => x.key === key);
                    if (t) moveTo(t, cfg.group, col.value);
                  }}
                  onOpen={(k) => setParam("ticket", k)}
                />
              ))}
              {dropOnly.map((s) => (
                <DropTarget key={s} status={s} onDrop={(key) => {
                  const t = all.find((x) => x.key === key);
                  if (t) moveTo(t, "status", s);
                }} />
              ))}
            </div>
          )}
        </div>
        {selected && (
          <TicketPanel
            key={selected}
            ticketKey={selected}
            members={members}
            onClose={() => setParam("ticket", null)}
            onConfirm={(ticket, to) => setConfirming({ ticket, to })}
          />
        )}
      </div>
      <NewTicketModal
        open={!!creating}
        onClose={() => setCreating(null)}
        defaults={{ ...defaults, customerId: creating?.customerId ?? defaults.customerId }}
        onCreated={(t) => setParam("ticket", t.key)}
      />
      <ConfirmCloseModal value={confirming} onClose={() => setConfirming(null)} members={members} />
    </div>
  );
}

// ---------- toolbar ----------

function TicketToolbar(p: {
  cfg: TicketViewConfig;
  setCfg: (patch: Partial<TicketViewConfig>) => void;
  viewId: string | null;
  viewName: string | undefined;
  savedViews: SavedView[];
  onPickView: (id: string | null) => void;
  dirty: boolean;
  onReset: () => void;
  onSave: (newName?: string) => void;
  saving: boolean;
  saveError: string | null;
  count: number;
  closedHidden: number;
  canSaveInPlace: boolean;
  members: Member[];
}) {
  const { cfg, setCfg, members } = p;
  const me = useMe().data;
  const severities = useSeverities();
  const labels = useLabels();
  const customers = useCustomers();
  const qc = useQueryClient();
  const [naming, setNaming] = useState<string | null>(null);
  const filters = ticketFilterCount(cfg);
  const removeView = useMutation({
    mutationFn: (id: string) => api.del(`/api/views/${id}`),
    onSuccess: (_d, id) => {
      qc.invalidateQueries({ queryKey: ["views"] });
      if (id === p.viewId) p.onPickView(null);
    },
  });
  const toggleFavorite = useMutation({
    mutationFn: (v: SavedView) => (v.favorite ? api.del(`/api/views/${v.id}/favorite`) : api.put(`/api/views/${v.id}/favorite`)),
    onMutate: (v) => qc.setQueryData<SavedView[]>(["views"], (old) => old?.map((x) => (x.id === v.id ? { ...x, favorite: !v.favorite } : x))),
    onSettled: () => qc.invalidateQueries({ queryKey: ["views"] }),
  });
  const nameOf = (ids: string[], lookup: (id: string) => string | undefined) => (ids.length === 1 ? lookup(ids[0]) : `${ids.length} selected`);
  const memberName = (id: string, none: string) => (id === "me" ? "Me" : id === "none" ? none : members.find((m) => m.id === id)?.name);
  const people = (none: string) => [
    { value: "me", label: "Me", icon: <Avatar member={me?.member} size={16} /> },
    { value: "none", label: none, icon: <Avatar member={null} size={16} /> },
    ...members.filter((m) => m.active).map((m) => ({ value: m.id, label: m.name, icon: <Avatar member={m} size={16} />, hint: m.kind === "agent" ? <span className="text-agent">Agent</span> : undefined })),
  ];
  const sep = <span className="mx-0.5 h-4 w-px bg-line-strong" />;
  const moreCount = (cfg.created !== "any" ? 1 : 0) + (cfg.escalated !== "any" ? 1 : 0) + (cfg.handlers.length ? 1 : 0);

  return (
    <div className="border-b border-line">
      <div className="scroll-row flex flex-wrap items-center gap-2 px-3 py-2 md:px-5">
        <Popover
          label="Views"
          width="w-72"
          trigger={
            <Chip active={!!p.viewId}>
              <Layers size={13} /> {p.viewName ?? "Views"}
              {p.dirty && <span className="h-1.5 w-1.5 rounded-full bg-current" title="Unsaved changes" />}
              <ChevronDown size={13} />
            </Chip>
          }
        >
          {(close) => (
            <>
              <div className="px-2 pt-1 pb-1 text-[11px] font-medium text-ink-3">Built in</div>
              {TICKET_PRESETS.map((v) => (
                <ViewRow key={v.id} name={v.name} active={p.viewId === v.id} onPick={() => (p.onPickView(v.id), close())} />
              ))}
              <div className="mt-1 flex items-baseline justify-between border-t border-line px-2 pt-2 pb-1 text-[11px] font-medium text-ink-3">
                Saved views <span className="font-normal">Star to show in your sidebar</span>
              </div>
              {p.savedViews.map((v) => (
                <ViewRow
                  key={v.id}
                  name={v.name}
                  active={p.viewId === v.id}
                  onPick={() => (p.onPickView(v.id), close())}
                  favorite={!!v.favorite}
                  onFavorite={() => toggleFavorite.mutate(v)}
                  onDelete={me?.member && (me.member.role === "admin" || v.created_by === me.member.id) ? () => removeView.mutate(v.id) : undefined}
                />
              ))}
              {!p.savedViews.length && <div className="px-2 pb-1 text-[12px] text-ink-3">Set filters, then save them as a view everyone can use.</div>}
              <div className="mt-1 border-t border-line pt-1">
                {naming === null ? (
                  <button type="button" onClick={() => setNaming("")} className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-[13px] hover:bg-hover">
                    <Plus size={13} className="text-ink-3" /> Save current as new view…
                  </button>
                ) : (
                  <form
                    className="flex gap-1 p-1"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (naming.trim()) {
                        p.onSave(naming.trim());
                        setNaming(null);
                        close();
                      }
                    }}
                  >
                    <input autoFocus value={naming} onChange={(e) => setNaming(e.target.value)} placeholder="View name" maxLength={60} className={cx(inputClass, "h-7")} />
                    <Button size="sm" variant="primary" disabled={!naming.trim()}>
                      Save
                    </Button>
                  </form>
                )}
                {p.viewId && (
                  <button type="button" onClick={() => (p.onPickView(null), close())} className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-[13px] text-ink-2 hover:bg-hover">
                    <X size={13} className="text-ink-3" /> Leave view
                  </button>
                )}
              </div>
            </>
          )}
        </Popover>

        <div className="flex rounded-lg border border-line-strong bg-subtle p-0.5">
          {(
            [
              ["table", "Table", <Table2 size={14} />],
              ["board", "Board", <Columns3 size={14} />],
            ] as ["table" | "board", string, ReactNode][]
          ).map(([v, label, icon]) => (
            <button
              key={v}
              onClick={() => setCfg({ layout: v })}
              aria-pressed={cfg.layout === v}
              className={cx("flex h-6 items-center gap-1.5 rounded-md px-2 text-[12px] font-medium", cfg.layout === v ? "bg-canvas text-ink shadow-btn" : "text-ink-3 hover:text-ink-2")}
            >
              {icon}
              {label}
            </button>
          ))}
        </div>
        {cfg.layout === "board" && (
          <Menu
            label="Board columns"
            width="w-44"
            trigger={
              <Chip>
                <Columns3 size={13} /> By {cfg.group}
              </Chip>
            }
            value={cfg.group}
            onChange={(group: TicketGroup) => setCfg({ group })}
            options={[
              { value: "status", label: "By status" },
              { value: "severity", label: "By severity" },
            ]}
          />
        )}
        {sep}

        <label className="flex h-7 w-44 items-center gap-1.5 rounded-lg border border-line-strong bg-canvas px-2 text-[12px] focus-within:border-accent/50">
          <Search size={13} className="shrink-0 text-ink-3" />
          <input value={cfg.q} onChange={(e) => setCfg({ q: e.target.value })} placeholder="Title, key or customer" aria-label="Filter tickets by text" className="w-full min-w-0 bg-transparent outline-none placeholder:text-ink-3" />
          {cfg.q && (
            <button type="button" onClick={() => setCfg({ q: "" })} aria-label="Clear text filter" className="text-ink-3 hover:text-ink">
              <X size={12} />
            </button>
          )}
        </label>

        <MultiSelect
          label="Filter by status"
          width="w-48"
          trigger={
            <Chip active={!!cfg.status.length}>
              <CircleDot size={13} /> {cfg.status.length ? `Status: ${nameOf(cfg.status, (s) => TICKET_STATUS_LABEL[s as TicketStatus])}` : "Status"} <ChevronDown size={13} />
            </Chip>
          }
          value={cfg.status}
          onChange={(status) => setCfg({ status })}
          options={statusOptions}
        />
        <MultiSelect
          label="Filter by severity"
          width="w-48"
          trigger={
            <Chip active={!!cfg.severities.length}>
              <Signal size={13} /> {cfg.severities.length ? `Severity: ${nameOf(cfg.severities, (s) => findSeverity(severities, s).name)}` : "Severity"} <ChevronDown size={13} />
            </Chip>
          }
          value={cfg.severities}
          onChange={(severities) => setCfg({ severities })}
          options={severityOptions(severities)}
        />
        <MultiSelect
          searchable
          label="Filter by customer"
          width="w-64"
          trigger={
            <Chip active={!!cfg.customers.length}>
              <Building size={13} />{" "}
              {cfg.customers.length ? `Customer: ${nameOf(cfg.customers, (id) => (id === "none" ? "No customer" : customers.data?.find((c) => c.id === id)?.name ?? "Deleted"))}` : "Customer"}{" "}
              <ChevronDown size={13} />
            </Chip>
          }
          value={cfg.customers}
          onChange={(customers) => setCfg({ customers })}
          options={[{ value: "none", label: "No customer" }, ...(customers.data ?? []).map((c) => ({ value: c.id, label: c.name }))]}
        />
        <MultiSelect
          searchable
          label="Filter by owner"
          width="w-72"
          trigger={
            <Chip active={!!cfg.owners.length}>
              <UserRound size={13} /> {cfg.owners.length ? `Owner: ${nameOf(cfg.owners, (id) => memberName(id, "No owner"))}` : "Owner"} <ChevronDown size={13} />
            </Chip>
          }
          value={cfg.owners}
          onChange={(owners) => setCfg({ owners })}
          options={people("No owner")}
        />
        {(labels.data?.length ?? 0) > 0 && (
          <MultiSelect
            searchable
            label="Filter by label"
            trigger={
              <Chip active={!!cfg.labels.length}>
                <TagIcon size={13} /> {cfg.labels.length ? `Label: ${nameOf(cfg.labels, (id) => labels.data?.find((l) => l.id === id)?.name ?? "Deleted label")}` : "Label"}{" "}
                <ChevronDown size={13} />
              </Chip>
            }
            value={cfg.labels}
            onChange={(labels) => setCfg({ labels })}
            options={(labels.data ?? []).map((l) => ({ value: l.id, label: l.name, icon: <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: l.color }} /> }))}
          />
        )}
        <Popover
          label="More filters"
          width="w-72"
          trigger={
            <Chip active={moreCount > 0}>
              <SlidersHorizontal size={13} /> More{moreCount ? ` · ${moreCount}` : ""}
              <ChevronDown size={13} />
            </Chip>
          }
        >
          <div className="space-y-3 p-2 text-[13px]">
            <div>
              <div className="mb-1 text-[12px] font-medium text-ink-3">Escalated label</div>
              <Segmented
                value={cfg.escalated}
                onChange={(escalated) => setCfg({ escalated })}
                options={[
                  ["any", "Any"],
                  ["yes", "Escalated"],
                  ["no", "Not escalated"],
                ]}
              />
            </div>
            <div>
              <div className="mb-1 text-[12px] font-medium text-ink-3">Created</div>
              <Segmented
                value={cfg.created}
                onChange={(created) => setCfg({ created })}
                options={[
                  ["any", "Any time"],
                  ["today", "Today"],
                  ["week", "7 days"],
                  ["month", "30 days"],
                ]}
              />
            </div>
            <div>
              <div className="mb-1 text-[12px] font-medium text-ink-3">Handled by</div>
              <MultiSelect
                searchable
                label="Filter by who handled it"
                width="w-72"
                trigger={
                  <Chip active={!!cfg.handlers.length}>
                    <UserCheck size={13} /> {cfg.handlers.length ? nameOf(cfg.handlers, (id) => memberName(id, "Nobody yet")) : "Anyone"} <ChevronDown size={13} />
                  </Chip>
                }
                value={cfg.handlers}
                onChange={(handlers) => setCfg({ handlers })}
                options={people("Nobody yet")}
              />
            </div>
          </div>
        </Popover>
        {filters > 0 && (
          <button type="button" onClick={() => setCfg(CLEAR_TICKET_FILTERS)} className="h-7 rounded-md px-1.5 text-[12px] font-medium text-ink-3 hover:bg-hover hover:text-ink">
            Clear filters
          </button>
        )}

        <div className="flex items-center gap-2 md:ml-auto">
          <button
            type="button"
            role="switch"
            aria-checked={!cfg.hideClosed}
            onClick={() => setCfg({ hideClosed: !cfg.hideClosed })}
            title={cfg.hideClosed ? "Closed and cancelled tickets are hidden" : "Showing closed and cancelled tickets"}
            className={cx(
              "flex h-7 items-center gap-1.5 rounded-lg border px-2 text-[12px] font-medium",
              cfg.hideClosed ? "border-line-strong bg-canvas text-ink-2 shadow-btn hover:bg-hover" : "border-accent/30 bg-accent-soft text-accent",
            )}
          >
            {cfg.hideClosed ? <EyeOff size={13} /> : <Eye size={13} />}
            {cfg.hideClosed ? `Closed hidden${p.closedHidden ? ` (${p.closedHidden})` : ""}` : "Showing closed"}
          </button>
          <Menu
            label="Sort tickets"
            align="right"
            width="w-48"
            trigger={
              <Chip>
                <ArrowUpDown size={13} /> {TICKET_SORT_LABEL[cfg.sort]}
              </Chip>
            }
            value={cfg.sort}
            onChange={(sort: TicketSortKey) => setCfg({ sort })}
            options={(Object.keys(TICKET_SORT_LABEL) as TicketSortKey[]).map((k) => ({ value: k, label: TICKET_SORT_LABEL[k] }))}
          />
          <span className="text-[12px] text-ink-3 tabular-nums">
            {p.count} {p.count === 1 ? "ticket" : "tickets"}
          </span>
        </div>
      </div>
      {p.dirty && (
        <div className="flex flex-wrap items-center gap-2 border-t border-line bg-panel px-3 py-1.5 text-[12px] md:px-5">
          <span className="text-ink-2">You've changed “{p.viewName}”.</span>
          {p.canSaveInPlace && (
            <Button size="sm" variant="primary" onClick={() => p.onSave()} disabled={p.saving}>
              Save view
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={p.onReset}>
            Reset
          </Button>
          {!p.canSaveInPlace && <span className="text-ink-3">Built-in views can't be changed. Use Views → Save current as new view.</span>}
          {p.saveError && <span className="text-danger">{p.saveError}</span>}
        </div>
      )}
    </div>
  );
}

// ---------- table & board ----------

const TCOLS: { key: string; label: string; icon: ReactNode; width: string; sort?: TicketSortKey }[] = [
  { key: "title", label: "Ticket", icon: <LifeBuoy size={13} />, width: "", sort: "title" },
  { key: "status", label: "Status", icon: <CircleDot size={13} />, width: "w-[110px]", sort: "status" },
  { key: "severity", label: "Severity", icon: <Signal size={13} />, width: "w-[110px]", sort: "severity" },
  { key: "customer", label: "Customer", icon: <Building size={13} />, width: "w-[150px]" },
  { key: "owner", label: "Owner", icon: <UserRound size={13} />, width: "w-[150px]" },
  { key: "handler", label: "Handled by", icon: <UserCheck size={13} />, width: "w-[150px]" },
  { key: "labels", label: "Labels", icon: <TagIcon size={13} />, width: "w-[180px]" },
  { key: "created", label: "Created", icon: <CalendarDays size={13} />, width: "w-[110px]", sort: "created" },
  { key: "closed", label: "Closed", icon: <CheckCircle2 size={13} />, width: "w-[110px]", sort: "closed" },
];

function Labels({ labels }: { labels: LabelRef[] }) {
  if (!labels.length) return <span className="text-[12px] text-ink-3">—</span>;
  return (
    <span className="flex min-w-0 flex-wrap gap-1">
      {labels.slice(0, 3).map((l) => (
        <LabelChip key={l.id} label={l} />
      ))}
      {labels.length > 3 && <span className="text-[12px] text-ink-3">+{labels.length - 3}</span>}
    </span>
  );
}

function TicketTable({
  tickets,
  byId,
  sort,
  onSort,
  selected,
  onOpen,
}: {
  tickets: Ticket[];
  byId: Map<string, Member>;
  sort: TicketSortKey;
  onSort: (s: TicketSortKey) => void;
  selected: string | null;
  onOpen: (key: string) => void;
}) {
  return (
    <div className="min-h-0 flex-1 overflow-auto">
      <table className="w-full min-w-[1400px] table-fixed border-collapse text-[13px]">
        <thead className="sticky top-0 z-10 bg-canvas">
          <tr className="border-b border-line text-left text-[12px] text-ink-3">
            {TCOLS.map((c) => (
              <th key={c.key} className={cx("h-9 px-3 font-medium first:pl-5", c.width)}>
                {c.sort ? (
                  <button onClick={() => onSort(c.sort!)} className={cx("inline-flex items-center gap-1.5 hover:text-ink", sort === c.sort && "text-ink")}>
                    {c.icon} {c.label}
                  </button>
                ) : (
                  <span className="inline-flex items-center gap-1.5">
                    {c.icon} {c.label}
                  </span>
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {tickets.map((t) => (
            <tr
              key={t.id}
              onClick={() => onOpen(t.key)}
              className={cx("h-11 cursor-pointer border-b border-line hover:bg-hover/60", selected === t.key && "bg-active", isTicketClosed(t) && "text-ink-2")}
            >
              <td className="truncate px-3 pl-5">
                <span className="mr-2 text-[12px] text-ink-3 tabular-nums">{t.key}</span>
                {t.escalated && <Flame size={13} className="mr-1 inline text-danger" aria-label="Escalated" />}
                <span className="font-medium">{t.title}</span>
              </td>
              <td className="px-3">
                <TicketStatusTag status={t.status} />
              </td>
              <td className="px-3">
                <SeverityTag severity={t.severity} />
              </td>
              <td className="truncate px-3">{t.customer ? t.customer.name : <span className="text-ink-3">—</span>}</td>
              <td className="px-3">{t.owner_id ? <MemberChip member={byId.get(t.owner_id)} /> : <span className="text-[12px] text-ink-3">No owner</span>}</td>
              <td className="px-3">{t.handled_by ? <MemberChip member={byId.get(t.handled_by)} /> : <span className="text-[12px] text-ink-3">—</span>}</td>
              <td className="px-3">
                <Labels labels={t.labels} />
              </td>
              <td className="px-3 text-[12px] text-ink-2" title={fmtDateTime(t.created_at)}>
                {fmtDate(t.created_at)}
              </td>
              <td className="px-3 text-[12px] text-ink-2" title={t.closed_at ? fmtDateTime(t.closed_at) : undefined}>
                {t.closed_at ? fmtDate(t.closed_at) : "—"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function useDrop(onDrop: (key: string) => void) {
  const [over, setOver] = useState(false);
  return {
    over,
    props: {
      onDragOver: (e: React.DragEvent) => (e.preventDefault(), setOver(true)),
      onDragLeave: () => setOver(false),
      onDrop: (e: React.DragEvent) => {
        e.preventDefault();
        setOver(false);
        const key = e.dataTransfer.getData("text/ticket");
        if (key) onDrop(key);
      },
    },
  };
}

function BoardColumn({ label, tickets, byId, onDrop, onOpen }: { label: ReactNode; tickets: Ticket[]; byId: Map<string, Member>; onDrop: (key: string) => void; onOpen: (key: string) => void }) {
  const drop = useDrop(onDrop);
  return (
    <div {...drop.props} className={cx("flex w-[290px] shrink-0 flex-col rounded-xl", drop.over && "bg-accent-soft/60 ring-2 ring-accent/30")}>
      <div className="flex h-9 items-center gap-2 px-1.5">
        {label}
        <span className="text-[12px] text-ink-3 tabular-nums">{tickets.length}</span>
      </div>
      <div className="flex min-h-16 flex-1 flex-col gap-2 overflow-y-auto pb-2">
        {tickets.map((t) => (
          <button
            key={t.id}
            draggable
            onDragStart={(e) => e.dataTransfer.setData("text/ticket", t.key)}
            onClick={() => onOpen(t.key)}
            className="rounded-lg border border-line bg-canvas p-2.5 text-left shadow-card hover:border-line-strong"
          >
            <div className="flex items-center gap-1.5 text-[12px] text-ink-3">
              <span className="tabular-nums">{t.key}</span>
              {t.escalated && <Flame size={12} className="text-danger" aria-label="Escalated" />}
              <span className="ml-auto">{timeAgo(t.created_at)}</span>
            </div>
            <div className="mt-1 text-[13px] font-medium">{t.title}</div>
            <div className="mt-2 flex flex-wrap items-center gap-1">
              <SeverityTag severity={t.severity} />
              {t.status !== "open" && <TicketStatusTag status={t.status} />}
              {t.customer && (
                <Tag>
                  <Building size={11} /> {t.customer.name}
                </Tag>
              )}
              {t.labels.map((l) => (
                <LabelChip key={l.id} label={l} />
              ))}
            </div>
            {t.owner_id && (
              <div className="mt-2">
                <MemberChip member={byId.get(t.owner_id)} size={16} />
              </div>
            )}
          </button>
        ))}
      </div>
    </div>
  );
}

function DropTarget({ status, onDrop }: { status: "closed" | "cancelled"; onDrop: (key: string) => void }) {
  const drop = useDrop(onDrop);
  return (
    <div
      {...drop.props}
      className={cx(
        "flex w-[160px] shrink-0 flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed text-[12px] text-ink-3",
        drop.over ? "border-accent/50 bg-accent-soft/60 text-accent" : "border-line-strong",
      )}
    >
      <TicketStatusTag status={status} />
      Drop here to {status === "closed" ? "close" : "cancel"}
    </div>
  );
}

// ---------- confirm close / cancel ----------

function ConfirmCloseModal({ value, onClose, members }: { value: { ticket: Ticket; to: "closed" | "cancelled" } | null; onClose: () => void; members: Member[] }) {
  const qc = useQueryClient();
  const me = useMe().data?.member;
  const [handler, setHandler] = useState("none");
  const [note, setNote] = useState("");
  useEffect(() => {
    if (!value) return;
    const t = value.ticket;
    setHandler(t.handled_by ?? (t.owner_id && members.find((m) => m.id === t.owner_id)?.kind === "human" ? t.owner_id : (me?.id ?? "none")));
    setNote("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value?.ticket.id, value?.to]);
  const save = useMutation({
    mutationFn: () =>
      api.patch(`/api/tickets/${value!.ticket.key}`, { status: value!.to, confirm: true, resolution: note, handled_by: handler === "none" ? null : handler }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["tickets"] });
      qc.invalidateQueries({ queryKey: ["ticket"] });
      onClose();
    },
  });
  const closing = value?.to === "closed";
  return (
    <Modal open={!!value} onClose={onClose} title={closing ? `Close ${value?.ticket.key}?` : `Cancel ${value?.ticket.key}?`}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <div className="space-y-3 px-4 py-4 text-[13px]">
          <p className="font-medium">{value?.ticket.title}</p>
          <p className="text-ink-2">
            {closing ? "Mark it resolved. It records when it was closed and who handled it." : "Cancel it if it doesn't need doing (a duplicate, or the customer withdrew it)."} You can reopen it later.
          </p>
          <div>
            <div className="mb-1.5 font-medium">Handled by</div>
            <Menu
              searchable
              label="Handled by"
              trigger={
                <Chip>
                  <MemberChip member={members.find((m) => m.id === handler)} size={15} />
                </Chip>
              }
              value={handler}
              onChange={setHandler}
              options={peopleOptions(members, "Nobody")}
            />
          </div>
          <label className="block">
            <span className="mb-1.5 block font-medium">{closing ? "Resolution" : "Reason"} <span className="font-normal text-ink-3">(optional)</span></span>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={5000} className={textareaClass} placeholder={closing ? "What fixed it?" : "Why it's cancelled"} />
          </label>
          {save.error && <p className="text-danger">{(save.error as Error).message}</p>}
        </div>
        <ModalFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            Keep open
          </Button>
          <Button type="submit" variant={closing ? "primary" : "danger"} disabled={save.isPending}>
            {save.isPending ? "Saving…" : closing ? "Close ticket" : "Cancel ticket"}
          </Button>
        </ModalFooter>
      </form>
    </Modal>
  );
}

// ---------- new ticket ----------

type Picked = { id?: string; name: string } | null;

export function NewTicketModal({
  open,
  onClose,
  defaults,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  defaults?: { severity?: TicketSeverity; ownerId?: string | null; customerId?: string; escalated?: boolean };
  onCreated?: (t: TicketDetail) => void;
}) {
  const qc = useQueryClient();
  const members = useMembers().data ?? [];
  const customers = useCustomers();
  const allLabels = useLabels().data ?? [];
  const editor = useRef<EditorHandle>(null);
  const [title, setTitle] = useState("");
  const severities = useSeverities();
  const defaultSeverity = (severities.find((s) => s.key === "medium") ?? severities[Math.floor((severities.length - 1) / 2)]).key;
  const [severity, setSeverity] = useState<TicketSeverity>(defaultSeverity);
  const [owner, setOwner] = useState("none");
  const [customer, setCustomer] = useState<Picked>(null);
  const fields = useCustomerFields().data ?? [];
  const [values, setValues] = useState<CustomerValues>({});
  const [allFields, setAllFields] = useState(false);
  // Files uploaded while writing: pasted into the description (inline) or attached.
  const [inlineIds, setInlineIds] = useState<string[]>([]);
  const [attached, setAttached] = useState<TicketFile[]>([]);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const [labelIds, setLabelIds] = useState<string[]>([]);
  const [escalated, setEscalated] = useState(false);
  const [pickerKey, setPickerKey] = useState(0);
  const picked: LabelRef[] = labelIds.map((id) => allLabels.find((l) => l.id === id)).filter((l): l is NonNullable<typeof l> => !!l);

  useEffect(() => {
    if (!open) return;
    setTitle("");
    setSeverity(defaults?.severity ?? defaultSeverity);
    setOwner(defaults?.ownerId ?? "none");
    const c = defaults?.customerId ? customers.data?.find((x) => x.id === defaults.customerId) : undefined;
    setCustomer(c ? { id: c.id, name: c.name } : null);
    setValues({});
    setAllFields(false);
    setInlineIds([]);
    setAttached([]);
    setUploadError(null);
    setLabelIds([]);
    setEscalated(!!defaults?.escalated);
    setPickerKey((k) => k + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Customer details: a new customer needs the mandatory fields (and may fill the rest);
  // an existing one is asked only for mandatory fields it's missing.
  const isNew = !!customer && !customer.id;
  const existing = customer?.id ? customers.data?.find((x) => x.id === customer.id) : undefined;
  const existingValues = customerValuesOf(existing, fields);
  const required = fields.filter((f) => f.required);
  const shownFields = isNew ? (allFields ? fields : required) : existing ? required.filter((f) => !existingValues[f.key]?.trim()) : [];
  const stillMissing = missingFields(values, shownFields.filter((f) => f.required));

  const uploadDrafts = async (files: File[]) => {
    const out = await api.upload<TicketFile[]>("/api/ticket-files", files);
    return out;
  };
  const attach = async (files: File[]) => {
    if (!files.length) return;
    setUploading(true);
    setUploadError(null);
    try {
      const out = await uploadDrafts(files);
      setAttached((a) => [...a, ...out]);
    } catch (e) {
      setUploadError((e as Error).message);
    } finally {
      setUploading(false);
    }
  };

  const create = useMutation({
    mutationFn: () =>
      api.post<TicketDetail>("/api/tickets", {
        title,
        description: editor.current?.getMarkdown() ?? "",
        severity,
        owner_id: owner === "none" ? null : owner,
        customer_id: customer?.id ?? null,
        customer_name: isNew ? customer!.name : null,
        customer_fields: shownFields.length ? customerPayload(values, shownFields) : undefined,
        labels: labelIds,
        escalated,
        file_ids: [...inlineIds, ...attached.map((f) => f.id)],
      }),
    onSuccess: (t) => {
      qc.invalidateQueries({ queryKey: ["tickets"] });
      qc.invalidateQueries({ queryKey: ["customers"] });
      onClose();
      onCreated?.(t);
    },
  });

  return (
    <Modal open={open} onClose={onClose} wide>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (title.trim() && !stillMissing.length) create.mutate();
        }}
        onDragOver={(e) => e.dataTransfer.types.includes("Files") && e.preventDefault()}
        onDrop={(e) => {
          // Files dropped outside the description are attached.
          if (!e.dataTransfer.files.length || e.defaultPrevented) return;
          e.preventDefault();
          void attach(Array.from(e.dataTransfer.files));
        }}
      >
        <div className="max-h-[75vh] overflow-y-auto px-4 pt-4">
          <div className="mb-3 text-[12px] font-medium text-ink-3">New ticket</div>
          <input
            autoFocus
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="What's the issue?"
            aria-label="Ticket title"
            maxLength={200}
            className="w-full bg-transparent text-[18px] font-semibold tracking-[-0.01em] outline-none placeholder:text-ink-3"
          />
          <div className="mt-2 max-h-[30vh] overflow-auto text-[14px]">
            <RichEditor
              key={pickerKey}
              ref={editor}
              placeholder="What the customer reported, steps, links… Paste or drop screenshots here."
              onSubmit={() => title.trim() && !stillMissing.length && create.mutate()}
              onUploadFiles={async (files) => {
                const out = await uploadDrafts(files);
                setInlineIds((ids) => [...ids, ...out.map((f) => f.id)]);
                return out;
              }}
            />
          </div>
          <FileStrip files={attached} onRemove={(f) => (setAttached((a) => a.filter((x) => x.id !== f.id)), void api.del(`/api/ticket-files/${f.id}`))} />
          {(uploading || uploadError) && <p className={cx("mt-1 text-[12px]", uploadError ? "text-danger" : "text-ink-3")}>{uploadError ?? "Uploading…"}</p>}
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <div>
              <div className="mb-1.5 text-[12px] font-medium text-ink-3">Customer</div>
              <CustomerPicker key={pickerKey} value={customer} onChange={(c) => (setCustomer(c), setValues({}))} />
            </div>
            <div>
              <div className="mb-1.5 text-[12px] font-medium text-ink-3">Owner</div>
              <Menu
                searchable
                label="Owner"
                trigger={
                  <Chip>
                    <MemberChip member={members.find((m) => m.id === owner)} size={15} />
                  </Chip>
                }
                value={owner}
                onChange={setOwner}
                options={peopleOptions(members, "No owner")}
              />
            </div>
          </div>
          {(shownFields.length > 0 || isNew) && (
            <div className="mt-3 rounded-lg border border-line bg-panel p-3">
              <div className="mb-2 flex items-center gap-2 text-[12px] text-ink-3">
                <Building size={12} />
                {isNew ? (
                  <span>
                    New customer <span className="font-medium text-ink-2">“{customer!.name}”</span>
                    {required.length ? ": fields marked * are required." : "."}
                  </span>
                ) : (
                  <span>
                    <span className="font-medium text-ink-2">{existing?.name}</span> is missing details your workspace requires.
                  </span>
                )}
                {isNew && fields.length > required.length && (
                  <button type="button" onClick={() => setAllFields((v) => !v)} className="ml-auto font-medium text-accent hover:underline">
                    {allFields ? "Only required fields" : "Add more details"}
                  </button>
                )}
              </div>
              {shownFields.length > 0 ? (
                <CustomerFieldInputs fields={shownFields} values={values} onChange={setValues} compact />
              ) : (
                <p className="text-[12px] text-ink-3">No other details needed.</p>
              )}
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2 px-4 py-3">
          <Menu
            label="Severity"
            trigger={
              <Chip>
                <Signal size={13} style={{ color: findSeverity(severities, severity).color }} /> {findSeverity(severities, severity).name}
              </Chip>
            }
            value={severity}
            onChange={setSeverity}
            options={severityOptions(severities)}
          />
          <LabelPicker
            value={picked}
            onChange={setLabelIds}
            trigger={
              <Chip>
                <TagIcon size={13} />
                {picked.length === 0 ? "Labels" : picked.length === 1 ? picked[0].name : `${picked.length} labels`}
              </Chip>
            }
          />
          <button type="button" aria-pressed={escalated} onClick={() => setEscalated((v) => !v)}>
            <Chip active={escalated}>
              <Flame size={13} /> {escalated ? "Escalated" : "Escalate"}
            </Chip>
          </button>
          <button type="button" onClick={() => fileInput.current?.click()}>
            <Chip>
              <Paperclip size={13} /> Attach files
            </Chip>
          </button>
          <input ref={fileInput} type="file" multiple hidden onChange={(e) => (void attach(Array.from(e.target.files ?? [])), (e.target.value = ""))} />
        </div>
        {create.error && <p className="px-4 pb-3 text-[13px] text-danger">{(create.error as Error).message}</p>}
        <ModalFooter hint={stillMissing.length ? `Customer details required: ${stillMissing.map((f) => f.label).join(", ")}` : escalated ? "Adds the “Escalated” label." : "⌘ Enter to create"}>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={!title.trim() || !!stillMissing.length || uploading || create.isPending}>
            {create.isPending ? "Creating…" : "Create ticket"}
          </Button>
        </ModalFooter>
      </form>
    </Modal>
  );
}

// ---------- files ----------

const fileSize = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

/** Thumbnails for images, chips for other files. */
function FileStrip({ files, onRemove, canRemove = () => true }: { files: TicketFile[]; onRemove?: (f: TicketFile) => void; canRemove?: (f: TicketFile) => boolean }) {
  if (!files.length) return null;
  return (
    <ul className="mt-2 flex flex-wrap gap-2">
      {files.map((f) => (
        <li key={f.id} className="group relative">
          <a href={f.url} target="_blank" rel="noreferrer" title={`${f.filename} · ${fileSize(f.size)}`} className="block">
            {f.content_type.startsWith("image/") ? (
              <img src={f.url} alt={f.filename} loading="lazy" className="h-20 w-28 rounded-lg border border-line object-cover" />
            ) : (
              <span className="flex h-20 w-28 flex-col justify-center gap-1 rounded-lg border border-line bg-panel px-2 text-[12px]">
                <Paperclip size={13} className="text-ink-3" />
                <span className="truncate font-medium">{f.filename}</span>
                <span className="text-ink-3">{fileSize(f.size)}</span>
              </span>
            )}
          </a>
          {onRemove && canRemove(f) && (
            <button
              type="button"
              aria-label={`Remove ${f.filename}`}
              onClick={() => onRemove(f)}
              className="absolute -top-1.5 -right-1.5 hidden h-5 w-5 items-center justify-center rounded-full border border-line bg-canvas text-ink-3 shadow-card group-hover:flex hover:text-danger"
            >
              <X size={11} />
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

// ---------- ticket panel ----------

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-start gap-3">
      <span className="w-28 shrink-0 pt-1 text-[13px] text-ink-3">{label}</span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

function TicketPanel({ ticketKey, members, onClose, onConfirm }: { ticketKey: string; members: Member[]; onClose: () => void; onConfirm: (t: Ticket, to: "closed" | "cancelled") => void }) {
  const qc = useQueryClient();
  const me = useMe().data?.member;
  const customers = useCustomers();
  const q = useQuery({ queryKey: ["ticket", ticketKey], queryFn: () => api.get<TicketDetail>(`/api/tickets/${ticketKey}`) });
  const severities = useSeverities();
  const t = q.data;
  const byId = new Map(members.map((m) => [m.id, m]));
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState("");
  const editor = useRef<EditorHandle>(null);
  const [comment, setComment] = useState("");
  const [customer, setCustomer] = useState<Picked>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const refresh = () => (qc.invalidateQueries({ queryKey: ["tickets"] }), qc.invalidateQueries({ queryKey: ["ticket", ticketKey] }));
  const patch = useMutation({
    mutationFn: (b: Record<string, unknown>) => api.patch<TicketDetail>(`/api/tickets/${ticketKey}`, b),
    onSuccess: (d) => (qc.setQueryData(["ticket", ticketKey], d), refresh()),
  });
  // Files pasted into the description or a comment are stored on the ticket (in R2) and shown inline.
  const uploadInline = (files: File[]) => api.upload<TicketFile[]>(`/api/tickets/${ticketKey}/files?inline=1`, files);
  const attachInput = useRef<HTMLInputElement>(null);
  const commentBox = useRef<HTMLTextAreaElement>(null);
  const [commentUploading, setCommentUploading] = useState(false);
  const attach = useMutation({
    mutationFn: (files: File[]) => api.upload<TicketFile[]>(`/api/tickets/${ticketKey}/files`, files),
    onSuccess: () => refresh(),
  });
  const removeFile = useMutation({ mutationFn: (f: TicketFile) => api.del(`/api/ticket-files/${f.id}`), onSuccess: () => refresh() });
  /** Paste or drop screenshots into the comment box: upload, then insert them as Markdown at the cursor. */
  const addToComment = async (files: File[]) => {
    if (!files.length) return;
    setCommentUploading(true);
    try {
      const out = await uploadInline(files);
      const md = out.map((f) => (f.content_type.startsWith("image/") ? `![${f.filename}](${f.url})` : `[${f.filename}](${f.url})`)).join("\n");
      const el = commentBox.current;
      setComment((c) => {
        const at = el ? el.selectionStart : c.length;
        const before = c.slice(0, at);
        return `${before}${before && !before.endsWith("\n") ? "\n" : ""}${md}\n${c.slice(at)}`;
      });
      refresh();
    } catch (e) {
      setCommentError((e as Error).message);
    } finally {
      setCommentUploading(false);
    }
  };
  const [commentError, setCommentError] = useState<string | null>(null);
  const post = useMutation({
    mutationFn: () => api.post<TicketDetail>(`/api/tickets/${ticketKey}/comments`, { body: comment }),
    onSuccess: (d) => (qc.setQueryData(["ticket", ticketKey], d), setComment(""), refresh()),
  });
  const del = useMutation({ mutationFn: () => api.del(`/api/tickets/${ticketKey}`), onSuccess: () => (refresh(), onClose()) });

  const shell = "fixed inset-0 z-40 flex flex-col bg-canvas md:static md:z-auto md:w-[460px] md:shrink-0 md:border-l md:border-line";
  if (!t)
    return (
      <aside className={shell}>
        <div className="flex h-12 items-center border-b border-line px-4">
          <IconButton label="Close" className="ml-auto" onClick={onClose}>
            <X size={16} />
          </IconButton>
        </div>
        <p className="p-4 text-[13px] text-ink-3">{q.error ? (q.error as Error).message : "Loading…"}</p>
      </aside>
    );

  const setStatus = (s: TicketStatus) => (s === "open" ? patch.mutate({ status: "open" }) : onConfirm(t, s));
  const actions = [
    ...(t.status === "open"
      ? [
          { value: "close", label: "Close ticket…", icon: <CheckCircle2 size={14} /> },
          { value: "cancel", label: "Cancel ticket…", icon: <XCircle size={14} /> },
        ]
      : [{ value: "reopen", label: "Reopen", icon: <RotateCcw size={14} /> }]),
    { value: "escalate", label: t.escalated ? "Remove Escalated label" : "Escalate (add label)", icon: <Flame size={14} /> },
    ...(canDelete(me, t.created_by) ? [{ value: "delete", label: "Delete…", icon: <Trash2 size={14} className="text-danger" /> }] : []),
  ];
  const custName = (id: unknown) => (typeof id === "string" ? (customers.data?.find((c) => c.id === id)?.name ?? "a deleted customer") : "none");

  return (
    <aside className={shell}>
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-4">
        <LifeBuoy size={15} className="text-ink-3" />
        <span className="text-[13px] font-medium tabular-nums">{t.key}</span>
        <TicketStatusTag status={t.status} />
        <span className="ml-auto flex items-center gap-0.5">
          {t.status === "open" && (
            <Button size="sm" className="mr-1" onClick={() => onConfirm(t, "closed")}>
              <CheckCircle2 size={13} /> Close
            </Button>
          )}
          <Menu
            label="Ticket actions"
            align="right"
            width="w-56"
            options={actions}
            onChange={(a) =>
              a === "close"
                ? onConfirm(t, "closed")
                : a === "cancel"
                  ? onConfirm(t, "cancelled")
                  : a === "reopen"
                    ? patch.mutate({ status: "open" })
                    : a === "escalate"
                      ? patch.mutate({ escalated: !t.escalated })
                      : setConfirmDelete(true)
            }
            trigger={
              <span className="flex h-7 w-7 items-center justify-center rounded-md text-ink-3 hover:bg-active hover:text-ink" aria-label="More actions">
                <MoreHorizontal size={15} />
              </span>
            }
          />
          <IconButton label="Close panel" onClick={onClose}>
            <X size={16} />
          </IconButton>
        </span>
      </div>
      <div className="min-h-0 flex-1 overflow-auto px-4 py-4">
        {editing ? (
          <>
            <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} className={cx(inputClass, "text-[15px] font-semibold")} aria-label="Title" />
            <div className="mt-2 rounded-lg border border-line px-3 py-2 text-[14px]">
              <RichEditor ref={editor} initial={t.description} autoFocus onUploadFiles={uploadInline} placeholder="Describe the issue… paste or drop screenshots here." />
            </div>
            <div className="mt-2 flex gap-2">
              <Button size="sm" variant="primary" onClick={() => patch.mutate({ title, description: editor.current?.getMarkdown() ?? t.description }, { onSuccess: () => setEditing(false) })}>
                Save
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
                Cancel
              </Button>
            </div>
          </>
        ) : (
          <button onClick={() => (setTitle(t.title), setEditing(true))} className="block w-full rounded-lg text-left hover:bg-hover/60" title="Click to edit">
            <h2 className="text-[17px] font-semibold tracking-[-0.01em]">{t.title}</h2>
            <div className="mt-2 text-[14px]">{t.description ? <Markdown text={t.description} /> : <span className="text-ink-3">Add details…</span>}</div>
          </button>
        )}

        <div className="mt-5 space-y-2.5 border-t border-line pt-4">
          <Row label="Status">
            <Menu
              label="Status"
              trigger={
                <span className="flex h-7 items-center rounded-md px-1 hover:bg-hover">
                  <TicketStatusTag status={t.status} />
                </span>
              }
              value={t.status}
              onChange={setStatus}
              options={statusOptions}
            />
          </Row>
          <Row label="Severity">
            <Menu
              label="Severity"
              trigger={
                <span className="flex h-7 items-center rounded-md px-1 hover:bg-hover">
                  <SeverityTag severity={t.severity} />
                </span>
              }
              value={t.severity}
              onChange={(severity) => patch.mutate({ severity })}
              options={severityOptions(severities)}
            />
          </Row>
          <Row label="Customer">
            <Popover
              label="Customer"
              width="w-80"
              trigger={
                <span className="flex h-7 items-center gap-1.5 rounded-md px-1 text-[13px] hover:bg-hover">
                  <Building size={13} className="text-ink-3" />
                  {t.customer ? t.customer.name : <span className="text-ink-3">Add customer</span>}
                </span>
              }
            >
              {(close) => (
                <div className="space-y-2 p-2">
                  <CustomerPicker value={customer} onChange={setCustomer} autoFocus />
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={!customer}
                      onClick={() => (patch.mutate(customer?.id ? { customer_id: customer.id } : { customer_name: customer?.name }), setCustomer(null), close())}
                    >
                      Save
                    </Button>
                    {t.customer && (
                      <Button size="sm" variant="ghost" onClick={() => (patch.mutate({ customer_id: null }), close())}>
                        Remove customer
                      </Button>
                    )}
                  </div>
                </div>
              )}
            </Popover>
          </Row>
          <Row label="Owner">
            <Menu
              searchable
              label="Owner"
              trigger={
                <span className="flex h-7 items-center rounded-md px-1 hover:bg-hover">
                  {t.owner_id ? <MemberChip member={byId.get(t.owner_id)} /> : <span className="text-[13px] text-ink-3">No owner</span>}
                </span>
              }
              value={t.owner_id ?? "none"}
              onChange={(id) => patch.mutate({ owner_id: id === "none" ? null : id })}
              options={peopleOptions(members, "No owner")}
            />
          </Row>
          <Row label="Handled by">
            <Menu
              searchable
              label="Handled by"
              trigger={
                <span className="flex h-7 items-center rounded-md px-1 hover:bg-hover">
                  {t.handled_by ? <MemberChip member={byId.get(t.handled_by)} /> : <span className="text-[13px] text-ink-3">Nobody yet</span>}
                </span>
              }
              value={t.handled_by ?? "none"}
              onChange={(id) => patch.mutate({ handled_by: id === "none" ? null : id })}
              options={peopleOptions(members, "Nobody")}
            />
          </Row>
          <Row label="Labels">
            <LabelPicker
              value={t.labels}
              onChange={(labels) => patch.mutate({ labels })}
              trigger={
                <span className="flex min-h-7 flex-wrap items-center gap-1 rounded-md px-1 py-0.5 hover:bg-hover">
                  {t.labels.length ? t.labels.map((l) => <LabelChip key={l.id} label={l} />) : <span className="text-[13px] text-ink-3">Add labels</span>}
                </span>
              }
            />
            <button onClick={() => patch.mutate({ escalated: !t.escalated })} className={cx("mt-1 inline-flex items-center gap-1 px-1 text-[12px] hover:text-ink", t.escalated ? "text-danger" : "text-ink-3")}>
              <Flame size={12} /> {t.escalated ? "Escalated · remove label" : "Escalate (adds the Escalated label)"}
            </button>
          </Row>
          <Row label="Created">
            <span className="block pt-1 text-[13px] text-ink-2" title={fmtDateTime(t.created_at)}>
              {fmtDate(t.created_at)} · {t.created_by ? (byId.get(t.created_by)?.name ?? "someone") : "someone"}
            </span>
          </Row>
          {t.closed_at && (
            <Row label={t.status === "cancelled" ? "Cancelled" : "Closed"}>
              <span className="block pt-1 text-[13px] text-ink-2" title={fmtDateTime(t.closed_at)}>
                {fmtDateTime(t.closed_at)}
                {t.closed_by ? ` · by ${byId.get(t.closed_by)?.name ?? "someone"}` : ""}
              </span>
              {t.resolution && <p className="mt-1 rounded-lg bg-panel px-2.5 py-1.5 text-[13px] text-ink-2">{t.resolution}</p>}
            </Row>
          )}
        </div>
        {patch.error && <p className="mt-3 text-[13px] text-danger">{(patch.error as Error).message}</p>}

        <div className="mt-6 mb-1 flex items-center gap-2">
          <h3 className="text-[13px] font-semibold">
            Files {t.files.length > 0 && <span className="font-normal text-ink-3">({t.files.length})</span>}
          </h3>
          <button type="button" onClick={() => attachInput.current?.click()} disabled={attach.isPending} className="ml-auto inline-flex items-center gap-1 text-[12px] font-medium text-accent hover:underline disabled:opacity-50">
            <Paperclip size={12} /> {attach.isPending ? "Uploading…" : "Attach"}
          </button>
          <input ref={attachInput} type="file" multiple hidden onChange={(e) => (attach.mutate(Array.from(e.target.files ?? [])), (e.target.value = ""))} />
        </div>
        <div
          onDragOver={(e) => e.dataTransfer.types.includes("Files") && e.preventDefault()}
          onDrop={(e) => {
            if (!e.dataTransfer.files.length) return;
            e.preventDefault();
            attach.mutate(Array.from(e.dataTransfer.files));
          }}
        >
          {t.files.length ? (
            <FileStrip files={t.files} onRemove={(f) => removeFile.mutate(f)} canRemove={(f) => !!me && (me.role === "admin" || f.uploaded_by === me.id)} />
          ) : (
            <p className="rounded-lg border border-dashed border-line-strong px-3 py-2.5 text-[12px] text-ink-3">Drop screenshots or files here, or paste them into the description or a comment.</p>
          )}
          {(attach.error || removeFile.error) && <p className="mt-1 text-[12px] text-danger">{((attach.error || removeFile.error) as Error).message}</p>}
        </div>

        <h3 className="mt-6 mb-2 text-[13px] font-semibold">Activity</h3>
        <ul className="space-y-2.5">
          {t.entries.map((e) => (
            <EntryItem key={e.id} e={e} byId={byId} custName={custName} />
          ))}
        </ul>
        <form
          className="mt-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (comment.trim()) post.mutate();
          }}
        >
          <textarea
            ref={commentBox}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && (e.metaKey || e.ctrlKey) && comment.trim() && post.mutate()}
            onPaste={(e) => {
              const files = Array.from(e.clipboardData.files);
              if (files.length) {
                e.preventDefault();
                void addToComment(files);
              }
            }}
            onDragOver={(e) => e.dataTransfer.types.includes("Files") && e.preventDefault()}
            onDrop={(e) => {
              if (!e.dataTransfer.files.length) return;
              e.preventDefault();
              e.stopPropagation();
              void addToComment(Array.from(e.dataTransfer.files));
            }}
            rows={3}
            placeholder="Add a comment… paste or drop screenshots to include them"
            aria-label="Comment"
            className={textareaClass}
          />
          {(commentUploading || commentError) && <p className={cx("mt-1 text-[12px]", commentError ? "text-danger" : "text-ink-3")}>{commentError ?? "Uploading…"}</p>}
          <div className="mt-1.5 flex items-center justify-end gap-2">
            {post.error && <span className="text-[12px] text-danger">{(post.error as Error).message}</span>}
            <Button size="sm" variant="primary" disabled={!comment.trim() || post.isPending}>
              Comment
            </Button>
          </div>
        </form>
      </div>
      <Modal open={confirmDelete} onClose={() => setConfirmDelete(false)} title={`Delete ${t.key}?`}>
        <div className="space-y-2 px-4 py-4 text-[13px] text-ink-2">
          <p className="font-medium text-ink">{t.title}</p>
          <p>Its comments and history are deleted too. This can't be undone; close or cancel it instead to keep the record.</p>
          {del.error && <p className="text-danger">{(del.error as Error).message}</p>}
        </div>
        <ModalFooter>
          <Button variant="ghost" onClick={() => setConfirmDelete(false)}>
            Keep it
          </Button>
          <Button variant="danger" onClick={() => del.mutate()} disabled={del.isPending}>
            {del.isPending ? "Deleting…" : "Delete"}
          </Button>
        </ModalFooter>
      </Modal>
    </aside>
  );
}

function eventText(d: Record<string, unknown>, name: (id: unknown) => string, custName: (id: unknown) => string, sevName: (key: string) => string): ReactNode {
  switch (d.type) {
    case "created":
      return d.customer_created ? "created this ticket and added a new customer" : "created this ticket";
    case "status":
      return d.to === "closed" ? "closed this ticket" : d.to === "cancelled" ? "cancelled this ticket" : "reopened this ticket";
    case "severity":
      return `changed severity from ${sevName(String(d.from))} to ${sevName(String(d.to))}`;
    case "files": {
      const names = (d.names as string[]) ?? [];
      return `attached ${names.length === 1 ? names[0] : `${names.length} files`}`;
    }
    case "owner":
      return d.to ? `set the owner to ${name(d.to)}` : "removed the owner";
    case "handler":
      return d.to ? `set handled by to ${name(d.to)}` : "cleared handled by";
    case "customer":
      return d.to ? `set the customer to ${custName(d.to)}` : "removed the customer";
    case "labels": {
      const added = (d.added as string[]) ?? [];
      const removed = (d.removed as string[]) ?? [];
      const esc = (l: string) => l.toLowerCase() === "escalated";
      const parts: string[] = [];
      if (added.some(esc)) parts.push("escalated this ticket");
      if (removed.some(esc)) parts.push("removed the escalation");
      const a = added.filter((l) => !esc(l));
      const r = removed.filter((l) => !esc(l));
      if (a.length) parts.push(`added ${a.join(", ")}`);
      if (r.length) parts.push(`removed ${r.join(", ")}`);
      return parts.join(" and ") || "changed labels";
    }
    default:
      return "updated this ticket";
  }
}

function EntryItem({ e, byId, custName }: { e: TicketEntry; byId: Map<string, Member>; custName: (id: unknown) => string }) {
  const author = e.author_id ? byId.get(e.author_id) : undefined;
  const severities = useSeverities();
  const name = (id: unknown) => (typeof id === "string" ? (byId.get(id)?.name ?? "someone") : "nobody");
  if (e.kind === "comment")
    return (
      <li className="rounded-lg border border-line bg-canvas px-3 py-2">
        <div className="mb-1 flex items-center gap-1.5 text-[12px] text-ink-3">
          <MemberChip member={author} size={16} />
          <span title={fmtDateTime(e.created_at)}>· {timeAgo(e.created_at)}</span>
        </div>
        <div className="text-[13px]">
          <Markdown text={e.body} />
        </div>
      </li>
    );
  const d = e.data ?? {};
  return (
    <li className="flex items-start gap-2 text-[12px] text-ink-3">
      <span className="mt-0.5">
        <Avatar member={author} size={16} />
      </span>
      <span className="min-w-0">
        <span className="font-medium text-ink-2">{author?.name ?? "System"}</span> {eventText(d, name, custName, (k) => findSeverity(severities, k).name)}{" "}
        <span title={fmtDateTime(e.created_at)}>· {timeAgo(e.created_at)}</span>
        {d.type === "status" && typeof d.resolution === "string" && d.resolution && <span className="mt-0.5 block text-ink-2">“{d.resolution}”</span>}
      </span>
    </li>
  );
}
