import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Marked, type Tokens } from "marked";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Bot, Check, ChevronDown, Menu as MenuIcon, Plus, Search, Trash2, X } from "lucide-react";
import { createPortal } from "react-dom";
import type { SavedView } from "./taskViews";
import { Link, useOutletContext } from "react-router";
import {
  type Me,
  type Member,
  type MemberRef,
  type Priority,
  type Project,
  type SidebarInfo,
  type Status,
  type StatusDef,
  type Label,
  type LabelRef,
  DEFAULT_STATUSES,
  PRIORITY_LABEL,
  api,
} from "./api";

// ---------- Data hooks ----------

export const useMe = () => useQuery({ queryKey: ["me"], queryFn: () => api.get<Me>("/api/me") });
export const useSidebar = () => useQuery({ queryKey: ["sidebar"], queryFn: () => api.get<SidebarInfo>("/api/sidebar"), staleTime: 60_000 });
export const useMembers = () => useQuery({ queryKey: ["members"], queryFn: () => api.get<Member[]>("/api/members") });
export const useSavedViews = () => useQuery({ queryKey: ["views"], queryFn: () => api.get<SavedView[]>("/api/views") });
export const useProjects = () => useQuery({ queryKey: ["projects"], queryFn: () => api.get<Project[]>("/api/projects") });
export const useLabels = () => useQuery({ queryKey: ["labels"], queryFn: () => api.get<Label[]>("/api/labels"), staleTime: 60_000 });
const statusesQuery = { queryKey: ["statuses"], queryFn: () => api.get<StatusDef[]>("/api/statuses"), staleTime: 60_000 };
/** The workspace's task statuses in board order (the built-in ones until loaded). */
export function useStatuses(): StatusDef[] {
  return useQuery(statusesQuery).data ?? DEFAULT_STATUSES;
}
/** A status by key, falling back to its built-in category for unknown (e.g. just-deleted) keys. */
export function findStatus(statuses: StatusDef[], key: string | null | undefined): StatusDef {
  return statuses.find((s) => s.key === key) ?? DEFAULT_STATUSES.find((s) => s.key === key) ?? { ...DEFAULT_STATUSES[1], key: key ?? "todo", name: key ?? "Todo" };
}
/** Options for a status picker. */
export function statusOptions(statuses: StatusDef[]) {
  return statuses.map((s) => ({ value: s.key, label: s.name, icon: <StatusIcon status={s.key} /> }));
}

/** One websocket per tab; server events just invalidate the matching queries. */
export function useRealtime(enabled: boolean) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!enabled) return;
    let ws: WebSocket | null = null;
    let closed = false;
    let retry = 0;
    let ping: ReturnType<typeof setInterval>;
    const connect = () => {
      const proto = location.protocol === "https:" ? "wss" : "ws";
      ws = new WebSocket(`${proto}://${location.host}/ws`);
      ws.onopen = () => {
        retry = 0;
        ping = setInterval(() => ws?.readyState === 1 && ws.send("ping"), 25_000);
      };
      ws.onmessage = (ev) => {
        if (ev.data === "pong") return;
        try {
          const msg = JSON.parse(ev.data) as { type: string; task_id?: string };
          qc.invalidateQueries({ queryKey: ["tasks"] });
          qc.invalidateQueries({ queryKey: ["inbox"] });
          if (msg.task_id) qc.invalidateQueries({ queryKey: ["task"] });
          if (msg.type === "members") qc.invalidateQueries({ queryKey: ["members"] });
          if (msg.type === "projects") {
            qc.invalidateQueries({ queryKey: ["projects"] });
            qc.invalidateQueries({ queryKey: ["task"] });
          }
          if (msg.type === "workspace") qc.invalidateQueries({ queryKey: ["me"] });
          if (msg.type === "statuses") qc.invalidateQueries({ queryKey: ["statuses"] });
          if (msg.type === "labels") qc.invalidateQueries({ queryKey: ["labels"] });
          if (msg.type === "views") qc.invalidateQueries({ queryKey: ["views"] });
          if (msg.type === "tickets" || msg.type === "labels") {
            qc.invalidateQueries({ queryKey: ["tickets"] });
            qc.invalidateQueries({ queryKey: ["ticket"] });
            qc.invalidateQueries({ queryKey: ["ticket-severities"] });
          }
          if (msg.type === "customers") qc.invalidateQueries({ queryKey: ["customer-fields"] });
          if (msg.type === "sidebar") {
            qc.invalidateQueries({ queryKey: ["sidebar"] });
            qc.invalidateQueries({ queryKey: ["sidebar-profiles"] });
            qc.invalidateQueries({ queryKey: ["members"] });
          }
          if (msg.type === "tools") qc.invalidateQueries({ queryKey: ["tools"] });
          if (msg.type === "policies") {
            qc.invalidateQueries({ queryKey: ["policies"] });
            qc.invalidateQueries({ queryKey: ["policy"] });
          }
          if (msg.type === "ideas" || msg.type === "customers") {
            qc.invalidateQueries({ queryKey: ["ideas"] });
            qc.invalidateQueries({ queryKey: ["idea"] });
            qc.invalidateQueries({ queryKey: ["customers"] });
            qc.invalidateQueries({ queryKey: ["customer"] });
          }
          if (msg.type === "feed" || msg.type === "task") qc.invalidateQueries({ queryKey: ["feed"] });
          if (msg.type === "members") qc.invalidateQueries({ queryKey: ["member-record"] });
        } catch {
          /* ignore */
        }
      };
      ws.onclose = () => {
        clearInterval(ping);
        if (closed) return;
        retry = Math.min(retry + 1, 6);
        setTimeout(connect, 500 * 2 ** retry);
      };
    };
    connect();
    return () => {
      closed = true;
      clearInterval(ping);
      ws?.close();
    };
  }, [enabled, qc]);
}

// ---------- Small UI ----------

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(" ");
}

const AVATAR_TONES = [
  "bg-[#e8f0fe] text-[#1f5fd6]",
  "bg-[#e6f6ec] text-[#16794a]",
  "bg-[#fdf0e1] text-[#b25b0b]",
  "bg-[#fde8ee] text-[#c0315a]",
  "bg-[#e3f5f6] text-[#0f7b80]",
  "bg-[#f0f0f2] text-[#4b4d52]",
];

/** People are round; agents are violet rounded squares with a bot glyph, everywhere. */
export function Avatar({ member, size = 20 }: { member: MemberRef | Member | null | undefined; size?: number }) {
  if (!member)
    return (
      <span
        className="inline-flex shrink-0 rounded-full border border-dashed border-line-strong"
        style={{ width: size, height: size }}
        title="Unassigned"
      />
    );
  const isAgent = member.kind === "agent";
  const tone = AVATAR_TONES[member.name.split("").reduce((a, ch) => a + ch.charCodeAt(0), 0) % AVATAR_TONES.length];
  const radius = isAgent ? (size > 24 ? "rounded-lg" : "rounded-[5px]") : "rounded-full";
  return (
    <span className="relative inline-flex shrink-0" title={`${member.name}${isAgent ? " (agent)" : ""}`} style={{ width: size, height: size }}>
      {member.avatar_url ? (
        <img src={member.avatar_url} alt="" className={cx("h-full w-full object-cover", radius)} referrerPolicy="no-referrer" />
      ) : (
        <span
          className={cx("flex h-full w-full items-center justify-center font-semibold", radius, isAgent ? "bg-agent text-white" : tone)}
          style={{ fontSize: Math.max(9, size * 0.44) }}
        >
          {isAgent ? <Bot size={size * 0.62} strokeWidth={2} /> : member.name.slice(0, 1).toUpperCase()}
        </span>
      )}
    </span>
  );
}

/** Workspace logo, or its first letter when there's no logo. */
export function WorkspaceLogo({ name, logoUrl, size = 24 }: { name: string; logoUrl: string | null | undefined; size?: number }) {
  const [broken, setBroken] = useState(false);
  const radius = size > 28 ? "rounded-[10px]" : "rounded-md";
  if (logoUrl && !broken)
    return (
      <span className={cx("inline-flex shrink-0 items-center justify-center overflow-hidden border border-line bg-canvas", radius)} style={{ width: size, height: size }}>
        <img src={logoUrl} alt="" className="h-full w-full object-contain" onError={() => setBroken(true)} />
      </span>
    );
  return (
    <span
      className={cx("inline-flex shrink-0 items-center justify-center bg-ink font-semibold text-canvas", radius)}
      style={{ width: size, height: size, fontSize: size * 0.48 }}
    >
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}

export function AgentBadge() {
  return (
    <span className="inline-flex items-center gap-1 rounded-[5px] bg-agent-soft px-1.5 py-px text-[11px] font-medium text-agent">
      <Bot size={11} strokeWidth={2.2} /> Agent
    </span>
  );
}

/** A member reference rendered like an Attio record chip: avatar + name. */
export function MemberChip({ member, size = 18, muted }: { member: MemberRef | Member | null | undefined; size?: number; muted?: boolean }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <Avatar member={member} size={size} />
      <span className={cx("truncate", !member && "text-ink-3", muted && "text-ink-2")}>{member?.name ?? "Unassigned"}</span>
    </span>
  );
}

// ---------- Tags ----------

export type Tone = "gray" | "blue" | "green" | "amber" | "orange" | "red" | "violet" | "teal" | "pink";
const TONES: Record<Tone, string> = {
  gray: "bg-[#f0f0f2] text-[#4b4d52] dark:bg-white/8 dark:text-[#c4c6cc]",
  blue: "bg-[#e8f0fe] text-[#1f5fd6] dark:bg-[#4d86f0]/15 dark:text-[#8db1f5]",
  green: "bg-[#e6f6ec] text-[#16794a] dark:bg-[#3fb27f]/15 dark:text-[#7dd3a8]",
  amber: "bg-[#fdf5dc] text-[#946200] dark:bg-[#e5b53a]/15 dark:text-[#ecc76a]",
  orange: "bg-[#fdf0e1] text-[#b25b0b] dark:bg-[#f08c3a]/15 dark:text-[#f5ac6e]",
  red: "bg-[#fde9e8] text-[#c4312b] dark:bg-[#ef5350]/15 dark:text-[#f28b88]",
  violet: "bg-agent-soft text-agent",
  teal: "bg-[#e3f5f6] text-[#0f7b80] dark:bg-[#2fb5bb]/15 dark:text-[#72d1d5]",
  pink: "bg-[#fde8ee] text-[#c0315a] dark:bg-[#ec5c86]/15 dark:text-[#f190ac]",
};

export function Tag({ tone = "gray", children, className, title }: { tone?: Tone; children: ReactNode; className?: string; title?: string }) {
  return (
    <span title={title} className={cx("inline-flex h-[22px] max-w-full items-center gap-1 rounded-[6px] px-1.5 text-[12px] font-medium whitespace-nowrap", TONES[tone], className)}>
      {children}
    </span>
  );
}

/** Deterministic colour for a project tag. */
export function projectTone(id: string): Tone {
  const tones: Tone[] = ["blue", "green", "amber", "pink", "teal", "orange"];
  return tones[id.split("").reduce((a, ch) => a + ch.charCodeAt(0), 0) % tones.length];
}

/** A status's icon: the shape of the built-in status it behaves like, in its colour. Takes a status key. */
export function StatusIcon({ status, size = 14 }: { status: string; size?: number }) {
  const def = findStatus(useStatuses(), status);
  const c = def.color;
  const shape: Status = def.category;
  const r = 6;
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-label={def.name} className="shrink-0">
      {shape === "backlog" && <circle cx="8" cy="8" r={r} fill="none" stroke={c} strokeWidth="1.6" strokeDasharray="2.2 2" />}
      {shape === "todo" && <circle cx="8" cy="8" r={r} fill="none" stroke={c} strokeWidth="1.6" />}
      {shape === "in_progress" && (
        <>
          <circle cx="8" cy="8" r={r} fill="none" stroke={c} strokeWidth="1.6" />
          <path d={`M8 8 L8 ${8 - 3.6} A3.6 3.6 0 0 1 8 ${8 + 3.6} Z`} fill={c} />
        </>
      )}
      {shape === "waiting_on_human" && (
        <>
          <circle cx="8" cy="8" r={r} fill="none" stroke={c} strokeWidth="1.6" />
          <path d="M8 4.8v3.6M8 10.6v.2" stroke={c} strokeWidth="1.8" strokeLinecap="round" />
        </>
      )}
      {shape === "done" && (
        <>
          <circle cx="8" cy="8" r={r + 0.8} fill={c} />
          <path d="M5.2 8.2l1.9 1.9 3.7-3.9" fill="none" stroke="white" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </>
      )}
      {shape === "canceled" && (
        <>
          <circle cx="8" cy="8" r={r + 0.8} fill={c} />
          <path d="M5.8 5.8l4.4 4.4M10.2 5.8l-4.4 4.4" stroke="white" strokeWidth="1.6" strokeLinecap="round" />
        </>
      )}
    </svg>
  );
}

/** Tinted background + coloured text from one hex colour; readable in light and dark themes. */
const tint = (color: string) => ({ color: `color-mix(in srgb, ${color} 78%, var(--c-ink))`, background: `color-mix(in srgb, ${color} 13%, transparent)` });

export function StatusTag({ status }: { status: string }) {
  const def = findStatus(useStatuses(), status);
  return (
    <span className="inline-flex h-[22px] max-w-full items-center gap-1 rounded-[6px] px-1.5 text-[12px] font-medium whitespace-nowrap" style={tint(def.color)}>
      <StatusIcon status={status} size={12} />
      <span className="truncate">{def.name}</span>
    </span>
  );
}

export function LabelChip({ label, onRemove }: { label: LabelRef; onRemove?: () => void }) {
  return (
    <span className="inline-flex h-[22px] max-w-full items-center gap-1 rounded-full border border-line-strong bg-canvas pr-2 pl-1.5 text-[12px] font-medium whitespace-nowrap text-ink-2">
      <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: label.color }} />
      <span className="truncate">{label.name}</span>
      {onRemove && (
        <button
          type="button"
          onClick={(e) => (e.preventDefault(), e.stopPropagation(), onRemove())}
          aria-label={`Remove label ${label.name}`}
          className="-mr-1 text-ink-3 hover:text-ink"
        >
          <X size={11} />
        </button>
      )}
    </span>
  );
}

/** Labels on a task: shows them, toggles them, and creates a new one from the search text. */
export function LabelPicker({
  value,
  onChange,
  trigger,
  label = "Labels",
  align,
}: {
  value: LabelRef[];
  onChange: (ids: string[]) => void;
  trigger: ReactNode;
  label?: string;
  align?: "left" | "right";
}) {
  const labels = useLabels();
  const qc = useQueryClient();
  const [q, setQ] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ids = value.map((l) => l.id);
  const all = labels.data ?? [];
  const term = q.trim();
  const filtered = all.filter((l) => !term || l.name.toLowerCase().includes(term.toLowerCase()));
  const exact = all.some((l) => l.name.toLowerCase() === term.toLowerCase());
  const toggle = (id: string) => onChange(ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);
  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const l = await api.post<Label>("/api/labels", { name: term });
      await qc.invalidateQueries({ queryKey: ["labels"] });
      onChange([...ids, l.id]);
      setQ("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Popover trigger={trigger} label={label} width="w-64" align={align}>
      <div className="mb-1 flex items-center gap-1.5 border-b border-line px-2 pt-1 pb-1.5">
        <Search size={13} className="text-ink-3" />
        <input
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            if (filtered.length === 1 && term) (toggle(filtered[0].id), setQ(""));
            else if (term && !exact) void create();
          }}
          placeholder="Find or create a label…"
          maxLength={40}
          className="w-full bg-transparent text-[13px] outline-none"
        />
      </div>
      {filtered.map((l) => {
        const on = ids.includes(l.id);
        return (
          <button
            key={l.id}
            type="button"
            role="menuitemcheckbox"
            aria-checked={on}
            onClick={() => toggle(l.id)}
            className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[13px] hover:bg-hover focus-visible:bg-hover"
          >
            <span className={cx("flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border", on ? "border-accent bg-accent text-white" : "border-line-strong bg-canvas")}>
              {on && <Check size={11} strokeWidth={3} />}
            </span>
            <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: l.color }} />
            <span className="flex-1 truncate">{l.name}</span>
          </button>
        );
      })}
      {term && !exact && (
        <button
          type="button"
          disabled={busy}
          onClick={() => void create()}
          className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[13px] text-ink-2 hover:bg-hover focus-visible:bg-hover"
        >
          <Plus size={13} /> Create label “{term}”
        </button>
      )}
      {!term && !all.length && <div className="px-2 py-1.5 text-[13px] text-ink-3">No labels yet. Type a name to create one.</div>}
      {error && <div className="px-2 py-1.5 text-[12px] text-danger">{error}</div>}
    </Popover>
  );
}

export function PriorityIcon({ priority, size = 14 }: { priority: Priority; size?: number }) {
  if (priority === "urgent")
    return (
      <svg width={size} height={size} viewBox="0 0 16 16" aria-label="Urgent" className="shrink-0">
        <rect x="1.5" y="1.5" width="13" height="13" rx="3.5" fill="#e5543d" />
        <path d="M8 4.5v4.5M8 11.2v.3" stroke="white" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
    );
  const bars = { none: 0, low: 1, medium: 2, high: 3 }[priority];
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-label={PRIORITY_LABEL[priority]} className="shrink-0">
      {priority === "none" ? (
        <path d="M3 8h2M7 8h2M11 8h2" stroke="var(--c-ink-3)" strokeWidth="1.6" strokeLinecap="round" />
      ) : (
        [0, 1, 2].map((i) => (
          <rect key={i} x={2.5 + i * 4} y={10 - i * 3} width="3" height={4 + i * 3} rx="1" fill={i < bars ? "var(--c-ink-2)" : "var(--c-line-strong)"} />
        ))
      )}
    </svg>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-[4px] border border-line-strong bg-canvas px-1 font-sans text-[11px] text-ink-3">
      {children}
    </kbd>
  );
}

export function timeAgo(iso: string) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)}d ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

// ---------- Markdown ----------

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const md = new Marked({ gfm: true, breaks: true });
md.use({
  renderer: {
    html({ text }: Tokens.HTML | Tokens.Tag) {
      return escapeHtml(text);
    },
    link(token: Tokens.Link) {
      const { href } = token;
      const inner = this.parser.parseInline(token.tokens);
      if (href.startsWith("mention:")) return `<span class="mention">${inner}</span>`;
      if (!/^(https?:|mailto:|\/)/i.test(href)) return inner;
      return `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${inner}</a>`;
    },
    image({ href, text }: Tokens.Image) {
      if (!/^(https?:|\/)/i.test(href)) return "";
      return `<img src="${escapeHtml(href)}" alt="${escapeHtml(text)}" loading="lazy">`;
    },
  },
});

export function Markdown({ text, className }: { text: string; className?: string }) {
  const html = useMemo(() => {
    const withMentions = text.replace(/(^|[^\w@[])@([a-z0-9][a-z0-9_-]*)/gi, "$1[@$2](mention:$2)");
    return md.parse(withMentions, { async: false }) as string;
  }, [text]);
  return <div className={cx("md", className)} dangerouslySetInnerHTML={{ __html: html }} />;
}

// ---------- Popover menu ----------

export function Menu<T extends string>({
  trigger,
  options,
  value,
  onChange,
  searchable,
  align = "left",
  width = "w-60",
  className,
  label,
}: {
  trigger: ReactNode;
  options: { value: T; label: string; icon?: ReactNode; hint?: ReactNode }[];
  value?: T | null;
  onChange: (v: T) => void;
  searchable?: boolean;
  align?: "left" | "right";
  width?: string;
  /** Classes for the trigger button (e.g. to fill a table cell). */
  className?: string;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const [pos, setPos] = useState<{ top?: number; bottom?: number; left?: number; right?: number }>({});
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);

  // The popover is portalled with fixed positioning so scrolling containers (tables) can't clip it.
  const place = () => {
    const r = btn.current?.getBoundingClientRect();
    if (!r) return;
    const below = window.innerHeight - r.bottom;
    const vertical = below < 260 && r.top > below ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 };
    const horizontal = align === "right" ? { right: Math.max(8, window.innerWidth - r.right) } : { left: Math.min(r.left, window.innerWidth - 248) };
    setPos({ ...vertical, ...horizontal });
  };

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!pop.current?.contains(t) && !btn.current?.contains(t)) setOpen(false);
    };
    const onScroll = (e: Event) => !pop.current?.contains(e.target as Node) && setOpen(false);
    // Capture phase: modals stop mousedown propagation, which would otherwise keep this open.
    document.addEventListener("mousedown", close, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", place);
    return () => {
      document.removeEventListener("mousedown", close, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", place);
    };
  }, [open]);

  const filtered = options.filter((o) => !q || o.label.toLowerCase().includes(q.toLowerCase()));
  const choose = (v: T) => {
    if (v !== value) onChange(v);
    setOpen(false);
    btn.current?.focus();
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation(); // close just the menu, not the modal around it
      setOpen(false);
      btn.current?.focus();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => Math.min(i + 1, filtered.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter" && filtered[active]) {
      e.preventDefault();
      choose(filtered[active].value);
    }
  };

  return (
    <div className={cx("relative min-w-0", className && "h-full w-full")}>
      <button
        ref={btn}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={label}
        onClick={(e) => {
          e.stopPropagation();
          e.preventDefault();
          if (!open) {
            place();
            setQ("");
            setActive(Math.max(0, options.findIndex((o) => o.value === value)));
          }
          setOpen((o) => !o);
        }}
        className={cx("flex max-w-full min-w-0 items-center rounded-md text-left", className)}
      >
        {trigger}
      </button>
      {open &&
        createPortal(
          <div
            ref={pop}
            role="listbox"
            tabIndex={-1}
            onKeyDown={onKey}
            className={cx("fixed z-[100] max-h-80 overflow-auto rounded-[10px] bg-canvas p-1 text-ink shadow-pop outline-none", width)}
            style={pos}
            onClick={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
          >
            {searchable ? (
              <div className="mb-1 flex items-center gap-1.5 border-b border-line px-2 pb-1.5 pt-1">
                <Search size={13} className="text-ink-3" />
                <input
                  autoFocus
                  value={q}
                  onChange={(e) => (setQ(e.target.value), setActive(0))}
                  placeholder="Search…"
                  className="w-full bg-transparent text-[13px] outline-none"
                />
              </div>
            ) : (
              <FocusOnMount target={pop} />
            )}
            {filtered.map((o, i) => (
              <button
                key={o.value}
                type="button"
                role="option"
                aria-selected={value === o.value}
                onMouseEnter={() => setActive(i)}
                onClick={(e) => {
                  e.preventDefault();
                  choose(o.value);
                }}
                className={cx("flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[13px]", i === active && "bg-hover")}
              >
                {o.icon}
                <span className="flex-1 truncate">{o.label}</span>
                {o.hint && <span className="text-[12px] text-ink-3">{o.hint}</span>}
                {value === o.value && <Check size={14} className="text-accent" />}
              </button>
            ))}
            {!filtered.length && <div className="px-2 py-1.5 text-[13px] text-ink-3">No matches</div>}
          </div>,
          document.body,
        )}
    </div>
  );
}

function FocusOnMount({ target }: { target: React.RefObject<HTMLElement | null> }) {
  useEffect(() => target.current?.focus(), [target]);
  return null;
}

/** Popover anchored to a trigger, portalled with fixed positioning (never clipped). */
export function Popover({
  trigger,
  children,
  width = "w-64",
  align = "left",
  label,
  className,
}: {
  trigger: ReactNode;
  children: ReactNode | ((close: () => void) => ReactNode);
  width?: string;
  align?: "left" | "right";
  label?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<React.CSSProperties>({});
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const place = () => {
    const r = btn.current?.getBoundingClientRect();
    if (!r) return;
    const below = window.innerHeight - r.bottom;
    setPos({
      ...(below < 300 && r.top > below ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }),
      ...(align === "right" ? { right: Math.max(8, window.innerWidth - r.right) } : { left: Math.max(8, Math.min(r.left, window.innerWidth - 300)) }),
    });
  };
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!pop.current?.contains(t) && !btn.current?.contains(t)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && (setOpen(false), btn.current?.focus());
    const onScroll = (e: Event) => !pop.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close, true);
    document.addEventListener("keydown", esc);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", place);
    return () => {
      document.removeEventListener("mousedown", close, true);
      document.removeEventListener("keydown", esc);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", place);
    };
  }, [open]);
  const close = () => setOpen(false);
  return (
    <>
      <button
        ref={btn}
        type="button"
        aria-expanded={open}
        aria-label={label}
        className={cx("flex min-w-0 items-center rounded-md", className)}
        onClick={(e) => {
          e.stopPropagation();
          if (!open) place();
          setOpen((o) => !o);
        }}
      >
        {trigger}
      </button>
      {open &&
        createPortal(
          <div
            ref={pop}
            className={cx("fixed z-[100] max-h-[70vh] overflow-auto rounded-[10px] bg-canvas p-1 text-ink shadow-pop", width)}
            style={pos}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
          >
            {typeof children === "function" ? children(close) : children}
          </div>,
          document.body,
        )}
    </>
  );
}

/** Checkbox list for picking several values; stays open while you pick. */
export function MultiSelect<T extends string>({
  trigger,
  options,
  value,
  onChange,
  searchable,
  label,
  width,
}: {
  trigger: ReactNode;
  options: { value: T; label: string; icon?: ReactNode; hint?: ReactNode }[];
  value: T[];
  onChange: (v: T[]) => void;
  searchable?: boolean;
  label?: string;
  width?: string;
}) {
  const [q, setQ] = useState("");
  const filtered = options.filter((o) => !q || o.label.toLowerCase().includes(q.toLowerCase()));
  const toggle = (v: T) => onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v]);
  return (
    <Popover trigger={trigger} label={label} width={width}>
      {searchable && (
        <div className="mb-1 flex items-center gap-1.5 border-b border-line px-2 pb-1.5 pt-1">
          <Search size={13} className="text-ink-3" />
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search…" className="w-full bg-transparent text-[13px] outline-none" />
        </div>
      )}
      {filtered.map((o) => {
        const on = value.includes(o.value);
        return (
          <button
            key={o.value}
            type="button"
            role="menuitemcheckbox"
            aria-checked={on}
            onClick={() => toggle(o.value)}
            className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[13px] hover:bg-hover focus-visible:bg-hover"
          >
            <span
              className={cx(
                "flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border",
                on ? "border-accent bg-accent text-white" : "border-line-strong bg-canvas",
              )}
            >
              {on && <Check size={11} strokeWidth={3} />}
            </span>
            {o.icon}
            <span className="flex-1 truncate">{o.label}</span>
            {o.hint && <span className="text-[12px] text-ink-3">{o.hint}</span>}
          </button>
        );
      })}
      {!filtered.length && <div className="px-2 py-1.5 text-[13px] text-ink-3">No matches</div>}
      {value.length > 0 && (
        <div className="mt-1 border-t border-line pt-1">
          <button type="button" onClick={() => onChange([])} className="flex h-8 w-full items-center rounded-md px-2 text-[13px] text-ink-2 hover:bg-hover">
            Clear selection
          </button>
        </div>
      )}
    </Popover>
  );
}

/**
 * How an agent gets woken: its own webhook ("own", an override), the workspace PM's webhook ("pm"),
 * or not at all (null).
 */
export function wakeRoute(agent: Pick<Member, "id" | "has_webhook">, members: Member[] | undefined, me: Me | undefined) {
  if (agent.has_webhook) return { kind: "own" as const, pm: null };
  const pmId = me?.workspace?.pm_agent_id;
  const pm = pmId && pmId !== agent.id ? members?.find((m) => m.id === pmId && m.active) : undefined;
  if (pm?.has_webhook) return { kind: "pm" as const, pm };
  return { kind: null, pm: pm ?? null };
}

export function assigneeOptions(members: Member[] | undefined) {
  return [
    { value: "none", label: "Unassigned", icon: <Avatar member={null} size={16} /> },
    ...(members ?? [])
      .filter((m) => m.active)
      .map((m) => ({
        value: m.id,
        label: m.name,
        icon: <Avatar member={m} size={16} />,
        hint: m.kind === "agent" ? <span className="text-agent">Agent</span> : undefined,
      })),
  ];
}

// ---------- Buttons, inputs, modals ----------

type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md";
};

export function Button({ children, variant = "secondary", size = "md", className, ...props }: ButtonProps) {
  return (
    <button
      {...props}
      className={cx(
        "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg font-medium whitespace-nowrap transition-colors disabled:pointer-events-none disabled:opacity-50",
        size === "sm" ? "h-7 px-2 text-[12px]" : "h-8 px-2.5 text-[13px]",
        variant === "primary" && "bg-accent text-white shadow-btn hover:bg-accent-hover",
        variant === "secondary" && "border border-line-strong bg-canvas text-ink shadow-btn hover:bg-hover",
        variant === "ghost" && "text-ink-2 hover:bg-hover hover:text-ink",
        variant === "danger" && "bg-danger text-white shadow-btn hover:opacity-90",
        className,
      )}
    >
      {children}
    </button>
  );
}

export function IconButton({ label, children, className, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      {...props}
      className={cx("inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-3 hover:bg-hover hover:text-ink", className)}
    >
      {children}
    </button>
  );
}

export function Modal({
  open,
  onClose,
  children,
  wide,
  title,
}: {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
  title?: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [open, onClose]);
  if (!open) return null;
  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-[rgba(16,24,40,0.28)] px-4 pt-[10vh] dark:bg-black/60"
      onMouseDown={(e) => (e.stopPropagation(), onClose())}
      onClick={(e) => e.stopPropagation()}
    >
      <div
        role="dialog"
        aria-modal
        className={cx("w-full overflow-hidden rounded-xl bg-canvas shadow-pop", wide ? "max-w-2xl" : "max-w-md")}
        onMouseDown={(e) => e.stopPropagation()}
      >
        {title && (
          <div className="flex h-12 items-center gap-2 border-b border-line px-4 text-[14px] font-semibold">
            {title}
            <IconButton label="Close" className="ml-auto" onClick={onClose}>
              <X size={16} />
            </IconButton>
          </div>
        )}
        {children}
      </div>
    </div>,
    document.body,
  );
}

/**
 * A delete control with a confirmation step. `icon` renders a small trash button (shown on hover by the
 * parent), otherwise a full "Delete" button. Shows the server's error (e.g. not allowed) in the dialog.
 */
export function DeleteButton({
  what,
  name,
  detail,
  onDelete,
  onDone,
  icon,
  className,
  children,
}: {
  what: string;
  name?: string;
  detail?: ReactNode;
  onDelete: () => Promise<unknown>;
  onDone?: () => void;
  icon?: boolean;
  className?: string;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      await onDelete();
      setOpen(false);
      onDone?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      {children ? (
        <span onClick={(e) => (e.preventDefault(), e.stopPropagation(), setOpen(true))}>{children}</span>
      ) : icon ? (
        <IconButton
          label={`Delete ${what}`}
          className={cx("h-6 w-6 hover:text-danger", className)}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setOpen(true);
          }}
        >
          <Trash2 size={13} />
        </IconButton>
      ) : (
        <Button
          variant="ghost"
          size="sm"
          className={cx("hover:text-danger", className)}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setOpen(true);
          }}
        >
          <Trash2 size={13} /> Delete
        </Button>
      )}
      <Modal open={open} onClose={() => !busy && setOpen(false)} title={`Delete ${what}?`}>
        <div className="space-y-2 px-4 py-4 text-[14px] leading-relaxed">
          <p>
            {name ? (
              <>
                <b className="font-semibold">{name}</b> will be deleted.
              </>
            ) : (
              `This ${what} will be deleted.`
            )}{" "}
            This can't be undone.
          </p>
          {detail && <p className="text-[13px] text-ink-2">{detail}</p>}
          {error && <p className="text-[13px] text-danger">{error}</p>}
        </div>
        <ModalFooter>
          <Button variant="ghost" onClick={() => setOpen(false)} disabled={busy}>
            Cancel
          </Button>
          <Button variant="danger" onClick={run} disabled={busy} autoFocus>
            {busy ? "Deleting…" : `Delete ${what}`}
          </Button>
        </ModalFooter>
      </Modal>
    </>
  );
}

/** People can delete what they added; admins can delete anything. Agents never delete. */
export function canDelete(me: Member | null | undefined, ownerId: string | null | undefined) {
  return !!me && me.kind === "human" && (me.role === "admin" || ownerId === me.id);
}

export function ModalFooter({ children, hint }: { children: ReactNode; hint?: ReactNode }) {
  return (
    <div className="flex items-center gap-2 border-t border-line bg-panel px-4 py-3">
      <span className="min-w-0 flex-1 truncate text-[12px] text-ink-3">{hint}</span>
      {children}
    </div>
  );
}

export const inputClass =
  "w-full h-8 rounded-lg border border-line-strong bg-canvas px-2.5 text-[13px] shadow-btn outline-none placeholder:text-ink-3 focus:border-accent focus:ring-3 focus:ring-[var(--c-focus)]";
export const textareaClass =
  "w-full rounded-lg border border-line-strong bg-canvas px-2.5 py-2 text-[13px] shadow-btn outline-none placeholder:text-ink-3 focus:border-accent focus:ring-3 focus:ring-[var(--c-focus)]";

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[13px] font-medium text-ink">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-[12px] text-ink-3">{hint}</span>}
    </label>
  );
}

/** Small chip button used in toolbars and for picking attributes ("Status: Todo"). */
export function Chip({ children, active, className }: { children: ReactNode; active?: boolean; className?: string }) {
  return (
    <span
      className={cx(
        "inline-flex h-7 max-w-full min-w-0 items-center gap-1.5 rounded-lg border px-2 text-[12px] font-medium whitespace-nowrap",
        active ? "border-accent/30 bg-accent-soft text-accent" : "border-line-strong bg-canvas text-ink-2 shadow-btn hover:bg-hover",
        className,
      )}
    >
      {children}
    </span>
  );
}

// ---------- Page chrome ----------

export interface ShellContext {
  openNav: () => void;
  openSearch: () => void;
  createTask: () => void;
  /** A list page tells the shell what a new task should start with (from its filters). null clears it. */
  setTaskDefaults: (d: TaskDefaults | null) => void;
}

/** Starting values for the New task form. Unset fields keep the form's own defaults. */
export interface TaskDefaults {
  /** Status key (built-in or custom). */
  status?: string;
  priority?: Priority;
  /** member id, or null for unassigned */
  assigneeId?: string | null;
  /** project id, or null for no project */
  projectId?: string | null;
}
export const useShell = () => useOutletContext<ShellContext>();

/** Breadcrumb bar at the top of every page. */
export function TopBar({ crumbs, actions }: { crumbs: { label: ReactNode; to?: string; icon?: ReactNode }[]; actions?: ReactNode }) {
  const shell = useShell();
  return (
    <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-3 md:px-5">
      <IconButton label="Open navigation" className="md:hidden" onClick={shell?.openNav}>
        <MenuIcon size={16} />
      </IconButton>
      <nav className="flex min-w-0 items-center gap-1 text-[14px]">
        {crumbs.map((c, i) => (
          <span key={i} className="flex min-w-0 items-center gap-1">
            {i > 0 && <span className="px-0.5 text-ink-3">/</span>}
            {c.to ? (
              <Link to={c.to} className="flex min-w-0 items-center gap-1.5 rounded-md px-1.5 py-1 text-ink-2 hover:bg-hover hover:text-ink">
                {c.icon}
                <span className="truncate">{c.label}</span>
              </Link>
            ) : (
              <span className="flex min-w-0 items-center gap-1.5 px-1.5 py-1 font-medium">
                {c.icon}
                <span className="truncate">{c.label}</span>
              </span>
            )}
          </span>
        ))}
      </nav>
      <div className="ml-auto flex items-center gap-2">{actions}</div>
    </header>
  );
}

/** Underlined tabs, Attio record-page style. */
export function Tabs<T extends string>({
  tabs,
  value,
  onChange,
  className,
}: {
  tabs: { value: T; label: string; icon?: ReactNode; count?: number }[];
  value: T;
  onChange: (v: T) => void;
  className?: string;
}) {
  return (
    <div role="tablist" className={cx("flex items-end gap-4 overflow-x-auto border-b border-line px-4 md:px-6", className)}>
      {tabs.map((t) => (
        <button
          key={t.value}
          role="tab"
          aria-selected={value === t.value}
          onClick={() => onChange(t.value)}
          className={cx(
            "-mb-px flex h-10 shrink-0 items-center gap-1.5 border-b-2 text-[13px] font-medium",
            value === t.value ? "border-ink text-ink" : "border-transparent text-ink-3 hover:text-ink-2",
          )}
        >
          {t.icon}
          {t.label}
          {t.count !== undefined && t.count > 0 && (
            <span className="rounded-[5px] bg-active px-1.5 text-[11px] leading-[18px] text-ink-2">{t.count}</span>
          )}
        </button>
      ))}
    </div>
  );
}

export function EmptyState({ icon, title, children, action }: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-16 text-center">
      {icon && <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl border border-line bg-panel text-ink-3 shadow-card">{icon}</div>}
      <div className="text-[14px] font-medium">{title}</div>
      {children && <div className="mt-1 max-w-sm text-[13px] text-ink-3">{children}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/** Attribute row on a record page: grey label on the left, editable value on the right. */
export function AttrRow({ icon, label, children }: { icon?: ReactNode; label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-9 items-center gap-2">
      <span className="flex w-28 shrink-0 items-center gap-2 text-[13px] text-ink-3">
        {icon}
        {label}
      </span>
      <div className="min-w-0 flex-1 text-[13px]">{children}</div>
    </div>
  );
}

/** Hover target used as the trigger inside an AttrRow. */
export const attrValue = "flex h-8 min-w-0 max-w-full items-center gap-1.5 rounded-md px-1.5 hover:bg-hover";

export function SectionTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-2 flex items-center gap-2">
      <h2 className="text-[13px] font-semibold text-ink">{children}</h2>
      <div className="ml-auto">{action}</div>
    </div>
  );
}

export { ChevronDown };
